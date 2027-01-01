/**
 * Her Vinted wardrobe read into the items she has, end to end as processes
 * (docs/features/vinted.md, "What a seller's Vinted brings in"): real Postgres, the fake Depop
 * and the fake Vinted sites, a real worker process (which settles imports and records sales),
 * and the device as the installed app is: it runs the runtime script the server hands it
 * (`getPhoneRuntime`) through the app's message handler, at the runtime version of the build
 * on the seller's iPad.
 *
 * A seller's Depop shop is in Listora, sorted to her clients by hand. Her Vinted is linked
 * after, and Listora only reads it. What landed for Depop and Poshmark holds on Vinted:
 *
 * - **Her code** is read from the Vinted listing's text, and a new item is sorted to its client.
 * - **One garment stays one item**: a listing joins the item with its code (the one she typed,
 *   or the one its Depop listing carries) or with the same title and photo; she is asked where
 *   Listora must not decide (a listing still up for an item that sold, a past sale of an item
 *   still for sale, by its code or by its looks); nothing is ever made twice, and nothing she
 *   set on an item changes.
 * - **Every photo** of a listing comes in, and a sold item made from an order that showed only
 *   the cover gets the rest from its listing's own record.
 * - **Sold listings and past sales**: her sales history comes in as sold items, and a new sale
 *   is recorded on the item it is.
 * - **Read only**: neither shop gets one request that could change it, whatever she answers.
 *
 * Every listing, code, and client is invented.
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
  FakeVintedSite,
  linkAutomationSession,
  loadAutomationSettings,
  phoneWorkAdapters,
  readPhoneBundle,
  type AutomationSettings,
  type FakeVintedItem,
  type PhoneWorkDependencies,
} from '@listora/automation';
import { TestPhone } from '@listora/automation/testing';
import { LocalTokenVault, SessionVault, type SessionCookie } from '@listora/connections';
import type { Db } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import {
  answerImportQuestion,
  ImportRefusedError,
  importWords,
  startListingImport,
} from '@listora/imports';
import { createLogger } from '@listora/shared';
import { startNodeProcess, type StartedProcess } from '@listora/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerEntry = fileURLToPath(new URL('main.ts', import.meta.url));
const logger = createLogger({ service: 'test', level: 'silent' });
const DAY = 86_400_000;
/** The runtime version of the app installed on the seller's iPad (commit a4e732bd). */
const INSTALLED_RUNTIME = 3;
type Shop = 'depop' | 'vinted';

