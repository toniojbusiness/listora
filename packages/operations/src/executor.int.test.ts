/**
 * The step executor against misbehaving adapters and concurrent takeovers, run directly
 * (without the job runner) so each case controls exactly when the adapter answers.
 */
import { sql } from 'kysely';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type {
  ListingPayload,
  MarketplaceAdapter,
  MarketplaceCapabilities,
  OperationRequest,
  Outcome,
  RemoteListingState,
  ValidationIssue,
} from '@listora/marketplaces';

import { ListingReadError, useMarketplaceFeatures } from '@listora/marketplaces';
import { sampleListingContent } from '@listora/marketplaces/testing';

import { runOperationStep, type StepDependencies } from './executor.ts';
import { listingQueueName, operationJobKey } from './jobs.ts';
import { runJobQueueMaintenance } from './maintenance.ts';
import { LIVENESS_APPLICATION_PREFIX, reapStoppedWorkers } from './recovery.ts';
import { FAST_POLICY, createEngineHarness, type EngineHarness } from './test-support.ts';

const CAPABILITIES: MarketplaceCapabilities = {
  connect: 'oauth',
  create: 'api',
  updatePrice: 'api',
  updateDetails: 'api',
  delist: 'api',
  relist: 'api',
  refresh: 'api',
  refreshBy: 'in_place',
  markSold: 'api',
  verifyRead: 'api',
  readFreshness: 'revision',
  title: 'field',
  importListings: 'none',
  saleDetection: ['poll'],
  imageTransport: 'url_fetch',
  taxonomy: 'static_snapshot',
  pricingData: 'none',
  externalSkuReusable: true,
  limits: {},
};

const ACTIVE: RemoteListingState = {
  found: true,
  externalListingId: 'STUB-1',
  externalUrl: null,
  status: 'active',
  title: 'Stub jacket',
  // The harness publishes sample content, whose description a read-back must show.
  description: sampleListingContent().variant.description,
  priceCents: 4500,
  currency: 'USD',
  revision: 1,
  refreshedAt: null,
};

function stubAdapter(behavior: {
  execute: (op: OperationRequest) => Promise<Outcome>;
  read?: () => Promise<RemoteListingState>;
  readFreshness?: MarketplaceCapabilities['readFreshness'];
  capabilities?: Partial<MarketplaceCapabilities>;
  validate?: () => ValidationIssue[];
  buildPayload?: () => ListingPayload;
}): MarketplaceAdapter {
  const capabilities: MarketplaceCapabilities = {
    ...CAPABILITIES,
    readFreshness: behavior.readFreshness ?? 'revision',
    ...behavior.capabilities,
  };
  return {
    id: 'depop',
    capabilities: () => capabilities,
    buildPayload:
      behavior.buildPayload ??
      ((_item, variant) => ({ title: variant.title, priceCents: variant.price.amountCents })),
    validate: behavior.validate ?? (() => []),
    execute: behavior.execute,
    readListing: behavior.read ?? (() => Promise.resolve(ACTIVE)),
    healthCheck: () => Promise.resolve({ status: 'ok' }),
  };
}

