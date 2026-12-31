/**
 * Depop listings the seller marked as sold by hand, end to end as processes
 * (docs/features/sales.md, "Sold outside the marketplace"): real Postgres, the fake Depop and
 * the fake Poshmark sites, a real worker process (which makes the sold items and records the
 * sales), and the phone runtime in headless Chromium standing in for the app's web view, at the
 * runtime version of the app installed on the seller's iPad.
 *
 * A garment that sold somewhere else leaves no receipt on Depop: the seller marks its listing
 * as sold there by hand. Such a listing is in neither the receipts a sale check reads nor the
 * listings for sale an import reads, so Listora never had it. Now the connection's sold
 * listings are read once, and each one Depop says she marked as sold becomes a sold item with
 * what Depop still shows of it: no sale, no sale price, no fee.
 *
 * First for a shop linked now; then for one linked before this existed, whose items she has
 * sorted by hand since (the catch-up read, once); then with her Poshmark closet, where the same
 * garment's sale is: one item, with that sale's price, fees, and day, whichever shop is read
 * first. Every listing, code, and client is invented.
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
  phoneWorkAdapters,
  type AutomatedMarketplace,
  type AutomationSettings,
  type PhoneWorkDependencies,
} from '@listora/automation';
import { TestPhone } from '@listora/automation/testing';
import { LocalTokenVault, SessionVault, type SessionCookie } from '@listora/connections';
import type { Db } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import { ImportRefusedError, startListingImport } from '@listora/imports';
import { createLogger } from '@listora/shared';
import { startNodeProcess, type StartedProcess } from '@listora/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerEntry = fileURLToPath(new URL('main.ts', import.meta.url));
const logger = createLogger({ service: 'test', level: 'silent' });
const DAY = 86_400_000;
/** The runtime version of the app installed on the seller's iPad (commit a4e732bd). */
const INSTALLED_RUNTIME = 3;

