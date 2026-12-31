import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sql } from 'kysely';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';

import { startAccountDeletion } from '@listora/accounts';
import {
  encodeAnalysisAnswer,
  graphileAnalysisJobs,
  ITEM_ANALYSIS_OUTPUT_NAME,
  requestAnalysis,
  type ItemAnalysisOutput,
} from '@listora/analysis';
import { orderEventPayload, queueSaleOrder, SALE_ORDER_TASK } from '@listora/automation';
import { CONNECTION_HEALTH_TASK, LocalTokenVault } from '@listora/connections';
import {
  allocateClientNumber,
  createInventoryItem,
  inTransaction,
  JOB_QUEUE_SCHEMA,
  type Marketplace,
} from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import {
  EbayConnectClient,
  FakeEbay,
  FakeMarketplace,
  loadEbayConfig,
} from '@listora/marketplaces';
import { contentWith } from '@listora/marketplaces/testing';
import { TRUST_METRICS_TASK } from '@listora/observability';
import { enqueueOperation, LIVENESS_APPLICATION_PREFIX } from '@listora/operations';
import { graphilePhotoJobs, itemPhotoSet, storageKeys } from '@listora/photos';
import { recordInboundEvent } from '@listora/sales';
import { photoSetHash, sha256Hex } from '@listora/shared';
import { createStorage, type ObjectStorage } from '@listora/storage';
import { startNodeProcess, type StartedProcess } from '@listora/testing';

import { AI_SPEND_CHECK_TASK } from './features/ai-spend-check.ts';

const entry = fileURLToPath(new URL('main.ts', import.meta.url));
const LIFECYCLE = new Set(['worker ready', 'shutting down', 'shutdown complete']);
/**
 * How long a wait in a test with the default 20 s limit (vitest.config.ts) gives up after: soon
 * enough that it fails with what it found, not as a bare test timeout. A test that waits longer
 * raises its own limit and passes a longer wait.
 */
const WAIT_MS = 15_000;
/** Statuses an operation stays in here (nothing retries it): waiting past one is pointless. */
const SETTLED = new Set(['succeeded', 'failed', 'canceled']);

