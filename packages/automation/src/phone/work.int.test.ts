/**
 * Phone runs end to end (docs/features/phone-execution.md), on real Postgres and the fake Depop
 * site: the operation engine hands a Depop step to the phone, the phone claims it, runs each
 * script call in its runtime (headless Chromium standing in for the app's web view), and
 * answers, and the server records the result exactly as for the browser runner: a publish and
 * a delist are confirmed by read-back, a check the seller can't complete now retries, a run
 * the phone abandons is recovered, work that waits too long fails with a Retry, and a
 * connection moved to the cloud takes its waiting work with it. Linking checks the session on
 * the phone, and a sale check there finds no sales, or fails visibly on sales Depop's page
 * doesn't say the listing of.
 */
import { randomBytes } from 'node:crypto';

import { sql } from 'kysely';
import type { Browser, BrowserContext } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LocalTokenVault, SessionVault } from '@listora/connections';
import { createInventoryItem, type Db } from '@listora/db';
import { createLogger } from '@listora/shared';
import {
  createMigratedDatabase,
  insertAccount,
  insertMember,
  type MigratedDatabase,
} from '@listora/db/testing';
import {
  createMarketplaceAdapters,
  useMarketplaceFeatures,
  type AdapterLookup,
} from '@listora/marketplaces';
import { sampleListingContent } from '@listora/marketplaces/testing';
import {
  enqueueOperation,
  OPEN_APP_GAP_MS,
  runOperationStep,
  type OperationRow,
  type StepDependencies,
} from '@listora/operations';