describe('listings marked as sold by hand (processes, the fake Depop and Poshmark, the phone runtime)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let depop: FakeDepopSite;
  let poshmark: FakePoshmark;
  const phones: TestPhone[] = [];
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let storageDir: string;
  let worker: StartedProcess | undefined;
  const tokenKey = randomBytes(32);
  const vault = new SessionVault({ vault: new LocalTokenVault(tokenKey), logger });

  beforeAll(async () => {
    database = await createMigratedDatabase('sold_outside', { jobQueue: true, max: 8 });
    db = database.db;
    depop = await FakeDepopSite.start();
    poshmark = await FakePoshmark.start();
    storageDir = await mkdtemp(join(tmpdir(), 'listora-sold-outside-'));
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
      // What every seller gets: Depop's and Poshmark's reads are on for all of them.
      MARKETPLACE_FEATURES: 'verified',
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
    userId: string;
    deviceId: string;
    name: string;
    device: TestPhone;
    sessions: Record<'depop' | 'poshmark', SessionCookie>;
    connections: Partial<Record<AutomatedMarketplace, string>>;
  }

  async function newSeller(name: string): Promise<Seller> {
    const accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `sold-outside-${accountId}` })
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
    const device = await TestPhone.start([sessions.depop, sessions.poshmark]);
    phones.push(device);
    return { accountId, userId, deviceId, name, device, sessions, connections: {} };
  }

  async function link(seller: Seller, marketplace: 'depop' | 'poshmark'): Promise<string> {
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
    seller.connections[marketplace] = connectionId;
    return connectionId;
  }

  /** The phone's loop, until nothing waits for it: the scripts it ran. */
  async function runPhone(seller: Seller): Promise<string[]> {
    const scripts: string[] = [];
    for (;;) {
      let run = await claimPhoneRun(phone, db, {
        accountId: seller.accountId,
        deviceId: seller.deviceId,
        runtimeVersion: INSTALLED_RUNTIME,
      });
      if (run === null) return scripts;
      while (run.call !== null) {
        scripts.push(`${run.marketplace}: ${run.call.input.name}`);
        const output = await seller.device.run(run.call.input);
        run = await answerPhoneCall(phone, {
          accountId: seller.accountId,
          deviceId: seller.deviceId,
          runId: run.id,
          index: run.call.index,
          answer: output,
        });
      }
    }
  }

  async function until<T>(
    seller: Seller,
    read: () => Promise<T>,
    done: (value: T) => boolean,
    what: string,
    timeoutMs = 120_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await runPhone(seller);
      const value = await read();
      if (done(value)) return value;
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for ${what}: ${JSON.stringify(value)}\n${worker?.output(40) ?? ''}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  const newestImport = (seller: Seller, marketplace: AutomatedMarketplace) =>
    db
      .selectFrom('listing_import')
      .selectAll()
      .where('account_id', '=', seller.accountId)
      .where('marketplace', '=', marketplace)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();

  /** Whether nothing of the seller's is still being read or recorded. */
  async function quiet(seller: Seller): Promise<boolean> {
    const [work, imports, events] = await Promise.all([
      db.selectFrom('phone_work').select('id').where('account_id', '=', seller.accountId).execute(),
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
    ]);
    return work.length + imports.length + events.length === 0;
  }

  /** A sync of one shop, as the app asks for one: its sales, then its listings. */
  async function sync(seller: Seller, marketplace: 'depop' | 'poshmark') {
    const connectionId = seller.connections[marketplace] ?? '';
    const before = await newestImport(seller, marketplace);
    await enqueueSaleCheck(db, { accountId: seller.accountId, connectionId, marketplace });
    try {
      await startListingImport(db, { accountId: seller.accountId, marketplace });
    } catch (error) {
      if (!(error instanceof ImportRefusedError)) throw error;
    }
    await until(
      seller,
      async () => ({ row: await newestImport(seller, marketplace), quiet: await quiet(seller) }),
      (state) => state.row?.id !== before?.id && state.row?.status === 'finished' && state.quiet,
      `the ${marketplace} sync`,
    );
  }

  /** Her items with what she set on each, each one's photos, and its sale when it has one. */
  async function items(seller: Seller) {
    return db
      .selectFrom('inventory_item as item')
      .leftJoin('client', (on) =>
        on
          .onRef('client.account_id', '=', 'item.account_id')
          .onRef('client.id', '=', 'item.client_id'),
      )
      .select((eb) => [
        'item.id',
        'item.title',
        'item.status',
        'item.ownership',
        'client.code_letters as client',
        'item.client_code',
        'item.list_price_cents',
        'item.description',
        eb
          .selectFrom('photo')
          .select((photo) => photo.fn.agg<string[]>('array_agg', ['photo.sha256']).as('photos'))
          .whereRef('photo.account_id', '=', 'item.account_id')
          .whereRef('photo.item_id', '=', 'item.id')
          .as('photos'),
      ])
      .where('item.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .orderBy('item.id')
      .execute();
  }

  /** What she set on each item, without the status a sale moves: her setup. */
  const setup = async (seller: Seller) =>
    (await items(seller)).map((item) => ({ ...item, status: undefined }));

  const brief = async (seller: Seller) =>
    (await items(seller)).map((item) => [
      item.title,
      item.status,
      item.ownership,
      item.client,
      item.client_code,
      item.list_price_cents,
    ]);

  const listings = (seller: Seller) =>
    db
      .selectFrom('marketplace_listing as listing')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select([
        'item.title',
        'listing.marketplace',
        'listing.status',
        'listing.price_cents',
        'listing.ended_at',
        'listing.sold_unrecorded_at',
      ])
      .where('listing.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .orderBy('listing.marketplace')
      .orderBy('listing.created_at')
      .execute();

  const sales = (seller: Seller) =>
    db
      .selectFrom('sale')
      .innerJoin('sale_item', 'sale_item.sale_id', 'sale.id')
      .innerJoin('inventory_item as item', 'item.id', 'sale_item.item_id')
      .select([
        'sale.id',
        'item.title',
        'sale.marketplace',
        'sale.detection_source',
        'sale.sold_at',
        'sale_item.sale_price_cents',
      ])
      .where('sale.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .orderBy('sale.marketplace')
      .execute();

  const fees = (seller: Seller, saleId: string) =>
    db
      .selectFrom('fee_line')
      .select(['kind', 'amount_cents'])
      .where('account_id', '=', seller.accountId)
      .where('sale_id', '=', saleId)
      .execute();

  /** The connection's one read of the listings she marked as sold by hand, as it is recorded. */
  const soldElsewhereRead = (seller: Seller) =>
    db
      .selectFrom('sale_check_schedule')
      .select(['sold_elsewhere_read_at', 'sold_elsewhere_found', 'sold_elsewhere_attempts'])
      .where('account_id', '=', seller.accountId)
      .where('marketplace', '=', 'depop')
      .executeTakeFirstOrThrow();

  const writes = (requests: readonly { method: string; path: string }[], from: number) =>
    requests
      .slice(from)
      .filter((request) => request.method !== 'GET' && request.method !== 'HEAD')
      .map((request) => `${request.method} ${request.path}`);

  /**
   * Her Depop shop as she built it by hand: a tee and a jacket for sale, a scarf a Depop buyer
   * bought, and three listings she marked as sold herself because the garments sold somewhere
   * else: a skirt of one client's, a blouse of another's, and a lamp of her own with no code.
   */
  function herDepop(name: string) {
    const on = (description: string, priceCents: number, photo: string) =>
      depop.seed({ seller: name, description, priceCents, photos: [photo] });
    const d = {
      tee: on('Band tee\nSoft cotton.\n\nJR001\n\n#band', 2200, 't.jpg'),
      jacket: on('Denim jacket\nLight wash.\n\nJR002', 4500, 'j.jpg'),
      scarf: on('Wool scarf\nSoft and warm.\n\nTW001', 1800, 's.jpg'),
      skirt: on('Plaid skirt\nPleated, lined.\n\nJR003\n\n#plaid', 2800, 'k.jpg'),
      blouse: on('Silk blouse\nNever worn.\n\nTW002', 3200, 'b.jpg'),
      lamp: on('Brass desk lamp\nWorks well.', 1500, 'l.jpg'),
    };
    depop.sell(d.scarf, new Date(Date.now() - 20 * DAY));
    depop.purchaseStatus(d.scarf, 'shipped');
    depop.markAsSold(d.skirt, new Date(Date.now() - 12 * DAY));
    depop.markAsSold(d.blouse, new Date(Date.now() - 9 * DAY));
    depop.markAsSold(d.lamp, new Date(Date.now() - 40 * DAY));
    return d;
  }

  it('brings in a listing she marked as sold by hand before linking as a sold item with no sale: the listed price kept, no sale price, and only reads', async () => {
    const seller = await newSeller('invented_marked');
    const d = herDepop(seller.name);
    const from = depop.requests.length;
    await link(seller, 'depop');
    await sync(seller, 'depop');

    // The three she marked as sold are sold items, each its client's by its code, with the
    // price its listing shows as the listed price.
    expect(await brief(seller)).toEqual([
      ['Band tee', 'listed', 'client', 'JR', 'JR001', 2200],
      ['Brass desk lamp', 'sold', 'own', null, null, 1500],
      ['Denim jacket', 'listed', 'client', 'JR', 'JR002', 4500],
      ['Plaid skirt', 'sold', 'client', 'JR', 'JR003', 2800],
      ['Silk blouse', 'sold', 'client', 'TW', 'TW002', 3200],
      ['Wool scarf', 'shipped', 'client', 'TW', 'TW001', 1800],
    ]);
    // Each with its photo and its text.
    const all = await items(seller);
    expect(all.every((item) => (item.photos ?? []).length === 1)).toBe(true);
    expect(all.find((item) => item.title === 'Plaid skirt')?.description).toBe(
      'Plaid skirt\nPleated, lined.\n\nJR003',
    );
    // One sale, the one Depop has a receipt for. Nothing was invented for the other three: no
    // sale, so no sale price, no fee, and no sold day.
    expect(
      (await sales(seller)).map((sale) => [sale.title, sale.marketplace, sale.sale_price_cents]),
    ).toEqual([['Wool scarf', 'depop', 1800]]);
    // Their Depop listings are sold since the day she marked them, at the price they showed.
    const marked = (await listings(seller)).filter((listing) =>
      ['Plaid skirt', 'Silk blouse', 'Brass desk lamp'].includes(listing.title ?? ''),
    );
    expect(marked.map((listing) => [listing.title, listing.status, listing.price_cents])).toEqual([
      ['Brass desk lamp', 'sold', 1500],
      ['Plaid skirt', 'sold', 2800],
      ['Silk blouse', 'sold', 3200],
    ]);
    expect(marked.map((listing) => listing.ended_at?.toISOString())).toEqual([
      depop.product(d.lamp)?.updatedAt.toISOString(),
      depop.product(d.skirt)?.updatedAt.toISOString(),
      depop.product(d.blouse)?.updatedAt.toISOString(),
    ]);
    expect(marked.every((listing) => listing.sold_unrecorded_at !== null)).toBe(true);
    expect(await soldElsewhereRead(seller)).toMatchObject({
      sold_elsewhere_found: 3,
      sold_elsewhere_attempts: 0,
    });

    // A second sync changes nothing: the read ran once, and nothing is made twice.
    const before = await items(seller);
    const read = await soldElsewhereRead(seller);
    await sync(seller, 'depop');
    expect(await items(seller)).toEqual(before);
    expect(await soldElsewhereRead(seller)).toEqual(read);
    expect(await sales(seller)).toHaveLength(1);

    // Her shop was only ever read.
    expect(writes(depop.requests, from)).toEqual([]);
    expect(depop.product(d.skirt)?.status).toBe('MARKED_AS_SOLD');
  }, 300_000);

  it('reads them once for a shop linked before, and leaves every item she has exactly as she set it', async () => {
    const seller = await newSeller('invented_linked_before');
    const d = herDepop(seller.name);
    await link(seller, 'depop');
    // Linked before this existed: its first sale check read her receipts and nothing else.
    await db
      .updateTable('sale_check_schedule')
      .set({ sold_elsewhere_read_at: new Date(), sold_elsewhere_found: 0 })
      .where('account_id', '=', seller.accountId)
      .execute();
    await sync(seller, 'depop');
    expect((await brief(seller)).map(([title]) => title)).toEqual([
      'Band tee',
      'Denim jacket',
      'Wool scarf',
    ]);

    // Her setup since: the jacket moved to her own stock, the tee's code typed anew, a price
    // and a text of her own, and a client added by hand whose letters a marked listing carries.
    const { id: tw } = await db
      .selectFrom('client')
      .select('id')
      .where('account_id', '=', seller.accountId)
      .where('code_letters', '=', 'TW')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('client')
      .set({ name: 'Invented Tilda', details_needed: false })
      .where('id', '=', tw)
      .execute();
    await db
      .updateTable('inventory_item')
      .set({ ownership: 'own', client_id: null, client_code: null })
      .where('account_id', '=', seller.accountId)
      .where('title', '=', 'Denim jacket')
      .execute();
    await db
      .updateTable('inventory_item')
      .set({ client_code: 'JR040', list_price_cents: 2600, description: 'Her own words.' })
      .where('account_id', '=', seller.accountId)
      .where('title', '=', 'Band tee')
      .execute();
    const before = await setup(seller);
    const clientsBefore = await db
      .selectFrom('client')
      .select(['id', 'name', 'code_letters', 'details_needed', 'sales_count_from_day'])
      .where('account_id', '=', seller.accountId)
      .orderBy('number')
      .execute();
    const from = depop.requests.length;

    // The deploy: every connection that exists is owed the read, once.
    await db
      .updateTable('sale_check_schedule')
      .set({ sold_elsewhere_read_at: null, sold_elsewhere_found: null })
      .where('account_id', '=', seller.accountId)
      .execute();
    await sync(seller, 'depop');

    // The three she marked as sold came in, sold, each its client's by its code.
    expect(await brief(seller)).toEqual([
      ['Band tee', 'listed', 'client', 'JR', 'JR040', 2600],
      ['Brass desk lamp', 'sold', 'own', null, null, 1500],
      ['Denim jacket', 'listed', 'own', null, null, 4500],
      ['Plaid skirt', 'sold', 'client', 'JR', 'JR003', 2800],
      ['Silk blouse', 'sold', 'client', 'TW', 'TW002', 3200],
      ['Wool scarf', 'shipped', 'client', 'TW', 'TW001', 1800],
    ]);
    // Every item she had is exactly as she set it: its client, code, price, text, and photos.
    const kept = ['Band tee', 'Denim jacket', 'Wool scarf'];
    expect((await setup(seller)).filter((item) => kept.includes(item.title ?? ''))).toEqual(before);
    // And so are her clients: none added, renamed, or moved.
    expect(
      await db
        .selectFrom('client')
        .select(['id', 'name', 'code_letters', 'details_needed', 'sales_count_from_day'])
        .where('account_id', '=', seller.accountId)
        .orderBy('number')
        .execute(),
    ).toEqual(clientsBefore);
    // The catch-up rode on the sync's own sale check, which read the sales since its last one
    // as always: no second read of her whole history.
    const checks = await db
      .selectFrom('sale_check_run')
      .select(['kind', 'since', 'orders_seen', 'new_orders', 'outcome'])
      .where('account_id', '=', seller.accountId)
      .orderBy('started_at')
      .execute();
    expect(checks.map((check) => [check.kind, check.since === null, check.new_orders])).toEqual([
      ['scheduled', true, 1],
      ['scheduled', false, 0],
    ]);
    expect(await soldElsewhereRead(seller)).toMatchObject({ sold_elsewhere_found: 3 });

    // Run twice, it changes nothing: another sync, and the read owed once more.
    const after = await items(seller);
    await sync(seller, 'depop');
    expect(await items(seller)).toEqual(after);
    await db
      .updateTable('sale_check_schedule')
      .set({ sold_elsewhere_read_at: null, sold_elsewhere_found: null })
      .where('account_id', '=', seller.accountId)
      .execute();
    await sync(seller, 'depop');
    expect(await items(seller)).toEqual(after);
    expect(await sales(seller)).toHaveLength(1);
    expect(await listings(seller)).toHaveLength(6);

    expect(writes(depop.requests, from)).toEqual([]);
    expect(depop.product(d.blouse)?.status).toBe('MARKED_AS_SOLD');
  }, 300_000);

  it('picks up a listing she marked as sold later, that Listora never held, at a sync a day after, and leaves every item she has as it is', async () => {
    const seller = await newSeller('invented_marked_later');
    herDepop(seller.name);
    await link(seller, 'depop');
    await sync(seller, 'depop');
    const before = await items(seller);

    // Listed and marked as sold between two syncs: no page of a sync ever showed it.
    const hat = depop.seed({
      seller: seller.name,
      description: 'Straw hat\nWide brim.\n\nJR009',
      priceCents: 1900,
      photos: ['h.jpg'],
    });
    const markedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    depop.markAsSold(hat, markedAt);
    const from = depop.requests.length;
    await sync(seller, 'depop');
    // Within a day of the last look nothing asks her sold list for it.
    expect((await items(seller)).map((item) => item.title)).not.toContain('Straw hat');

    await db
      .updateTable('sale_check_schedule')
      .set({ sold_elsewhere_read_at: new Date(Date.now() - 2 * DAY) })
      .where('account_id', '=', seller.accountId)
      .execute();
    await sync(seller, 'depop');
    const after = await items(seller);
    expect(after.filter((item) => item.title !== 'Straw hat')).toEqual(before);
    expect(after.find((item) => item.title === 'Straw hat')).toMatchObject({
      status: 'sold',
      client: 'JR',
      client_code: 'JR009',
      list_price_cents: 1900,
    });
    expect((await listings(seller)).find((listing) => listing.title === 'Straw hat')).toMatchObject(
      { status: 'sold', price_cents: 1900, ended_at: markedAt },
    );
    // No sale is made up, nothing on Depop changed, and the next sync adds nothing.
    expect((await sales(seller)).map((sale) => sale.title)).toEqual(['Wool scarf']);
    expect(writes(depop.requests, from)).toEqual([]);
    await sync(seller, 'depop');
    expect(await items(seller)).toEqual(after);
  }, 240_000);

  it('makes one item of a garment marked as sold on Depop and sold on Poshmark, with the Poshmark sale as its price, fees, and day, whichever shop is read first', async () => {
    // Poshmark first: the blouse's sale is in Listora when Depop's marked listing arrives.
    const first = await newSeller('invented_closet_first');
    herDepop(first.name);
    const blouse = poshmark.seed({
      seller: first.name,
      title: 'Ivory top',
      description: 'Dressy.\n\nTW002',
      priceCents: 3500,
      photoSizes: [13],
    });
    poshmark.sell(blouse);
    await linkCloset(first, blouse);
    await sync(first, 'poshmark');
    expect(await brief(first)).toEqual([['Ivory top', 'sold', 'client', 'TW', 'TW002', 3500]]);
    const sold = await setup(first);
    await link(first, 'depop');
    await sync(first, 'depop');
    // One blouse: the Poshmark item, as it was, with the Depop listing on it.
    const items1 = await brief(first);
    expect(items1.filter(([title]) => title === 'Silk blouse')).toEqual([]);
    expect(items1.find(([title]) => title === 'Ivory top')).toEqual([
      'Ivory top',
      'sold',
      'client',
      'TW',
      'TW002',
      3500,
    ]);
    expect((await setup(first)).filter((item) => item.title === 'Ivory top')).toEqual(sold);
    expect(
      (await listings(first))
        .filter((listing) => listing.title === 'Ivory top')
        .map((listing) => [listing.marketplace, listing.status]),
    ).toEqual([
      ['depop', 'sold'],
      ['poshmark', 'sold'],
    ]);
    expect(
      (await sales(first))
        .filter((sale) => sale.title === 'Ivory top')
        .map((sale) => [sale.marketplace, sale.sale_price_cents]),
    ).toEqual([['poshmark', 3500]]);

    // Depop first: the blouse is a sold item with no sale when Poshmark's sale arrives.
    const second = await newSeller('invented_depop_first');
    herDepop(second.name);
    await link(second, 'depop');
    await sync(second, 'depop');
    const outside = (await setup(second)).filter((item) => item.title === 'Silk blouse');
    expect(outside).toHaveLength(1);
    const later = poshmark.seed({
      seller: second.name,
      title: 'Ivory top',
      description: 'Dressy.\n\nTW002',
      priceCents: 3500,
      photoSizes: [14],
    });
    poshmark.sell(later);
    await linkCloset(second, later);
    await sync(second, 'poshmark');
    // Still one blouse, as it came in from Depop, now with the Poshmark sale: its price, its
    // fees, and its day.
    const items2 = await brief(second);
    expect(items2.filter(([title]) => title === 'Ivory top')).toEqual([]);
    expect(items2.find(([title]) => title === 'Silk blouse')).toEqual([
      'Silk blouse',
      'sold',
      'client',
      'TW',
      'TW002',
      3200,
    ]);
    expect((await setup(second)).filter((item) => item.title === 'Silk blouse')).toEqual(outside);
    const [sale, ...others] = (await sales(second)).filter((row) => row.title === 'Silk blouse');
    expect(others).toEqual([]);
    expect(sale).toMatchObject({
      marketplace: 'poshmark',
      detection_source: 'history',
      sale_price_cents: 3500,
    });
    expect(sale?.sold_at.getTime()).toBe(poshmark.listing(later)?.inventoryChangedAt.getTime());
    expect((await fees(second, sale?.id ?? '')).length).toBeGreaterThan(0);
    // The listed price stays the Depop listing's, apart from what it sold for.
    expect(
      (await listings(second))
        .filter((listing) => listing.title === 'Silk blouse')
        .map((listing) => [listing.marketplace, listing.status, listing.price_cents]),
    ).toEqual([
      ['depop', 'sold', 3200],
      ['poshmark', 'sold', 3500],
    ]);
  }, 300_000);

  /** Links her closet once the sale there is in the past, so it is one of her history. */
  async function linkCloset(seller: Seller, soldListing: string): Promise<string> {
    const soldAt = poshmark.listing(soldListing)?.inventoryChangedAt.getTime() ?? 0;
    const wait = soldAt + 1_500 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return link(seller, 'poshmark');
  }
});
