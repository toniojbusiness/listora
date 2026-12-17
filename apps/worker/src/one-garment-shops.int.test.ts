/**
 * One garment on two shops stays one item, end to end as processes (docs/features/imports.md,
 * "One garment, one item"): real Postgres, the fake Depop and the fake Poshmark sites, a real
 * worker process (which settles imports, records sales, and runs the operation engine), and
 * the phone runtime in headless Chromium standing in for the app's web view, which reads and
 * changes both shops through the seller's own sessions.
 *
 * A seller's Depop shop is in Listora, sorted to her clients. Her Poshmark closet is linked
 * after: the same garments under the same codes, one that already sold there, one whose Depop
 * twin already sold, and one that is only on Poshmark. Each Poshmark listing joins its item or
 * asks; nothing she set on an item changes; and a second item is made only of the garment that
 * is alike to nothing she has.
 *
 * First on a read-only Poshmark connection, the way her closet is first read: both shops are
 * read and never written, whatever she answers. Then a relist by hand on Depop: the new listing
 * waits until the phone read the old listing's own page as gone, and joins its item with the
 * next sync. Then with a closet Listora may change: her "it is that item" takes the sold
 * garment's other listing down, on each shop, through the phone. Every listing, code, and
 * client is invented.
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
import { createInventoryItem, nextClientCodes, type Db } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import {
  answerImportQuestion,
  ImportRefusedError,
  importWords,
  startListingImport,
} from '@listora/imports';
import { endStillForSale } from '@listora/operations';
import { createLogger } from '@listora/shared';
import { startNodeProcess, type StartedProcess } from '@listora/testing';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerEntry = fileURLToPath(new URL('main.ts', import.meta.url));
const logger = createLogger({ service: 'test', level: 'silent' });
const DAY = 86_400_000;
/** The runtime version of the app installed on the seller's iPad (commit a4e732bd). */
const INSTALLED_RUNTIME = 3;