describe('worker process (real Postgres)', () => {
  let database: MigratedDatabase;
  let fake: FakeMarketplace;
  let accountId: string;
  let storageDir: string;
  let fixturesDir: string;
  let storage: ObjectStorage;
  const workers: StartedProcess[] = [];

  beforeAll(async () => {
    database = await createMigratedDatabase('worker', { jobQueue: true });
    fake = await FakeMarketplace.start();
    accountId = await insertAccount(database.db, 'WRK');
    storageDir = await mkdtemp(join(tmpdir(), 'listora-worker-storage-'));
    fixturesDir = await mkdtemp(join(tmpdir(), 'listora-worker-fixtures-'));
    storage = createStorage({
      driver: 'local',
      rootDir: storageDir,
      baseUrl: 'http://127.0.0.1:3000',
      signingSecret: undefined,
    });
  });

  afterAll(async () => {
    await fake.close();
    await database.close();
    await rm(storageDir, { recursive: true, force: true });
    await rm(fixturesDir, { recursive: true, force: true });
  });

  afterEach(async () => {
    for (const worker of workers.splice(0)) await worker.stop('SIGKILL');
    fake.clearFaults();
  });

  async function startWorker(env: NodeJS.ProcessEnv = {}): Promise<StartedProcess> {
    const worker = startNodeProcess(entry, {
      PATH: process.env['PATH'],
      DATABASE_URL: database.scratch.url,
      FAKE_MARKETPLACE_URL: fake.url,
      STORAGE_LOCAL_DIR: storageDir,
      AI_PROVIDER: 'fake',
      AI_FAKE_FIXTURES_DIR: fixturesDir,
      LOG_LEVEL: 'info',
      ...env,
    });
    workers.push(worker);
    // A failing test shows what each of its workers logged, so a hang explains itself.
    const number = workers.length;
    onTestFailed(() => {
      process.stderr.write(`worker ${String(number)} output; ${worker.output()}\n`);
    });
    await worker.waitForLog((line) => line['msg'] === 'worker ready', WAIT_MS);
    return worker;
  }

  async function createOperation(
    marketplace: Marketplace = 'ebay',
    connectionId: string | null = null,
  ) {
    const item = await createInventoryItem(database.db, accountId, { title: 'Process test item' });
    const listing = await database.db
      .insertInto('marketplace_listing')
      .values({ account_id: accountId, item_id: item.id, marketplace, connection_id: connectionId })
      .returningAll()
      .executeTakeFirstOrThrow();
    const { operation } = await enqueueOperation(database.db, {
      accountId,
      listingId: listing.id,
      kind: 'create',
      idempotencyKey: `process-${listing.id}`,
      content: contentWith({ title: 'Process test jacket', priceCents: 5500 }),
      origin: 'user',
    });
    return { listing, operation };
  }

  /**
   * Polls until the operation is `status`. Fails with the operation's state and history when it
   * settles in another status or the wait runs out.
   */
  async function waitForOperation(operationId: string, status: string, timeoutMs = WAIT_MS) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const op = await database.db
        .selectFrom('marketplace_operation')
        .selectAll()
        .where('id', '=', operationId)
        .executeTakeFirstOrThrow();
      if (op.status === status) return op;
      const settled = SETTLED.has(op.status);
      if (settled || Date.now() > deadline) {
        const events = await database.db
          .selectFrom('operation_event')
          .select(['created_at', 'from_status', 'to_status', 'attempt', 'error_code', 'detail'])
          .where('operation_id', '=', operationId)
          .orderBy('created_at')
          .orderBy('id')
          .execute();
        const history = events.map((event) => JSON.stringify(event)).join('\n');
        throw new Error(
          `operation ${operationId} is ${op.status}, not ${status}, ` +
            `${settled ? 'and will stay so' : `after ${String(timeoutMs)} ms`} ` +
            `(error ${op.error_code ?? 'none'}, attempt ${String(op.attempts)}, ` +
            `next attempt ${op.next_attempt_at?.toISOString() ?? 'none'}); history:\n${history}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** An item with one tag photo, attached as the API attaches it: the row and its job together. */
  async function itemWithPhoto(seed: number) {
    const item = await createInventoryItem(database.db, accountId, { title: 'Analysis test item' });
    const upload = new Uint8Array(
      await sharp({
        create: { width: 1600, height: 1200, channels: 3, background: { r: seed, g: 90, b: 160 } },
      })
        .jpeg()
        .toBuffer(),
    );
    const storageKey = storageKeys.upload(accountId, crypto.randomUUID());
    await storage.put(storageKey, upload, { contentType: 'image/jpeg' });
    const photo = await inTransaction(database.db, async (trx) => {
      const row = await trx
        .insertInto('photo')
        .values({
          account_id: accountId,
          item_id: item.id,
          position: 0,
          role: 'tag',
          storage_key: storageKey,
          width: 1600,
          height: 1200,
          sha256: sha256Hex(upload),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await graphilePhotoJobs.enqueue(trx, { accountId, photoId: row.id });
      return row;
    });
    return { itemId: item.id, photoId: photo.id, hash: photoSetHash([sha256Hex(upload)]) };
  }

  /** Makes the fake provider answer for the photo set, as `AI_FAKE_FIXTURES_DIR` files do. */
  async function writeAnalysisFixture(hash: string, output: ItemAnalysisOutput) {
    const fixture = { outputs: { [ITEM_ANALYSIS_OUTPUT_NAME]: encodeAnalysisAnswer(output) } };
    await writeFile(join(fixturesDir, `${hash}.json`), JSON.stringify(fixture));
  }

  // Only the 60 s tests wait for photos and analyses, so this waits longer than WAIT_MS.
  async function waitFor<T>(
    read: () => Promise<T>,
    done: (value: T) => boolean,
    what: string,
    timeoutMs = 30_000,
  ) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (done(value)) return value;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  async function readyPhotoSet(itemId: string) {
    return waitFor(
      () => itemPhotoSet(database.db, accountId, itemId),
      (set) => set?.photos.every((photo) => photo.status === 'ready') === true,
      'the photo to be processed',
    );
  }

  function analyses(itemId: string) {
    return database.db
      .selectFrom('ai_analysis')
      .selectAll()
      .where('item_id', '=', itemId)
      .orderBy('created_at')
      .execute();
  }

  async function startAnalysis(itemId: string, hash: string) {
    const { row } = await inTransaction(database.db, (trx) =>
      requestAnalysis(trx, graphileAnalysisJobs, {
        accountId,
        itemId,
        photoSetHash: hash,
        tier: 'standard',
        model: 'claude-haiku-5-5',
        requestedByUserId: null,
      }),
    );
    return row;
  }

  it('starts, reports ready, and exits 0 on SIGTERM', async () => {
    const worker = await startWorker();

    expect(await worker.stop('SIGTERM')).toBe(0);
    const lifecycle = worker.logs
      .map((line) => line['msg'])
      .filter((msg) => typeof msg === 'string' && LIFECYCLE.has(msg));
    expect(lifecycle).toEqual(['worker ready', 'shutting down', 'shutdown complete']);
  });

  it('runs an operation to a verified success', async () => {
    await startWorker();
    const { listing, operation } = await createOperation();

    const done = await waitForOperation(operation.id, 'succeeded');
    expect(done.success_evidence).toBe('read_back');
    expect(fake.listings('ebay', listing.id)).toHaveLength(1);
  });

  it('publishes trust metrics as CloudWatch EMF lines on its stdout', async () => {
    const worker = await startWorker();
    const { operation } = await createOperation();
    await waitForOperation(operation.id, 'succeeded');
    const settled = await database.db
      .selectFrom('operation_event')
      .select('created_at')
      .where('operation_id', '=', operation.id)
      .where('to_status', '=', 'succeeded')
      .executeTakeFirstOrThrow();

    // The cron tick whose window holds the success: the minute that starts 90 s after it.
    const tick = new Date(settled.created_at.getTime() + 90_000);
    await sql`
      select graphile_worker.add_job(
        ${TRUST_METRICS_TASK},
        json_build_object('_cron', json_build_object('ts', ${tick.toISOString()}::text,
          'backfilled', false))
      )
    `.execute(database.db);

    const line = await worker.waitForLog(
      (candidate) => candidate['VerifiedSuccess'] !== undefined && candidate['Kind'] === 'create',
      WAIT_MS,
    );
    expect(line).toMatchObject({
      service: 'worker',
      Marketplace: 'ebay',
      Kind: 'create',
      _aws: {
        CloudWatchMetrics: [
          {
            Namespace: 'Listora',
            Dimensions: [['Marketplace', 'Kind'], ['Marketplace']],
            Metrics: [{ Name: 'VerifiedSuccess', Unit: 'Count' }],
          },
        ],
      },
    });
    // Earlier tests' operations may have settled in the same minute: every one succeeded.
    expect([line['VerifiedSuccess']].flat()).toContain(1);
    expect([line['VerifiedSuccess']].flat().every((value) => value === 1)).toBe(true);
    // The same tick publishes the current state too.
    await worker.waitForLog(
      (candidate) => typeof candidate['OldestUnverifiedOperationAge'] === 'number',
    );
  });

  it('lists eBay operations on the fake eBay with EBAY_ENV=fake, for the bound connection only', async () => {
    const ebay = await FakeEbay.start();
    try {
      const connection = await database.db
        .insertInto('marketplace_connection')
        .values({
          account_id: accountId,
          marketplace: 'ebay',
          mode: 'api',
          external_user_id: 'listora_dev_seller',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await startWorker({
        EBAY_ENV: 'fake',
        EBAY_FAKE_URL: ebay.url,
        EBAY_USER_CONNECTION_ID: connection.id,
      });
      const { listing, operation } = await createOperation('ebay', connection.id);
      // eBay's reads carry no freshness marker, so a matching read waits for a second one.
      const waiting = await waitForOperation(operation.id, 'verifying');
      expect(waiting.error_code).toBe('confirming');
      expect(ebay.listings(listing.id)).toMatchObject([
        { title: 'Process test jacket', price: '55.0', status: 'Active', trackedBySku: true },
      ]);
      expect(fake.listings('ebay', listing.id)).toEqual([]);

      // A listing without that connection never lists on the configured seller's account.
      const unbound = await createOperation();
      const refused = await waitForOperation(unbound.operation.id, 'failed');
      expect(refused).toMatchObject({ error_code: 'reauth_required', success_evidence: null });
      expect(ebay.listings(unbound.listing.id)).toEqual([]);
    } finally {
      await ebay.close();
    }
  });

  // Recovery waits for the surviving worker's next check (5 s) after the lock's grace (5 s).
  it('recovers the job of a worker killed mid-operation without sending it twice', async () => {
    const { listing, operation } = await createOperation();
    fake.inject({ action: 'create', sku: listing.id, fault: { type: 'hang', afterApply: true } });

    const doomed = await startWorker();
    await fake.waitForRequest((request) => request.sku === listing.id, 20_000);
    expect((await waitForOperation(operation.id, 'running', 30_000)).attempts).toBe(1);
    await doomed.stop('SIGKILL');

    await startWorker();
    const done = await waitForOperation(operation.id, 'succeeded', 30_000);
    expect(done.success_evidence).toBe('read_back');
    const transitions = await database.db
      .selectFrom('operation_event')
      .select(['from_status', 'to_status', 'detail'])
      .where('operation_id', '=', operation.id)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    expect(transitions.map((event) => `${event.from_status ?? 'new'}>${event.to_status}`)).toEqual([
      'new>queued',
      'queued>running',
      'running>verifying',
      'verifying>succeeded',
    ]);
    expect(transitions[2]?.detail).toMatchObject({ recovered: true });
    // The change reached the marketplace once, and the recovery only read it back.
    const sent = fake.requests.filter((request) => request.sku === listing.id);
    expect(sent.map((request) => request.action)).toEqual(['create', 'read']);
    expect(fake.listings('ebay', listing.id)).toHaveLength(1);
  }, 60_000);

  it('after a crash before the change landed, schedules a retry instead of resending blindly', async () => {
    const { listing, operation } = await createOperation();
    fake.inject({ action: 'create', sku: listing.id, fault: { type: 'hang', afterApply: false } });

    const doomed = await startWorker();
    await fake.waitForRequest((request) => request.sku === listing.id, 20_000);
    await doomed.stop('SIGKILL');

    await startWorker();
    const retrying = await waitForOperation(operation.id, 'retrying', 30_000);
    expect(retrying).toMatchObject({ error_code: 'not_applied', success_evidence: null });
    expect(retrying.next_attempt_at?.getTime()).toBeGreaterThan(Date.now() + 15_000);
    const sent = fake.requests.filter((request) => request.sku === listing.id);
    expect(sent.map((request) => request.action)).toEqual(['create', 'read']);
    expect(fake.listings('ebay', listing.id)).toEqual([]);
  }, 60_000);

  it('processes photos, then analyzes the item and escalates it on its own', async () => {
    await startWorker();
    const { itemId, hash } = await itemWithPhoto(40);
    await writeAnalysisFixture(hash, analysisAnswer({ looksVintage: true }));
    expect((await readyPhotoSet(itemId))?.hash).toBe(hash);

    const fast = await startAnalysis(itemId, hash);
    const [standard, premium] = await waitFor(
      () => analyses(itemId),
      (rows) => rows.length === 2 && rows.every((row) => row.status === 'succeeded'),
      'the analysis and its escalation',
    );
    expect(standard).toMatchObject({ id: fast.id, tier: 'standard', attempts: 1 });
    expect(standard?.output).toMatchObject({
      needsEscalation: true,
      escalationReason: 'It looks vintage.',
      details: { brand: { value: "Levi's" } },
    });
    expect(premium).toMatchObject({
      tier: 'premium',
      model: 'claude-sonnet-5-5',
      escalated_from_analysis_id: fast.id,
    });
    expect(premium?.output).toMatchObject({ needsEscalation: false });
    const usage = await database.db
      .selectFrom('ai_usage_event')
      .select(['model', 'outcome'])
      .where('item_id', '=', itemId)
      .orderBy('created_at')
      .execute();
    expect(usage.map((event) => event.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
  }, 60_000);

  it('records a failed analysis with its reason, and runs it again when asked', async () => {
    await startWorker({ AI_AUTO_ESCALATE: 'off' });
    const { itemId, hash } = await itemWithPhoto(200);
    await readyPhotoSet(itemId);

    // No fixture for these photos: the fake provider fails the way a real one can.
    const analysis = await startAnalysis(itemId, hash);
    const [failed] = await waitFor(
      () => analyses(itemId),
      (rows) => rows[0]?.status === 'failed',
      'the analysis to fail',
    );
    expect(failed).toMatchObject({
      id: analysis.id,
      error_code: 'fixture_missing',
      error_retryable: false,
      output: null,
    });

    await writeAnalysisFixture(hash, analysisAnswer({ looksVintage: true }));
    expect(await startAnalysis(itemId, hash)).toMatchObject({ id: analysis.id, status: 'pending' });
    const [succeeded, ...others] = await waitFor(
      () => analyses(itemId),
      (rows) => rows[0]?.status === 'succeeded',
      'the analysis to run again',
    );
    expect(succeeded).toMatchObject({ id: analysis.id, error_code: null });
    // AI_AUTO_ESCALATE=off leaves the premium identification to the user.
    expect(others).toEqual([]);
  }, 60_000);

  // The live account's first import (2026-12-15): a sale a check found was recorded 5 minutes
  // later, behind the import's photos, and its delist elsewhere starts only once it is recorded.
  it("records a sale a check found ahead of an import's photos, and delists it elsewhere", async () => {
    await startWorker();
    // The item is live on eBay and on Mercari, where it sells.
    const { listing: onEbay, operation } = await createOperation();
    await waitForOperation(operation.id, 'succeeded');
    const mercari = await database.db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId,
        marketplace: 'mercari',
        mode: 'automation',
        status: 'connected',
        token_ciphertext: Buffer.from('sealed session'),
        runs_on: 'phone',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sold = `sold-${onEbay.id}`;
    await database.db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: onEbay.item_id,
        marketplace: 'mercari',
        connection_id: mercari.id,
        status: 'active',
        external_listing_id: sold,
      })
      .execute();

    // The seller sorted the item to a client and typed its code by hand.
    const client = await inTransaction(database.db, async (trx) =>
      trx
        .insertInto('client')
        .values({
          account_id: accountId,
          number: await allocateClientNumber(trx, accountId),
          name: 'A client',
          code_letters: 'QZ',
          color: 'coral',
        })
        .returningAll()
        .executeTakeFirstOrThrow(),
    );
    await database.db
      .updateTable('inventory_item')
      .set({ ownership: 'client', client_id: client.id, client_code: 'QZ007' })
      .where('id', '=', onEbay.item_id)
      .execute();
    const itemRow = () =>
      database.db
        .selectFrom('inventory_item')
        .selectAll()
        .where('id', '=', onEbay.item_id)
        .executeTakeFirstOrThrow();
    const listingIds = async () => {
      const rows = await database.db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('item_id', '=', onEbay.item_id)
        .orderBy('id')
        .execute();
      return rows.map((row) => row.id);
    };
    const sorted = { item: await itemRow(), listings: await listingIds() };

    // An import's photos: 75 listings of 4 photos each, every photo with its job, at once.
    const upload = new Uint8Array(
      await sharp({
        create: { width: 1600, height: 1200, channels: 3, background: { r: 30, g: 90, b: 160 } },
      })
        .jpeg()
        .toBuffer(),
    );
    const keys = Array.from({ length: 300 }, () =>
      storageKeys.upload(accountId, crypto.randomUUID()),
    );
    for (const key of keys) await storage.put(key, upload, { contentType: 'image/jpeg' });
    const imported = await inTransaction(database.db, async (trx) => {
      const ids: string[] = [];
      for (const [index, storageKey] of keys.entries()) {
        if (index % 4 === 0) {
          const item = await createInventoryItem(trx, accountId, { title: 'Imported listing' });
          ids.push(item.id);
        }
        const photo = await trx
          .insertInto('photo')
          .values({
            account_id: accountId,
            item_id: ids.at(-1) ?? '',
            position: index % 4,
            role: index % 4 === 0 ? 'front' : 'detail',
            storage_key: storageKey,
            width: 1600,
            height: 1200,
            sha256: sha256Hex(upload),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await graphilePhotoJobs.enqueue(trx, { accountId, photoId: photo.id });
      }
      return ids;
    });
    const photos = () =>
      database.db
        .selectFrom('photo')
        .select(['status', 'processed_at'])
        .where('account_id', '=', accountId)
        .where('item_id', 'in', imported)
        .execute();

    // Then a sale check finds the order, as it hands every new order over (sale-checks/job.ts).
    const order = {
      externalOrderId: `order-${onEbay.id}`,
      soldAt: new Date(),
      shipped: false,
      items: [{ externalListingId: sold, title: null, priceCents: 5500, currency: 'USD' as const }],
    };
    const handOver = () =>
      inTransaction(database.db, async (trx) => {
        const event = await recordInboundEvent(trx, {
          accountId,
          source: 'poll',
          marketplace: 'mercari',
          providerEventId: `order:${order.externalOrderId}`,
          signatureOk: null,
          payload: orderEventPayload(mercari.id, order),
          externalUserId: null,
        });
        // A check that reads an order it handed over before queues nothing for it.
        if (event.duplicate) return event;
        await queueSaleOrder(
          trx,
          { accountId, inboundEventId: event.id },
          { connectionId: mercari.id, soldAt: order.soldAt, shipped: order.shipped },
        );
        return event;
      });
    const handedOver = await handOver();
    expect(handedOver.duplicate).toBe(false);

    // The sale is recorded while the photos still wait: none of them is ahead of it.
    const sale = await waitFor(
      () =>
        database.db
          .selectFrom('sale')
          .select(['id', 'created_at', 'detection_source'])
          .where('account_id', '=', accountId)
          .where('external_order_id', '=', order.externalOrderId)
          .executeTakeFirst(),
      (row) => row !== undefined,
      'the sale to be recorded',
    );
    expect(sale).toMatchObject({ detection_source: 'poll' });
    const processedFirst = (await photos()).filter(
      (photo) => photo.processed_at !== null && photo.processed_at <= (sale?.created_at ?? 0),
    );
    // Only the few the two slots finished while the sale's own job ran.
    expect(processedFirst.length).toBeLessThan(30);

    // Its delist elsewhere runs at once too: eBay shows it sold while photos still wait.
    const delist = await waitFor(
      () =>
        database.db
          .selectFrom('marketplace_operation')
          .select(['id', 'kind', 'status'])
          .where('account_id', '=', accountId)
          .where('listing_id', '=', onEbay.id)
          .where('origin', '=', 'auto_delist')
          .executeTakeFirst(),
      (row) => row?.status === 'succeeded',
      'the delist on eBay',
    );
    expect(delist).toMatchObject({ kind: 'mark_sold' });
    expect((await photos()).some((photo) => photo.status === 'processing')).toBe(true);
    expect(fake.listings('ebay', onEbay.id)).toMatchObject([{ status: 'sold' }]);

    // The order read a second time, and its job run a second time (as after a worker that
    // stopped before the job was marked done): still one sale, one delist, nothing added.
    expect(await handOver()).toEqual({ duplicate: true, id: handedOver.id });
    await queueSaleOrder(
      database.db,
      { accountId, inboundEventId: handedOver.id },
      { connectionId: mercari.id, soldAt: order.soldAt, shipped: order.shipped },
    );
    await waitFor(
      async () => {
        const { rows } = await sql<{ id: string }>`
          select id from graphile_worker.jobs
          where task_identifier = ${SALE_ORDER_TASK} and key = ${`inbound:${handedOver.id}`}
        `.execute(database.db);
        return rows;
      },
      (rows) => rows.length === 0,
      'the second run of the sale order job',
    );
    const recorded = await Promise.all([
      database.db
        .selectFrom('sale')
        .select('id')
        .where('account_id', '=', accountId)
        .where('external_order_id', '=', order.externalOrderId)
        .execute(),
      database.db
        .selectFrom('sale_item')
        .select(['sale_id', 'listing_id'])
        .where('item_id', '=', onEbay.item_id)
        .execute(),
      database.db
        .selectFrom('delist_run')
        .select('id')
        .where('item_id', '=', onEbay.item_id)
        .execute(),
      database.db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('listing_id', 'in', sorted.listings)
        .where('origin', '=', 'auto_delist')
        .execute(),
    ]);
    expect(recorded.map((rows) => rows.length)).toEqual([1, 1, 1, 1]);
    expect(recorded[0]).toEqual([{ id: sale?.id }]);
    // The item is as the seller set it up: her client, her code, every other field. Only what a
    // sale changes changed: its status (`sold` once the minute's delist check sees the delist
    // confirmed), with the row's own version and time.
    expect(await itemRow()).toEqual({
      ...sorted.item,
      status: expect.stringMatching(/^sold(_pending_delist)?$/) as unknown,
      version: expect.any(Number) as unknown,
      updated_at: expect.any(Date) as unknown,
    });
    expect(await listingIds()).toEqual(sorted.listings);
    expect(
      await database.db
        .selectFrom('client')
        .selectAll()
        .where('id', '=', client.id)
        .executeTakeFirstOrThrow(),
    ).toEqual(client);

    // The import's photos are all processed after it.
    await waitFor(
      photos,
      (rows) => rows.every((photo) => photo.status === 'ready'),
      'the import photos to be processed',
      90_000,
    );
  }, 120_000);

  it('serves Poshmark assisted: a user task, and nothing sent to any marketplace', async () => {
    await startWorker();
    const { listing, operation } = await createOperation('poshmark');

    const waiting = await waitForOperation(operation.id, 'needs_user_action');
    expect(waiting.success_evidence).toBeNull();
    const tasks = await database.db
      .selectFrom('user_task')
      .select(['kind', 'deep_link', 'listing_id', 'status'])
      .where('operation_id', '=', operation.id)
      .execute();
    expect(tasks).toEqual([
      {
        kind: 'list_manually',
        deep_link: 'https://poshmark.com/',
        listing_id: listing.id,
        status: 'open',
      },
    ]);
    expect(fake.requests.filter((request) => request.sku === listing.id)).toEqual([]);
  });

  it('finishes an account deletion the API committed', async () => {
    await startWorker();
    const { deletionId } = await database.db.transaction().execute((trx) =>
      startAccountDeletion(trx, {
        identity: { provider: 'dev', subject: 'wendy.worker@example.com' },
        userId: crypto.randomUUID(),
        grants: [],
      }),
    );

    const deadline = Date.now() + WAIT_MS;
    for (;;) {
      const left = await database.db
        .selectFrom('account_deletion')
        .select('id')
        .where('id', '=', deletionId)
        .executeTakeFirst();
      if (!left) break;
      if (Date.now() > deadline) throw new Error('the account deletion did not finish');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  });

  it('checks eBay connections with the vault and the fake eBay, and never logs a token', async () => {
    const ebay = await FakeEbay.start();
    try {
      const key = randomBytes(32);
      const vault = new LocalTokenVault(key);
      const config = loadEbayConfig({ EBAY_ENV: 'fake', EBAY_FAKE_URL: ebay.url });
      const oauth = config === undefined ? undefined : EbayConnectClient.fromConfig(config);
      if (oauth === undefined) throw new Error('no eBay connect client');
      const now = new Date();
      const code = new URL(ebay.consent(oauth.authorizationUrl('worker-test'))).searchParams.get(
        'code',
      );
      const exchanged = await oauth.exchangeCode(code ?? '', {
        signal: AbortSignal.timeout(5_000),
        now,
      });
      if (exchanged.type !== 'granted') throw new Error('no grant');
      // The access token expires within the refresh margin, so the check refreshes it first.
      const connection = await database.db
        .insertInto('marketplace_connection')
        .values({
          account_id: accountId,
          marketplace: 'ebay',
          mode: 'api',
          external_user_id: ebay.signedInSeller.userId,
          display_name: 'old_name',
          access_expires_at: new Date(now.getTime() + 60_000),
          refresh_expires_at: exchanged.grant.refreshExpiresAt,
          granted_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await database.db
        .updateTable('marketplace_connection')
        .set({
          token_ciphertext: await vault.seal(exchanged.grant.tokens, {
            marketplace: 'ebay',
            connectionId: connection.id,
          }),
        })
        .where('id', '=', connection.id)
        .execute();

      const worker = await startWorker({
        EBAY_ENV: 'fake',
        EBAY_FAKE_URL: ebay.url,
        TOKEN_ENCRYPTION_KEY: key.toString('base64'),
      });
      expect(worker.logs).toContainEqual(
        expect.objectContaining({ msg: 'worker ready', ebay: 'fake', tokenVault: 'local' }),
      );
      await sql`select ${sql.id(JOB_QUEUE_SCHEMA)}.add_job(${CONNECTION_HEALTH_TASK})`.execute(
        database.db,
      );
      await worker.waitForLog(
        (line) => line['msg'] === 'connection health checks finished',
        WAIT_MS,
      );

      expect(ebay.tokenGrants('refresh_token')).toBe(1);
      expect(ebay.requests.filter((request) => request.action === 'identity')).toHaveLength(1);
      const checked = await database.db
        .selectFrom('marketplace_connection')
        .selectAll()
        .where('id', '=', connection.id)
        .executeTakeFirstOrThrow();
      expect(checked).toMatchObject({ status: 'connected', display_name: 'listora_dev_seller' });
      expect(checked.last_ok_at?.getTime()).toBeGreaterThan(now.getTime());
      const logs = JSON.stringify(worker.logs) + worker.stderr;
      for (const secret of ebay.issuedSecrets()) expect(logs).not.toContain(secret);
      await database.db
        .deleteFrom('marketplace_connection')
        .where('id', '=', connection.id)
        .execute();
    } finally {
      await ebay.close();
    }
  });

  it('exits at once when it loses its liveness session', async () => {
    const worker = await startWorker();
    await sql`
      select pg_terminate_backend(pid) from pg_stat_activity
      where application_name like ${`${LIVENESS_APPLICATION_PREFIX}pool-%`}
        and datname = current_database()
    `.execute(database.db);

    expect(await worker.waitForExit(10_000)).toBe(1);
    expect(worker.logs).toContainEqual(
      expect.objectContaining({ msg: 'worker cannot continue safely; exiting' }),
    );
  });

  it('schedules the hourly AI spend check and logs its alerts', async () => {
    const worker = await startWorker({ AI_DAILY_BUDGET_USD: '1.00' });
    await vi.waitFor(
      async () => {
        const crontabs = await sql<{ identifier: string }>`
          select identifier from graphile_worker._private_known_crontabs
        `.execute(database.db);
        expect(crontabs.rows.map((row) => row.identifier)).toContain(AI_SPEND_CHECK_TASK);
      },
      { timeout: 10_000, interval: 50 },
    );

    await sql`
      insert into ai_usage_daily (account_id, usage_date, calls, cost_micros)
      values (${accountId}, (now() at time zone 'UTC')::date, 3, 1200000)
      on conflict (account_id, usage_date) do update set cost_micros = excluded.cost_micros
    `.execute(database.db);
    await sql`select graphile_worker.add_job(${AI_SPEND_CHECK_TASK})`.execute(database.db);

    const summary = await worker.waitForLog((line) => line['event'] === 'ai_spend_check', WAIT_MS);
    expect(summary).toMatchObject({ service: 'worker', accountsOverDailyBudget: 1 });
    expect(worker.logs).toContainEqual(
      expect.objectContaining({
        event: 'ai_spend_alert',
        alert: 'account_daily_budget',
        severity: 'over',
        accountId,
        spentMicros: 1_200_000,
        limitMicros: 1_000_000,
      }),
    );
  });

  it('refuses to start with invalid configuration, without echoing values', async () => {
    const worker = startNodeProcess(entry, {
      PATH: process.env['PATH'],
      DATABASE_URL: 'mysql://listora:hunter2-secret@127.0.0.1/listora',
      LOG_LEVEL: 'invalid-level-value',
    });
    workers.push(worker);

    expect(await worker.waitForExit()).toBe(1);
    expect(worker.stderr).toContain('DATABASE_URL must be a postgres:// URL');
    expect(worker.stderr).toContain('LOG_LEVEL must be one of');
    expect(worker.stderr).not.toContain('hunter2-secret');
    expect(worker.stderr).not.toContain('invalid-level-value');
    expect(worker.logs).toEqual([]);
  });

  it('exits non-zero when the database is unreachable', async () => {
    const worker = startNodeProcess(entry, {
      PATH: process.env['PATH'],
      DATABASE_URL: 'postgres://listora@127.0.0.1:1/listora_test',
    });
    workers.push(worker);

    expect(await worker.waitForExit(WAIT_MS)).toBe(1);
    expect(worker.logs).toContainEqual(expect.objectContaining({ msg: 'worker failed to start' }));
  });
});

/** A valid analysis answer for a tag photo; the tests override what they look at. */
function analysisAnswer(overrides: Partial<ItemAnalysisOutput> = {}): ItemAnalysisOutput {
  return {
    attributes: {
      brand: { value: "Levi's", confidence: 0.95, source: 'tag_text' },
      productName: { value: '501 Original', confidence: 0.8, source: 'tag_text' },
      styleNumber: null,
      rnNumber: null,
      upc: null,
      department: { value: 'men', confidence: 0.9, source: 'photo' },
      category: { value: 'clothing/bottoms', confidence: 0.95, source: 'photo' },
      subcategory: { value: 'jeans', confidence: 0.9, source: 'photo' },
      sizeLabel: { value: 'M', confidence: 0.9, source: 'tag_text' },
      sizeSystem: { value: 'letter', confidence: 0.9, source: 'tag_text' },
      colors: { values: ['blue'], confidence: 0.9, source: 'photo' },
      pattern: { value: 'solid', confidence: 0.85, source: 'photo' },
      materials: { values: ['cotton'], confidence: 0.85, source: 'tag_text' },
      condition: { value: 'pre_owned_good', confidence: 0.8, source: 'photo' },
      conditionNotes: null,
      flaws: null,
      keywords: { values: ['denim'], confidence: 0.7, source: 'photo' },
    },
    title: { value: "Levi's 501 Original Jeans, Men's M", confidence: 0.85 },
    description: { value: "Men's Levi's 501 jeans in blue.", confidence: 0.8 },
    variants: {
      ebay: { title: "Levi's 501 Original Jeans Mens M Blue Denim", description: 'Blue jeans.' },
      depop: {
        title: "Levi's 501s",
        // It reads alive, so no rewrite is asked for: one call per analysis.
        description: 'Classic blue 501s. Wear them with a white tee.',
        hashtags: ['levis', 'denim'],
      },
      poshmark: { title: "Levi's 501 Original Jeans", description: 'A wardrobe staple.' },
      mercari: { title: "Levi's 501 Jeans Men's M", description: 'Blue jeans.' },
    },
    priceEstimate: { lowCents: 2_000, midCents: 2_800, highCents: 3_500, confidence: 0.6 },
    looksVintage: false,
    looksDesigner: false,
    needsEscalation: false,
    escalationReason: null,
    ...overrides,
  };
}
