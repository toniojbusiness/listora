/**
 * Every photo of a Poshmark listing (docs/features/imports.md, "Photos the list does not
 * show"), end to end as processes: real Postgres, the fake Poshmark and the fake Depop sites, a
 * real worker process (which settles imports, records sales, and adds photos), and the seller's
 * device as the installed app is: it runs the runtime script the server hands it
 * (`getPhoneRuntime`, the phone bundle), called as `listoraPhone.run`, through the app's message
 * handler, at the runtime version of the build on the seller's iPad.
 *
 * The fake closet's list shows only each listing's cover photo, as the first import of a real
 * closet with listings found (2026-12-16: one photo for each of its 62 listings). A listing's
 * own page shows them all. Every listing, code, and client is invented.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  answerPhoneCall,
  claimPhoneRun,
  enqueueSaleCheck,
  FakeDepopSite,
  FakePoshmark,
  linkAutomationSession,
  loadAutomationSettings,
  MAX_PHOTO_READS,
  phoneWorkAdapters,
  readPhoneBundle,
  type AutomationSettings,
  type PhoneWorkDependencies,
} from '@listora/automation';
import { TestPhone } from '@listora/automation/testing';
import { LocalTokenVault, SessionVault, type SessionCookie } from '@listora/connections';
import type { Db } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import { ImportRefusedError, startListingImport } from '@listora/imports';
import { createLogger, sha256Hex } from '@listora/shared';
import { startNodeProcess, type StartedProcess } from '@listora/testing';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerEntry = fileURLToPath(new URL('main.ts', import.meta.url));
const logger = createLogger({ service: 'test', level: 'silent' });
/** The runtime version of the app installed on the seller's iPad (commit a4e732bd). */
const INSTALLED_RUNTIME = 3;
/** The scripts that build runs as reads, by name (its `PhoneReadOnlyGuard.readScripts`). */
const INSTALLED_READ_SCRIPTS = [
  'read',
  'health',
  'orders',
  'listings',
  'labels',
  'offers',
  'offer',
];

type Shop = 'depop' | 'poshmark';