describe('one garment on two shops (processes, the fake Depop and Poshmark, the phone runtime)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let depop: FakeDepopSite;
  let poshmark: FakePoshmark;
  /** Every seller's device, closed at the end. */
  const phones: TestPhone[] = [];
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let storageDir: string;
  let worker: StartedProcess | undefined;
  const tokenKey = randomBytes(32);
  const vault = new SessionVault({ vault: new LocalTokenVault(tokenKey), logger });

  beforeAll(async () => {
    database = await createMigratedDatabase('one_garment_shops', { jobQueue: true, max: 8 });
    db = database.db;
    depop = await FakeDepopSite.start();
    poshmark = await FakePoshmark.start();
    storageDir = await mkdtemp(join(tmpdir(), 'listora-one-garment-'));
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
      // Every feature built, on the fakes: Poshmark's reads are not on for every seller yet.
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

  /** One seller: her account, her iPad, and her sessions on both fake shops. */
  interface Seller {
    accountId: string;
    userId: string;
    deviceId: string;
    name: string;
    /** Her device: the phone runtime in a web view that holds her sessions on both shops. */
    device: TestPhone;
    /** Her session on each shop, which linking stores. */
    sessions: Record<'depop' | 'poshmark', SessionCookie>;
    connections: Partial<Record<AutomatedMarketplace, string>>;
  }

  async function newSeller(name: string): Promise<Seller> {
    const accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `one-garment-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    // The seller is a member of her account: only a member's tap ends a listing.
    await db
      .insertInto('membership')
      .values({ account_id: accountId, user_id: userId, role: 'owner' })
      .execute();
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
    // She is signed in to both shops in the app's web view; each is linked when its turn comes.
    const sessions = { depop: depop.issueSession(name), poshmark: poshmark.issueSession(name) };
    const device = await TestPhone.start([sessions.depop, sessions.poshmark]);
    phones.push(device);
    return { accountId, userId, deviceId, name, device, sessions, connections: {} };
  }

  /** Links one of her shops on her device, as signing in there in the app does. */
  async function link(seller: Seller, marketplace: 'depop' | 'poshmark'): Promise<string> {
    const cookie = seller.sessions[marketplace];
    const { connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles[marketplace] },
      { accountId: seller.accountId, marketplace, cookies: [cookie], deviceId: seller.deviceId },
    );
    seller.connections[marketplace] = connectionId;
    return connectionId;
  }

  /** The phone's loop, until nothing waits for it: how many runs it made. */
  async function runPhone(seller: Seller): Promise<number> {
    let runs = 0;
    for (;;) {
      let run = await claimPhoneRun(phone, db, {
        accountId: seller.accountId,
        deviceId: seller.deviceId,
        runtimeVersion: INSTALLED_RUNTIME,
      });
      if (run === null) return runs;
      runs += 1;
      while (run.call !== null) {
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

  /** Runs the phone while the worker works, until `done` holds. */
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

  /** Whether nothing of the seller's is still being read, recorded, or carried out. */
  async function quiet(seller: Seller): Promise<boolean> {
    const [work, imports, events, operations] = await Promise.all([
      db.selectFrom('phone_work').select('id').where('account_id', '=', seller.accountId).execute(),
      db
        .selectFrom('listing_import')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .where('status', '<>', 'finished')
        .execute(),
      // An order whose sale is not recorded yet, other than one that waits for her answer.
      db
        .selectFrom('inbound_event as event')
        .select('event.id')
        .where('event.account_id', '=', seller.accountId)
        .where('event.processed_at', 'is', null)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('listing_import_entry as entry')
                .select('entry.id')
                .whereRef('entry.sale_event_id', '=', 'event.id')
                .where('entry.outcome', '=', 'needs_you'),
            ),
          ),
        )
        .execute(),
      db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .where('status', 'not in', ['succeeded', 'failed', 'canceled'])
        .execute(),
    ]);
    return work.length + imports.length + events.length + operations.length === 0;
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
      `the ${marketplace} import`,
    );
    const row = await newestImport(seller, marketplace);
    if (row === undefined) throw new Error('no import');
    return row;
  }

  /** Her items with what she set on each, and each one's photos, by title. */
  async function items(seller: Seller) {
    const rows = await db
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
      .execute();
    return rows;
  }

  /** What she set on each item, without the status a sale moves: her setup. */
  const setup = async (seller: Seller) =>
    (await items(seller)).map((item) => ({ ...item, status: undefined }));

  const listings = (seller: Seller) =>
    db
      .selectFrom('marketplace_listing as listing')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select(['item.title', 'listing.marketplace', 'listing.status'])
      .where('listing.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .orderBy('listing.marketplace')
      .orderBy('listing.created_at')
      .execute();

  const questions = (seller: Seller, importId: string) =>
    db
      .selectFrom('listing_import_entry')
      .select(['id', 'external_listing_id', 'sale_event_id', 'candidates'])
      .where('account_id', '=', seller.accountId)
      .where('import_id', '=', importId)
      .where('outcome', '=', 'needs_you')
      .orderBy('id')
      .execute();

  /** "It is that item", for every open question of the import: its one candidate. */
  async function saysSameItem(seller: Seller, importId: string): Promise<number> {
    const open = await questions(seller, importId);
    for (const question of open) {
      const [candidate] = question.candidates as { itemId: string }[];
      await answerImportQuestion(
        db,
        {
          accountId: seller.accountId,
          userId: seller.userId,
          importId,
          entryId: question.id,
        },
        { answer: 'same_item', itemId: candidate?.itemId ?? '' },
        // Answered in a row here; the pace of answers has its own test.
        0,
      );
    }
    return open.length;
  }

  /** The tasks that ask her whether to end a listing still for sale, by item title. */
  const endTasks = (seller: Seller) =>
    db
      .selectFrom('user_task as task')
      .innerJoin('marketplace_listing as listing', 'listing.id', 'task.listing_id')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select([
        'task.id',
        'task.listing_id',
        'task.status',
        'item.title',
        'listing.marketplace',
        sql<string | null>`task.payload->>'soldOn'`.as('sold_on'),
      ])
      .where('task.account_id', '=', seller.accountId)
      .where('task.kind', '=', 'delist_manually')
      .where('task.operation_id', 'is', null)
      .orderBy('item.title')
      .execute();

  const sales = (seller: Seller) =>
    db
      .selectFrom('sale')
      .innerJoin('sale_item', 'sale_item.sale_id', 'sale.id')
      .innerJoin('inventory_item as item', 'item.id', 'sale_item.item_id')
      .select([
        'item.title',
        'sale.marketplace',
        'sale.detection_source',
        'sale_item.sale_price_cents',
      ])
      .where('sale.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .orderBy('sale.marketplace')
      .execute();

  /** Every request a shop got that could change something there. */
  const writes = (requests: readonly { method: string; path: string }[], from: number) =>
    requests
      .slice(from)
      .filter((request) => request.method !== 'GET' && request.method !== 'HEAD')
      .map((request) => `${request.method} ${request.path}`);

  /**
   * Her two shops as she built them by hand: on Depop a jacket and a scarf for two clients, boots
   * of her own, a blouse, and a rain coat that sold there a month ago; on Poshmark the jacket and
   * the scarf again under the same codes, the blouse (which sold there three weeks ago), the rain
   * coat (still up), and a tote that is only there.
   */
  async function herShops(name: string) {
    const seller = await newSeller(name);
    const onDepop = (description: string, priceCents: number, photo: string) =>
      depop.seed({ seller: name, description, priceCents, photos: [photo] });
    const d = {
      jacket: onDepop('Denim jacket\nLight wash, barely worn.\n\nJR001\n\n#denim', 4500, 'j.jpg'),
      scarf: onDepop('Wool scarf\nSoft and warm.\n\n#wool #scarf\n\nTW002', 1800, 's.jpg'),
      boots: onDepop('Leather boots\nResoled once.', 6000, 'b.jpg'),
      blouse: onDepop('Silk blouse\nNever worn.\n\nJR004', 3200, 'bl.jpg'),
      coat: onDepop('Rain coat\nWaterproof.\n\nJR006', 5400, 'c.jpg'),
    };
    depop.sell(d.coat, new Date(Date.now() - 30 * DAY));
    depop.purchaseStatus(d.coat, 'shipped');
    const onPoshmark = (title: string, description: string, priceCents: number, size: number) =>
      poshmark.seed({ seller: name, title, description, priceCents, photoSizes: [size] });
    const p = {
      jacket: onPoshmark('Jean jacket light blue', 'A closet favorite.\n\nJR001', 4800, 11),
      scarf: onPoshmark('Cozy knit wrap', 'Great for winter.\n\nTW002', 2000, 12),
      blouse: onPoshmark('Ivory top', 'Dressy.\n\nJR004', 3500, 13),
      coat: onPoshmark('Slicker', 'Keeps you dry.\n\nJR006', 5600, 14),
      tote: onPoshmark('Canvas tote bag', 'Roomy, with a zip.', 1500, 15),
    };
    poshmark.sell(p.blouse);
    return { seller, d, p };
  }

  /**
   * Links her closet once the blouse's sale there is in the past, as it is for a seller who
   * links a shop she has sold on. The fake Poshmark stamps each change a second after the one
   * before, so a sale made in the same moment as the seeding can carry a time a few seconds
   * ahead, which would make it a sale found after linking rather than one of her history.
   */
  async function linkCloset(seller: Seller, soldListing: string): Promise<string> {
    const soldAt = poshmark.listing(soldListing)?.inventoryChangedAt.getTime() ?? 0;
    const wait = soldAt + 1_500 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return link(seller, 'poshmark');
  }

  /** Depop first: linked, its history and listings read, then sorted by hand as she did. */
  async function depopInListora(seller: Seller) {
    await link(seller, 'depop');
    // The linked session's own check and the first sale check, then the listings.
    await sync(seller, 'depop');
    // The scarf as she left it: moved to its client by hand, with no code typed on it.
    await db
      .updateTable('inventory_item')
      .set({ client_code: null })
      .where('account_id', '=', seller.accountId)
      .where('client_code', '=', 'TW002')
      .execute();
    expect(
      (await items(seller)).map((item) => [
        item.title,
        item.status,
        item.ownership,
        item.client,
        item.client_code,
      ]),
    ).toEqual([
      ['Denim jacket', 'listed', 'client', 'JR', 'JR001'],
      ['Leather boots', 'listed', 'own', null, null],
      ['Rain coat', 'shipped', 'client', 'JR', 'JR006'],
      ['Silk blouse', 'listed', 'client', 'JR', 'JR004'],
      ['Wool scarf', 'listed', 'client', 'TW', null],
    ]);
    // Each came in with its photo.
    expect((await items(seller)).every((item) => (item.photos ?? []).length === 1)).toBe(true);
  }

  it('reads a read-only Poshmark closet into the items she has: joined by code, asked where it must, one new item, and neither shop written', async () => {
    const { seller, p } = await herShops('invented_one');
    await depopInListora(seller);
    const before = await setup(seller);
    const depopFrom = depop.requests.length;
    const poshmarkFrom = poshmark.requests.length;

    // Her closet, linked and read only from the start.
    const connectionId = await linkCloset(seller, p.blouse);
    await db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('id', '=', connectionId)
      .execute();
    const first = await sync(seller, 'poshmark');

    // The jacket and the scarf joined their items by code (the scarf by the code its Depop
    // listing carries); the tote, alike to nothing, is new; and Listora asks about the two it
    // must not decide: the rain coat's listing (its item sold) and the blouse's past sale (its
    // item is still for sale on Depop).
    expect(first).toMatchObject({ imported: 1, merged: 2, needs_you: 2, failed: 0 });
    expect(importWords(first).summary).toBe(
      'From Poshmark: 1 new item, 2 matched to items you already have, 2 need your answer',
    );
    expect(
      (await questions(seller, first.id)).map((question) => question.sale_event_id !== null),
    ).toEqual(expect.arrayContaining([true, false]));
    expect(await listings(seller)).toEqual([
      { title: 'Canvas tote bag', marketplace: 'poshmark', status: 'active' },
      { title: 'Denim jacket', marketplace: 'depop', status: 'active' },
      { title: 'Denim jacket', marketplace: 'poshmark', status: 'active' },
      { title: 'Leather boots', marketplace: 'depop', status: 'active' },
      { title: 'Rain coat', marketplace: 'depop', status: 'sold' },
      { title: 'Silk blouse', marketplace: 'depop', status: 'active' },
      { title: 'Wool scarf', marketplace: 'depop', status: 'active' },
      { title: 'Wool scarf', marketplace: 'poshmark', status: 'active' },
    ]);
    // One new item, her own; every item she had is exactly as she set it.
    const now = await setup(seller);
    expect(now.filter((item) => item.title !== 'Canvas tote bag')).toEqual(before);
    expect(now.find((item) => item.title === 'Canvas tote bag')).toMatchObject({
      ownership: 'own',
      client: null,
      client_code: null,
    });
    // No sale of the blouse yet, and nothing sold that was not.
    expect(await sales(seller)).toEqual([
      {
        title: 'Rain coat',
        marketplace: 'depop',
        detection_source: 'history',
        sale_price_cents: 5400,
      },
    ]);

    // "It is that item", twice.
    expect(await saysSameItem(seller, first.id)).toBe(2);
    await until(
      seller,
      async () => ({ sales: await sales(seller), quiet: await quiet(seller) }),
      (state) => state.sales.length === 2 && state.quiet,
      'the blouse sale',
    );
    // The blouse is sold with its Poshmark sale; the rain coat's Poshmark listing is on it.
    expect(await sales(seller)).toEqual([
      {
        title: 'Rain coat',
        marketplace: 'depop',
        detection_source: 'history',
        sale_price_cents: 5400,
      },
      {
        title: 'Silk blouse',
        marketplace: 'poshmark',
        detection_source: 'history',
        sale_price_cents: 3500,
      },
    ]);
    expect(await listings(seller)).toEqual([
      { title: 'Canvas tote bag', marketplace: 'poshmark', status: 'active' },
      { title: 'Denim jacket', marketplace: 'depop', status: 'active' },
      { title: 'Denim jacket', marketplace: 'poshmark', status: 'active' },
      { title: 'Leather boots', marketplace: 'depop', status: 'active' },
      { title: 'Rain coat', marketplace: 'depop', status: 'sold' },
      { title: 'Rain coat', marketplace: 'poshmark', status: 'active' },
      { title: 'Silk blouse', marketplace: 'depop', status: 'active' },
      { title: 'Silk blouse', marketplace: 'poshmark', status: 'sold' },
      { title: 'Wool scarf', marketplace: 'depop', status: 'active' },
      { title: 'Wool scarf', marketplace: 'poshmark', status: 'active' },
    ]);
    // Still six items, and what she set on each is as it was.
    expect(await setup(seller)).toEqual(now);
    // Nothing was queued to change a shop.
    expect(
      await db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .execute(),
    ).toEqual([]);

    // A second import of each shop, and a re-read, change nothing.
    const again = await sync(seller, 'poshmark');
    expect(again).toMatchObject({ imported: 0, merged: 0, needs_you: 0, already_listed: 4 });
    const depopAgain = await sync(seller, 'depop');
    expect(depopAgain).toMatchObject({ imported: 0, merged: 0, needs_you: 0, already_listed: 4 });
    expect(await setup(seller)).toEqual(now);
    expect(await items(seller)).toHaveLength(6);

    // Read, and never written: not one request to either shop could change it.
    expect(writes(depop.requests, depopFrom)).toEqual([]);
    expect(writes(poshmark.requests, poshmarkFrom)).toEqual([]);
    expect(depop.products().filter((product) => product.seller === seller.name)).toHaveLength(5);
    expect(poshmark.listings().filter((listing) => listing.seller === seller.name)).toHaveLength(5);
  }, 300_000);

  it('joins a listing she relisted by hand only once the phone read the old one as gone, and never ends a listing on its absence', async () => {
    const { seller, d } = await herShops('invented_three');
    await depopInListora(seller);
    const before = await setup(seller);
    const depopFrom = depop.requests.length;

    // On Depop she deletes the jacket's and the boots' listings and lists both again by hand,
    // with the same words and photos (and the jacket's code).
    depop.gone(d.jacket);
    depop.gone(d.boots);
    depop.seed({
      seller: seller.name,
      description: 'Denim jacket\nLight wash, barely worn.\n\nJR001\n\n#denim',
      priceCents: 4500,
      photos: ['j.jpg'],
    });
    depop.seed({
      seller: seller.name,
      description: 'Leather boots\nResoled once.',
      priceCents: 6000,
      photos: ['b.jpg'],
    });

    // The next sync reads the whole list: the two new listings, and neither old one. An
    // absence decides nothing, so the new ones wait un-imported, and the phone then reads each
    // old listing's own page, which says it is gone.
    const waiting = await sync(seller, 'depop');
    expect(waiting).toMatchObject({ imported: 0, merged: 0, needs_you: 0, failed: 2 });
    expect(await items(seller)).toHaveLength(5);
    expect(await setup(seller)).toEqual(before);
    expect(
      (await listings(seller)).filter((listing) =>
        ['Denim jacket', 'Leather boots'].includes(listing.title ?? ''),
      ),
    ).toEqual([
      { title: 'Denim jacket', marketplace: 'depop', status: 'ended' },
      { title: 'Leather boots', marketplace: 'depop', status: 'ended' },
    ]);

    // The sync after it joins each new listing to its item: by its code, and by the same text
    // and photo. Still five items, each as she set it.
    const joined = await sync(seller, 'depop');
    expect(joined).toMatchObject({ imported: 0, merged: 2, needs_you: 0, failed: 0 });
    expect(await items(seller)).toHaveLength(5);
    expect(await setup(seller)).toEqual(before);
    expect(
      (await listings(seller)).filter((listing) =>
        ['Denim jacket', 'Leather boots'].includes(listing.title ?? ''),
      ),
    ).toEqual([
      { title: 'Denim jacket', marketplace: 'depop', status: 'ended' },
      { title: 'Denim jacket', marketplace: 'depop', status: 'active' },
      { title: 'Leather boots', marketplace: 'depop', status: 'ended' },
      { title: 'Leather boots', marketplace: 'depop', status: 'active' },
    ]);
    expect(
      (await items(seller))
        .filter((item) => ['Denim jacket', 'Leather boots'].includes(item.title ?? ''))
        .map((item) => [item.title, item.status, item.client, item.client_code]),
    ).toEqual([
      ['Denim jacket', 'listed', 'JR', 'JR001'],
      ['Leather boots', 'listed', null, null],
    ]);

    // Another sync changes nothing, and her shop was only ever read.
    const again = await sync(seller, 'depop');
    expect(again).toMatchObject({ imported: 0, merged: 0, needs_you: 0, already_listed: 4 });
    expect(await setup(seller)).toEqual(before);
    expect(writes(depop.requests, depopFrom)).toEqual([]);
  }, 300_000);

  it('ends nothing on either shop when she says it is that item; only her tap on the task ends the listing, through the phone', async () => {
    const { seller, d, p } = await herShops('invented_two');
    await depopInListora(seller);
    const before = await setup(seller);
    await linkCloset(seller, p.blouse);
    const first = await sync(seller, 'poshmark');
    expect(first).toMatchObject({ imported: 1, merged: 2, needs_you: 2 });
    // Asked, and nothing ended by itself: both listings are still up.
    expect(depop.product(d.blouse)?.status).toBe('ONSALE');
    expect(poshmark.listing(p.coat)?.inventory).toBe('available');

    // "It is that item", twice: the blouse's past Poshmark sale is recorded on her item, and
    // the rain coat that sold on Depop gets its Poshmark listing. Her answers change Listora
    // only: once the sale is recorded and the phone has nothing left to do, both listings are
    // still for sale, and no change was ever queued for a shop.
    expect(await saysSameItem(seller, first.id)).toBe(2);
    await until(
      seller,
      async () => ({ tasks: (await endTasks(seller)).length, quiet: await quiet(seller) }),
      (state) => state.tasks === 2 && state.quiet,
      'both questions about a listing still for sale',
    );
    expect(depop.product(d.blouse)?.status).toBe('ONSALE');
    expect(poshmark.listing(p.coat)?.inventory).toBe('available');
    expect(
      await db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', seller.accountId)
        .execute(),
    ).toEqual([]);
    // Each is a task that waits for her, saying where the garment sold.
    const asked = await endTasks(seller);
    expect(
      asked.map(({ title, marketplace, status, sold_on }) => ({
        title,
        marketplace,
        status,
        sold_on,
      })),
    ).toEqual([
      { title: 'Rain coat', marketplace: 'poshmark', status: 'open', sold_on: 'depop' },
      { title: 'Silk blouse', marketplace: 'depop', status: 'open', sold_on: 'poshmark' },
    ]);

    // Her tap on the rain coat's task, and only that, ends its Poshmark listing: her device
    // runs it and Poshmark shows it as not for sale. The blouse's task is left alone, and so
    // is its Depop listing.
    const coat = asked.find((task) => task.title === 'Rain coat');
    if (coat === undefined) throw new Error('no task about the rain coat');
    await db.transaction().execute((trx) =>
      endStillForSale(trx, {
        accountId: seller.accountId,
        taskId: coat.id,
        listingId: coat.listing_id ?? '',
        userId: seller.userId,
      }),
    );
    await until(
      seller,
      async () => ({
        coat: poshmark.listing(p.coat)?.inventory,
        quiet: await quiet(seller),
      }),
      (state) => state.coat !== 'available' && state.quiet,
      'the end she tapped',
    );
    expect(poshmark.listing(p.coat)?.inventory).toBe('not_for_sale');
    expect(depop.product(d.blouse)?.status).toBe('ONSALE');
    // Everything else is as it was on both shops.
    expect(depop.product(d.jacket)?.status).toBe('ONSALE');
    expect(depop.product(d.scarf)?.status).toBe('ONSALE');
    expect(depop.product(d.boots)?.status).toBe('ONSALE');
    expect(poshmark.listing(p.jacket)?.inventory).toBe('available');
    expect(poshmark.listing(p.scarf)?.inventory).toBe('available');
    expect(poshmark.listing(p.tote)?.inventory).toBe('available');

    const operations = await db
      .selectFrom('marketplace_operation as operation')
      .innerJoin('marketplace_listing as listing', 'listing.id', 'operation.listing_id')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select([
        'item.title',
        'listing.marketplace',
        'operation.kind',
        'operation.origin',
        'operation.status',
      ])
      .where('operation.account_id', '=', seller.accountId)
      .orderBy('item.title')
      .execute();
    expect(operations).toEqual([
      {
        title: 'Rain coat',
        marketplace: 'poshmark',
        kind: 'end',
        origin: 'user',
        status: 'succeeded',
      },
    ]);
    // Six items: the five she had, as she set them, and the tote.
    const now = await setup(seller);
    expect(now).toHaveLength(6);
    expect(now.filter((item) => item.title !== 'Canvas tote bag')).toEqual(before);
  }, 300_000);
  it("takes a code line she corrected in the shops' own apps into the listings Listora holds, so the old code is free again; her items stay as they are and neither shop is written", async () => {
    // A shirt on both shops whose listings end with the line Listora wrote them with, TW015.
    const seller = await newSeller('invented_words');
    const onDepop = depop.seed({
      seller: seller.name,
      description: 'Linen shirt\nWorn twice.\n\nSKU: TW015\n\n#linen #shirt',
      priceCents: 2800,
      photos: ['shirt.jpg'],
    });
    const onPoshmark = poshmark.seed({
      seller: seller.name,
      title: 'Linen button-up shirt',
      description: 'Relaxed linen shirt.\n\nSKU: TW015',
      priceCents: 3000,
      photoSizes: [21],
    });
    await link(seller, 'depop');
    await sync(seller, 'depop');
    await link(seller, 'poshmark');
    await sync(seller, 'poshmark');
    const held = () =>
      db
        .selectFrom('marketplace_listing')
        .select(['marketplace', 'status', 'title', 'description', 'external_sku'])
        .where('account_id', '=', seller.accountId)
        .orderBy('marketplace')
        .execute();
    // One item of the client the code names, listed on both shops under TW015.
    expect((await items(seller)).map((item) => [item.client, item.client_code])).toEqual([
      ['TW', 'TW015'],
    ]);
    expect((await held()).map((row) => [row.marketplace, row.status, row.external_sku])).toEqual([
      ['depop', 'active', 'TW015'],
      ['poshmark', 'active', 'TW015'],
    ]);
    // She gave the item the code on its tag, TW014: the posted listings keep their line.
    await db
      .updateTable('inventory_item')
      .set({ client_code: 'TW014' })
      .where('account_id', '=', seller.accountId)
      .execute();
    const client = await db
      .selectFrom('client')
      .select(['id', 'code_letters'])
      .where('account_id', '=', seller.accountId)
      .executeTakeFirstOrThrow();
    const nextCode = async () =>
      (await nextClientCodes(db, seller.accountId, [client])).get(client.id);
    /** Everything she set up: her items and clients, whole. */
    const everything = async () => ({
      items: await db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', seller.accountId)
        .orderBy('id')
        .execute(),
      clients: await db
        .selectFrom('client')
        .selectAll()
        .where('account_id', '=', seller.accountId)
        .orderBy('id')
        .execute(),
    });
    const hers = await everything();
    // The lines on the shops still hold TW015, so the next code passes over it.
    expect(await nextCode()).toBe('TW016');
    // A sync with nothing changed on the shops changes nothing.
    await sync(seller, 'depop');
    await sync(seller, 'poshmark');
    expect((await held()).map((row) => row.external_sku)).toEqual(['TW015', 'TW015']);
    expect(await nextCode()).toBe('TW016');

    // She corrects both listings by hand, in Depop's and Poshmark's own apps.
    depop.rewrite(onDepop, 'Linen shirt\nWorn twice, washed.\n\nSKU: TW014\n\n#linen #shirt');
    poshmark.rewrite(onPoshmark, {
      title: 'Linen button-up shirt, white',
      description: 'Relaxed linen shirt.\n\nSKU: TW014',
    });
    const depopFrom = depop.requests.length;
    const poshmarkFrom = poshmark.requests.length;
    // Her app syncs both shops through the phone.
    expect(await sync(seller, 'depop')).toMatchObject({ imported: 0, failed: 0 });
    expect(await sync(seller, 'poshmark')).toMatchObject({ imported: 0, failed: 0 });

    // Each listing Listora holds reads as its shop shows it now.
    expect(await held()).toEqual([
      {
        marketplace: 'depop',
        status: 'active',
        title: null,
        description: 'Linen shirt\nWorn twice, washed.',
        external_sku: 'TW014',
      },
      {
        marketplace: 'poshmark',
        status: 'active',
        title: 'Linen button-up shirt, white',
        description: 'Relaxed linen shirt.',
        external_sku: 'TW014',
      },
    ]);
    // TW015 is free again, and the next code is the one after her highest.
    expect(await nextCode()).toBe('TW015');
    // Her item and her client are the rows they were, and the shops were only read.
    expect(await everything()).toEqual(hers);
    expect(writes(depop.requests, depopFrom)).toEqual([]);
    expect(writes(poshmark.requests, poshmarkFrom)).toEqual([]);
  }, 300_000);
  it("recognises a Depop listing Listora holds without its id on the shop, through the phone: it takes the shop's id and her corrected code line, no second item is made, and the shop is only read", async () => {
    // A skirt she has for sale on Depop, whose listing still ends with the line it was posted
    // with, TW016. Listora holds the item (now TW010) and its Depop listing, copied from an
    // earlier server with no id on the shop.
    const seller = await newSeller('invented_held');
    const onDepop = depop.seed({
      seller: seller.name,
      description: 'Plaid skirt\nLined.\n\nSKU: TW016\n\n#plaid #skirt',
      priceCents: 2600,
      photos: ['skirt.jpg'],
    });
    const client = await db
      .insertInto('client')
      .values({
        account_id: seller.accountId,
        number: 1,
        name: 'Invented',
        code_letters: 'TW',
        color: 'teal',
      })
      .returning(['id', 'code_letters'])
      .executeTakeFirstOrThrow();
    const item = await createInventoryItem(db, seller.accountId, {
      title: 'Plaid skirt',
      status: 'listed',
      ownership: 'client',
      client_id: client.id,
      client_code: 'TW010',
    });
    const held = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: seller.accountId,
        item_id: item.id,
        marketplace: 'depop',
        status: 'active',
        external_sku: 'TW016',
        title: 'Plaid skirt',
        description: 'Plaid skirt, lined.',
        price_cents: 2600,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const everything = async () => ({
      items: await db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', seller.accountId)
        .orderBy('id')
        .execute(),
      clients: await db
        .selectFrom('client')
        .selectAll()
        .where('account_id', '=', seller.accountId)
        .orderBy('id')
        .execute(),
    });
    const hers = await everything();
    const row = () =>
      db
        .selectFrom('marketplace_listing')
        .select(['id', 'item_id', 'status', 'external_listing_id', 'external_sku'])
        .where('account_id', '=', seller.accountId)
        .execute();
    const nextCode = async () =>
      (await nextClientCodes(db, seller.accountId, [client])).get(client.id);

    await link(seller, 'depop');
    const depopFrom = depop.requests.length;
    const first = await sync(seller, 'depop');
    // The shop's listing is the one Listora holds: no new item, no second listing, no question.
    expect(first).toMatchObject({ imported: 0, merged: 0, needs_you: 0, failed: 0 });
    expect(await row()).toEqual([
      {
        id: held.id,
        item_id: item.id,
        status: 'active',
        external_listing_id: onDepop,
        external_sku: 'TW016',
      },
    ]);
    expect(await everything()).toEqual(hers);

    // She corrects the line in Depop's app to the code on the tag; a sync takes it in, and
    // TW016 is no listing's any more.
    depop.rewrite(onDepop, 'Plaid skirt\nLined.\n\nSKU: TW010\n\n#plaid #skirt');
    await sync(seller, 'depop');
    expect((await row()).map((listing) => listing.external_sku)).toEqual(['TW010']);
    expect(await nextCode()).toBe('TW011');
    expect(await everything()).toEqual(hers);
    expect(writes(depop.requests, depopFrom)).toEqual([]);
  }, 300_000);
});