import { NoBrowserSessions } from '../adapter/sessions.ts';
import { createAutomationAdapters } from '../adapters.ts';
import { FakeDepopSite } from '../depop/fake/fake-depop-site.ts';
import { setExecutionLocation } from '../execution.ts';
import { linkAutomationSession } from '../link.ts';
import { loadChromium } from '../runner/playwright.ts';
import { LISTING_IMPORT_APPLY_TASK, queueImportPage } from '../imports/schedule.ts';
import { queueLabelReads } from '../label-reads/queue.ts';
import { requestOfferAnswer } from '../offers/answer.ts';
import { queueOfferCheck, requestOfferChecks } from '../offers/schedule.ts';
import {
  recordSaleOrder,
  SALE_ORDER_TASK,
  type SaleOrderJobPayload,
} from '../sale-checks/orders.ts';
import { enqueueSaleCheck, requestSaleHistoryRead } from '../sale-checks/schedule.ts';
import { loadAutomationSettings, type AutomationSettings } from '../settings.ts';
import { QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { phoneWorkAdapters } from './adapters.ts';
import type { HandOffAnswer } from './host.ts';
import { PHONE_RUNTIME_VERSION, runPhoneCall, type PhoneCallInput } from './runtime.ts';
import { PlaywrightPhoneHost } from './test-host.ts';

/** A read-only shop's pace in these tests: slower than `QUICK_PACING`, still quick to run. */
const GENTLE_PACING = { ...QUICK_PACING, actionDelayMs: [5, 8] } as const;
const DAY = 86_400_000;
import {
  answerPhoneCall,
  claimPhoneRun,
  nextPhoneClaimSeconds,
  PHONE_IDLE_CLAIM_SECONDS,
  PHONE_UNUSED_CLAIM_SECONDS,
  type PhoneWorkDependencies,
  waitForPhoneWork,
} from './work.ts';
import { listenForPhoneWork } from './signals.ts';

const FAST_POLICY = { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 };

/**
 * The output as the app sends it: its web view hands back what the runtime returned as is, and
 * a date in it (a sale's sold time) is not JSON, so the app had nothing it could send.
 */
function asTheAppSendsIt(output: unknown): unknown {
  return containsDate(output) ? { type: 'not_run', message: 'invalidAnswer' } : output;
}

function containsDate(value: unknown): boolean {
  if (value instanceof Date) return true;
  if (Array.isArray(value)) return value.some(containsDate);
  if (value !== null && typeof value === 'object') return Object.values(value).some(containsDate);
  return false;
}

describe('phone runs (real Postgres, the phone runtime in headless Chromium)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let site: FakeDepopSite;
  let browser: Browser;
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let worker: StepDependencies;
  let accountId: string;
  let deviceId: string;
  let connectionId: string;
  /** The seller's Depop username. */
  let seller: string;
  /** The phone's own web data: its signed-in Depop session. */
  let webData: BrowserContext;
  const vault = new SessionVault({
    vault: new LocalTokenVault(randomBytes(32)),
    logger: silentLogger,
  });

  beforeAll(async () => {
    database = await createMigratedDatabase('phone_work', { jobQueue: true, max: 8 });
    db = database.db;
    site = await FakeDepopSite.start();
    browser = await (await loadChromium()).launch({ headless: true });
    const loaded = loadAutomationSettings({ FAKE_DEPOP_SITE_URL: site.url });
    settings = {
      ...loaded,
      profiles: {
        ...loaded.profiles,
        depop: { ...loaded.profiles.depop, pacing: QUICK_PACING, readOnlyPacing: GENTLE_PACING },
      },
    };
    const marketplaces = { fakeMarketplaceUrl: undefined, ebay: undefined, depop: undefined };
    const workerAdapters: AdapterLookup = createMarketplaceAdapters({
      ...marketplaces,
      automation: createAutomationAdapters({
        settings,
        sessions: NoBrowserSessions,
        photos: stubPhotos,
        logger: silentLogger,
      }),
    }).lookup;
    worker = {
      db,
      adapters: workerAdapters,
      logger: silentLogger,
      policy: FAST_POLICY,
      callTimeoutMs: 30_000,
      blockedRecheckMs: 60_000,
    };
    phone = {
      db,
      adapters: phoneWorkAdapters(settings, marketplaces, silentLogger),
      profiles: settings.profiles,
      vault,
      policy: FAST_POLICY,
      saleChecks: settings.saleChecks,
      logger: silentLogger,
      stepTimeoutMs: 4_000,
      callTimeoutMs: 60_000,
      blockedRecheckMs: 60_000,
    };
  });

  // Closing Chromium and the scratch database can take a while on a busy machine.
  afterAll(async () => {
    await browser.close();
    await site.close();
    await database.close();
  }, 60_000);

  beforeEach(async () => {
    site.clearFaults();
    accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `phone-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    ({ id: deviceId } = await db
      .insertInto('app_device')
      .values({
        account_id: accountId,
        installation_id: crypto.randomUUID(),
        user_id: userId,
        name: "Sam's iPhone",
        platform: 'ios',
        runtime_version: PHONE_RUNTIME_VERSION,
      })
      .returning('id')
      .executeTakeFirstOrThrow());
    seller = `seller_${accountId.replaceAll('-', '').slice(-12)}`;
    const cookie = site.issueSession(seller);
    // The seller already has a listing for sale.
    site.seed({ seller, description: 'Wool scarf.', priceCents: 1500 });
    ({ connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles.depop },
      { accountId, marketplace: 'depop', cookies: [cookie], deviceId },
    ));
    webData = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: { cookies: [{ ...cookie }], origins: [] },
    });
  });

  /** The phone's loop: claim work, run each call, answer, until nothing waits. */
  async function runPhone(
    answers: HandOffAnswer[] = [],
    deps: PhoneWorkDependencies = phone,
  ): Promise<number> {
    let runs = 0;
    for (;;) {
      let run = await claimPhoneRun(deps, db, {
        accountId,
        deviceId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
      });
      if (run === null) return runs;
      runs += 1;
      while (run.call !== null) {
        const host = new PlaywrightPhoneHost(await webData.newPage());
        host.answers = [...answers];
        host.defaultAnswer = 'unavailable';
        // The phone would wait out a call's pause first (`startDelayMs`); the tests don't.
        const input = {
          ...(JSON.parse(JSON.stringify(run.call.input)) as PhoneCallInput),
          startDelayMs: 0,
        };
        const output = await runPhoneCall(input, host, { pacing: { random: () => 0 } });
        await host.page.close();
        run = await answerPhoneCall(deps, {
          accountId,
          deviceId,
          runId: run.id,
          index: run.call.index,
          answer: asTheAppSendsIt(output),
        });
      }
    }
  }

  /**
   * Runs the phone, whose read-back confirms the change there at once: Depop's reads carry its
   * own last change time (depop/pages/api.ts).
   */
  async function runPhoneAndConfirm(
    op: { id: string },
    answers: HandOffAnswer[] = [],
  ): Promise<void> {
    await runPhone(answers);
    expect(await operation(op.id)).toMatchObject({ status: 'succeeded' });
  }

  async function newListing(): Promise<string> {
    const item = await createInventoryItem(db, accountId, { title: 'Trucker jacket' });
    const listing = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: item.id,
        marketplace: 'depop',
        connection_id: connectionId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return listing.id;
  }

  async function enqueue(listingId: string, kind: 'create' | 'end'): Promise<OperationRow> {
    const content = sampleListingContent();
    const base = {
      accountId,
      listingId,
      idempotencyKey: crypto.randomUUID(),
      origin: 'user' as const,
      delistRunId: null,
    };
    const { operation } = await enqueueOperation(
      db,
      kind === 'create'
        ? { ...base, kind, content }
        : {
            ...base,
            kind,
            desired: { status: 'ended' },
            cause: { type: 'seller_tap', userId: await insertMember(db, accountId) },
          },
    );
    return operation;
  }

  const operation = (id: string) =>
    db
      .selectFrom('marketplace_operation')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  const step = (op: { id: string }) =>
    runOperationStep(worker, { accountId, operationId: op.id }, AbortSignal.timeout(30_000));
  const work = () =>
    db.selectFrom('phone_work').selectAll().where('account_id', '=', accountId).execute();
  /** The worker's jobs that record the sales the checks handed over, run as the worker runs them. */
  const recordSaleOrders = async () => {
    const { rows } = await sql<{ payload: SaleOrderJobPayload }>`
      select payload from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = ${SALE_ORDER_TASK})
    `.execute(db);
    for (const { payload } of rows) {
      if (payload.accountId !== accountId) continue;
      await recordSaleOrder({ db, adapters: worker.adapters, logger: silentLogger }, payload);
    }
  };
  const jobOf = async (op: { id: string }) => {
    const { rows } = await sql<{ task_identifier: string; run_at: Date }>`
      select task_identifier, run_at from graphile_worker.jobs where key = ${`operation:${op.id}`}
    `.execute(db);
    return rows[0];
  };

  it('checks a session linked on the phone there, and runs Depop on that phone', async () => {
    expect(await work()).toEqual([
      expect.objectContaining({ purpose: 'session_check', connection_id: connectionId }),
      expect.objectContaining({ purpose: 'sale_check', connection_id: connectionId }),
    ]);
    const connection = await db
      .selectFrom('marketplace_connection')
      .select(['runs_on', 'phone_device_id'])
      .where('id', '=', connectionId)
      .executeTakeFirstOrThrow();
    expect(connection).toEqual({ runs_on: 'phone', phone_device_id: deviceId });
    expect(await runPhone()).toBe(2);
    const check = await db
      .selectFrom('session_check')
      .select('status')
      .where('connection_id', '=', connectionId)
      .executeTakeFirstOrThrow();
    expect(check.status).toBe('passed');
    // Every session was the phone's, counted with the runner's for the rate limits.
    const runs = await db
      .selectFrom('automation_run')
      .select(['host', 'purpose', 'outcome'])
      .where('account_id', '=', accountId)
      .orderBy('started_at')
      .execute();
    expect(runs).toEqual([
      { host: 'phone', purpose: 'health', outcome: 'succeeded' },
      { host: 'phone', purpose: 'sale_check', outcome: 'succeeded' },
    ]);
    expect(await work()).toEqual([]);
  });

  it('tries a check again once it is due, and tells the phone when to ask for it', async () => {
    // The phone's first attempt finds a page Listora no longer understands. The check waits 30
    // seconds for its next attempt, which the phone must claim by itself while the app is
    // open: a phone with nothing to run is told when to ask again, never left to a push.
    site.inject({ action: 'health', fault: { type: 'redesigned' } });
    expect(await runPhone()).toBe(2);
    const check = () =>
      db
        .selectFrom('session_check')
        .select(['status', 'attempts', 'failure_code', 'failure_message'])
        .where('connection_id', '=', connectionId)
        .executeTakeFirstOrThrow();
    expect(await check()).toEqual({
      status: 'pending',
      attempts: 1,
      failure_code: null,
      failure_message: null,
    });
    const device = { accountId, deviceId };
    expect(await nextPhoneClaimSeconds(db, device)).toBe(PHONE_IDLE_CLAIM_SECONDS);
    const due = (interval: string) =>
      db
        .updateTable('phone_work')
        .set({ due_at: sql<Date>`now() + ${interval}::interval` })
        .where('account_id', '=', accountId)
        .where('purpose', '=', 'session_check')
        .execute();
    await due('3 seconds');
    expect(await nextPhoneClaimSeconds(db, device)).toBeLessThanOrEqual(3);
    await due('0 seconds');
    expect(await nextPhoneClaimSeconds(db, device)).toBe(1);
    expect(await runPhone()).toBe(1);
    expect(await check()).toEqual({
      status: 'passed',
      attempts: 2,
      failure_code: null,
      failure_message: null,
    });
    // A device that runs no marketplace asks only rarely.
    await setExecutionLocation(db, { accountId, connectionId }, 'cloud');
    expect(await nextPhoneClaimSeconds(db, device)).toBe(PHONE_UNUSED_CLAIM_SECONDS);
  });

  it("logs what a page the phone's script no longer understands has instead, structure only", async () => {
    const lines: Record<string, unknown>[] = [];
    const quiet = phone;
    phone = {
      ...quiet,
      logger: createLogger({
        service: 'phone-test',
        level: 'warn',
        destination: {
          write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>),
        },
      }),
    };
    try {
      site.inject({ action: 'health', fault: { type: 'redesigned' } });
      await runPhone();
    } finally {
      phone = quiet;
    }
    const stopped = lines.find(
      (line) => line['msg'] === 'automation script stopped' && line['code'] === 'element_missing',
    );
    expect(stopped).toMatchObject({
      host: 'phone',
      marketplace: 'depop',
      evidence: { path: expect.any(String) as string, testIds: expect.any(Array) as string[] },
    });
    expect(JSON.stringify(lines)).not.toContain(seller);
    // Only the log line has it: the run's transcript keeps the answer without it.
    const kept = await db
      .selectFrom('phone_work')
      .select('transcript')
      .where('account_id', '=', accountId)
      .execute();
    expect(JSON.stringify(kept)).not.toContain('evidence');
  });

  it('publishes and delists on the phone, each confirmed by a read-back there', async () => {
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    // Handed to the phone: it waits there, and the engine looks again later.
    expect(await operation(create.id)).toMatchObject({ status: 'queued' });
    expect(await work()).toEqual([
      expect.objectContaining({ purpose: 'operation', operation_id: create.id, claimed_at: null }),
    ]);
    expect(await jobOf(create)).toMatchObject({ task_identifier: 'marketplace_operation' });
    await runPhoneAndConfirm(create);
    expect(await operation(create.id)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
    });
    const listing = await db
      .selectFrom('marketplace_listing')
      .select(['status', 'external_listing_id'])
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    expect(listing.status).toBe('active');
    expect(site.product(listing.external_listing_id ?? '')?.status).toBe('ONSALE');

    const end = await enqueue(listingId, 'end');
    await step(end);
    await runPhoneAndConfirm(end);
    expect(await operation(end.id)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
    });
    expect(site.product(listing.external_listing_id ?? '')?.status).toBe('DELETED');
    expect(await work()).toEqual([]);
  });

  it('keeps what the script saw with the run of a post Depop kept changing: the failed post has a Retry, and the record says what the form showed', async () => {
    // 2026-12-18: five posts on a seller's device ended so, and the record held neither the
    // category Listora picked nor what Depop's Category box showed instead.
    await runPhone();
    const listingId = await newListing();
    site.inject({ action: 'form', fault: { type: 'photo_fill', again: 5 } });
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhone();

    expect(await operation(create.id)).toMatchObject({
      status: 'failed',
      error_code: 'form_not_kept',
    });
    const run = await db
      .selectFrom('automation_run')
      .select(['outcome', 'failed_step', 'steps'])
      .where('operation_id', '=', create.id)
      .where('script', '=', 'create')
      .executeTakeFirstOrThrow();
    // The script ran to its end and gave its answer: no stopped step, and its last step holds
    // what it saw, Depop's own labels only.
    expect(run).toMatchObject({ outcome: 'succeeded', failed_step: null });
    const steps = run.steps as { name: string; seen?: { category: string[]; looks: unknown[] } }[];
    expect(steps.map((entry) => entry.name)).toEqual(['get the photos', 'fill in the listing']);
    expect(steps[0]).not.toHaveProperty('seen');
    expect(steps[1]?.seen?.category).toHaveLength(3);
    expect(steps[1]?.seen?.looks).toHaveLength(3);
    expect(steps[1]?.seen?.looks[0]).toMatchObject({
      fill: 1,
      changed: ['category'],
      box: 'Women > T-shirts',
      set: true,
      menu: 'No option',
      itemInfoAdded: true,
    });
    // None of the listing's own words is kept with it.
    expect(JSON.stringify(run.steps)).not.toContain('Trucker');
    // Nothing reached Depop, and nothing of the notes reached the operation.
    expect(site.drafts()).toBe(0);
    expect(JSON.stringify(await operation(create.id))).not.toContain('T-shirts');
  });

  it('never hands the phone a write for a read-only shop, even mid-run, and still runs its reads', async () => {
    await runPhone();
    const readOnly = () =>
      db
        .updateTable('marketplace_connection')
        .set({ read_only: true })
        .where('id', '=', connectionId)
        .execute();
    const created = () => site.products().filter((product) => product.seller === seller);
    const before = created().length;

    // A publish queued for the phone before the shop became read only fails at its claim.
    const queued = await enqueue(await newListing(), 'create');
    await step(queued);
    await readOnly();
    expect(await runPhone()).toBe(0);
    expect(await operation(queued.id)).toMatchObject({
      status: 'failed',
      error_code: 'connection_read_only',
    });
    expect(await work()).toEqual([]);
    expect(created()).toHaveLength(before);

    // A publish whose run starts with a read (an earlier attempt's 5xx may have posted it) and
    // whose shop becomes read only meanwhile: the server answers the write itself.
    await db
      .updateTable('marketplace_connection')
      .set({ read_only: false })
      .where('id', '=', connectionId)
      .execute();
    const create = await enqueue(await newListing(), 'create');
    site.inject({ action: 'create', fault: { type: 'server_error' } });
    await step(create);
    await runPhone();
    expect(await operation(create.id)).toMatchObject({ status: 'retrying' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await step(create);
    const device = { accountId, deviceId, runtimeVersion: PHONE_RUNTIME_VERSION };
    const run = await claimPhoneRun(phone, db, device);
    const call = run?.call;
    if (run === null || call === null || call === undefined) throw new Error('no call');
    const input = JSON.parse(JSON.stringify(call.input)) as PhoneCallInput;
    expect(input.call.script).toBe('read');
    // A shop that can write is paced at its marketplace's quick pace.
    expect(input.pacing).toEqual(QUICK_PACING);
    await readOnly();
    const host = new PlaywrightPhoneHost(await webData.newPage());
    const output = await runPhoneCall(input, host, { pacing: { random: () => 0 } });
    await host.page.close();
    const next = await answerPhoneCall(phone, {
      accountId,
      deviceId,
      runId: run.id,
      index: call.index,
      answer: asTheAppSendsIt(output),
    });
    expect(next.call).toBeNull();
    expect(await operation(create.id)).toMatchObject({
      status: 'failed',
      error_code: 'connection_read_only',
    });
    expect(created()).toHaveLength(before);
    const runs = await db
      .selectFrom('automation_run')
      .select('script')
      .where('operation_id', '=', create.id)
      .orderBy('started_at')
      .execute();
    // The failed first send and the read; never a second send.
    expect(runs.map((row) => row.script)).toEqual(['create', 'read listing']);

    // Reads keep running, and the phone is told the shop is read only with each call.
    await requestSaleHistoryRead(db, { accountId, marketplace: 'depop' });
    const read = await claimPhoneRun(phone, db, device);
    // ...at the gentler read-only pace, not the quicker pace of a shop that can write.
    expect(read?.call?.input).toMatchObject({
      readOnly: true,
      call: { script: 'orders' },
      pacing: GENTLE_PACING,
    });
  });

  it('wakes the waiting app the moment the engine hands it a delist, and looks every few seconds without signals', async () => {
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhoneAndConfirm(create);
    const device = { accountId, deviceId };
    let started: number;

    const listening = listenForPhoneWork({
      connectionString: database.scratch.url,
      logger: silentLogger,
    });
    try {
      const deadline = Date.now() + 5_000;
      while (!listening.signals.listening && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const deps = { signals: listening.signals };
      // Nothing for the phone: the wait runs out.
      expect(await waitForPhoneWork(deps, db, device, { maxMs: 300 })).toBe(false);

      started = Date.now();
      const waiting = waitForPhoneWork(deps, db, device, { maxMs: 15_000 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const end = await enqueue(listingId, 'end');
      await step(end);
      expect(await waiting).toBe(true);
      expect(Date.now() - started).toBeLessThan(2_000);

      // A claim renewing its lease wakes nobody; the claim's end does.
      const run = await claimPhoneRun(phone, db, {
        accountId,
        deviceId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
      });
      expect(run).toMatchObject({ operationId: end.id });
      const subscription = listening.signals.subscribe(accountId);
      await db
        .updateTable('phone_work')
        .set({ lease_expires_at: sql<Date>`now() + interval '10 minutes'` })
        .where('account_id', '=', accountId)
        .execute();
      expect(await subscription.wait(300)).toBe('timeout');
      subscription.cancel();
      started = Date.now();
      const released = waitForPhoneWork(deps, db, device, { maxMs: 15_000 });
      await new Promise((resolve) => setTimeout(resolve, 200));
      // The app stopped (it names no runs): the claim ends, and the work is claimable again.
      await claimPhoneRun(phone, db, {
        accountId,
        deviceId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
        running: [crypto.randomUUID()],
      });
      expect(await released).toBe(true);
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      await listening.close();
    }

    // Without signals the wait still looks every PHONE_IDLE_CLAIM_SECONDS: due work ends it.
    started = Date.now();
    expect(await waitForPhoneWork({}, db, device, { maxMs: 15_000 })).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('stops at a check nobody can complete now, keeps the session, and retries', async () => {
    await runPhone();
    const create = await enqueue(await newListing(), 'create');
    await step(create);
    site.inject({ action: 'form', fault: { type: 'captcha' } });
    await runPhone(['unavailable']);
    expect(await operation(create.id)).toMatchObject({
      status: 'retrying',
      error_code: 'stopped_for_check',
      error_message: expect.stringContaining('finish the check it shows') as unknown,
    });
    const connection = await db
      .selectFrom('marketplace_connection')
      .select('status')
      .where('id', '=', connectionId)
      .executeTakeFirstOrThrow();
    expect(connection.status).toBe('connected');
    // Once the seller completes it, the next run of the step lists it.
    await step(create);
    await runPhoneAndConfirm(create, ['completed']);
    expect(await operation(create.id)).toMatchObject({ status: 'succeeded' });
  });

  it('recovers a step the phone stopped in the middle of, by a read-back', async () => {
    await runPhone();
    const create = await enqueue(await newListing(), 'create');
    await step(create);
    const run = await claimPhoneRun(phone, db, {
      accountId,
      deviceId,
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    expect(run?.call).not.toBeNull();
    expect(await operation(create.id)).toMatchObject({ status: 'running' });
    // While the lease holds, the engine leaves the phone's run alone.
    await step(create);
    expect(await operation(create.id)).toMatchObject({ status: 'running' });
    await db
      .updateTable('phone_work')
      .set({ lease_expires_at: sql<Date>`now() - interval '1 second'` })
      .where('account_id', '=', accountId)
      .execute();
    await step(create);
    expect(await operation(create.id)).toMatchObject({
      status: 'verifying',
      error_code: 'interrupted',
    });
    // The read-back goes to the phone too, which finds nothing listed: it is sent again.
    await step(create);
    await runPhone();
    await step(create);
    await runPhoneAndConfirm(create);
    expect(await operation(create.id)).toMatchObject({ status: 'succeeded' });
  });

  it('gives up a run the phone stopped in the middle of once it asks for work again', async () => {
    await runPhone();
    const create = await enqueue(await newListing(), 'create');
    await step(create);
    const stopped = await claimPhoneRun(phone, db, {
      accountId,
      deviceId,
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    expect(stopped?.call).not.toBeNull();
    // The app was closed in the middle; opened again, it asks for work long before the lease
    // runs out. Its unanswered call is canceled and the step is recovered by a read-back.
    expect(
      await claimPhoneRun(phone, db, {
        accountId,
        deviceId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
      }),
    ).toBeNull();
    const [run] = await db
      .selectFrom('automation_run')
      .select(['outcome', 'error_code'])
      .where('account_id', '=', accountId)
      .where('host', '=', 'phone')
      .where('purpose', '=', 'operation')
      .execute();
    expect(run).toEqual({ outcome: 'canceled', error_code: 'phone_stopped' });
    expect(await operation(create.id)).toMatchObject({
      status: 'verifying',
      error_code: 'interrupted',
    });
    await step(create);
    await runPhone();
    await step(create);
    await runPhoneAndConfirm(create);
    expect(await operation(create.id)).toMatchObject({ status: 'succeeded' });
  });

  it('finishes a sale check the phone could not run as failed, and never claims it again at once', async () => {
    await runPhone();
    expect(await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(
      true,
    );
    const device = { accountId, deviceId, runtimeVersion: PHONE_RUNTIME_VERSION };
    const run = await claimPhoneRun(phone, db, device);
    expect(run?.purpose).toBe('sale_check');
    // The app's web views failed before the script ran: it says so instead of dropping the run.
    const next = await answerPhoneCall(phone, {
      accountId,
      deviceId,
      runId: run?.id ?? '',
      index: run?.call?.index ?? 0,
      answer: { type: 'not_run', message: 'WebKit stopped the page' },
    });
    expect(next.call).toBeNull();
    const check = await db
      .selectFrom('sale_check_run')
      .select(['outcome', 'error_code', 'error_message'])
      .where('account_id', '=', accountId)
      .where('connection_id', '=', connectionId)
      .orderBy('started_at', 'desc')
      .executeTakeFirstOrThrow();
    expect(check).toMatchObject({
      outcome: 'failed',
      error_code: 'browser_unavailable',
      error_message: expect.stringContaining('Listora had a problem of its own') as unknown,
    });
    // Tried again later on its backoff, not handed straight back to the phone.
    expect(await claimPhoneRun(phone, db, device)).toBeNull();
  });

  it('fails work the phone has not run for a day, with a Retry', async () => {
    await runPhone();
    const create = await enqueue(await newListing(), 'create');
    await step(create);
    await db
      .updateTable('phone_work')
      .set({ waiting_since: sql<Date>`now() - interval '25 hours'` })
      .where('account_id', '=', accountId)
      .execute();
    await step(create);
    expect(await operation(create.id)).toMatchObject({
      status: 'failed',
      error_code: 'phone_unavailable',
      error_message: expect.stringContaining(
        'Keep Listora open where you linked Depop, then tap Retry',
      ) as unknown,
    });
    expect(await work()).toEqual([]);
  });

  it('moves waiting work to the cloud runner with its connection', async () => {
    await runPhone();
    const create = await enqueue(await newListing(), 'create');
    await step(create);
    expect(await setExecutionLocation(db, { accountId, connectionId }, 'cloud')).toBe(true);
    expect(await work()).toEqual([]);
    await step(create);
    expect(await jobOf(create)).toMatchObject({
      task_identifier: 'marketplace_operation_automation',
    });
    expect(
      await claimPhoneRun(phone, db, {
        accountId,
        deviceId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
      }),
    ).toBeNull();
  });

  it('reads a Depop sale on the phone from its receipt, and hands it to the sale intake', async () => {
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhoneAndConfirm(create);
    const { external_listing_id: slug } = await db
      .selectFrom('marketplace_listing')
      .select('external_listing_id')
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    site.sell(slug ?? '');
    expect(await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(
      true,
    );
    await runPhone();
    // Depop's receipt names the purchase and the product it sold, which its sold listings name
    // by slug: the order of Listora's listing, handed over once.
    const schedule = await db
      .selectFrom('sale_check_schedule')
      .select(['last_outcome', 'next_reason'])
      .where('account_id', '=', accountId)
      .where('connection_id', '=', connectionId)
      .executeTakeFirstOrThrow();
    expect(schedule).toEqual({ last_outcome: 'succeeded', next_reason: 'scheduled' });
    const events = await db
      .selectFrom('inbound_event')
      .select(['source', 'provider_event_id', 'payload'])
      .where('account_id', '=', accountId)
      .execute();
    expect(events).toEqual([
      {
        source: 'poll',
        provider_event_id: `order:${String(site.purchaseIdOf(slug ?? ''))}`,
        payload: expect.objectContaining({
          shipped: false,
          items: [expect.objectContaining({ externalListingId: slug }) as unknown],
        }) as unknown,
      },
    ]);
  });

  it("reads the sold history on the phone read-only, and records each check with the phone's step times", async () => {
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhoneAndConfirm(create);
    const { external_listing_id: slug } = await db
      .selectFrom('marketplace_listing')
      .select('external_listing_id')
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    site.sell(slug ?? '');

    expect(await requestSaleHistoryRead(db, { accountId, marketplace: 'depop' })).toMatchObject({
      connectionId,
      runsOn: 'phone',
      queued: true,
    });
    expect(await work()).toEqual([
      expect.objectContaining({ purpose: 'sale_history', connection_id: connectionId }),
    ]);
    await runPhone();
    // Read, not acted on: no order handed over, no sale.
    const events = await db
      .selectFrom('inbound_event')
      .select('id')
      .where('account_id', '=', accountId)
      .execute();
    expect(events).toEqual([]);
    const checks = await db
      .selectFrom('sale_check_run')
      .select([
        'kind',
        'host',
        'outcome',
        'orders_seen',
        'new_orders',
        'orders',
        'automation_run_id',
      ])
      .where('account_id', '=', accountId)
      .orderBy('started_at')
      .execute();
    expect(
      checks.map(({ kind, host, outcome, orders_seen, new_orders }) => ({
        kind,
        host,
        outcome,
        orders_seen,
        new_orders,
      })),
    ).toEqual([
      // The first sale check after linking saw nothing sold yet.
      { kind: 'scheduled', host: 'phone', outcome: 'succeeded', orders_seen: 0, new_orders: 0 },
      // The history read saw the sale, and handed nothing to the sale intake.
      { kind: 'history', host: 'phone', outcome: 'succeeded', orders_seen: 1, new_orders: 0 },
    ]);
    // The phone said how long each step took.
    const session = await db
      .selectFrom('automation_run')
      .select('steps')
      .where('id', '=', checks[1]?.automation_run_id ?? '')
      .executeTakeFirstOrThrow();
    expect(session.steps?.length).toBeGreaterThan(0);
    for (const recorded of session.steps ?? []) {
      expect(recorded).toEqual({
        name: expect.any(String) as unknown,
        ms: expect.any(Number) as unknown,
      });
    }
  });

  it('runs nothing for a runtime that speaks another version, or another device', async () => {
    await expect(
      claimPhoneRun(phone, db, { accountId, deviceId, runtimeVersion: PHONE_RUNTIME_VERSION + 1 }),
    ).rejects.toThrow('too old to make changes on your shops');
    expect(
      await claimPhoneRun(phone, db, {
        accountId,
        deviceId: crypto.randomUUID(),
        runtimeVersion: PHONE_RUNTIME_VERSION,
      }),
    ).toBeNull();
  });
  it('hands a phone that runs marketplaces side by side one run per marketplace, and recovers only the runs it stopped', async () => {
    await linkAutomationSession(
      db,
      { vault, profile: settings.profiles.mercari },
      {
        accountId,
        marketplace: 'mercari',
        deviceId,
        cookies: [
          {
            name: 'sid',
            value: 'mercari-session',
            domain: '.mercari.com',
            path: '/',
            expires: Math.floor(Date.now() / 1000) + 86_400,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
        ],
      },
    );
    const device = { accountId, deviceId, runtimeVersion: PHONE_RUNTIME_VERSION };
    const first = await claimPhoneRun(phone, db, device);
    if (first === null) throw new Error('the first claim found nothing');
    const second = await claimPhoneRun(phone, db, { ...device, running: [first.id] });
    if (second === null) throw new Error('the second claim found nothing');
    expect(new Set([first.marketplace, second.marketplace])).toEqual(new Set(['depop', 'mercari']));
    // Both marketplaces run: nothing more for this phone until one of them is free.
    expect(
      await claimPhoneRun(phone, db, { ...device, running: [first.id, second.id] }),
    ).toBeNull();
    const held = async () =>
      (await work())
        .filter((row) => row.lease_expires_at !== null && row.lease_expires_at > new Date())
        .map((row) => row.id)
        .sort();
    expect(await held()).toEqual([first.id, second.id].sort());
    // The app no longer runs the second (it was closed in the middle of the call): a claim
    // that doesn't name it ends it, and its marketplace is free for its work again.
    const third = await claimPhoneRun(phone, db, { ...device, running: [first.id] });
    expect(third?.marketplace).toBe(second.marketplace);
    expect(await held()).toContain(first.id);
    const stopped = await db
      .selectFrom('automation_run')
      .select(['marketplace', 'outcome'])
      .where('account_id', '=', accountId)
      .where('error_code', '=', 'phone_stopped')
      .execute();
    expect(stopped).toEqual([{ marketplace: second.marketplace, outcome: 'canceled' }]);
  });

  it("starts a run's later calls at once: only its first waits out the pause between sessions", async () => {
    // The link's checks just ran, so a new session would wait out the pause after them.
    await runPhone();
    const paced: PhoneWorkDependencies = {
      ...phone,
      profiles: {
        ...phone.profiles,
        depop: {
          ...phone.profiles.depop,
          pacing: { ...QUICK_PACING, sessionGapMs: [60_000, 60_000] },
        },
      },
    };
    const op = await enqueue(await newListing(), 'create');
    await step(op);
    let run = await claimPhoneRun(paced, db, {
      accountId,
      deviceId,
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    expect(run?.call?.input.startDelayMs).toBeGreaterThan(30_000);
    const later: number[] = [];
    while (run?.call) {
      const host = new PlaywrightPhoneHost(await webData.newPage());
      // The phone would wait the pause first; the test doesn't.
      const input = { ...run.call.input, startDelayMs: 0 };
      const output = await runPhoneCall(input, host, { pacing: { random: () => 0 } });
      await host.page.close();
      run = await answerPhoneCall(paced, {
        accountId,
        deviceId,
        runId: run.id,
        index: run.call.index,
        answer: asTheAppSendsIt(output),
      });
      if (run.call !== null) later.push(run.call.input.startDelayMs);
    }
    // The create's read-back follows it in the same visit.
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((delay) => delay === 0)).toBe(true);
  });

  it("counts a run's read-back as part of its visit, not as a run of its own", async () => {
    // A bulk listing on 2026-11-07 used two of the seller's runs per item (the create and its
    // read-back), so its last read-backs were held back and the listings failed as unconfirmed.
    await runPhone();
    const counted = await db
      .selectFrom('automation_run')
      .select((eb) => eb.fn.countAll<string>().as('runs'))
      .where('connection_id', '=', connectionId)
      .executeTakeFirstOrThrow();
    // Room for exactly one more run this hour: the create's own.
    const limited: PhoneWorkDependencies = {
      ...phone,
      profiles: {
        ...phone.profiles,
        depop: {
          ...phone.profiles.depop,
          limits: { runsPerHour: Number(counted.runs) + 1, runsPerDay: 1_000 },
        },
      },
    };
    const first = await enqueue(await newListing(), 'create');
    await step(first);
    let run = await claimPhoneRun(limited, db, {
      accountId,
      deviceId,
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    let calls = 0;
    while (run?.call) {
      calls += 1;
      const host = new PlaywrightPhoneHost(await webData.newPage());
      const input = { ...run.call.input, startDelayMs: 0 };
      const output = await runPhoneCall(input, host, { pacing: { random: () => 0 } });
      await host.page.close();
      run = await answerPhoneCall(limited, {
        accountId,
        deviceId,
        runId: run.id,
        index: run.call.index,
        answer: asTheAppSendsIt(output),
      });
    }
    // The create and its read-back, both on the phone: the read-back confirmed it.
    expect(calls).toBeGreaterThan(1);
    expect(await operation(first.id)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
    });
    const runs = await db
      .selectFrom('automation_run')
      .select(['continues_session'])
      .where('operation_id', '=', first.id)
      .orderBy('started_at')
      .execute();
    expect(runs.map((row) => row.continues_session)).toEqual([
      false,
      ...Array<boolean>(calls - 1).fill(true),
    ]);
    // The limit still holds for the next visit: the seller's share for the hour is used, so the
    // server answers its first call itself and the phone runs nothing.
    const next = await enqueue(await newListing(), 'create');
    await step(next);
    const held = await claimPhoneRun(limited, db, {
      accountId,
      deviceId,
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    expect(held).toMatchObject({ operationId: next.id, call: null });
    expect(await operation(next.id)).toMatchObject({
      status: 'retrying',
      error_code: 'automation_paced',
    });
  });

  it('runs changes waiting out a backoff at once while the app is open, but keeps pacing waits', async () => {
    await runPhone();
    const waiting = async (errorCode: string) => {
      const op = await enqueue(await newListing(), 'create');
      await db
        .updateTable('marketplace_operation')
        .set({
          status: 'retrying',
          attempts: 1,
          next_attempt_at: sql<Date>`now() + interval '10 minutes'`,
          error_code: errorCode,
          error_message: 'Depop did not answer.',
        })
        .where('id', '=', op.id)
        .execute();
      return op;
    };
    const backoff = await waiting('step_timeout');
    const paced = await waiting('rate_limited');
    const device = { accountId, deviceId };
    const claim = (appOpen: boolean) =>
      claimPhoneRun(phone, db, { ...device, runtimeVersion: PHONE_RUNTIME_VERSION, appOpen });
    // Right after its last step, a change waits a moment even while the app is open.
    expect(await nextPhoneClaimSeconds(db, { ...device, appOpen: true })).toBeLessThanOrEqual(
      Math.ceil(OPEN_APP_GAP_MS / 1000) + 1,
    );
    await new Promise((resolve) => setTimeout(resolve, OPEN_APP_GAP_MS + 200));
    // A closed app's phone waits for the retry's time; an open one looks again at once.
    expect(await nextPhoneClaimSeconds(db, device)).toBe(PHONE_IDLE_CLAIM_SECONDS);
    expect(await nextPhoneClaimSeconds(db, { ...device, appOpen: true })).toBe(1);
    expect(await claim(false)).toBeNull();
    expect((await operation(backoff.id)).next_attempt_at?.getTime()).toBeGreaterThan(Date.now());

    expect(await claim(true)).toBeNull();
    expect((await operation(backoff.id)).next_attempt_at?.getTime()).toBeLessThanOrEqual(
      Date.now(),
    );
    const moved = await db
      .selectFrom('operation_event')
      .select('detail')
      .where('operation_id', '=', backoff.id)
      .where('to_status', '=', 'retrying')
      .execute();
    expect(moved.map((row) => row.detail)).toContainEqual({
      action: 'try_now',
      reason: 'app_open',
    });
    // The marketplace asked to slow down: that wait stands.
    expect((await operation(paced.id)).next_attempt_at?.getTime()).toBeGreaterThan(
      Date.now() + 60_000,
    );
    // The engine hands the change over at once, and the open app's next claim runs it.
    expect((await jobOf(backoff))?.run_at.getTime()).toBeLessThanOrEqual(Date.now());
    await step(backoff);
    expect((await claim(true))?.operationId).toBe(backoff.id);
  });

  /** An import of the seller's Depop listings, its first page waiting for the phone. */
  async function startImport(): Promise<string> {
    const { id } = await db
      .insertInto('listing_import')
      .values({
        account_id: accountId,
        connection_id: connectionId,
        marketplace: 'depop',
        host: 'phone',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await queueImportPage(db, { accountId, importId: id, connectionId, marketplace: 'depop' });
    return id;
  }

  /** Eleven more listings beside the scarf: two pages of ten on the fake Depop. */
  function seedElevenMore(): void {
    for (const number of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      site.seed({
        seller,
        description: `Listing ${String(number)}.`,
        priceCents: 1000 + number,
        photos: [`photo-${String(number)}.jpg`],
      });
    }
  }

  /** The pause before a read's next page, as it waits in the queue: seconds from now. */
  const nextPageInSeconds = async () =>
    (
      await db
        .selectFrom('phone_work')
        .select(sql<number>`extract(epoch from due_at - now())::float8`.as('seconds'))
        .where('account_id', '=', accountId)
        .where('purpose', '=', 'listing_import')
        .executeTakeFirst()
    )?.seconds;

  /** The pause between two pages of a list read goes by. */
  async function passThePagePause(): Promise<void> {
    await db
      .updateTable('phone_work')
      .set({ due_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .where('purpose', '=', 'listing_import')
      .execute();
  }

  /** The connection's runs since the link's own, oldest first. */
  const importRuns = () =>
    db
      .selectFrom('automation_run')
      .select(['purpose', 'host', 'outcome', 'continues_session'])
      .where('account_id', '=', accountId)
      .where('purpose', '=', 'import')
      .orderBy('started_at')
      .orderBy('id')
      .execute();

  it("reads a shop's listings on the phone as one visit: the first page is its run, each later page waits a pause in the queue and is no run, read-only, with each listing's details", async () => {
    // The linked session's own check runs first.
    await runPhone();
    seedElevenMore();
    const importId = await startImport();
    const before = site.requests.length;
    // The first page, and no more for now: the second waits 5 to 20 seconds in the queue (as
    // far apart as Depop's sessions are), where the device holds nothing meanwhile.
    expect(await runPhone()).toBe(1);
    const pause = await nextPageInSeconds();
    expect(pause).toBeGreaterThan(4.5);
    expect(pause).toBeLessThanOrEqual(20);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'reading', pages_read: 1 });

    await passThePagePause();
    expect(await runPhone()).toBe(1);
    const read = await db
      .selectFrom('listing_import')
      .selectAll()
      .where('id', '=', importId)
      .executeTakeFirstOrThrow();
    // The scarf the seller had and the eleven new ones, over two pages of ten.
    expect(read).toMatchObject({
      status: 'importing',
      pages_read: 2,
      listings_read: 12,
      error_code: null,
    });
    const entries = await db
      .selectFrom('listing_import_entry')
      .select(['external_listing_id', 'listing'])
      .where('import_id', '=', importId)
      .execute();
    expect(entries).toHaveLength(12);
    const first = entries.find((entry) => entry.external_listing_id.includes('listing-1-'));
    expect(first?.listing).toMatchObject({
      status: 'active',
      description: 'Listing 1.',
      priceCents: 1001,
      details: { photoUrls: [`${site.url}/media/photo-1.jpg`], size: 'M' },
    });
    // Nothing on Depop changed, and the worker is asked to settle what was read.
    expect(site.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);
    // One visit: the first page is counted against the seller's runs, the second continues it.
    expect(await importRuns()).toEqual([
      { purpose: 'import', host: 'phone', outcome: 'succeeded', continues_session: false },
      { purpose: 'import', host: 'phone', outcome: 'succeeded', continues_session: true },
    ]);
    const { rows } = await sql<{ task_identifier: string }>`
      select task_identifier from graphile_worker.jobs where key = ${`listing-import-apply:${importId}`}
    `.execute(db);
    expect(rows.map((row) => row.task_identifier)).toEqual([LISTING_IMPORT_APPLY_TASK]);
  });

  it('reads each page as a run of its own, one after another, where the marketplace does not read a list as one visit', async () => {
    // As Mercari, eBay, and Vinted are read (`listRead: null`), and Depop was until 2026-12-16.
    const perPage: PhoneWorkDependencies = {
      ...phone,
      profiles: { ...phone.profiles, depop: { ...phone.profiles.depop, listRead: null } },
    };
    await runPhone([], perPage);
    seedElevenMore();
    const importId = await startImport();
    expect(await runPhone([], perPage)).toBe(2);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read', 'listings_read'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'importing', pages_read: 2, listings_read: 12 });
    expect((await importRuns()).map((run) => run.continues_session)).toEqual([false, false]);
  });

  it('goes on to the later pages of a read in a full hour, and holds the first page of the next read back', async () => {
    await runPhone();
    seedElevenMore();
    const counted = async () =>
      Number(
        (
          await db
            .selectFrom('automation_run')
            .select((eb) => eb.fn.countAll<string>().as('runs'))
            .where('connection_id', '=', connectionId)
            .where('continues_session', '=', false)
            .executeTakeFirstOrThrow()
        ).runs,
      );
    // Room for exactly one more of Listora's own runs this hour: the read's first page. (The
    // last tenth of the hour is kept for the delist after a sale.)
    const runsPerHour = 20;
    const full: PhoneWorkDependencies = {
      ...phone,
      profiles: {
        ...phone.profiles,
        depop: { ...phone.profiles.depop, limits: { runsPerHour, runsPerDay: 1_000 } },
      },
    };
    for (let run = await counted(); run < runsPerHour - 2 - 1; run += 1) {
      await db
        .insertInto('automation_run')
        .values({
          account_id: accountId,
          connection_id: connectionId,
          marketplace: 'depop',
          purpose: 'sale_check',
          script: 'list orders',
          host: 'phone',
          started_at: sql<Date>`now() - interval '10 minutes'`,
          finished_at: sql<Date>`now() - interval '10 minutes'`,
          outcome: 'succeeded',
        })
        .execute();
    }
    const importId = await startImport();
    expect(await runPhone([], full)).toBe(1);
    expect(await counted()).toBe(runsPerHour - 2);
    // The hour has no room left for Listora's own runs, and the second page still reads: it is
    // part of the visit the first page counted.
    await passThePagePause();
    expect(await runPhone([], full)).toBe(1);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read', 'listings_read', 'error_code'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'importing', pages_read: 2, listings_read: 12, error_code: null });
    expect(await counted()).toBe(runsPerHour - 2);

    // The next read's first page is a run, and waits for one: put off a minute, with no run
    // and no request to Depop, and its import goes on reading.
    await db
      .updateTable('listing_import')
      .set({ status: 'finished', finished_at: new Date() })
      .where('id', '=', importId)
      .execute();
    const next = await startImport();
    const before = site.requests.length;
    await runPhone([], full);
    expect(site.requests.length).toBe(before);
    expect(await counted()).toBe(runsPerHour - 2);
    expect(await nextPageInSeconds()).toBeGreaterThan(50);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read', 'error_code'])
        .where('id', '=', next)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'reading', pages_read: 0, error_code: null });
  });

  it('lets a sale check and a change of her own go ahead of the next page, and keeps every run apart from a page', async () => {
    await runPhone();
    seedElevenMore();
    // A pause of a minute between sessions, so what is left of it shows.
    const paced: PhoneWorkDependencies = {
      ...phone,
      profiles: {
        ...phone.profiles,
        depop: {
          ...phone.profiles.depop,
          pacing: { ...QUICK_PACING, sessionGapMs: [60_000, 60_000] },
        },
      },
    };
    const longAgo = () =>
      sql`
        update automation_run
        set started_at = started_at - interval '10 minutes',
            finished_at = finished_at - interval '10 minutes'
        where account_id = ${accountId}
      `.execute(db);
    /** The device's next run, which is for `purpose`. */
    const claim = async (purpose: string) => {
      const run = await claimPhoneRun(paced, db, {
        accountId,
        deviceId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
      });
      if (run?.purpose !== purpose) {
        throw new Error(`the device's next run is ${run?.purpose ?? 'nothing'}, not ${purpose}`);
      }
      return run;
    };
    /** Runs the claimed run's calls; the test does not wait out their pauses. */
    const finish = async (claimed: Awaited<ReturnType<typeof claim>>) => {
      let run = claimed;
      while (run.call !== null) {
        const host = new PlaywrightPhoneHost(await webData.newPage());
        const output = await runPhoneCall({ ...run.call.input, startDelayMs: 0 }, host, {
          pacing: { random: () => 0 },
        });
        await host.page.close();
        run = await answerPhoneCall(paced, {
          accountId,
          deviceId,
          runId: run.id,
          index: run.call.index,
          answer: asTheAppSendsIt(output),
        });
      }
    };
    await longAgo();
    const importId = await startImport();
    const firstPage = await claim('listing_import');
    expect(firstPage.call?.input.startDelayMs).toBe(0);
    await finish(firstPage);

    // While the second page waits its pause, the timer asks for a sale check and she posts a
    // listing. The pause passes: both still go first, the sale check before her change.
    expect(await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(
      true,
    );
    const posting = await enqueue(await newListing(), 'create');
    await step(posting);
    await passThePagePause();
    await longAgo();
    await finish(await claim('sale_check'));
    const change = await claim('operation');
    expect(change.operationId).toBe(posting.id);
    await finish(change);
    expect(await operation(posting.id)).toMatchObject({ status: 'succeeded' });

    // The second page follows her change, and not at once: what is left of the shortest pause
    // between pages since that run ended, 5 seconds.
    const secondPage = await claim('listing_import');
    expect(secondPage.call?.input.startDelayMs).toBeGreaterThan(4_000);
    expect(secondPage.call?.input.startDelayMs).toBeLessThanOrEqual(5_000);
    await finish(secondPage);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'importing', pages_read: 2 });

    // A sale check asked for right after that page waits out the pause between sessions since
    // the page started, though the page was no run of its own. (Every other run was long ago.)
    await sql`
      update automation_run set started_at = started_at - interval '10 minutes'
      where account_id = ${accountId} and not (continues_session and script = 'list listings')
    `.execute(db);
    await db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    expect(await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(
      true,
    );
    const after = await claim('sale_check');
    expect(after.call?.input.startDelayMs).toBeGreaterThan(30_000);
  });

  it('stops a read at a check on a later page: the pages before it are kept, no further page is asked for, and nothing is read around it', async () => {
    await runPhone();
    seedElevenMore();
    for (const number of [12, 13, 14, 15, 16, 17, 18, 19, 20, 21]) {
      site.seed({ seller, description: `Listing ${String(number)}.`, priceCents: 1000 + number });
    }
    // 22 listings: three pages. The first is read.
    const importId = await startImport();
    expect(await runPhone()).toBe(1);
    // Depop answers the second page with a check, and the seller is not there to complete it.
    site.inject({ action: 'listings', fault: { type: 'bot_check' } });
    await passThePagePause();
    const before = site.requests.length;
    await runPhone();
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read', 'listings_read', 'error_code'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      status: 'importing',
      pages_read: 1,
      listings_read: 10,
      error_code: 'stopped_for_check',
    });
    // The check was met once, and the third page is never asked for: nothing of the read waits
    // for the device, now or after any pause.
    expect(
      site.requests.slice(before).filter((request) => request.action === 'listings'),
    ).toHaveLength(1);
    expect(await nextPageInSeconds()).toBeUndefined();
    const after = site.requests.length;
    expect(await runPhone()).toBe(0);
    expect(site.requests.length).toBe(after);
    // The shop stays linked: the check is hers to complete in the app, not a reason to relink.
    expect(
      await db
        .selectFrom('marketplace_connection')
        .select('status')
        .where('id', '=', connectionId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'connected' });
  });

  it('stops all reading of the shop when a later page meets a sign-in page she declines: the session is discarded and nothing more reaches Depop', async () => {
    await runPhone();
    seedElevenMore();
    const importId = await startImport();
    expect(await runPhone()).toBe(1);
    // Depop signs the session out before the second page, and she won't sign in again now.
    site.inject({ action: 'health', fault: { type: 'session_expired' } });
    await passThePagePause();
    await runPhone(['declined']);
    expect(
      await db
        .selectFrom('marketplace_connection')
        .select('status')
        .where('id', '=', connectionId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'reauth_required' });
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read', 'listings_read'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'importing', pages_read: 1, listings_read: 10 });
    // Nothing more is read on Depop: no page of the read waits, and a sale check that is asked
    // for anyway is dropped by the device's claim without a request there.
    expect(await nextPageInSeconds()).toBeUndefined();
    const before = site.requests.length;
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' });
    await runPhone();
    expect(site.requests.length).toBe(before);
    expect(
      await db
        .selectFrom('phone_work')
        .select('purpose')
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([]);
  });

  it('reads on the phone the own page of only the listings Listora does not have yet', async () => {
    await runPhone();
    const kept = site.seed({ seller, description: 'Kept tee.', priceCents: 2000 });
    const fresh = site.seed({ seller, description: 'New boots.', priceCents: 3000 });
    // Listora already has the scarf and the tee: both are listed there in Listora.
    const scarf = site
      .products()
      .find((product) => product.seller === seller && product.description === 'Wool scarf.');
    for (const slug of [scarf?.slug ?? '', kept]) {
      await db
        .updateTable('marketplace_listing')
        .set({ external_listing_id: slug })
        .where('id', '=', await newListing())
        .execute();
    }
    const importId = await startImport();
    const before = site.requests.length;
    expect(await runPhone()).toBe(1);
    // The phone's call named them, so it read the own page of the boots alone.
    const reads = site.requests
      .slice(before)
      .filter((request) => request.path.endsWith('/edit-listing/'));
    expect(reads.map((request) => request.path)).toEqual([
      expect.stringContaining(`/${fresh}/edit-listing/`) as string,
    ]);
    const entries = await db
      .selectFrom('listing_import_entry')
      .select(['external_listing_id', 'listing'])
      .where('import_id', '=', importId)
      .orderBy('external_listing_id')
      .execute();
    expect(
      entries.map((entry) => [
        entry.external_listing_id,
        (entry.listing as { fromList?: boolean }).fromList ?? false,
      ]),
    ).toEqual(
      [
        [scarf?.slug, true],
        [kept, true],
        [fresh, false],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it('stops reading at a check the seller is not there to complete, or a sign-in they declined, with the reason', async () => {
    await runPhone();
    const importOf = (id: string) =>
      db.selectFrom('listing_import').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    const checked = await startImport();
    site.inject({ action: 'listings', fault: { type: 'bot_check' } });
    await runPhone();
    expect(await importOf(checked)).toMatchObject({
      status: 'importing',
      listings_read: 0,
      error_code: 'stopped_for_check',
      error_message:
        "Depop wants to check it's you. Keep the Listora app open and finish the check it shows, then tap Import again to read the rest.",
    });
    // Signed out, and the seller won't sign in again now: the connection waits for a relink.
    await db
      .updateTable('listing_import')
      .set({ status: 'finished', finished_at: new Date() })
      .where('id', '=', checked)
      .execute();
    const signedOut = await startImport();
    site.inject({ action: 'health', fault: { type: 'session_expired' } });
    await runPhone(['declined']);
    // The sign-in the seller declined discarded the session, so the import has none to go on.
    expect(await importOf(signedOut)).toMatchObject({
      status: 'importing',
      error_code: 'no_session',
      error_message:
        'Listora is signed out of Depop. Link it again in Link accounts, then tap Import again.',
    });
    const connection = await db
      .selectFrom('marketplace_connection')
      .select('status')
      .where('id', '=', connectionId)
      .executeTakeFirstOrThrow();
    expect(connection.status).toBe('reauth_required');
  });

  it("reads a sale's shipping label on the phone for Pack check, read-only, and records it", async () => {
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhoneAndConfirm(create);
    const listing = await db
      .selectFrom('marketplace_listing')
      .select(['external_listing_id', 'item_id'])
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    const slug = listing.external_listing_id ?? '';
    site.sell(slug, new Date(), {
      trackingNumber: '9400 1118 9922 3197 4284 90',
      buyerFirstName: 'Sarah M.',
      labelFile: true,
    });
    const sale = await db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        // A Depop order is named by its purchase id, as its receipt names it.
        external_order_id: String(site.purchaseIdOf(slug)),
        sold_at: new Date(),
        detection_source: 'poll',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('sale_item')
      .values({
        account_id: accountId,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: listing.item_id,
        listing_id: listingId,
        sale_price_cents: 1500,
      })
      .execute();

    expect(await queueLabelReads(db, { accountId, now: new Date() })).toEqual([
      { marketplace: 'depop', orders: 1, where: 'phone' },
    ]);
    expect(await work()).toEqual([
      expect.objectContaining({ purpose: 'label_read', connection_id: connectionId }),
    ]);
    await runPhone();
    const label = await db
      .selectFrom('sale_label')
      .select([
        'tracking_number',
        'carrier',
        'source',
        'buyer_first_name',
        'read_status',
        'label_file_url',
      ])
      .where('account_id', '=', accountId)
      .where('sale_id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(label).toEqual({
      tracking_number: '9400111899223197428490',
      carrier: 'usps',
      source: 'marketplace',
      buyer_first_name: 'Sarah',
      read_status: 'read',
      // Where Depop offers the label's file; the phone downloads it only to print it.
      label_file_url: `${site.url}/presentation/api/v1/receipts/${String(site.purchaseIdOf(slug))}/label/`,
    });
    expect(site.requests.filter((request) => request.action === 'label')).toEqual([]);
    const runs = await db
      .selectFrom('automation_run')
      .select(['purpose', 'host', 'outcome'])
      .where('account_id', '=', accountId)
      .where('purpose', '=', 'label_read')
      .execute();
    expect(runs).toEqual([{ purpose: 'label_read', host: 'phone', outcome: 'succeeded' }]);
    // A label already read is not read again.
    expect(await queueLabelReads(db, { accountId, now: new Date() })).toEqual([
      { marketplace: 'depop', orders: 0, where: 'none' },
    ]);
  });

  it('marks a sale shipped when its Depop receipt says it shipped, read on the phone', async () => {
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhoneAndConfirm(create);
    const listing = await db
      .selectFrom('marketplace_listing')
      .select(['external_listing_id', 'item_id'])
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    const slug = listing.external_listing_id ?? '';
    site.sell(
      slug,
      new Date(),
      { trackingNumber: '9400100000000000000021', buyerFirstName: 'Robin' },
      { status: 'delivered' },
    );
    const sale = await db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        external_order_id: String(site.purchaseIdOf(slug)),
        sold_at: new Date(),
        detection_source: 'poll',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('sale_item')
      .values({
        account_id: accountId,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: listing.item_id,
        listing_id: listingId,
        sale_price_cents: 1500,
      })
      .execute();

    await queueLabelReads(db, { accountId, now: new Date() });
    await runPhone();
    const shown = await db
      .selectFrom('sale')
      .innerJoin('sale_label as label', 'label.sale_id', 'sale.id')
      .select(['sale.status', 'sale.ship_by', 'label.order_state', 'label.read_status'])
      .where('sale.id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(shown).toMatchObject({ status: 'shipped', order_state: 'shipped', read_status: 'read' });
    expect(shown.ship_by).toBeInstanceOf(Date);
  });

  // Offers (docs/features/offers.md) -------------------------------------------------------------

  /** A Depop listing of an item, posted and confirmed on the phone, with a buyer's offer on it. */
  async function listingWithOffer(amountCents = 2000) {
    site.offers.clear();
    await runPhone();
    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    await runPhoneAndConfirm(create);
    const listing = await db
      .selectFrom('marketplace_listing')
      .select(['external_listing_id', 'item_id', 'price_cents'])
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    const offer = site.offers.add({
      listingId: listing.external_listing_id ?? '',
      listingTitle: 'Trucker jacket',
      amountCents,
      listPriceCents: 3000,
      buyer: 'jacketfan',
    });
    return { listingId, itemId: listing.item_id, priceCents: listing.price_cents, offer };
  }

  const readOffers = async () => {
    expect(await queueOfferCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(true);
    await runPhone();
  };
  /** Listora's id of a fake Depop offer: its product and the offer's own id. */
  const externalOfferIds = new Map<string, string>();
  const offerRow = (fakeOfferId: string) => {
    const offer = site.offers.get(fakeOfferId);
    if (offer !== undefined) {
      externalOfferIds.set(
        fakeOfferId,
        `${String(site.productId(offer.listingId))}//${fakeOfferId}`,
      );
    }
    return db
      .selectFrom('marketplace_offer')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('external_offer_id', '=', externalOfferIds.get(fakeOfferId) ?? fakeOfferId)
      .executeTakeFirstOrThrow();
  };
  const offerTasks = () =>
    db
      .selectFrom('user_task')
      .select(['kind', 'status', 'offer_id', 'item_id', 'listing_id', 'deep_link'])
      .where('account_id', '=', accountId)
      .where('kind', '=', 'answer_offer')
      .execute();
  const responseRow = (id: string) =>
    db
      .selectFrom('offer_response')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  const answerNow = (
    offer: { id: string; amount_cents: number },
    action: 'accept' | 'decline' | 'counter',
    counterCents: number | null = null,
  ) =>
    requestOfferAnswer(db, {
      accountId,
      offerId: offer.id,
      action,
      counterCents,
      offerAmountCents: offer.amount_cents,
      idempotencyKey: crypto.randomUUID(),
      now: new Date(),
    });
  /** Work put off (a read again after a send) is due now. */
  const dueNow = () =>
    db
      .updateTable('phone_work')
      .set({ due_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .execute();

  it('records a Depop sale from the week before linking that waits to ship as one to ship, and brings its shipping from a later check', async () => {
    await runPhone();
    const listed = async () => {
      const listingId = await newListing();
      const create = await enqueue(listingId, 'create');
      await step(create);
      await runPhoneAndConfirm(create);
      const row = await db
        .selectFrom('marketplace_listing')
        .select('external_listing_id')
        .where('id', '=', listingId)
        .executeTakeFirstOrThrow();
      return row.external_listing_id ?? '';
    };
    // Before the shop was linked: one sold 5 days before, still waiting to ship; one sold 10
    // days before and never shipped (the seller's history); one sold 3 days before, shipped.
    const toShip = await listed();
    const old = await listed();
    const shipped = await listed();
    const linkedAt = Date.now();
    site.sell(toShip, new Date(linkedAt - 5 * DAY));
    site.sell(old, new Date(linkedAt - 10 * DAY));
    site.sell(shipped, new Date(linkedAt - 3 * DAY), undefined, { status: 'shipped' });
    await db
      .updateTable('sale_check_schedule')
      .set({ checked_through: null, history_until: new Date(linkedAt) })
      .where('account_id', '=', accountId)
      .execute();
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' });
    await runPhone();
    await recordSaleOrders();
    const sales = async () =>
      new Map(
        (
          await db
            .selectFrom('sale')
            .select(['external_order_id', 'detection_source', 'status'])
            .where('account_id', '=', accountId)
            .execute()
        ).map((row) => [row.external_order_id, row]),
      );
    const order = (slug: string) => String(site.purchaseIdOf(slug));
    const recorded = await sales();
    expect(recorded.get(order(toShip))).toMatchObject({
      detection_source: 'poll',
      status: 'detected',
    });
    expect(recorded.get(order(old))).toMatchObject({
      detection_source: 'history',
      status: 'detected',
    });
    expect(recorded.get(order(shipped))).toMatchObject({
      detection_source: 'history',
      status: 'shipped',
    });

    // Days later (checks ran since), the seller ships it on Depop: the next check reads back to
    // the oldest sale waiting to ship, and the sale is shipped.
    await db
      .updateTable('sale_check_schedule')
      .set({ checked_through: new Date() })
      .where('account_id', '=', accountId)
      .execute();
    site.purchaseStatus(toShip, 'shipped');
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' });
    await runPhone();
    const run = await db
      .selectFrom('sale_check_run')
      .select(['since', 'new_orders'])
      .where('account_id', '=', accountId)
      .orderBy('started_at', 'desc')
      .executeTakeFirstOrThrow();
    expect(run.new_orders).toBe(0);
    expect(run.since?.getTime()).toBeLessThanOrEqual(linkedAt - 10 * DAY);
    const after = await sales();
    expect(after.get(order(toShip))).toMatchObject({ status: 'shipped' });
    expect(after.get(order(old))).toMatchObject({ status: 'detected' });
  });

  it("reads the seller's offers on the phone read-only: each pending one is a task, and one that goes away closes it", async () => {
    const { listingId, itemId, offer } = await listingWithOffer();
    await readOffers();
    const row = await offerRow(offer.id);
    expect(row).toMatchObject({
      status: 'pending',
      amount_cents: 2000,
      // Depop's offers name no price; its list of products with offers names each one's.
      list_price_cents: 4500,
      buyer_name: 'jacketfan',
      listing_id: listingId,
      item_id: itemId,
      offer_url: `${site.url}/sellinghub/offers/`,
    });
    expect(await offerTasks()).toEqual([
      {
        kind: 'answer_offer',
        status: 'open',
        offer_id: row.id,
        item_id: itemId,
        listing_id: listingId,
        deep_link: row.offer_url,
      },
    ]);
    const check = await db
      .selectFrom('offer_check')
      .select(['last_outcome', 'offers_seen'])
      .where('account_id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(check).toEqual({ last_outcome: 'succeeded', offers_seen: 1 });
    const runs = await db
      .selectFrom('automation_run')
      .select(['purpose', 'host', 'outcome'])
      .where('account_id', '=', accountId)
      .where('purpose', '=', 'offer_check')
      .execute();
    expect(runs).toEqual([{ purpose: 'offer_check', host: 'phone', outcome: 'succeeded' }]);
    // Reading again keeps one task; nothing was ever answered.
    await readOffers();
    expect(await offerTasks()).toHaveLength(1);
    expect(site.offers.answers).toEqual([]);

    // The seller asks again (opening Tasks, a sync) only once the gap since the last read is up.
    const offerReadsWaiting = async () =>
      (await work()).filter((row) => row.purpose === 'offer_check').length;
    await requestOfferChecks(db, { accountId });
    expect(await offerReadsWaiting()).toBe(0);
    await requestOfferChecks(db, { accountId, minGapMs: 0 });
    expect(await offerReadsWaiting()).toBe(1);
    await runPhone();

    site.offers.remove(offer.id);
    await readOffers();
    expect(await offerRow(offer.id)).toMatchObject({ status: 'closed' });
    expect(await offerTasks()).toEqual([expect.objectContaining({ status: 'done' })]);
  });

  it('accepts an offer from the phone only when asked, done only once a read-back shows it, then checks for the sale', async () => {
    const { offer } = await listingWithOffer();
    await readOffers();
    const row = await offerRow(offer.id);
    const { responseId } = await answerNow(row, 'accept');
    await runPhone();
    expect(site.offers.answers).toMatchObject([{ offerId: offer.id, action: 'accept' }]);
    expect(await responseRow(responseId)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
      sent: true,
      net_cents: expect.any(Number) as number,
    });
    expect(await offerRow(offer.id)).toMatchObject({ status: 'accepted' });
    expect(await offerTasks()).toEqual([expect.objectContaining({ status: 'done' })]);
    // The normal sale flow takes it from here: a sale check of Depop, asked for by the offer.
    const checks = await db
      .selectFrom('sale_check_run')
      .select(['reason', 'host'])
      .where('account_id', '=', accountId)
      .execute();
    expect(checks).toContainEqual({ reason: 'offer', host: 'phone' });
    const runs = await db
      .selectFrom('automation_run')
      .select(['script'])
      .where('account_id', '=', accountId)
      .where('purpose', '=', 'offer_response')
      .orderBy('started_at')
      .execute();
    expect(runs.map((run) => run.script)).toEqual(['answer offer', 'read offer']);
  });

  it('never sends an answer twice: one whose page failed after it was taken is only read back', async () => {
    const { offer } = await listingWithOffer();
    await readOffers();
    const row = await offerRow(offer.id);
    site.offers.injectFault({ type: 'lost_answer' });
    const { responseId } = await answerNow(row, 'counter', 2600);
    await runPhone();
    await dueNow();
    await runPhone();
    expect(site.offers.answers).toHaveLength(1);
    expect(await responseRow(responseId)).toMatchObject({ status: 'succeeded', sent: true });
    expect(await offerRow(offer.id)).toMatchObject({ status: 'countered', amount_cents: 2600 });
  });

  it('treats an answer the phone stopped in the middle of as maybe sent: it is read back, never sent again', async () => {
    const { offer } = await listingWithOffer();
    await readOffers();
    const row = await offerRow(offer.id);
    const { responseId } = await answerNow(row, 'decline');
    // The phone claims the answer and is handed its send, then stops before answering.
    const run = await claimPhoneRun(phone, db, {
      accountId,
      deviceId,
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    expect(run?.purpose).toBe('offer_response');
    await db
      .updateTable('phone_work')
      .set({ lease_expires_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .execute();
    expect(await responseRow(responseId)).toMatchObject({ sent: true });
    await runPhone();
    // The read shows the offer still waiting: not confirmed, and not sent again.
    expect(site.offers.answers).toEqual([]);
    expect(await responseRow(responseId)).toMatchObject({ status: 'verifying', sent: true });
  });

  it('fails an answer the marketplace refuses with its reason, and refuses one for an offer that moved', async () => {
    const { offer } = await listingWithOffer();
    await readOffers();
    const row = await offerRow(offer.id);
    site.offers.injectFault({ type: 'refuse', message: 'This offer has expired.' });
    const { responseId } = await answerNow(row, 'accept');
    await runPhone();
    expect(await responseRow(responseId)).toMatchObject({
      status: 'failed',
      error_message: 'Depop: This offer has expired.',
      retryable: false,
    });
    expect(await offerTasks()).toEqual([expect.objectContaining({ status: 'open' })]);
    await expect(answerNow({ ...row, amount_cents: 1900 }, 'accept')).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(answerNow(row, 'counter', row.list_price_cents ?? 0)).rejects.toMatchObject({
      code: 'invalid',
    });
    expect(site.offers.answers).toEqual([]);
  });

  it('reads a read-only account’s offers, but never answers one there, even one asked for before', async () => {
    const { offer } = await listingWithOffer();
    const readOnly = (on: boolean) =>
      db
        .updateTable('marketplace_connection')
        .set({ read_only: on })
        .where('account_id', '=', accountId)
        .where('id', '=', connectionId)
        .execute();
    await readOnly(true);
    // Reading stays allowed: the offer is a task.
    await readOffers();
    const row = await offerRow(offer.id);
    expect(await offerTasks()).toEqual([expect.objectContaining({ status: 'open' })]);
    await expect(answerNow(row, 'accept')).rejects.toMatchObject({ code: 'unavailable' });

    // An answer asked for while the account was writable, then the account made read only:
    // the claim refuses it before anything is sent.
    await readOnly(false);
    const { responseId } = await answerNow(row, 'accept');
    await readOnly(true);
    await runPhone();
    expect(await responseRow(responseId)).toMatchObject({
      status: 'failed',
      error_code: 'read_only',
      sent: false,
    });
    expect(site.offers.answers).toEqual([]);
    await readOnly(false);
  });

  it('drops work of a feature not verified live unrun, and never sends an answer where answers are hidden', async () => {
    const { offer } = await listingWithOffer();
    await readOffers();
    const row = await offerRow(offer.id);
    // Asked for while every built feature showed (an earlier deploy), then hidden.
    const { responseId } = await answerNow(row, 'accept');
    const { id: poshmark } = await db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId,
        marketplace: 'poshmark',
        mode: 'automation',
        status: 'connected',
        token_ciphertext: Buffer.from('sealed'),
        runs_on: 'phone',
        phone_device_id: deviceId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('phone_work')
      .values({
        account_id: accountId,
        connection_id: poshmark,
        marketplace: 'poshmark',
        purpose: 'offer_check',
      })
      .execute();
    useMarketplaceFeatures('verified');
    try {
      await runPhone();
    } finally {
      useMarketplaceFeatures('all');
    }
    // Poshmark's offers never passed live: its queued read is gone, with no record of a failure.
    expect(await work()).toEqual([]);
    const poshmarkChecks = await db
      .selectFrom('offer_check')
      .select('last_outcome')
      .where('account_id', '=', accountId)
      .where('connection_id', '=', poshmark)
      .execute();
    expect(poshmarkChecks).toEqual([]);
    // Depop's answers never passed live: the answer is refused before anything is sent.
    expect(await responseRow(responseId)).toMatchObject({
      status: 'failed',
      error_code: 'unavailable',
      error_message: 'Answer this offer in Depop.',
      sent: false,
    });
    expect(site.offers.answers).toEqual([]);
    await db.deleteFrom('marketplace_connection').where('id', '=', poshmark).execute();
  });

  it('drops a read queued for a Vinted connection from before its reads went on unrun', async () => {
    await runPhone();
    const { id: vinted } = await db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId,
        marketplace: 'vinted',
        mode: 'automation',
        status: 'connected',
        token_ciphertext: Buffer.from('sealed'),
        runs_on: 'phone',
        phone_device_id: deviceId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // Queued in Test mode, before the switch, and never run.
    await db
      .insertInto('phone_work')
      .values({
        account_id: accountId,
        connection_id: vinted,
        marketplace: 'vinted',
        purpose: 'sale_check',
      })
      .execute();
    useMarketplaceFeatures('verified');
    try {
      expect(
        await claimPhoneRun(phone, db, {
          accountId,
          deviceId,
          runtimeVersion: PHONE_RUNTIME_VERSION,
        }),
      ).toBeNull();
    } finally {
      useMarketplaceFeatures('all');
    }
    expect(await work()).toEqual([]);
    const runs = await db
      .selectFrom('automation_run')
      .select('id')
      .where('connection_id', '=', vinted)
      .execute();
    expect(runs).toEqual([]);
    await db.deleteFrom('marketplace_connection').where('id', '=', vinted).execute();
  });

  it('hands an app on runtime 2 every call but the offers, which wait for its update', async () => {
    await runPhone();
    await db
      .updateTable('app_device')
      .set({ runtime_version: 2 })
      .where('account_id', '=', accountId)
      .where('id', '=', deviceId)
      .execute();
    const olderApp = { accountId, deviceId, runtimeVersion: 2 };
    expect(await queueOfferCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(true);
    expect(await claimPhoneRun(phone, db, olderApp)).toBeNull();
    expect((await work()).map((row) => row.purpose)).toEqual(['offer_check']);

    const listingId = await newListing();
    const create = await enqueue(listingId, 'create');
    await step(create);
    const run = await claimPhoneRun(phone, db, olderApp);
    expect(run?.purpose).toBe('operation');
    expect((run?.call?.input as unknown as { runtimeVersion: number }).runtimeVersion).toBe(2);
    await expect(claimPhoneRun(phone, db, { ...olderApp, runtimeVersion: 1 })).rejects.toThrow(
      /too old to make changes on your shops/,
    );
  });
});
