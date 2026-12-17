/**
 * Vinted's two rules for a seller's reads (docs/features/vinted.md, "Pace" and "Stop at any
 * check"), end to end on real Postgres and the fake Vinted site: the server hands the device
 * its calls (`claimPhoneRun`), the device runs each in the phone runtime (headless Chromium
 * standing in for the app's web view), and the server records what it answered.
 *
 * - **The pace.** Every page read (a page load, or a read of Vinted's web API) comes at least
 *   30 seconds after the one before it, within a call and from one call to the next, on a
 *   connection Listora may change and on one it only reads. The waits are the runtime's own,
 *   with the pace the server sent; the test's clock records them instead of sleeping.
 * - **A call makes few page reads**, and a read that needs more goes on in the next call.
 * - **Stop at any check.** A check the seller is not there for, or puts off, ends the session:
 *   nothing else runs on Vinted and nothing is tried again until she links it again. Scripts
 *   older than the rule answer "stopped for a check", and the server ends the session all the
 *   same.
 *
 * Every member, listing, and order is invented.
 */
import { randomBytes } from 'node:crypto';

import type { Browser, BrowserContext } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LocalTokenVault, SessionVault, type SessionCookie } from '@listora/connections';
import type { Db } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';

import { queueImportPage } from '../imports/schedule.ts';
import { linkAutomationSession } from '../link.ts';
import { phoneWorkAdapters } from '../phone/adapters.ts';
import type { HandOffAnswer } from '../phone/host.ts';
import { PHONE_RUNTIME_VERSION, runPhoneCall, type PhoneCallInput } from '../phone/runtime.ts';
import { PlaywrightPhoneHost } from '../phone/test-host.ts';
import {
  answerPhoneCall,
  claimPhoneRun,
  type PhoneRunState,
  type PhoneWorkDependencies,
} from '../phone/work.ts';
import { READS_PER_STEP } from '../profiles.ts';
import { loadChromium } from '../runner/playwright.ts';
import { enqueueSaleCheck } from '../sale-checks/schedule.ts';
import { loadAutomationSettings, type AutomationSettings } from '../settings.ts';
import { silentLogger } from '../test-support.ts';
import {
  FakeVintedSite,
  type FakeVintedItem,
  type FakeVintedOrder,
} from './fake/fake-vinted-site.ts';
import {
  VINTED_CHECK_MESSAGES,
  VINTED_READ_GAP_MS,
  VINTED_READ_PACING,
  VINTED_READS_PER_CALL,
} from './site.ts';

const STEP_TIMEOUT_MS = 4_000;

const item = (id: string, extra: Partial<FakeVintedItem> = {}): FakeVintedItem => ({
  id,
  title: `Invented item ${id}`,
  description: `An invented description of item ${id}.`,
  priceCents: 1800,
  state: 'active',
  brand: 'Invented Co',
  size: 'M',
  condition: 'Good',
  catalogId: 257,
  colors: ['Blue'],
  photos: [`vinted-${id}-a`, `vinted-${id}-b`],
  ...extra,
});

const order = (id: string, extra: Partial<FakeVintedOrder> = {}): FakeVintedOrder => ({
  id,
  paidAt: new Date('2026-12-01T15:00:00.000Z'),
  state: 'in_progress',
  itemIds: [],
  priceCents: 1800,
  title: `Invented order ${id}`,
  ...extra,
});

/** A page read: a page load, or a read of Vinted's web API. */
const isPageRead = (request: { path: string }): boolean =>
  request.path === '/settings/profile' || request.path.startsWith('/api/v2/');