describe('operation step executor (real Postgres)', () => {
  let harness: EngineHarness;

  beforeAll(async () => {
    harness = await createEngineHarness('executor');
  });

  afterAll(async () => {
    await harness.close();
  });

  function deps(adapter: MarketplaceAdapter, callTimeoutMs = 2_000): StepDependencies {
    return {
      db: harness.db,
      adapters: () => adapter,
      logger: harness.logger,
      policy: FAST_POLICY,
      callTimeoutMs,
      blockedRecheckMs: 60_000,
    };
  }

  async function newCreate() {
    const listing = await harness.createListing('depop');
    const op = await harness.enqueue(listing, 'create', {
      status: 'active',
      title: 'Stub jacket',
      priceCents: 4500,
    });
    return { listing, op, payload: { accountId: harness.accountId, operationId: op.id } };
  }

  it('treats an adapter that throws as an unknown result to verify', async () => {
    const { op, payload } = await newCreate();
    const adapter = stubAdapter({ execute: () => Promise.reject(new Error('socket exploded')) });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'adapter_error',
      success_evidence: null,
    });
  });

  it('treats an adapter that never answers as an unknown result to verify', async () => {
    const { op, payload } = await newCreate();
    const adapter = stubAdapter({ execute: () => new Promise<Outcome>(() => undefined) });

    await runOperationStep(deps(adapter, 100), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'timeout',
    });
  });

  it('does not count a confirmed write as done when the listing cannot be read back', async () => {
    const { op, payload } = await newCreate();
    const adapter = stubAdapter({
      execute: () => Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-2' }),
      read: () => Promise.reject(new Error('read endpoint down')),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'read_failed',
      success_evidence: null,
    });
    // The id the marketplace returned is kept as the listing's pending id, so later read-backs
    // can find the listing, but it is not verified.
    const listing = await harness.listing(op.listing_id);
    expect(listing).toMatchObject({
      external_listing_id: null,
      pending_external_listing_id: 'STUB-2',
      last_verified_at: null,
    });
  });

  it("waits out Listora's own pacing of a read-back without using an attempt, then confirms", async () => {
    // A bulk listing on 2026-11-07: the seller's share of runs was used up, every read-back of the
    // last listing was held back, each one used an attempt, and a listing Depop had taken failed
    // as unconfirmed within a minute.
    const { op, payload } = await newCreate();
    let heldBack = 9;
    const adapter = stubAdapter({
      execute: () => Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-1' }),
      read: () =>
        heldBack-- > 0
          ? Promise.reject(
              new ListingReadError(
                'automation_paced',
                'Listora will read the listing on Depop again in a few minutes.',
                120_000,
              ),
            )
          : Promise.resolve(ACTIVE),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    // More held-back reads than the operation has attempts.
    for (let read = 0; read < 9; read += 1) {
      const waiting = await harness.operation(op.id);
      expect(waiting).toMatchObject({
        status: 'verifying',
        attempts: 1,
        error_code: 'automation_paced',
        success_evidence: null,
      });
      // The pacing's own wait, not the retry schedule's (10 ms here).
      expect(waiting.next_attempt_at?.getTime()).toBeGreaterThan(Date.now() + 100_000);
      await harness.db
        .updateTable('marketplace_operation')
        .set({ next_attempt_at: sql<Date>`now()` })
        .where('id', '=', op.id)
        .execute();
      await runOperationStep(deps(adapter), payload, new AbortController().signal);
    }
    // The send and the one read that reached the marketplace.
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'succeeded',
      attempts: 2,
      success_evidence: 'read_back',
    });
  });

  it('without a freshness marker, succeeds only after a second matching read', async () => {
    const { op, payload } = await newCreate();
    let sends = 0;
    let reads = 0;
    const adapter = stubAdapter({
      readFreshness: 'none',
      execute: () => {
        sends += 1;
        return Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-4' });
      },
      read: () => {
        reads += 1;
        return Promise.resolve({ ...ACTIVE, externalListingId: 'STUB-4', revision: null });
      },
    });

    // The first matching read only schedules a second one, a delay later.
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    const first = await harness.operation(op.id);
    expect(first).toMatchObject({
      status: 'verifying',
      error_code: 'confirming',
      success_evidence: null,
    });
    expect(first.next_attempt_at).toBeInstanceOf(Date);

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
    });
    expect({ sends, reads }).toEqual({ sends: 1, reads: 2 });
    expect((await harness.events(op.id)).map((event) => event.to_status)).toEqual([
      'queued',
      'running',
      'verifying',
      'succeeded',
    ]);
  });

  it('without a freshness marker, lets a second read that disagrees overrule the first', async () => {
    const { op, payload } = await newCreate();
    const answers: RemoteListingState[] = [
      { ...ACTIVE, revision: null },
      { found: false, authoritative: false },
    ];
    const adapter = stubAdapter({
      readFreshness: 'none',
      execute: () => Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-5' }),
      read: () => Promise.resolve(answers.shift() ?? { found: false, authoritative: false }),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'retrying',
      error_code: 'not_applied',
      success_evidence: null,
    });
  });

  it('never posts a create again when a lookup by SKU cannot find it yet', async () => {
    // The marketplace took the listing without naming it, and its own search lags behind it
    // (Poshmark's closet, 2026-10-27): not finding it is no proof it didn't go through.
    const { op, payload } = await newCreate();
    let sends = 0;
    const adapter = stubAdapter({
      execute: () => {
        sends += 1;
        return Promise.resolve({ type: 'confirmed' });
      },
      read: () => Promise.resolve({ found: false, authoritative: false }),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    await runOperationStep(deps(adapter), payload, new AbortController().signal);

    expect(sends).toBe(1);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'not_applied',
    });
  });

  it("never posts a create again when the new listing's own page doesn't show it yet", async () => {
    // The marketplace named the new listing, but its page doesn't show it yet without saying it
    // is gone (Poshmark's, while it holds a new listing back): sending again would post it twice.
    const { op, payload } = await newCreate();
    let sends = 0;
    const adapter = stubAdapter({
      execute: () => {
        sends += 1;
        return Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-7' });
      },
      read: () => Promise.resolve({ found: false, authoritative: false }),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    await runOperationStep(deps(adapter), payload, new AbortController().signal);

    expect(sends).toBe(1);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'not_applied',
    });
  });

  it("never posts a create again while the marketplace reviews it, and confirms it once it's live", async () => {
    // Vinted reviews every new upload, usually for a minute, sometimes for days: the listing is
    // the seller's, not live, and never gone.
    const { op, payload } = await newCreate();
    let sends = 0;
    const reads: RemoteListingState[] = [
      { found: false, authoritative: false, inReview: true },
      { found: false, authoritative: false, inReview: true },
      { ...ACTIVE, externalListingId: 'STUB-8' },
    ];
    const adapter = stubAdapter({
      execute: () => {
        sends += 1;
        return Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-8' });
      },
      read: () => Promise.resolve(reads.shift() ?? { ...ACTIVE, externalListingId: 'STUB-8' }),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'in_review',
    });
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'in_review',
    });
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(sends).toBe(1);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
    });
  });

  it('never sends a price change again while the marketplace reviews the listing', async () => {
    const created = await harness.createListing('depop');
    const listing = await harness.db
      .updateTable('marketplace_listing')
      .set({ external_listing_id: 'STUB-9', status: 'active' })
      .where('id', '=', created.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    const op = await harness.enqueue(listing, 'price', { priceCents: 3900, currency: 'USD' });
    const payload = { accountId: harness.accountId, operationId: op.id };
    let sends = 0;
    const reads: RemoteListingState[] = [
      { found: false, authoritative: false, inReview: true },
      { found: false, authoritative: false, inReview: true },
      { ...ACTIVE, externalListingId: 'STUB-9', priceCents: 3900, revision: 2 },
    ];
    const adapter = stubAdapter({
      execute: () => {
        sends += 1;
        return Promise.resolve({ type: 'confirmed' });
      },
      read: () =>
        Promise.resolve(
          reads.shift() ?? {
            ...ACTIVE,
            externalListingId: 'STUB-9',
            priceCents: 3900,
            revision: 2,
          },
        ),
    });

    for (let step = 0; step < 3; step += 1) {
      await runOperationStep(deps(adapter), payload, new AbortController().signal);
    }
    expect(sends).toBe(1);
    expect(await harness.operation(op.id)).toMatchObject({ status: 'succeeded' });
  });

  it("tells the adapter whether the account may automate a marketplace's listing steps that haven't passed live", async () => {
    // Vinted's listing steps are automated only in the owner's Test mode until they pass live
    // (docs/features/verified-features.md); every other marketplace's always are.
    useMarketplaceFeatures('verified');
    try {
      const connection = await harness.db
        .insertInto('marketplace_connection')
        .values({
          account_id: harness.accountId,
          marketplace: 'vinted',
          mode: 'automation',
          status: 'connected',
          token_ciphertext: Buffer.from('sealed session'),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const seen: (boolean | undefined)[] = [];
      const adapter: MarketplaceAdapter = {
        ...stubAdapter({
          capabilities: { create: 'assisted' },
          execute: (op) =>
            Promise.resolve({
              type: 'pendingUser',
              task: { kind: 'list_manually', deepLink: null, payload: { action: op.kind } },
            }),
        }),
        id: 'vinted',
        capabilities: (ref) => {
          seen.push(ref?.listingAutomation);
          return { ...CAPABILITIES, create: 'assisted' };
        },
      };
      const listingOn = async () => {
        const created = await harness.createListing('vinted');
        return harness.db
          .updateTable('marketplace_listing')
          .set({ connection_id: connection.id })
          .where('id', '=', created.id)
          .returningAll()
          .executeTakeFirstOrThrow();
      };
      const run = async () => {
        const op = await harness.enqueue(await listingOn(), 'create', {
          status: 'active',
          title: 'Stub jacket',
          priceCents: 4500,
        });
        await runOperationStep(
          deps(adapter),
          { accountId: harness.accountId, operationId: op.id },
          new AbortController().signal,
        );
      };

      await run();
      expect(seen.at(-1)).toBe(false);
      await harness.db
        .updateTable('account')
        .set({ test_mode: true })
        .where('id', '=', harness.accountId)
        .execute();
      await run();
      expect(seen.at(-1)).toBe(true);
    } finally {
      useMarketplaceFeatures('all');
      await harness.db
        .updateTable('account')
        .set({ test_mode: false })
        .where('id', '=', harness.accountId)
        .execute();
    }
  });

  it('never confirms a read older than the revision the send was confirmed with', async () => {
    const { op, payload } = await newCreate();
    const adapter = stubAdapter({
      execute: () =>
        Promise.resolve({ type: 'confirmed', externalListingId: 'STUB-6', revision: 3 }),
      read: () => Promise.resolve({ ...ACTIVE, externalListingId: 'STUB-6', revision: 2 }),
    });

    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'stale_read',
      success_evidence: null,
    });
    expect(await harness.listing(op.listing_id)).toMatchObject({
      pending_external_listing_id: 'STUB-6',
      pending_remote_revision: 3,
    });
    // After the step, the stored revision still rules out the stale read.
    await runOperationStep(deps(adapter), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'verifying',
      error_code: 'stale_read',
      success_evidence: null,
    });
    expect(await harness.listing(op.listing_id)).toMatchObject({
      external_listing_id: null,
      pending_external_listing_id: 'STUB-6',
      pending_remote_revision: 3,
    });
  });

  /** Flags of an assisted marketplace: every write is the user's. */
  const ASSISTED: Partial<MarketplaceCapabilities> = {
    create: 'assisted',
    updatePrice: 'assisted',
    updateDetails: 'assisted',
    delist: 'assisted',
    relist: 'assisted',
    markSold: 'not_needed',
    verifyRead: 'user_confirm',
    readFreshness: 'none',
  };

  /** Starts a step whose send hangs until answered, and waits until it is `running`. */
  async function interruptedSend(adapterCapabilities: Partial<MarketplaceCapabilities>) {
    const created = await newCreate();
    let answer: (outcome: Outcome) => void = () => undefined;
    const adapter = stubAdapter({
      capabilities: adapterCapabilities,
      execute: () =>
        new Promise<Outcome>((resolve) => {
          answer = resolve;
        }),
    });
    const step = runOperationStep(deps(adapter), created.payload, new AbortController().signal);
    await harness.waitForStatus(created.op.id, ['running']);
    const finish = async () => {
      answer({ type: 'transient', code: 'server_error', message: 'Too late.' });
      await step;
    };
    return { ...created, finish };
  }

  async function tasksOf(operationId: string) {
    return harness.db
      .selectFrom('user_task')
      .selectAll()
      .where('account_id', '=', harness.accountId)
      .where('operation_id', '=', operationId)
      .execute();
  }

  it('fails an interrupted api send as unconfirmed when the listing is served assisted now', async () => {
    const { op, payload, finish } = await interruptedSend({});
    // The worker restarts without the api adapter, so the listing resolves to assisted.
    const assisted = stubAdapter({
      capabilities: ASSISTED,
      execute: () =>
        Promise.reject(new Error('an interrupted api send is never handed to the user')),
    });
    await runOperationStep(deps(assisted), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'failed',
      error_code: 'unconfirmed',
    });
    // The interrupted step's late answer is discarded.
    await finish();
    expect(await harness.operation(op.id)).toMatchObject({ status: 'failed' });
    expect(await tasksOf(op.id)).toEqual([]);
  });

  it('runs an interrupted step again when it was assisted throughout', async () => {
    const { op, payload, finish } = await interruptedSend(ASSISTED);
    const assisted = stubAdapter({
      capabilities: ASSISTED,
      execute: () =>
        Promise.resolve({
          type: 'pendingUser',
          task: { kind: 'list_manually', deepLink: null, payload: {} },
        }),
    });
    await runOperationStep(deps(assisted), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({
      status: 'retrying',
      error_code: 'interrupted',
    });
    await finish();
    await runOperationStep(deps(assisted), payload, new AbortController().signal);
    expect(await harness.operation(op.id)).toMatchObject({ status: 'needs_user_action' });
    expect(await tasksOf(op.id)).toEqual([expect.objectContaining({ kind: 'list_manually' })]);
  });

  it('discards a step result when another worker took the operation over', async () => {
    const { op, payload } = await newCreate();
    let release: (outcome: Outcome) => void = () => undefined;
    let started: () => void = () => undefined;
    const executing = new Promise<void>((resolve) => {
      started = resolve;
    });
    const adapter = stubAdapter({
      execute: () =>
        new Promise<Outcome>((resolve) => {
          release = resolve;
          started();
        }),
    });

    const step = runOperationStep(deps(adapter), payload, new AbortController().signal);
    await executing;
    // Another worker recovered the operation meanwhile and moved it on.
    await sql`
      update marketplace_operation set attempts = attempts + 1 where id = ${op.id}
    `.execute(harness.db);
    release({ type: 'confirmed', externalListingId: 'STUB-3' });
    await step;

    expect(await harness.operation(op.id)).toMatchObject({ status: 'running', attempts: 2 });
    const events = await harness.events(op.id);
    expect(events.map((event) => event.to_status)).toEqual(['queued', 'running']);
  });

  it('releases only the locks of worker pools that have no liveness session', async () => {
    const stopped = await newCreate();
    const live = await newCreate();
    const starting = await newCreate();
    const session = new pg.Client({
      connectionString: harness.database.scratch.url,
      application_name: `${LIVENESS_APPLICATION_PREFIX}pool-live`,
    });
    await session.connect();
    const lock = (operationId: string, poolId: string, age: string) => sql`
      update graphile_worker._private_jobs
      set locked_by = ${poolId}, locked_at = now() - ${age}::interval
      where key = ${operationJobKey(operationId)}
    `;
    try {
      await lock(stopped.op.id, 'pool-stopped', '1 minute').execute(harness.db);
      await lock(live.op.id, 'pool-live', '1 minute').execute(harness.db);
      // Locked just now by a pool that has not published its session yet: within the grace.
      await lock(starting.op.id, 'pool-starting', '0 seconds').execute(harness.db);

      expect(await reapStoppedWorkers(harness.db, 30_000)).toEqual(['pool-stopped']);
      const { rows } = await sql<{ key: string; locked_by: string | null }>`
        select key, locked_by from graphile_worker.jobs
        where key in (${operationJobKey(stopped.op.id)}, ${operationJobKey(live.op.id)},
                      ${operationJobKey(starting.op.id)})
        order by key
      `.execute(harness.db);
      expect(Object.fromEntries(rows.map((row) => [row.key, row.locked_by]))).toEqual({
        [operationJobKey(stopped.op.id)]: null,
        [operationJobKey(live.op.id)]: 'pool-live',
        [operationJobKey(starting.op.id)]: 'pool-starting',
      });
      expect(await reapStoppedWorkers(harness.db, 30_000)).toEqual([]);
    } finally {
      await session.end();
    }
  });

  it('deletes listing queues that have no jobs left during daily maintenance', async () => {
    const { listing, op } = await newCreate();
    const queueExists = async (name: string): Promise<boolean> => {
      const { rows } = await sql<{ found: boolean }>`
        select exists (
          select 1 from graphile_worker._private_job_queues where queue_name = ${name}
        ) as found
      `.execute(harness.db);
      return rows[0]?.found === true;
    };
    const active = await harness.createListing('depop');
    await harness.enqueue(active, 'create', { status: 'active', title: 'Kept', priceCents: 100 });
    await sql`select graphile_worker.remove_job(${operationJobKey(op.id)})`.execute(harness.db);
    expect(await queueExists(listingQueueName(listing.id))).toBe(true);

    await runJobQueueMaintenance(harness.database.scratch.url, harness.logger);
    expect(await queueExists(listingQueueName(listing.id))).toBe(false);
    expect(await queueExists(listingQueueName(active.id))).toBe(true);
  });
});