describe("every photo of a Poshmark listing (processes, the fake shops, the installed app's script path)", () => {
  let database: MigratedDatabase;
  let db: Db;
  let depop: FakeDepopSite;
  let poshmark: FakePoshmark;
  const phones: TestPhone[] = [];
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let storageDir: string;
  let worker: StartedProcess | undefined;
  /** The script the server hands the app, the one the device runs every call with. */
  let runtime: string;
  const tokenKey = randomBytes(32);
  const vault = new SessionVault({ vault: new LocalTokenVault(tokenKey), logger });

  beforeAll(async () => {
    database = await createMigratedDatabase('poshmark_photos', { jobQueue: true, max: 8 });
    db = database.db;
    depop = await FakeDepopSite.start();
    poshmark = await FakePoshmark.start();
    storageDir = await mkdtemp(join(tmpdir(), 'listora-poshmark-photos-'));
    runtime = (await readPhoneBundle()).source;
    const sites = { FAKE_DEPOP_SITE_URL: depop.url, FAKE_POSHMARK_URL: poshmark.url };
    settings = loadAutomationSettings(sites);
    phone = {
      db,
      adapters: phoneWorkAdapters(
        settings,
        { fakeMarketplaceUrl: undefined, ebay: undefined, depop: undefined },
        logger,
      ),
      profiles: settings.profiles,
      vault,
      policy: { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 },
      saleChecks: settings.saleChecks,
      logger,
      stepTimeoutMs: 8_000,
      callTimeoutMs: 60_000,
      blockedRecheckMs: 60_000,
    };
    worker = startNodeProcess(workerEntry, {
      PATH: process.env['PATH'],
      DATABASE_URL: database.scratch.url,
      ...sites,
      MARKETPLACE_FEATURES: 'all',
      TOKEN_ENCRYPTION_KEY: tokenKey.toString('base64'),
      STORAGE_LOCAL_DIR: storageDir,
      AI_PROVIDER: 'fake',
      LOG_LEVEL: 'info',
    });
    await worker.waitForLog((line) => line['msg'] === 'worker ready', 30_000);
  }, 90_000);

  afterAll(async () => {
    await worker?.stop('SIGTERM');
    for (const device of phones) await device.close();
    await depop.close();
    await poshmark.close();
    await database.close();
    await rm(storageDir, { recursive: true, force: true });
  }, 60_000);

  interface Seller {
    accountId: string;
    deviceId: string;
    name: string;
    device: TestPhone;
    sessions: Record<Shop, SessionCookie>;
    connections: Partial<Record<Shop, string>>;
    /** Every call her device was handed, with the purpose of its run. */
    calls: { purpose: string; script: string; only: number; readOnly: boolean }[];
  }

  async function newSeller(name: string): Promise<Seller> {
    const accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `poshmark-photos-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    const { id: deviceId } = await db
      .insertInto('app_device')
      .values({
        account_id: accountId,
        installation_id: crypto.randomUUID(),
        user_id: userId,
        name: "Sam's iPad",
        platform: 'ios',
        runtime_version: INSTALLED_RUNTIME,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sessions = { depop: depop.issueSession(name), poshmark: poshmark.issueSession(name) };
    const device = await TestPhone.start([sessions.depop, sessions.poshmark], { runtime });
    phones.push(device);
    return { accountId, deviceId, name, device, sessions, connections: {}, calls: [] };
  }

  async function link(seller: Seller, marketplace: Shop, readOnly = false): Promise<string> {
    const { connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles[marketplace] },
      {
        accountId: seller.accountId,
        marketplace,
        cookies: [seller.sessions[marketplace]],
        deviceId: seller.deviceId,
      },
    );
    if (readOnly) {
      await db
        .updateTable('marketplace_connection')
        .set({ read_only: true })
        .where('id', '=', connectionId)
        .execute();
    }
    seller.connections[marketplace] = connectionId;
    return connectionId;
  }

  /**
   * The device's loop, until nothing is due for it. `answer` stands in for the device's own run
   * of a call (a device whose scripts are older).
   */
  async function runPhone(
    seller: Seller,
    answer: (input: unknown) => Promise<unknown> = (input) => seller.device.run(input),
  ): Promise<void> {
    for (;;) {
      let run = await claimPhoneRun(phone, db, {
        accountId: seller.accountId,
        deviceId: seller.deviceId,
        runtimeVersion: INSTALLED_RUNTIME,
      });
      if (run === null) return;
      while (run.call !== null) {
        const input = run.call.input as unknown as {
          call: { script: string; only?: string[] };
          readOnly?: boolean;
        };
        seller.calls.push({
          purpose: run.purpose,
          script: input.call.script,
          only: input.call.only?.length ?? 0,
          readOnly: input.readOnly === true,
        });
        run = await answerPhoneCall(phone, {
          accountId: seller.accountId,
          deviceId: seller.deviceId,
          runId: run.id,
          index: run.call.index,
          answer: await answer(run.call.input),
        });
      }
    }
  }

  /** Whether nothing of the seller's is due, being read, or being settled. */
  async function quiet(seller: Seller): Promise<boolean> {
    const [work, imports, events, jobs] = await Promise.all([
      db
        .selectFrom('phone_work')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .where('due_at', '<=', new Date())
        .execute(),
      db
        .selectFrom('listing_import')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .where('status', '<>', 'finished')
        .execute(),
      db
        .selectFrom('inbound_event')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .where('processed_at', 'is', null)
        .execute(),
      // The worker's jobs for the account: photos to fetch and process among them.
      sql<{ count: string }>`
        select count(*)::text as count from graphile_worker._private_jobs
        where payload->>'accountId' = ${seller.accountId}
      `.execute(db),
    ]);
    return (
      work.length + imports.length + events.length === 0 && Number(jobs.rows[0]?.count ?? '0') === 0
    );
  }

  /** Runs the device while the worker works, until nothing of the seller's is left to do. */
  async function settle(
    seller: Seller,
    answer?: (input: unknown) => Promise<unknown>,
  ): Promise<void> {
    const deadline = Date.now() + 120_000;
    let calm = 0;
    while (calm < 2) {
      await runPhone(seller, answer);
      calm = (await quiet(seller)) ? calm + 1 : 0;
      if (Date.now() > deadline) {
        throw new Error(`the seller's work did not settle\n${worker?.output(40) ?? ''}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  /** A sync of one shop, as the app asks for one: its sales, then its listings. */
  async function sync(
    seller: Seller,
    marketplace: Shop,
    answer?: (input: unknown) => Promise<unknown>,
  ): Promise<void> {
    const connectionId = seller.connections[marketplace] ?? '';
    await settle(seller, answer);
    await enqueueSaleCheck(db, { accountId: seller.accountId, connectionId, marketplace });
    try {
      await startListingImport(db, { accountId: seller.accountId, marketplace });
    } catch (error) {
      if (!(error instanceof ImportRefusedError)) throw error;
    }
    await settle(seller, answer);
  }

  /** The next visit for photos comes due, as it does five minutes after the one before. */
  async function fiveMinutesLater(seller: Seller): Promise<boolean> {
    const moved = await db
      .updateTable('phone_work')
      .set({ due_at: new Date() })
      .where('account_id', '=', seller.accountId)
      .where('purpose', '=', 'listing_photos')
      .executeTakeFirst();
    return moved.numUpdatedRows > 0n;
  }

  /** Her items by title: what she set on each, and its photos in order. */
  async function items(seller: Seller) {
    const rows = await db
      .selectFrom('inventory_item as item')
      .leftJoin('client', (on) =>
        on
          .onRef('client.account_id', '=', 'item.account_id')
          .onRef('client.id', '=', 'item.client_id'),
      )
      .select((eb) => [
        'item.title',
        'item.ownership',
        'client.code_letters as client',
        'item.client_code',
        'item.list_price_cents',
        'item.description',
        eb
          .selectFrom('photo')
          .select(
            sql<
              { id: string; sha256: string; position: number }[]
            >`coalesce(jsonb_agg(jsonb_build_object('id', photo.id, 'sha256', photo.sha256, 'position', photo.position) order by photo.position), '[]')`.as(
              'photos',
            ),
          )
          .whereRef('photo.account_id', '=', 'item.account_id')
          .whereRef('photo.item_id', '=', 'item.id')
          .as('photos'),
      ])
      .where('item.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .execute();
    return new Map(rows.map((row) => [row.title ?? '', { ...row, photos: row.photos ?? [] }]));
  }

  /** The files a Poshmark listing shows, cover first, as the item's photos name them. */
  async function shown(listingId: string, count: number): Promise<string[]> {
    const hashes: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const response = await fetch(`${poshmark.url}/media/${listingId}-${String(index)}.jpg`);
      hashes.push(sha256Hex(new Uint8Array(await response.arrayBuffer())));
    }
    return hashes;
  }

  /** The listing pages the closet's owner's device opened since `from`. */
  const listingPagesSince = (from: number) =>
    poshmark.requests.slice(from).filter((request) => request.action === 'listing').length;

  /** Every request a shop got since `from` that could change something there. */
  const writesSince = (requests: readonly { method: string; path: string }[], from: number) =>
    requests
      .slice(from)
      .filter((request) => request.method !== 'GET' && request.method !== 'HEAD')
      .map((request) => `${request.method} ${request.path}`);

  it("brings in every photo of a new listing, in the listing's order, and reads its own page once", async () => {
    const seller = await newSeller('invented_photos_new');
    const on = (title: string, photoSizes: number[]) =>
      poshmark.seed({ seller: seller.name, title, priceCents: 2400, photoSizes });
    const dress = on('Linen shirt dress', [21, 22, 23, 24]);
    const tee = on('Striped tee', [25]);
    const from = poshmark.requests.length;
    await link(seller, 'poshmark', true);
    await sync(seller, 'poshmark');

    const first = await items(seller);
    expect(first.get('Linen shirt dress')?.photos.map((photo) => photo.sha256)).toEqual(
      await shown(dress, 4),
    );
    expect(first.get('Striped tee')?.photos.map((photo) => photo.sha256)).toEqual(
      await shown(tee, 1),
    );
    // One read of each new listing's own page, in the import's own visit.
    expect(listingPagesSince(from)).toBe(2);

    // Read again: Listora has both, so the list is all it reads, and nothing changes. Not even
    // the tee's page, whose one photo is all it has.
    const again = poshmark.requests.length;
    await sync(seller, 'poshmark');
    await fiveMinutesLater(seller);
    await settle(seller);
    expect(listingPagesSince(again)).toBe(0);
    expect(await items(seller)).toEqual(first);
    expect(seller.calls.every((call) => INSTALLED_READ_SCRIPTS.includes(call.script))).toBe(true);
    expect(writesSince(poshmark.requests, from)).toEqual([]);
  }, 240_000);

  it('fills in the photos of the items the closet list alone made, a few per visit, and leaves everything else as she has it', async () => {
    const seller = await newSeller('invented_photos_before');
    // Her Depop shop, in Listora first: a jacket she sells for a client.
    depop.seed({
      seller: seller.name,
      description: 'Denim jacket\nLight wash.\n\nJR001',
      priceCents: 4500,
      photos: ['jacket.jpg'],
    });
    await link(seller, 'depop');
    await sync(seller, 'depop');

    // Her closet: the jacket again under its code, garments that are only there, and boots
    // that sold there before she linked it.
    const on = (title: string, photoSizes: number[], description = 'Listed by hand.') =>
      poshmark.seed({ seller: seller.name, title, description, priceCents: 3000, photoSizes });
    const p = {
      jacket: on('Jean jacket light blue', [31, 32, 33], 'Lined.\n\nJR001'),
      skirt: on('Pleated midi skirt', [34, 35, 36, 37], 'Lined.\n\nTW002'),
      hat: on('Wool beret', [38]),
      scarf: on('Silk square scarf', [39, 40]),
      belt: on('Braided belt', [41, 42, 43]),
      boots: on('Ankle boots', [44, 45, 46]),
    };
    // More than one visit reads.
    const others = Array.from({ length: 7 }, (_, index) =>
      on(`Plain tee number ${String(index + 1)}`, [50 + 2 * index, 51 + 2 * index]),
    );
    poshmark.sell(p.boots);
    const soldAt = poshmark.listing(p.boots)?.inventoryChangedAt.getTime() ?? 0;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, soldAt + 1_500 - Date.now())));

    // The closet as it was first read, before a listing's own page was read: every item came
    // from the list alone, with its cover. No listing's page shows its listing meanwhile.
    poshmark.inject({ action: 'listing', fault: { type: 'not_shown_yet' }, times: 1_000 });
    await link(seller, 'poshmark', true);
    await sync(seller, 'poshmark');
    poshmark.clearFaults();
    // And, as then, nothing had asked for any listing's page.
    await db
      .deleteFrom('phone_work')
      .where('account_id', '=', seller.accountId)
      .where('purpose', '=', 'listing_photos')
      .execute();
    await db
      .updateTable('marketplace_listing')
      .set({ photos_read_at: null, photos_tried_at: null })
      .where('account_id', '=', seller.accountId)
      .execute();
    const thin = await items(seller);
    for (const title of ['Pleated midi skirt', 'Wool beret', 'Silk square scarf', 'Ankle boots']) {
      expect(thin.get(title)?.photos, title).toHaveLength(1);
    }
    // The jacket's listing joined the item she had, which keeps its own photo.
    expect([...thin.keys()]).not.toContain('Jean jacket light blue');
    expect(thin.get('Denim jacket')?.photos).toHaveLength(1);

    // What she did since: a photo of her own in place of the scarf's, and one more on the belt.
    const scarf = thin.get('Silk square scarf')?.photos[0]?.id ?? '';
    await db
      .updateTable('photo')
      .set({ sha256: 'ab'.repeat(32), phash: '0123456789abcdef' })
      .where('id', '=', scarf)
      .execute();
    const belt = await db
      .selectFrom('photo')
      .selectAll()
      .where('id', '=', thin.get('Braided belt')?.photos[0]?.id ?? '')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('photo')
      .values({
        account_id: belt.account_id,
        item_id: belt.item_id,
        position: 1,
        role: 'detail',
        storage_key: `${belt.storage_key}-hers`,
        sha256: 'cd'.repeat(32),
        phash: 'fedcba9876543210',
      })
      .execute();
    const before = await items(seller);
    const depopFrom = depop.requests.length;
    const poshmarkFrom = poshmark.requests.length;
    seller.calls.length = 0;

    // A device whose scripts are older than the read answers a page of the list: no listing's
    // page is read, nothing is marked, and nothing changes.
    await sync(seller, 'poshmark', (input) => {
      const { call, ...rest } = input as { call: { only?: string[] } };
      if (call.only === undefined) return seller.device.run(input);
      // Such a script knows nothing of the listings the call names, nor of their own pages.
      const held = poshmark.listings().map((listing) => listing.id);
      return seller.device.run({ ...rest, call: { ...call, only: undefined, held } });
    });
    expect(listingPagesSince(poshmarkFrom)).toBe(0);
    expect(await items(seller)).toEqual(before);

    // The app as installed, with the script the server hands it: a few listings' own pages
    // after each sync, the next ones five minutes later, until none is left.
    await sync(seller, 'poshmark');
    while (await fiveMinutesLater(seller)) await settle(seller);
    const after = await items(seller);
    const hashes = (title: string) => after.get(title)?.photos.map((photo) => photo.sha256);

    // Each item the list alone made has its listing's photos, cover first, in its order.
    expect(hashes('Pleated midi skirt')).toEqual(await shown(p.skirt, 4));
    expect(hashes('Wool beret')).toEqual(await shown(p.hat, 1));
    for (const [index, id] of others.entries()) {
      expect(hashes(`Plain tee number ${String(index + 1)}`)).toEqual(await shown(id, 2));
    }
    // The sold item too, as many as a sold item keeps.
    expect(hashes('Ankle boots')).toEqual(await shown(p.boots, 3));

    // Her setup, untouched: the item she had before the listing joined it, the photo she put
    // in place, and the item she added a photo to keep exactly the photos they had.
    for (const title of ['Denim jacket', 'Silk square scarf', 'Braided belt']) {
      expect(after.get(title), title).toEqual(before.get(title));
    }
    // And of every item: its client, code, price, title, and text are what they were, and
    // the photos it had are still its first ones, the same rows in the same places.
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [title, was] of before) {
      const now = after.get(title);
      expect({ ...now, photos: [] }, title).toEqual({ ...was, photos: [] });
      expect(now?.photos.slice(0, was.photos.length), title).toEqual(was.photos);
    }

    // Each listing's page once (the skirt, the beret, the scarf, the tees, the boots), a few
    // per visit, by the script the installed app runs as a read, on a shop Listora only reads.
    expect(listingPagesSince(poshmarkFrom)).toBe(11);
    const visits = seller.calls.filter((call) => call.purpose === 'listing_photos');
    expect(visits.map((call) => [call.script, call.only, call.readOnly])).toEqual([
      // The older scripts' answer, which named no page read.
      ['listings', MAX_PHOTO_READS, true],
      ['listings', MAX_PHOTO_READS, true],
      ['listings', 11 - MAX_PHOTO_READS, true],
    ]);
    expect(seller.calls.every((call) => INSTALLED_READ_SCRIPTS.includes(call.script))).toBe(true);
    expect(writesSince(poshmark.requests, poshmarkFrom)).toEqual([]);
    expect(writesSince(depop.requests, depopFrom)).toEqual([]);

    // Nothing is read for photos twice: later syncs open no listing's page.
    const settled = poshmark.requests.length;
    await sync(seller, 'poshmark');
    await fiveMinutesLater(seller);
    await settle(seller);
    expect(listingPagesSince(settled)).toBe(0);
    expect(await items(seller)).toEqual(after);
  }, 300_000);

  it("waits while her runs leave no room, goes behind a sync's own reads, and tries a page it could not read a day later", async () => {
    const seller = await newSeller('invented_photos_room');
    const on = (title: string, photoSizes: number[]) =>
      poshmark.seed({ seller: seller.name, title, priceCents: 2600, photoSizes });
    const skirt = on('Corduroy skirt', [71, 72, 73]);
    const cardigan = on('Wool cardigan', [74, 75]);
    // Both from the list alone, as before a listing's own page was read.
    poshmark.inject({ action: 'listing', fault: { type: 'not_shown_yet' }, times: 1_000 });
    const connectionId = await link(seller, 'poshmark');
    await sync(seller, 'poshmark');
    poshmark.clearFaults();
    await db
      .deleteFrom('phone_work')
      .where('account_id', '=', seller.accountId)
      .where('purpose', '=', 'listing_photos')
      .execute();
    await db
      .updateTable('marketplace_listing')
      .set({ photos_read_at: null, photos_tried_at: null })
      .where('account_id', '=', seller.accountId)
      .execute();
    const photoCount = async (title: string) =>
      (await items(seller)).get(title)?.photos.length ?? 0;

    // An hour in which the shop already had the runs the open app's own reads may take
    // (half of Poshmark's 60): the visit waits, and no listing's page is opened.
    const busy = await db
      .insertInto('automation_run')
      .values(
        Array.from({ length: 30 }, () => ({
          account_id: seller.accountId,
          connection_id: connectionId,
          marketplace: 'poshmark' as const,
          purpose: 'sale_check' as const,
          script: 'orders',
          host: 'phone' as const,
          finished_at: new Date(),
          outcome: 'succeeded' as const,
        })),
      )
      .returning('id')
      .execute();
    const from = poshmark.requests.length;
    await sync(seller, 'poshmark');
    expect(listingPagesSince(from)).toBe(0);
    const waiting = await db
      .selectFrom('phone_work')
      .select(['purpose', 'priority', 'due_at'])
      .where('account_id', '=', seller.accountId)
      .execute();
    expect(waiting.map((work) => work.purpose)).toEqual(['listing_photos']);
    expect(waiting[0]?.due_at.getTime()).toBeGreaterThan(Date.now() + 60_000);

    // The hour has room again. A sync's own reads go first, then the visit, in which the first
    // listing's page (the cardigan's, the newest) is one Listora can't read: the other gets its
    // photos, and that one waits.
    await db
      .deleteFrom('automation_run')
      .where(
        'id',
        'in',
        busy.map((run) => run.id),
      )
      .execute();
    seller.calls.length = 0;
    await fiveMinutesLater(seller);
    const connection = seller.connections.poshmark ?? '';
    await enqueueSaleCheck(db, {
      accountId: seller.accountId,
      connectionId: connection,
      marketplace: 'poshmark',
    });
    await startListingImport(db, { accountId: seller.accountId, marketplace: 'poshmark' });
    poshmark.inject({ action: 'listing', fault: { type: 'redesign' } });
    await settle(seller);
    expect(seller.calls.map((call) => call.purpose)).toEqual([
      'sale_check',
      'listing_import',
      'listing_photos',
    ]);
    expect(await photoCount('Corduroy skirt')).toBe(3);
    expect(await photoCount('Wool cardigan')).toBe(1);

    // Not again with the next syncs, the same day.
    const tried = poshmark.requests.length;
    await sync(seller, 'poshmark');
    expect(await fiveMinutesLater(seller)).toBe(false);
    expect(listingPagesSince(tried)).toBe(0);

    // A day later it is read with the sync, and the cardigan has its photos.
    await db
      .updateTable('marketplace_listing')
      .set({ photos_tried_at: new Date(Date.now() - 25 * 3_600_000) })
      .where('account_id', '=', seller.accountId)
      .where('photos_tried_at', 'is not', null)
      .execute();
    await sync(seller, 'poshmark');
    while (await fiveMinutesLater(seller)) await settle(seller);
    expect(
      (await items(seller)).get('Corduroy skirt')?.photos.map((photo) => photo.sha256),
    ).toEqual(await shown(skirt, 3));
    expect((await items(seller)).get('Wool cardigan')?.photos.map((photo) => photo.sha256)).toEqual(
      await shown(cardigan, 2),
    );
  }, 300_000);
});