describe("Vinted's pace and its stop at any check (real Postgres, the phone runtime)", () => {
  let database: MigratedDatabase;
  let db: Db;
  let site: FakeVintedSite;
  let browser: Browser;
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let accountId: string;
  let deviceId: string;
  let connectionId: string;
  /** The device's own web data: its signed-in Vinted session (none before the first link). */
  let webData: BrowserContext | undefined;
  /** Every wait the runtime made, with how many requests Vinted had served when it began. */
  let waits: { ms: number; requests: number }[];
  /** Every call the server handed the device, in order. */
  let calls: PhoneCallInput[];
  const vault = new SessionVault({
    vault: new LocalTokenVault(randomBytes(32)),
    logger: silentLogger,
  });

  beforeAll(async () => {
    database = await createMigratedDatabase('vinted_pace', { jobQueue: true, max: 8 });
    db = database.db;
    site = await FakeVintedSite.start();
    browser = await (await loadChromium()).launch({ headless: true });
    // Vinted's profile exactly as a deployment loads it, on the fake site: the real pace.
    settings = loadAutomationSettings({ FAKE_VINTED_SITE_URL: site.url });
    phone = {
      db,
      adapters: phoneWorkAdapters(
        settings,
        { fakeMarketplaceUrl: undefined, ebay: undefined, depop: undefined },
        silentLogger,
      ),
      profiles: settings.profiles,
      vault,
      policy: { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 },
      saleChecks: settings.saleChecks,
      logger: silentLogger,
      stepTimeoutMs: STEP_TIMEOUT_MS,
      callTimeoutMs: 60_000,
      blockedRecheckMs: 60_000,
    };
  });

  afterAll(async () => {
    await browser.close();
    await site.close();
    await database.close();
  }, 60_000);

  /** Signs the device in to Vinted and links it, as signing in there in the app does. */
  async function link(cookie: SessionCookie): Promise<void> {
    ({ connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles.vinted },
      { accountId, marketplace: 'vinted', cookies: [cookie], deviceId },
    ));
    await webData?.close();
    webData = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: { cookies: [{ ...cookie }], origins: [] },
    });
  }

  beforeEach(async () => {
    site.clearFaults();
    site.items = [];
    site.orders = [];
    waits = [];
    calls = [];
    accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `vinted-pace-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    ({ id: deviceId } = await db
      .insertInto('app_device')
      .values({
        account_id: accountId,
        installation_id: crypto.randomUUID(),
        user_id: userId,
        name: "Sam's iPad",
        platform: 'ios',
        runtime_version: PHONE_RUNTIME_VERSION,
      })
      .returning('id')
      .executeTakeFirstOrThrow());
    await link(site.issueSession('Invented.Member'));
  });

  /** Runs one call on the device: its waits are recorded, not slept. */
  async function runCall(input: PhoneCallInput, answers: HandOffAnswer[]): Promise<unknown> {
    calls.push(input);
    if (webData === undefined) throw new Error('the device is not signed in to Vinted');
    const host = new PlaywrightPhoneHost(await webData.newPage());
    host.answers = [...answers];
    // Nobody is there to complete a check unless a test says so.
    host.defaultAnswer = 'unavailable';
    try {
      return await runPhoneCall(JSON.parse(JSON.stringify(input)) as PhoneCallInput, host, {
        pacing: {
          random: () => 0,
          sleep: (ms) => {
            waits.push({ ms, requests: site.requests.length });
            return Promise.resolve();
          },
        },
      });
    } finally {
      await host.page.close();
    }
  }

  const claim = (): Promise<PhoneRunState | null> =>
    claimPhoneRun(phone, db, { accountId, deviceId, runtimeVersion: PHONE_RUNTIME_VERSION });

  /** The device's loop: claim work, run each call, answer, until nothing waits. */
  async function runPhone(answers: HandOffAnswer[] = []): Promise<number> {
    let runs = 0;
    for (;;) {
      let run = await claim();
      if (run === null) return runs;
      runs += 1;
      while (run.call !== null) {
        const output = await runCall(run.call.input, answers);
        run = await answerPhoneCall(phone, {
          accountId,
          deviceId,
          runId: run.id,
          index: run.call.index,
          answer: output,
        });
      }
    }
  }

  /** An import of the seller's Vinted listings, its first page waiting for the device. */
  async function startImport(): Promise<string> {
    const { id } = await db
      .insertInto('listing_import')
      .values({
        account_id: accountId,
        connection_id: connectionId,
        marketplace: 'vinted',
        host: 'phone',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await queueImportPage(db, { accountId, importId: id, connectionId, marketplace: 'vinted' });
    return id;
  }

  const connection = () =>
    db
      .selectFrom('marketplace_connection')
      .select(['status', 'read_only'])
      .where('id', '=', connectionId)
      .executeTakeFirstOrThrow();
  const work = () =>
    db
      .selectFrom('phone_work')
      .select(['purpose'])
      .where('account_id', '=', accountId)
      .orderBy('purpose')
      .execute();
  const runCount = async () =>
    (
      await db
        .selectFrom('automation_run')
        .select('id')
        .where('account_id', '=', accountId)
        .execute()
    ).length;

  /**
   * Whether every page read since `from` came at least 30 seconds of waiting after the one
   * before it, and the first after a wait of its own.
   */
  function gapsBetweenPageReads(from: number): { reads: number; shortest: number } {
    const reads = site.requests
      .map((request, index) => ({ request, index }))
      .filter(({ request, index }) => index >= from && isPageRead(request));
    let shortest = Infinity;
    let before = from - 1;
    for (const { index } of reads) {
      // The waits that began after the read before this one, and before this one was served.
      const waited = waits
        .filter((wait) => wait.requests > before && wait.requests <= index)
        .reduce((longest, wait) => Math.max(longest, wait.ms), 0);
      shortest = Math.min(shortest, waited);
      before = index;
    }
    return { reads: reads.length, shortest };
  }

  /** The page reads of each call since `from`: each call opens the settings page first. */
  function pageReadsPerCall(from: number): number[] {
    const perCall: number[] = [];
    for (const request of site.requests.slice(from)) {
      if (request.path === '/settings/profile') perCall.push(0);
      if (isPageRead(request)) perCall[perCall.length - 1] = (perCall.at(-1) ?? 0) + 1;
    }
    return perCall;
  }

  it('waits at least 30 seconds before every page read: the session check, the sales, and an import', async () => {
    site.items = ['7101', '7102', '7103', '7104', '7105', '7106', '7107'].map((id) => item(id));
    site.orders = [
      ...['9101', '9102', '9103', '9104', '9105'].map((id) => order(id)),
      ...['9106', '9107'].map((id) => order(id, { state: 'completed' })),
    ];
    const from = site.requests.length;
    // The session check, then the first sale check: the sales history, over several calls.
    expect(await runPhone()).toBe(2);
    const importId = await startImport();
    // The wardrobe's page, three new listings a call.
    expect(await runPhone()).toBe(3);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['listings_read', 'error_code'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ listings_read: 7, error_code: null });

    // Every call was a read at Vinted's read pace, with time for its waits in each step.
    expect(calls.length).toBeGreaterThan(5);
    for (const call of calls) {
      expect(call.pacing.actionDelayMs).toEqual(VINTED_READ_PACING.actionDelayMs);
      expect(call.stepTimeoutMs).toBe(
        STEP_TIMEOUT_MS + READS_PER_STEP * VINTED_READ_PACING.actionDelayMs[1],
      );
    }
    expect(VINTED_READ_PACING.actionDelayMs[0]).toBe(VINTED_READ_GAP_MS);
    expect(VINTED_READ_GAP_MS).toBe(30_000);

    // Half a minute of waiting before each page read, the first of each call included.
    const gaps = gapsBetweenPageReads(from);
    expect(gaps.reads).toBeGreaterThan(20);
    expect(gaps.shortest).toBeGreaterThanOrEqual(VINTED_READ_GAP_MS);

    // No call made more page reads than a call is given, and the reads only read.
    const perCall = pageReadsPerCall(from);
    expect(perCall).toHaveLength(calls.length);
    expect(Math.max(...perCall)).toBeLessThanOrEqual(VINTED_READS_PER_CALL);
    expect(site.requests.slice(from).every((request) => request.method === 'GET')).toBe(true);
  });

  it('keeps the same pace on a connection Listora only reads', async () => {
    await runPhone();
    await db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('id', '=', connectionId)
      .execute();
    site.orders = [order('9201')];
    const from = site.requests.length;
    const before = calls.length;
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' });
    expect(await runPhone()).toBe(1);
    const made = calls.slice(before);
    expect(made.length).toBeGreaterThan(0);
    for (const call of made) {
      expect(call.readOnly).toBe(true);
      expect(call.pacing.actionDelayMs).toEqual(VINTED_READ_PACING.actionDelayMs);
    }
    expect(gapsBetweenPageReads(from).shortest).toBeGreaterThanOrEqual(VINTED_READ_GAP_MS);
  });

  it("keeps the last two of the hour's fifteen runs from the reads Listora makes on its own", async () => {
    await runPhone();
    site.items = [item('7301')];
    // Thirteen runs this hour: what is left is kept for the seller and a delist after a sale.
    const used = (await runCount()) + 11;
    await db
      .insertInto('automation_run')
      .values(
        Array.from({ length: 11 }, () => ({
          account_id: accountId,
          connection_id: connectionId,
          marketplace: 'vinted' as const,
          purpose: 'operation' as const,
          script: 'earlier',
          host: 'phone' as const,
          finished_at: new Date(),
          outcome: 'succeeded' as const,
        })),
      )
      .execute();
    expect(used).toBe(settings.profiles.vinted.limits.runsPerHour - 2);
    const importId = await startImport();
    const from = site.requests.length;
    await runPhone();
    // The import's page is a read of Listora's own: it waits, and Vinted is not read.
    expect(site.requests.slice(from).filter(isPageRead)).toEqual([]);
    expect(await runCount()).toBe(used);
    expect(await work()).toEqual([{ purpose: 'listing_import' }]);
    // Once the hour has room again, the same page is read.
    await db
      .deleteFrom('automation_run')
      .where('account_id', '=', accountId)
      .where('script', '=', 'earlier')
      .execute();
    await db
      .updateTable('phone_work')
      .set({ due_at: new Date() })
      .where('account_id', '=', accountId)
      .execute();
    expect(await runPhone()).toBe(1);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['listings_read'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ listings_read: 1 });
  });

  it('stops at a check she is not there for: nothing else runs on Vinted until she links it again', async () => {
    // Linked and checked; an import and a sale check are then asked for.
    await runPhone();
    site.items = ['7201', '7202'].map((id) => item(id));
    const importId = await startImport();
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' });

    // Vinted's check on the next read, with nobody there to complete it.
    site.injectFault({ action: 'health', fault: { type: 'datadome' }, times: 50 });
    const from = site.requests.length;
    const runsBefore = await runCount();
    await runPhone();

    // The read stopped at the check, on its first page, and read nothing past it.
    const reads = site.requests.slice(from).filter(isPageRead);
    expect(reads).toEqual([{ method: 'GET', path: '/settings/profile', status: 403 }]);
    expect(await runCount()).toBe(runsBefore + 1);
    // The session is gone, in Vinted's own words for what she does next.
    expect(await connection()).toMatchObject({ status: 'reauth_required' });
    expect(
      await db
        .selectFrom('marketplace_connection')
        .select(['last_error', 'last_error_code'])
        .where('id', '=', connectionId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ last_error: VINTED_CHECK_MESSAGES.captcha, last_error_code: 'captcha' });
    expect(VINTED_CHECK_MESSAGES.captcha).toContain('tap Relink next to Vinted');
    // One task tells her so, in the same words.
    const tasks = await db
      .selectFrom('user_task')
      .select(['kind', 'payload'])
      .where('account_id', '=', accountId)
      .execute();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ kind: 'reconnect' });
    expect(JSON.stringify(tasks[0]?.payload)).toContain(VINTED_CHECK_MESSAGES.captcha);

    // Nothing else runs on Vinted, however often the device asks, and whatever is asked for.
    const stopped = site.requests.length;
    for (let asks = 0; asks < 5; asks += 1) expect(await runPhone()).toBe(0);
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' }).catch(
      () => undefined,
    );
    expect(await runPhone()).toBe(0);
    expect(site.requests.length).toBe(stopped);
    expect(await runCount()).toBe(runsBefore + 1);
    // The import that was waiting says why, and nothing of it is tried again.
    expect(
      await db
        .selectFrom('listing_import')
        .select(['listings_read'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ listings_read: 0 });

    // She links Vinted again, on Vinted's own page: the check there is hers. Reads go on.
    site.clearFaults();
    await link(site.issueSession('Invented.Member'));
    expect(await runPhone()).toBeGreaterThan(0);
    expect(await connection()).toMatchObject({ status: 'connected' });
    expect(site.requests.length).toBeGreaterThan(stopped);
  });

  it('ends the session at a check she put off, after showing it to her once', async () => {
    await runPhone();
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' });
    site.injectFault({ action: 'health', fault: { type: 'datadome' }, times: 50 });
    const from = site.requests.length;
    await runPhone(['declined']);
    expect(site.requests.slice(from).filter(isPageRead)).toHaveLength(1);
    expect(await connection()).toMatchObject({ status: 'reauth_required' });
    expect(await runPhone()).toBe(0);
  });

  it('goes on when she completed the check herself, and stops for good when it comes back', async () => {
    await runPhone();
    // Completed once: the call starts over on the page past the check.
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' });
    site.injectFault({ action: 'health', fault: { type: 'datadome' } });
    expect(await runPhone(['completed'])).toBe(1);
    expect(await connection()).toMatchObject({ status: 'connected' });

    // It comes back after she completed it: she is not asked a second time, and Vinted stops.
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' });
    site.injectFault({ action: 'health', fault: { type: 'datadome' }, times: 50 });
    const from = site.requests.length;
    await runPhone(['completed', 'completed', 'completed']);
    expect(site.requests.slice(from).filter(isPageRead)).toHaveLength(2);
    expect(await connection()).toMatchObject({ status: 'reauth_required' });
    expect(await runPhone()).toBe(0);
  });

  it('ends the session all the same when older scripts answer "stopped for a check"', async () => {
    await runPhone();
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'vinted' });
    const run = await claim();
    const call = run?.call ?? null;
    if (run === null || call === null) throw new Error('no call to answer');
    // What scripts from before the rule answer for a check the seller was not there for.
    await answerPhoneCall(phone, {
      accountId,
      deviceId,
      runId: run.id,
      index: call.index,
      answer: {
        type: 'ran',
        result: {
          ok: false,
          mutated: false,
          steps: ['open your profile settings'],
          failure: {
            kind: 'error',
            step: 'open your profile settings',
            code: 'stopped_for_check',
            message: 'the page showed a captcha for the seller to complete',
            retryAfterMs: null,
            screenshotKey: null,
          },
        },
      },
    });
    expect(await connection()).toMatchObject({ status: 'reauth_required' });
    const from = site.requests.length;
    for (let asks = 0; asks < 3; asks += 1) expect(await runPhone()).toBe(0);
    expect(site.requests.length).toBe(from);
    expect((await work()).filter((one) => one.purpose !== 'sale_check')).toEqual([]);
  });
});