describe('her Vinted wardrobe into the items she has (processes, the fake Depop and Vinted, the installed runtime)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let depop: FakeDepopSite;
  let vinted: FakeVintedSite;
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let storageDir: string;
  let worker: StartedProcess | undefined;
  let device: TestPhone | undefined;
  let accountId: string;
  let userId: string;
  let deviceId: string;
  const connections: Partial<Record<Shop, string>> = {};
  let sessions: Record<Shop, SessionCookie>;
  const name = 'invented_wardrobe';
  const tokenKey = randomBytes(32);
  const vault = new SessionVault({ vault: new LocalTokenVault(tokenKey), logger });

  beforeAll(async () => {
    database = await createMigratedDatabase('vinted_shop', { jobQueue: true, max: 8 });
    db = database.db;
    depop = await FakeDepopSite.start();
    vinted = await FakeVintedSite.start();
    storageDir = await mkdtemp(join(tmpdir(), 'listora-vinted-shop-'));
    const sites = {
      FAKE_DEPOP_SITE_URL: depop.url,
      FAKE_VINTED_SITE_URL: vinted.url,
      // This test is about what a read brings in. Vinted's own 15 runs an hour, with the half
      // the open app's reads may fill, are held in the automation package's tests; here the
      // photo read that follows an import must not wait for the next hour.
      AUTOMATION_VINTED_RUNS_PER_HOUR: '60',
    };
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
      // Every feature built, on the fakes: Vinted's reads are not on for sellers yet.
      MARKETPLACE_FEATURES: 'all',
      TOKEN_ENCRYPTION_KEY: tokenKey.toString('base64'),
      STORAGE_LOCAL_DIR: storageDir,
      AI_PROVIDER: 'fake',
      LOG_LEVEL: 'info',
    });
    await worker.waitForLog((line) => line['msg'] === 'worker ready', 30_000);

    accountId = await insertAccount(db);
    ({ id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `vinted-shop-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow());
    ({ id: deviceId } = await db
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
      .executeTakeFirstOrThrow());
    // She is signed in to both shops in the app's web view; each is linked when its turn comes.
    sessions = { depop: depop.issueSession(name), vinted: vinted.issueSession(name) };
    // The scripts the server hands the device, run as the installed app runs them.
    device = await TestPhone.start([sessions.depop, sessions.vinted], {
      runtime: (await readPhoneBundle()).source,
    });
  }, 120_000);

  afterAll(async () => {
    await worker?.stop('SIGTERM');
    await device?.close();
    await depop.close();
    await vinted.close();
    await database.close();
    await rm(storageDir, { recursive: true, force: true });
  }, 60_000);

  /** Links one of her shops on her device, as signing in there in the app does. */
  async function link(marketplace: Shop): Promise<string> {
    const { connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles[marketplace] },
      { accountId, marketplace, cookies: [sessions[marketplace]], deviceId },
    );
    connections[marketplace] = connectionId;
    return connectionId;
  }

  /** The device's loop, until nothing waits for it: how many runs it made. */
  async function runPhone(): Promise<number> {
    let runs = 0;
    for (;;) {
      let run = await claimPhoneRun(phone, db, {
        accountId,
        deviceId,
        runtimeVersion: INSTALLED_RUNTIME,
      });
      if (run === null) return runs;
      runs += 1;
      while (run.call !== null) {
        const output = await device?.run(run.call.input);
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

  /** Runs the device while the worker works, until `done` holds. */
  async function until<T>(
    read: () => Promise<T>,
    done: (value: T) => boolean,
    what: string,
    timeoutMs = 120_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await runPhone();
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

  const newestImport = (marketplace: Shop) =>
    db
      .selectFrom('listing_import')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('marketplace', '=', marketplace)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();

  /** Whether nothing of hers is still being read, recorded, or carried out. */
  async function quiet(): Promise<boolean> {
    const [work, imports, events, operations, jobs] = await Promise.all([
      db.selectFrom('phone_work').select('id').where('account_id', '=', accountId).execute(),
      db
        .selectFrom('listing_import')
        .select('id')
        .where('account_id', '=', accountId)
        .where('status', '<>', 'finished')
        .execute(),
      // An order whose sale is not recorded yet, other than one that waits for her answer.
      db
        .selectFrom('inbound_event as event')
        .select('event.id')
        .where('event.account_id', '=', accountId)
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
        .where('account_id', '=', accountId)
        .where('status', 'not in', ['succeeded', 'failed', 'canceled'])
        .execute(),
      // A photo of hers still being processed, or added to an item.
      db
        .selectFrom('photo')
        .select('id')
        .where('account_id', '=', accountId)
        .where('status', '<>', 'ready')
        .execute(),
    ]);
    return work.length + imports.length + events.length + operations.length + jobs.length === 0;
  }

  /** A sync of one shop, as the app asks for one: its sales, then its listings. */
  async function sync(marketplace: Shop) {
    const connectionId = connections[marketplace] ?? '';
    const before = await newestImport(marketplace);
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace });
    try {
      await startListingImport(db, { accountId, marketplace });
    } catch (error) {
      if (!(error instanceof ImportRefusedError)) throw error;
    }
    await until(
      async () => ({ row: await newestImport(marketplace), quiet: await quiet() }),
      (state) => state.row?.id !== before?.id && state.row?.status === 'finished' && state.quiet,
      `the ${marketplace} import`,
    );
    const row = await newestImport(marketplace);
    if (row === undefined) throw new Error('no import');
    return row;
  }

  /** Her items with what she set on each, and each one's photos, by title. */
  const items = () =>
    db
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
      .where('item.account_id', '=', accountId)
      .orderBy('item.title')
      .execute();

  /** What she set on each item, without the status a sale moves: her setup. */
  const setup = async () => (await items()).map((item) => ({ ...item, status: undefined }));

  /** Her clients as she made them: their letters, name, and the day their sales count from. */
  const clients = () =>
    db
      .selectFrom('client')
      .select(['code_letters', 'name', 'number', 'sales_count_from'])
      .where('account_id', '=', accountId)
      .orderBy('number')
      .execute();

  const listings = () =>
    db
      .selectFrom('marketplace_listing as listing')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select(['item.title', 'listing.marketplace', 'listing.status'])
      .where('listing.account_id', '=', accountId)
      .orderBy('item.title')
      .orderBy('listing.marketplace')
      .orderBy('listing.created_at')
      .execute();

  const questions = (importId: string) =>
    db
      .selectFrom('listing_import_entry')
      .select(['id', 'external_listing_id', 'sale_event_id', 'candidates'])
      .where('account_id', '=', accountId)
      .where('import_id', '=', importId)
      .where('outcome', '=', 'needs_you')
      .orderBy('id')
      .execute();

  const sales = () =>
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
      .where('sale.account_id', '=', accountId)
      .orderBy('item.title')
      .orderBy('sale.marketplace')
      .execute();

  /** Every request a shop got that could change something there. */
  const writes = (requests: readonly { method: string; path: string }[], from: number) =>
    requests
      .slice(from)
      .filter((request) => request.method !== 'GET' && request.method !== 'HEAD')
      .map((request) => `${request.method} ${request.path}`);

  const photoCount = async (title: string) =>
    (await items()).find((item) => item.title === title)?.photos?.length ?? 0;

  /** One of her Vinted items, as the fake keeps it. */
  const onVinted = (
    id: string,
    title: string,
    description: string,
    priceCents: number,
    photos: string[],
    extra: Partial<FakeVintedItem> = {},
  ): FakeVintedItem => ({
    id,
    title,
    description,
    priceCents,
    state: 'active',
    brand: null,
    size: 'M',
    condition: 'Very good',
    catalogId: 257,
    colors: ['Blue'],
    photos,
    ...extra,
  });

  it('joins her Vinted listings to the items she has, asks where it must, brings in what is new with every photo, and writes to neither shop', async () => {
    // Her Depop shop as she built it by hand: a jacket and a scarf for two clients, boots of
    // her own, a blouse, a plaid skirt of her own, and a rain coat that sold there a month ago.
    const onDepop = (description: string, priceCents: number, photo: string) =>
      depop.seed({ seller: name, description, priceCents, photos: [photo] });
    onDepop('Denim jacket\nLight wash, barely worn.\n\nJR001\n\n#denim', 4500, 'j.jpg');
    onDepop('Wool scarf\nSoft and warm.\n\n#wool #scarf\n\nTW002', 1800, 's.jpg');
    onDepop('Leather boots\nResoled once.', 6000, 'b.jpg');
    onDepop('Silk blouse\nNever worn.\n\nJR004', 3200, 'bl.jpg');
    onDepop('Plaid skirt\nWool blend.', 3000, 'ps.jpg');
    const coat = onDepop('Rain coat\nWaterproof.\n\nJR006', 5400, 'c.jpg');
    depop.sell(coat, new Date(Date.now() - 30 * DAY));
    depop.purchaseStatus(coat, 'shipped');

    // Depop first: linked, its history and listings read, then sorted by hand as she did.
    await link('depop');
    await sync('depop');
    // The scarf as she left it: moved to its client by hand, with no code typed on it.
    await db
      .updateTable('inventory_item')
      .set({ client_code: null })
      .where('account_id', '=', accountId)
      .where('client_code', '=', 'TW002')
      .execute();
    const shape = async () =>
      (await items()).map((item) => [
        item.title,
        item.status,
        item.ownership,
        item.client,
        item.client_code,
      ]);
    expect(await shape()).toEqual([
      ['Denim jacket', 'listed', 'client', 'JR', 'JR001'],
      ['Leather boots', 'listed', 'own', null, null],
      ['Plaid skirt', 'listed', 'own', null, null],
      ['Rain coat', 'shipped', 'client', 'JR', 'JR006'],
      ['Silk blouse', 'listed', 'client', 'JR', 'JR004'],
      ['Wool scarf', 'listed', 'client', 'TW', null],
    ]);
    const before = await setup();
    const clientsBefore = await clients();

    // Her Vinted wardrobe, newest first: the jacket and the scarf again under the same codes,
    // the boots with the same title and photo, the rain coat (still up there), a skirt of a
    // client's and a tote of her own that are only on Vinted, a hat she hid, and a draft. Three
    // sold there: the blouse three weeks ago, the plaid skirt ten days ago (with no code: only
    // its title and photo say it is hers), and a tee two months ago that Listora never had.
    vinted.items = [
      onVinted('8001', 'Jean jacket light blue', 'A wardrobe favorite.\n\nJR001', 4800, [
        'vj1',
        'vj2',
      ]),
      onVinted('8002', 'Cozy knit wrap', 'Great for winter.\n\nTW002', 2000, ['vs1']),
      onVinted('8003', 'Leather boots', 'Resoled once.', 6200, ['b', 'vb2']),
      onVinted('8004', 'Slicker', 'Keeps you dry.\n\nJR006', 5600, ['vc1']),
      onVinted('8005', 'Corduroy skirt', 'Autumn brown.\n\nJR009', 2600, [
        'vk1',
        'vk2',
        'vk3',
        'vk4',
      ]),
      onVinted('8006', 'Canvas tote bag', 'Roomy, with a zip.', 1500, ['vt1', 'vt2', 'vt3']),
      onVinted('8007', 'Felt hat', 'Hidden for now.', 1900, ['vh1'], { state: 'hidden' }),
      onVinted('8008', 'Unfinished draft', '', 100, [], { state: 'draft' }),
      onVinted('8009', 'Ivory top', 'Dressy.\n\nJR004', 3500, ['vi1', 'vi2'], { state: 'sold' }),
      onVinted('8010', 'Vintage band tee', 'Soft cotton.', 2200, ['ve1', 've2', 've3'], {
        state: 'sold',
      }),
      onVinted('8011', 'Plaid skirt', 'Wool blend.', 3100, ['ps', 'vp2'], { state: 'sold' }),
    ];
    vinted.orders = [
      {
        id: '9001',
        paidAt: new Date(Date.now() - 21 * DAY),
        state: 'completed',
        itemIds: ['8009'],
        priceCents: 3400,
        title: 'Ivory top',
      },
      {
        id: '9002',
        paidAt: new Date(Date.now() - 60 * DAY),
        state: 'completed',
        itemIds: ['8010'],
        priceCents: 2000,
        title: 'Vintage band tee',
      },
      {
        id: '9004',
        paidAt: new Date(Date.now() - 10 * DAY),
        state: 'completed',
        itemIds: ['8011'],
        priceCents: 2900,
        title: 'Plaid skirt',
      },
    ];
    // An order shows only the cover of what sold in it; the listing's own record shows all.
    vinted.ordersShowCoverOnly = true;
    const depopFrom = depop.requests.length;
    const vintedFrom = vinted.requests.length;

    // Linked, and read only from the start.
    const connectionId = await link('vinted');
    await db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('id', '=', connectionId)
      .execute();
    const first = await sync('vinted');

    // The jacket and the scarf joined their items by code (the scarf by the code its Depop
    // listing carries) and the boots by their title and photo; the skirt and the tote are new;
    // and Listora asks about the three it must not decide: the rain coat's listing (its item
    // sold), the blouse's past sale (its item is still for sale on Depop), and the plaid
    // skirt's past sale, which carries no code and looks like the skirt she has: no second,
    // sold skirt is made of it.
    expect(first).toMatchObject({ imported: 2, merged: 3, needs_you: 3, failed: 0 });
    expect(importWords(first).summary).toBe(
      'From Vinted: 2 new items, 3 matched to items you already have, 3 need your answer',
    );
    expect((await items()).filter((item) => item.title === 'Plaid skirt')).toHaveLength(1);
    expect((await questions(first.id)).map((question) => question.sale_event_id !== null)).toEqual(
      expect.arrayContaining([true, false]),
    );
    expect(await listings()).toEqual([
      { title: 'Canvas tote bag', marketplace: 'vinted', status: 'active' },
      { title: 'Corduroy skirt', marketplace: 'vinted', status: 'active' },
      { title: 'Denim jacket', marketplace: 'depop', status: 'active' },
      { title: 'Denim jacket', marketplace: 'vinted', status: 'active' },
      { title: 'Leather boots', marketplace: 'depop', status: 'active' },
      { title: 'Leather boots', marketplace: 'vinted', status: 'active' },
      { title: 'Plaid skirt', marketplace: 'depop', status: 'active' },
      { title: 'Rain coat', marketplace: 'depop', status: 'sold' },
      { title: 'Silk blouse', marketplace: 'depop', status: 'active' },
      { title: 'Vintage band tee', marketplace: 'vinted', status: 'sold' },
      { title: 'Wool scarf', marketplace: 'depop', status: 'active' },
      { title: 'Wool scarf', marketplace: 'vinted', status: 'active' },
    ]);

    // Her code, read from the listing, sorted the skirt to its client; the tote and the tee,
    // with none, are her own. No client was made, and none of hers changed.
    const now = await setup();
    const made = ['Canvas tote bag', 'Corduroy skirt', 'Vintage band tee'];
    expect(
      (await items())
        .filter((item) => made.includes(item.title ?? ''))
        .map((item) => [item.title, item.status, item.ownership, item.client, item.client_code]),
    ).toEqual([
      ['Canvas tote bag', 'listed', 'own', null, null],
      ['Corduroy skirt', 'listed', 'client', 'JR', 'JR009'],
      // A completed order is shipped.
      ['Vintage band tee', 'shipped', 'own', null, null],
    ]);
    expect(await clients()).toEqual(clientsBefore);
    // Every item she had is exactly as she set it: its client, code, price, words, and photos.
    expect(now.filter((item) => !made.includes(item.title ?? ''))).toEqual(before);

    // Every photo of a listing: the skirt's four and the tote's three, and the tee's three,
    // though its order showed one (its listing's own record was read for the rest).
    await until(
      () => photoCount('Vintage band tee'),
      (count) => count === 3,
      "the tee's photos",
    );
    expect(await photoCount('Corduroy skirt')).toBe(4);
    expect(await photoCount('Canvas tote bag')).toBe(3);
    await until(quiet, (done) => done, 'the photos');

    // Her past sales: the tee's, as a sold item of its own; no sale of the blouse or of the
    // plaid skirt yet.
    expect(await sales()).toEqual([
      {
        title: 'Rain coat',
        marketplace: 'depop',
        detection_source: 'history',
        sale_price_cents: 5400,
      },
      {
        title: 'Vintage band tee',
        marketplace: 'vinted',
        detection_source: 'history',
        sale_price_cents: 2000,
      },
    ]);

    // "It is that item", three times.
    const open = await questions(first.id);
    expect(open).toHaveLength(3);
    for (const question of open) {
      const [candidate] = question.candidates as { itemId: string }[];
      await answerImportQuestion(
        db,
        { accountId, userId, importId: first.id, entryId: question.id },
        { answer: 'same_item', itemId: candidate?.itemId ?? '' },
        // Answered in a row here; the pace of answers has its own test.
        0,
      );
    }
    await until(
      async () => ({ sales: await sales(), quiet: await quiet() }),
      (state) => state.sales.length === 4 && state.quiet,
      'the blouse and the skirt sales',
    );
    // The blouse is sold with its Vinted sale, at what the buyer paid; the rain coat's Vinted
    // listing is on the coat; the plaid skirt is sold with its Vinted sale too, on the one
    // skirt she has. Still nine items, and nothing she set on one changed.
    expect((await sales()).find((sale) => sale.title === 'Silk blouse')).toEqual({
      title: 'Silk blouse',
      marketplace: 'vinted',
      detection_source: 'history',
      sale_price_cents: 3400,
    });
    expect((await sales()).filter((sale) => sale.title === 'Plaid skirt')).toEqual([
      {
        title: 'Plaid skirt',
        marketplace: 'vinted',
        detection_source: 'history',
        sale_price_cents: 2900,
      },
    ]);
    expect(
      (await listings()).filter((listing) =>
        ['Plaid skirt', 'Rain coat', 'Silk blouse'].includes(listing.title ?? ''),
      ),
    ).toEqual([
      // Her answers end nothing on a shop: each Depop listing is still for sale.
      { title: 'Plaid skirt', marketplace: 'depop', status: 'active' },
      { title: 'Plaid skirt', marketplace: 'vinted', status: 'sold' },
      { title: 'Rain coat', marketplace: 'depop', status: 'sold' },
      { title: 'Rain coat', marketplace: 'vinted', status: 'active' },
      { title: 'Silk blouse', marketplace: 'depop', status: 'active' },
      { title: 'Silk blouse', marketplace: 'vinted', status: 'sold' },
    ]);
    expect(await items()).toHaveLength(9);
    const sorted = await setup();
    expect(sorted.filter((item) => !made.includes(item.title ?? ''))).toEqual(before);
    // Nothing was queued to change a shop: Vinted is only read, so a sale found there ends
    // nothing elsewhere, and the listing still up for the coat is hers to take down.
    expect(
      await db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([]);

    // A new sale on Vinted: the jacket, bought today. The next sync's check finds it and
    // records it on the one jacket she has.
    const jacket = vinted.items.find((item) => item.id === '8001');
    if (jacket !== undefined) jacket.state = 'sold';
    vinted.orders.unshift({
      id: '9003',
      paidAt: new Date(),
      state: 'in_progress',
      itemIds: ['8001'],
      priceCents: 4700,
      title: 'Jean jacket light blue',
    });
    const again = await sync('vinted');
    // Everything it showed is already in Listora: nothing new, nothing joined, nothing asked.
    expect(again).toMatchObject({ imported: 0, merged: 0, needs_you: 0, failed: 0 });
    expect((await sales()).find((sale) => sale.title === 'Denim jacket')).toEqual({
      title: 'Denim jacket',
      marketplace: 'vinted',
      detection_source: 'poll',
      sale_price_cents: 4700,
    });
    expect(await items()).toHaveLength(9);
    expect((await setup()).filter((item) => !made.includes(item.title ?? ''))).toEqual(before);
    expect(await clients()).toEqual(clientsBefore);
    // Vinted is only read here, so its sale ends nothing by itself: the jacket's Depop listing
    // is still up, hers to end, and nothing was queued.
    expect((await listings()).filter((listing) => listing.title === 'Denim jacket')).toEqual([
      { title: 'Denim jacket', marketplace: 'depop', status: 'active' },
      { title: 'Denim jacket', marketplace: 'vinted', status: 'sold' },
    ]);
    expect(
      await db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([]);

    // Nor was she asked to end anything: a sale on a shop Listora only reads leaves her other
    // shops to her.
    expect(
      await db
        .selectFrom('user_task')
        .select(['kind', 'status'])
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([]);

    // She renames the scarf's listing in Vinted. A listing Listora holds is read from the
    // wardrobe's list, and here that list shows only the start of each text, which would cut
    // her code line off. The next read takes the new title, and leaves the text Listora
    // stores, with her code under it, as it is. Nothing of her item changes.
    const scarf = vinted.items.find((item) => item.id === '8002');
    if (scarf !== undefined) scarf.title = 'Cozy knit wrap, grey';
    vinted.wardrobeTextLength = 10;
    const third = await sync('vinted');
    expect(third).toMatchObject({ imported: 0, merged: 0, needs_you: 0, failed: 0 });
    expect(
      await db
        .selectFrom('marketplace_listing')
        .select(['title', 'description'])
        .where('account_id', '=', accountId)
        .where('marketplace', '=', 'vinted')
        .where('external_listing_id', '=', '8002')
        .executeTakeFirstOrThrow(),
    ).toEqual({ title: 'Cozy knit wrap, grey', description: 'Great for winter.\n\nTW002' });
    expect(await setup()).toEqual(sorted);
    expect(await clients()).toEqual(clientsBefore);

    // Read, and never written: not one request to either shop could change it, and every
    // listing on Vinted is as she left it but the one a buyer bought.
    expect(writes(depop.requests, depopFrom)).toEqual([]);
    expect(writes(vinted.requests, vintedFrom)).toEqual([]);
    expect(vinted.messages).toEqual([]);
    expect(vinted.items.map((item) => [item.id, item.state, item.priceCents])).toEqual([
      ['8001', 'sold', 4800],
      ['8002', 'active', 2000],
      ['8003', 'active', 6200],
      ['8004', 'active', 5600],
      ['8005', 'active', 2600],
      ['8006', 'active', 1500],
      ['8007', 'hidden', 1900],
      ['8008', 'draft', 100],
      ['8009', 'sold', 3500],
      ['8010', 'sold', 2200],
      ['8011', 'sold', 3100],
    ]);
  }, 420_000);
});
