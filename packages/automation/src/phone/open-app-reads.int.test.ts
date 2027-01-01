/**
 * Reading an open app's marketplaces again (docs/features/sync.md, "While the app stays open"),
 * on real Postgres: which devices the worker's dispatcher asks, for what, and when. A device
 * that waits for work is asked for a sale check and a read of its listings once each one's time
 * came; one that does not wait, a marketplace in the cloud, a connection that needs a relink,
 * and a read that is not live for the seller get nothing; nothing is queued twice; a read-only
 * shop is read like any other; and the reads stop where half of the seller's runs are used.
 *
 * The rule's arithmetic is in open-app-reads.test.ts; the phone running what is queued here,
 * through the API as the installed app does, is in the API's open-app.int.test.ts.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Db, Marketplace } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import {
  createMarketplaceAdapters,
  useMarketplaceFeatures,
  type AdapterLookup,
} from '@listora/marketplaces';

import { NoBrowserSessions } from '../adapter/sessions.ts';
import { createAutomationAdapters } from '../adapters.ts';
import { AutomationDispatcher } from '../dispatch.ts';
import { queueImportPage } from '../imports/schedule.ts';
import { enqueueSaleCheck } from '../sale-checks/schedule.ts';
import { loadAutomationSettings, type AutomationSettings } from '../settings.ts';
import { silentLogger, stubPhotos } from '../test-support.ts';
import {
  dueOpenAppReads,
  notePhoneWaiting,
  OPEN_APP_READ_INTERVAL_MS,
  openAppReadDelayMs,
  type OpenAppRead,
} from './open-app-reads.ts';
import { PHONE_RUNTIME_VERSION } from './runtime.ts';

const MINUTE = 60_000;
const [MIN, MAX] = OPEN_APP_READ_INTERVAL_MS;

describe("reading an open app's marketplaces again (real Postgres)", () => {
  let database: MigratedDatabase;
  let db: Db;
  let settings: AutomationSettings;
  let adapters: AdapterLookup;
  let accountId: string;
  let userId: string;
  let deviceId: string;
  /** When the seller opened the app and it synced: every read below last started then. */
  let opened: Date;

  beforeAll(async () => {
    database = await createMigratedDatabase('open_app_reads', { jobQueue: true });
    db = database.db;
    settings = loadAutomationSettings({});
    adapters = createMarketplaceAdapters({
      fakeMarketplaceUrl: undefined,
      ebay: undefined,
      depop: undefined,
      automation: createAutomationAdapters({
        settings,
        sessions: NoBrowserSessions,
        photos: stubPhotos,
        logger: silentLogger,
      }),
    }).lookup;
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    accountId = await insertAccount(db);
    ({ id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `open-app-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow());
    deviceId = await device('An iPad');
    opened = new Date(Date.now() - MINUTE);
  });

  async function device(name: string): Promise<string> {
    const row = await db
      .insertInto('app_device')
      .values({
        account_id: accountId,
        installation_id: crypto.randomUUID(),
        user_id: userId,
        name,
        platform: 'ios',
        runtime_version: PHONE_RUNTIME_VERSION,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /**
   * A marketplace linked on the device, synced when the app opened: its sale check started then,
   * and so did the read of its listings, which took `pages` pages.
   */
  async function linked(
    marketplace: Marketplace,
    options: {
      runsOn?: 'phone' | 'cloud';
      readOnly?: boolean;
      status?: 'connected' | 'degraded' | 'reauth_required';
      pages?: number;
      onDevice?: string | null;
      /** When the seller asked for its reads; `null` for a connection older than that record. */
      asked?: Date | null;
    } = {},
  ): Promise<string> {
    const runsOn = options.runsOn ?? 'phone';
    const status = options.status ?? 'connected';
    const { id } = await db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId,
        marketplace,
        mode: 'automation',
        status,
        // A connection that needs a relink holds no session.
        token_ciphertext: status === 'reauth_required' ? null : Buffer.from('sealed'),
        runs_on: runsOn,
        read_only: options.readOnly ?? false,
        reads_asked_at: options.asked === undefined ? opened : options.asked,
        phone_device_id:
          runsOn === 'cloud' ? null : options.onDevice === undefined ? deviceId : options.onDevice,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('sale_check_schedule')
      .values({
        account_id: accountId,
        connection_id: id,
        marketplace,
        next_check_at: new Date(opened.getTime() + 12 * 60 * MINUTE),
        next_reason: 'scheduled',
        last_started_at: opened,
      })
      .execute();
    await db
      .insertInto('listing_import')
      .values({
        account_id: accountId,
        connection_id: id,
        marketplace,
        host: runsOn === 'phone' ? 'phone' : 'runner',
        status: 'finished',
        pages_read: options.pages ?? 1,
        created_at: opened,
        read_at: opened,
        finished_at: opened,
      })
      .execute();
    return id;
  }

  /** Runs of the connection that count against its limits, `minutesAgo` before the app opened. */
  async function ran(
    connectionId: string,
    marketplace: Marketplace,
    count: number,
    options: { purpose?: 'operation' | 'sale_check' | 'import'; minutesAgo?: number } = {},
  ): Promise<void> {
    if (count === 0) return;
    const at = new Date(opened.getTime() - (options.minutesAgo ?? 0) * MINUTE);
    await db
      .insertInto('automation_run')
      .values(
        Array.from({ length: count }, () => ({
          account_id: accountId,
          connection_id: connectionId,
          marketplace,
          purpose: options.purpose ?? ('operation' as const),
          script: 'earlier',
          host: 'phone' as const,
          started_at: at,
          finished_at: at,
          outcome: 'succeeded' as const,
        })),
      )
      .execute();
  }

  const waiting = () => notePhoneWaiting(db, { accountId, deviceId });
  const limits = () =>
    Object.fromEntries(
      Object.entries(settings.profiles).map(([marketplace, profile]) => [
        marketplace,
        profile.limits,
      ]),
    ) as Parameters<typeof dueOpenAppReads>[1]['limits'];
  const listReads = () =>
    Object.fromEntries(
      Object.entries(settings.profiles).map(([marketplace, profile]) => [
        marketplace,
        profile.listRead,
      ]),
    ) as NonNullable<Parameters<typeof dueOpenAppReads>[1]['listReads']>;
  /** The reads due for this seller, `ms` after the app opened. */
  const due = async (ms: number): Promise<OpenAppRead[]> =>
    (
      await dueOpenAppReads(db, {
        at: new Date(opened.getTime() + ms),
        limits: limits(),
        listReads: listReads(),
      })
    ).filter((read) => read.accountId === accountId);

  /**
   * Pages of the connection's list of listings loaded `minutesAgo` before the app opened, as
   * reads that are one visit record them: each read's first page a run, the rest none.
   */
  async function listPagesLoaded(
    connectionId: string,
    marketplace: Marketplace,
    pages: number,
    options: { minutesAgo?: number; reads?: number } = {},
  ): Promise<void> {
    const at = new Date(opened.getTime() - (options.minutesAgo ?? 0) * MINUTE);
    const reads = options.reads ?? 1;
    await db
      .insertInto('automation_run')
      .values(
        Array.from({ length: pages * reads }, (_, index) => ({
          account_id: accountId,
          connection_id: connectionId,
          marketplace,
          purpose: 'import' as const,
          script: 'list listings',
          host: 'phone' as const,
          started_at: at,
          finished_at: at,
          outcome: 'succeeded' as const,
          continues_session: index % pages !== 0,
        })),
      )
      .execute();
  }
  const work = async () =>
    (
      await db
        .selectFrom('phone_work')
        .select(['marketplace', 'purpose'])
        .where('account_id', '=', accountId)
        .orderBy('marketplace')
        .orderBy('purpose')
        .execute()
    ).map((row) => `${row.marketplace}:${row.purpose}`);

  /** The dispatcher as the worker builds it, its clock `ms` after the app opened. */
  function dispatcher(clock: { ms: number }) {
    const started: string[] = [];
    const dispatch = new AutomationDispatcher({
      db,
      launcher: { kind: 'none', ensureRunning: () => Promise.resolve() },
      storage: { delete: () => Promise.resolve() } as never,
      logger: silentLogger,
      adapters,
      deferUnsupportedMs: settings.saleChecks.maxIntervalMs,
      profiles: settings.profiles,
      // As `@listora/imports` starts one: the import, and its first page handed to the device.
      startListingRead: async (target) => {
        const connection = await db
          .selectFrom('marketplace_connection')
          .select('id')
          .where('account_id', '=', target.accountId)
          .where('marketplace', '=', target.marketplace)
          .executeTakeFirstOrThrow();
        const created = await db
          .insertInto('listing_import')
          .values({
            account_id: target.accountId,
            connection_id: connection.id,
            marketplace: target.marketplace,
            host: 'phone',
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await queueImportPage(db, {
          accountId: target.accountId,
          importId: created.id,
          connectionId: connection.id,
          marketplace: target.marketplace,
        });
        if (target.accountId === accountId) started.push(target.marketplace);
        return true;
      },
      now: () => opened.getTime() + clock.ms,
    });
    return { dispatch: () => dispatch.dispatch(), started };
  }

  it('asks a waiting device for a sale check and a read of the listings once 10 to 15 minutes passed, not before', async () => {
    const connectionId = await linked('depop');
    await waiting();
    const wait = openAppReadDelayMs(connectionId, opened);
    expect(await due(0)).toEqual([]);
    expect(await due(MIN - 1)).toEqual([]);
    expect(await due(wait - 1)).toEqual([]);
    const both = { accountId, connectionId, marketplace: 'depop', sales: true, listings: true };
    expect(await due(wait)).toEqual([both]);
    expect(await due(MAX)).toEqual([both]);

    // Each read keeps its own time: listings the seller's sync read 5 minutes ago wait.
    await sql`
      update listing_import set created_at = ${new Date(opened.getTime() + 10 * MINUTE)}
      where account_id = ${accountId}
    `.execute(db);
    expect(await due(MAX)).toEqual([{ ...both, listings: false }]);
    // And a sale check that never started is due at once.
    await sql`
      update sale_check_schedule set last_started_at = null where account_id = ${accountId}
    `.execute(db);
    expect(await due(0)).toEqual([{ ...both, listings: false }]);
  });

  it('asks nothing of a device that does not wait for work', async () => {
    const connectionId = await linked('depop');
    // The app was never opened here since (no wait was ever noted).
    expect(await due(MAX)).toEqual([]);
    // It waited a minute ago and no more: the app was closed, or left for another.
    await waiting();
    expect(await due(MAX)).toHaveLength(1);
    await sql`
      update app_device set waiting_at = now() - interval '1 minute' where id = ${deviceId}
    `.execute(db);
    expect(await due(MAX)).toEqual([]);
    // A claim is no wait: the app also claims while it is closed (a background refresh).
    await sql`update app_device set last_seen_at = now() where id = ${deviceId}`.execute(db);
    expect(await due(MAX)).toEqual([]);

    // Another device of the seller's waits: this marketplace does not run there.
    const other = await device('An iPhone');
    await notePhoneWaiting(db, { accountId, deviceId: other });
    expect(await due(MAX)).toEqual([]);
    // Nor a marketplace no device holds.
    await db
      .updateTable('marketplace_connection')
      .set({ phone_device_id: null })
      .where('id', '=', connectionId)
      .execute();
    await waiting();
    expect(await due(MAX)).toEqual([]);

    // The dispatcher queues nothing for it either.
    const { dispatch, started } = dispatcher({ ms: MAX });
    await dispatch();
    expect(await work()).toEqual([]);
    expect(started).toEqual([]);
  });

  it('leaves a marketplace in the cloud and one that needs a relink alone', async () => {
    await linked('ebay', { runsOn: 'cloud' });
    await linked('mercari', { status: 'reauth_required' });
    const degraded = await linked('depop', { status: 'degraded' });
    await waiting();
    expect((await due(MAX)).map((read) => read.connectionId)).toEqual([degraded]);
  });

  it("asks for no read of a Vinted connection from before its reads went on, until the seller asks; another shop's old connection is read as before", async () => {
    const vinted = await linked('vinted', { asked: null });
    const depop = await linked('depop', { asked: null });
    await waiting();
    useMarketplaceFeatures('verified');
    try {
      const { dispatch, started } = dispatcher({ ms: MAX });
      await dispatch();
      expect(await work()).toEqual(['depop:listing_import', 'depop:sale_check']);
      expect(started).toEqual(['depop']);
      // No other way in: a sale check asked for by anything is not queued either.
      expect(
        await enqueueSaleCheck(db, { accountId, connectionId: vinted, marketplace: 'vinted' }),
      ).toBe(false);

      await db
        .updateTable('marketplace_connection')
        .set({ reads_asked_at: new Date() })
        .where('id', '=', vinted)
        .execute();
      expect((await due(MAX)).map((read) => read.connectionId).sort()).toEqual(
        [depop, vinted].sort(),
      );
    } finally {
      useMarketplaceFeatures('all');
    }
  });

  it('asks for no read that is not live for the seller, and for every built one in Test mode', async () => {
    const depop = await linked('depop');
    const vinted = await linked('vinted');
    const ebay = await linked('ebay');
    await waiting();
    useMarketplaceFeatures('verified');
    try {
      // Depop's sales and listings passed live, and Vinted's are on by the owner's decision;
      // nothing of eBay's is read yet.
      const live = await due(MAX);
      expect(live.map((read) => read.connectionId).sort()).toEqual([depop, vinted].sort());
      expect(live.every((read) => read.sales && read.listings)).toBe(true);
      const { dispatch, started } = dispatcher({ ms: MAX });
      await dispatch();
      expect(await work()).toEqual([
        'depop:listing_import',
        'depop:sale_check',
        'vinted:listing_import',
        'vinted:sale_check',
      ]);
      expect([...started].sort()).toEqual(['depop', 'vinted']);

      // The owner's account in Test mode runs every built read.
      await db
        .updateTable('account')
        .set({ test_mode: true })
        .where('id', '=', accountId)
        .execute();
      expect((await due(MAX)).map((read) => read.connectionId)).toContain(ebay);
    } finally {
      useMarketplaceFeatures('all');
    }
  });

  it('never queues a read twice, whoever asked first', async () => {
    const connectionId = await linked('depop');
    await waiting();
    const clock = { ms: MAX };
    const { dispatch, started } = dispatcher(clock);
    await dispatch();
    expect(await work()).toEqual(['depop:listing_import', 'depop:sale_check']);
    expect(started).toEqual(['depop']);
    // The device has not claimed them a minute later: the same two wait, and no second import.
    clock.ms += MINUTE;
    await dispatch();
    clock.ms += MINUTE;
    await dispatch();
    expect(await work()).toEqual(['depop:listing_import', 'depop:sale_check']);
    expect(started).toEqual(['depop']);
    expect(
      await db
        .selectFrom('listing_import')
        .select('status')
        .where('connection_id', '=', connectionId)
        .orderBy('created_at')
        .execute(),
    ).toEqual([{ status: 'finished' }, { status: 'reading' }]);

    // A check the seller's Sync now queued is the one the dispatcher finds waiting.
    await db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    expect(await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' })).toBe(
      true,
    );
    await dispatch();
    expect(await work()).toEqual(['depop:sale_check']);
  });

  it('reads a read-only shop like any other, and queues nothing that could change it', async () => {
    const connectionId = await linked('depop', { readOnly: true });
    await waiting();
    expect(await due(MAX)).toEqual([
      { accountId, connectionId, marketplace: 'depop', sales: true, listings: true },
    ]);
    const { dispatch } = dispatcher({ ms: MAX });
    await dispatch();
    // A sale check and a page of an import: reads only, as a sync queues them.
    expect(await work()).toEqual(['depop:listing_import', 'depop:sale_check']);
    const operations = await db
      .selectFrom('marketplace_operation')
      .select('id')
      .where('account_id', '=', accountId)
      .execute();
    expect(operations).toEqual([]);
  });

  it("stops at half of the seller's runs an hour and a day, the sale check last, where each page of the list is a run (Mercari)", async () => {
    // Mercari allows 30 runs an hour and 200 a day; this shop's listings take 3 pages to read.
    const connectionId = await linked('mercari', { pages: 3 });
    await waiting();
    const reads = async () => {
      const [read] = await due(MAX);
      return read === undefined ? 'nothing' : { sales: read.sales, listings: read.listings };
    };
    expect(await reads()).toEqual({ sales: true, listings: true });

    // The seller listed six items this hour: the 3 pages no longer fit beside the hour's sale
    // checks, the sale check does.
    await ran(connectionId, 'mercari', 6);
    expect(await reads()).toEqual({ sales: true, listings: true });
    await ran(connectionId, 'mercari', 1);
    expect(await reads()).toEqual({ sales: true, listings: false });
    // 14 runs this hour leave room for the check, 15 for nothing: the other 15 stay theirs.
    await ran(connectionId, 'mercari', 7);
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'mercari', 1);
    expect(await reads()).toBe('nothing');
    const { dispatch, started } = dispatcher({ ms: MAX });
    await dispatch();
    expect(await work()).toEqual([]);
    expect(started).toEqual([]);

    // The day: 100 runs earlier today, none in the last hour.
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await ran(connectionId, 'mercari', 99, { minutesAgo: 180 });
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'mercari', 1, { minutesAgo: 180 });
    expect(await reads()).toBe('nothing');
  });

  it("stops at half of the seller's runs an hour and a day, the sale check last, with a read of a shop of 1,500 listings one run (Depop)", async () => {
    // Depop allows 60 runs an hour and 400 a day; this shop's listings take 63 pages to read.
    const connectionId = await linked('depop', { pages: 63 });
    await waiting();
    const reads = async () => {
      const [read] = await due(MAX);
      return read === undefined ? 'nothing' : { sales: read.sales, listings: read.listings };
    };
    expect(await reads()).toEqual({ sales: true, listings: true });

    // 23 runs of her own this hour: the check, the read as one run, and the hour's five sale
    // checks to come make 30. One more, and the read no longer fits; the sale check does.
    await ran(connectionId, 'depop', 23);
    expect(await reads()).toEqual({ sales: true, listings: true });
    await ran(connectionId, 'depop', 1);
    expect(await reads()).toEqual({ sales: true, listings: false });
    // 29 runs this hour leave room for the check, 30 for nothing: the other 30 stay theirs.
    await ran(connectionId, 'depop', 5);
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'depop', 1);
    expect(await reads()).toBe('nothing');
    const { dispatch, started } = dispatcher({ ms: MAX });
    await dispatch();
    expect(await work()).toEqual([]);
    expect(started).toEqual([]);

    // A run that continued a visit was part of its run and never counted.
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await ran(connectionId, 'depop', 29);
    await sql`
      insert into automation_run
        (account_id, connection_id, marketplace, purpose, script, host, continues_session)
      select ${accountId}, ${connectionId}, 'depop', 'operation', 'read-back', 'phone', true
      from generate_series(1, 5)
    `.execute(db);
    expect(await reads()).toEqual({ sales: true, listings: false });

    // The day: 200 runs earlier today, none in the last hour.
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await ran(connectionId, 'depop', 199, { minutesAgo: 180 });
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'depop', 1, { minutesAgo: 180 });
    expect(await reads()).toBe('nothing');
    // Runs older than a day are gone from both.
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await ran(connectionId, 'depop', 300, { minutesAgo: 25 * 60 });
    expect(await reads()).toEqual({ sales: true, listings: true });
  });

  it("reads an open app's Vinted again inside Vinted's own, smaller limits", async () => {
    // Vinted allows 15 runs an hour and 100 a day: these reads may fill 7 and 50 of them, and
    // 3 of the hour's are kept for its sale checks.
    expect(settings.profiles.vinted.limits).toMatchObject({ runsPerHour: 15, runsPerDay: 100 });
    const connectionId = await linked('vinted');
    await waiting();
    const reads = async () => {
      const [read] = await due(MAX);
      return read === undefined ? 'nothing' : { sales: read.sales, listings: read.listings };
    };
    // Not before its 10 to 15 minutes passed; then both, a wardrobe that reads in one call.
    expect(await due(MIN - 1)).toEqual([]);
    expect(await due(MAX)).toEqual([
      { accountId, connectionId, marketplace: 'vinted', sales: true, listings: true },
    ]);
    // Three runs this hour still leave the listings their call beside the sale checks; a
    // fourth does not, and from the seventh on nothing is asked: the other eight stay hers.
    await ran(connectionId, 'vinted', 3);
    expect(await reads()).toEqual({ sales: true, listings: true });
    await ran(connectionId, 'vinted', 1);
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'vinted', 2);
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'vinted', 1);
    expect(await reads()).toBe('nothing');
    const { dispatch, started } = dispatcher({ ms: MAX });
    await dispatch();
    expect(await work()).toEqual([]);
    expect(started).toEqual([]);

    // A wardrobe whose last read took four calls (new listings come three a call) is read
    // again only in an hour with nothing else in it.
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await db
      .updateTable('listing_import')
      .set({ pages_read: 4 })
      .where('connection_id', '=', connectionId)
      .execute();
    expect(await reads()).toEqual({ sales: true, listings: true });
    await ran(connectionId, 'vinted', 1);
    expect(await reads()).toEqual({ sales: true, listings: false });

    // The day: half of its hundred.
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await ran(connectionId, 'vinted', 49, { minutesAgo: 180 });
    expect(await reads()).toEqual({ sales: true, listings: false });
    await ran(connectionId, 'vinted', 1, { minutesAgo: 180 });
    expect(await reads()).toBe('nothing');
  });

  it('pages a large shop through about once an hour and at most 1,000 pages a day, every page of the list counted, whoever asked for its read', async () => {
    const connectionId = await linked('depop', { pages: 63 });
    await waiting();
    const listings = async () => (await due(MAX))[0]?.listings ?? false;
    const forget = () =>
      db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();

    // The read on opening the app loaded the shop's 63 pages (her own sync's: they count the
    // same). 63 more would make 126 of the hour's 90, so the timer's read waits; the sale
    // check goes.
    await listPagesLoaded(connectionId, 'depop', 63);
    expect(await due(MAX)).toEqual([
      { accountId, connectionId, marketplace: 'depop', sales: true, listings: false },
    ]);
    // Once 27 or fewer of them are inside the hour, the whole read fits again.
    await forget();
    await listPagesLoaded(connectionId, 'depop', 28);
    await listPagesLoaded(connectionId, 'depop', 35, { minutesAgo: 61 });
    expect(await listings()).toBe(false);
    await forget();
    await listPagesLoaded(connectionId, 'depop', 27);
    await listPagesLoaded(connectionId, 'depop', 36, { minutesAgo: 61 });
    expect(await listings()).toBe(true);

    // The day: 14 whole reads earlier today leave room for a 15th, 15 for none.
    await forget();
    await listPagesLoaded(connectionId, 'depop', 63, { minutesAgo: 120, reads: 14 });
    expect(await listings()).toBe(true);
    await listPagesLoaded(connectionId, 'depop', 63, { minutesAgo: 120 });
    expect(await listings()).toBe(false);
    // Each of those reads was one run of the day's 400, not 63.
    const counted = await db
      .selectFrom('automation_run')
      .select((eb) => eb.fn.countAll<string>().as('runs'))
      .where('connection_id', '=', connectionId)
      .where('continues_session', '=', false)
      .executeTakeFirstOrThrow();
    expect(Number(counted.runs)).toBe(15);
  });

  it("reads a shop with more pages than the hour's whole, once the hour held none of its pages", async () => {
    // 100 pages: 2,400 listings on Depop, as many as one read takes.
    const connectionId = await linked('depop', { pages: 100 });
    await waiting();
    const listings = async () => (await due(MAX))[0]?.listings ?? false;
    expect(await listings()).toBe(true);
    await listPagesLoaded(connectionId, 'depop', 1);
    expect(await listings()).toBe(false);
    await db.deleteFrom('automation_run').where('account_id', '=', accountId).execute();
    await listPagesLoaded(connectionId, 'depop', 100, { minutesAgo: 61 });
    expect(await listings()).toBe(true);
  });

  it("goes on with the other shops when one shop's read cannot be asked for", async () => {
    await linked('depop');
    await linked('mercari');
    await waiting();
    const failing = new AutomationDispatcher({
      db,
      launcher: { kind: 'none', ensureRunning: () => Promise.resolve() },
      storage: { delete: () => Promise.resolve() } as never,
      logger: silentLogger,
      adapters,
      deferUnsupportedMs: settings.saleChecks.maxIntervalMs,
      profiles: settings.profiles,
      startListingRead: (target) =>
        target.marketplace === 'depop'
          ? Promise.reject(new Error('the import could not start'))
          : Promise.resolve(false),
      now: () => opened.getTime() + MAX,
    });
    await failing.dispatch();
    expect(await work()).toEqual(['depop:sale_check', 'mercari:sale_check']);
  });
});
