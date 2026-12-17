/**
 * Listings that left the shop, end to end (docs/features/imports.md): real Postgres, the fake
 * Depop site, and the phone runtime in headless Chromium standing in for the app's web view. A
 * seller's Depop listings Listora holds stop being for sale in every way they can without a
 * sale Listora saw (marked as sold by hand, deleted, no longer served), or with one (bought),
 * and the next import's read is followed by a read of each one's own page on the phone, read
 * only, which records what it shows. Today then asks only about the one nobody but the seller
 * can explain.
 */
import { randomBytes } from 'node:crypto';

import { sql } from 'kysely';
import type { Browser, BrowserContext } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LocalTokenVault, SessionVault } from '@listora/connections';
import {
  allocateClientNumber,
  createInventoryItem,
  inTransaction,
  type Db,
  type NewInventoryItem,
} from '@listora/db';
import {
  createMigratedDatabase,
  insertAccount,
  insertMember,
  type MigratedDatabase,
} from '@listora/db/testing';
import { createMarketplaceAdapters, type AdapterLookup } from '@listora/marketplaces';
import { enqueueOperation } from '@listora/operations';
import { changeSale, recordSale } from '@listora/sales';
import { loadToday } from '@listora/today';

import { NoBrowserSessions } from '../adapter/sessions.ts';
import { createAutomationAdapters } from '../adapters.ts';
import { FakeDepopSite } from '../depop/fake/fake-depop-site.ts';
import { linkAutomationSession } from '../link.ts';
import { PlaywrightPhoneHost } from '../phone/test-host.ts';
import { phoneWorkAdapters } from '../phone/adapters.ts';
import { runPhoneCall, type PhoneCallInput } from '../phone/runtime.ts';
import {
  answerPhoneCall,
  claimPhoneRun,
  SUPPORTED_PHONE_RUNTIME_VERSIONS,
  type PhoneRunState,
  type PhoneWorkDependencies,
} from '../phone/work.ts';
import { loadChromium } from '../runner/playwright.ts';
import {
  recordSaleOrder,
  SALE_ORDER_TASK,
  type SaleOrderJobPayload,
} from '../sale-checks/orders.ts';
import { enqueueSaleCheck } from '../sale-checks/schedule.ts';
import { loadAutomationSettings, type AutomationSettings } from '../settings.ts';
import { QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { MAX_LISTING_CHECKS, prepareListingChecks, queueListingChecks } from './reconcile.ts';
import { queueImportPage } from './schedule.ts';

const FAST_POLICY = { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 };
const GENTLE_PACING = { ...QUICK_PACING, actionDelayMs: [5, 8] } as const;

/**
 * What the app installed on the seller's iPad knows (the build at commit a4e732bd, read from
 * its source): the work purposes its sync line has words for (`SyncModel.doing`; any other
 * reads "Working on Depop..."), and the scripts its own read-only guard lets through
 * (`PhoneReadOnlyGuard.readScripts`; any other is refused on a read-only account before the
 * runtime runs). It relays a call by its script name and keeps the run's purpose as a plain
 * string (`PhoneWorkService.swift`, `PhoneRun.init`), so the checks reach it without an update.
 */
const INSTALLED_APP = {
  runtimeVersion: 3,
  purposes: [
    'sale_check',
    'sale_history',
    'offer_check',
    'offer_response',
    'listing_import',
    'session_check',
    'label_read',
    'operation',
  ],
  readScripts: ['read', 'health', 'orders', 'listings', 'labels', 'offers', 'offer'],
} as const;

describe('listings that left the shop (real Postgres, the fake Depop, the phone runtime)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let site: FakeDepopSite;
  let browser: Browser;
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let adapters: AdapterLookup;
  let accountId: string;
  let deviceId: string;
  let connectionId: string;
  let seller: string;
  let webData: BrowserContext;
  /** The calls the phone was handed, in order. */
  let handed: { purpose: string; input: PhoneCallInput }[];
  const vault = new SessionVault({
    vault: new LocalTokenVault(randomBytes(32)),
    logger: silentLogger,
  });

  beforeAll(async () => {
    database = await createMigratedDatabase('listing_checks', { jobQueue: true, max: 8 });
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
    adapters = createMarketplaceAdapters({
      ...marketplaces,
      automation: createAutomationAdapters({
        settings,
        sessions: NoBrowserSessions,
        photos: stubPhotos,
        logger: silentLogger,
      }),
    }).lookup;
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
    handed = [];
    accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `checks-${accountId}` })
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
        runtime_version: INSTALLED_APP.runtimeVersion,
      })
      .returning('id')
      .executeTakeFirstOrThrow());
    seller = `seller_${accountId.replaceAll('-', '').slice(-12)}`;
    const cookie = site.issueSession(seller);
    ({ connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles.depop },
      { accountId, marketplace: 'depop', cookies: [cookie], deviceId },
    ));
    webData = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: { cookies: [{ ...cookie }], origins: [] },
    });
    // The linked session's own check, and the sale check that follows it.
    await runPhone();
  });

  /** One run: the phone claims its next work, runs each call, and answers. */
  async function runPhoneOnce(): Promise<PhoneRunState | null> {
    let run = await claimPhoneRun(phone, db, {
      accountId,
      deviceId,
      runtimeVersion: INSTALLED_APP.runtimeVersion,
    });
    if (run === null) return null;
    const claimed = run;
    while (run.call !== null) {
      const host = new PlaywrightPhoneHost(await webData.newPage());
      host.defaultAnswer = 'unavailable';
      const input = JSON.parse(JSON.stringify(run.call.input)) as PhoneCallInput;
      handed.push({ purpose: run.purpose, input });
      const output = await runPhoneCall(input, host, { pacing: { random: () => 0 } });
      await host.page.close();
      run = await answerPhoneCall(phone, {
        accountId,
        deviceId,
        runId: run.id,
        index: run.call.index,
        answer: output,
      });
    }
    return claimed;
  }

  /** The phone's loop, until nothing waits; the purposes of the runs it made, in order. */
  async function runPhone(): Promise<string[]> {
    const purposes: string[] = [];
    for (;;) {
      const run = await runPhoneOnce();
      if (run === null) return purposes;
      purposes.push(run.purpose);
    }
  }

  /** The worker's jobs that record the sales the checks handed over. */
  async function recordSaleOrders(): Promise<void> {
    const { rows } = await sql<{ payload: SaleOrderJobPayload }>`
      select payload from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = ${SALE_ORDER_TASK})
    `.execute(db);
    for (const { payload } of rows) {
      if (payload.accountId !== accountId) continue;
      await recordSaleOrder({ db, adapters, logger: silentLogger }, payload);
    }
  }

  /** A listing for sale on Depop that Listora holds as active on a listed item. */
  async function held(
    title: string,
    details: NewInventoryItem = {},
  ): Promise<{ slug: string; listingId: string; itemId: string }> {
    const slug = site.seed({ seller, description: `${title}.`, priceCents: 2400 });
    const item = await createInventoryItem(db, accountId, { title, status: 'listed', ...details });
    const listing = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: item.id,
        marketplace: 'depop',
        connection_id: connectionId,
        status: 'active',
        external_listing_id: slug,
        external_url: `${site.url}/products/${slug}/`,
        title,
        description: `${title}.`,
        price_cents: 2400,
        listed_at: sql<Date>`now() - interval '2 days'`,
        last_verified_at: sql<Date>`now() - interval '1 day'`,
        created_at: sql<Date>`now() - interval '2 days'`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { slug, listingId: listing.id, itemId: item.id };
  }

  /** An import of the seller's listings, its first page waiting for the phone. */
  async function startImport(): Promise<string> {
    // One import at a time: the one before is settled, as the worker leaves it.
    await db
      .updateTable('listing_import')
      .set({ status: 'finished', finished_at: sql<Date>`now()`, read_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .where('status', '<>', 'finished')
      .execute();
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

  /** A sync, as the app asks for one: the sale check, then the listings. */
  async function sync(): Promise<string[]> {
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' });
    const purposes = await runPhone();
    await recordSaleOrders();
    await startImport();
    purposes.push(...(await runPhone()));
    await recordSaleOrders();
    return purposes;
  }

  const listing = (listingId: string) =>
    db
      .selectFrom('marketplace_listing')
      .select(['status', 'ended_at', 'absent_checked_at', 'last_verified_at'])
      .where('account_id', '=', accountId)
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
  const itemStatus = async (itemId: string) =>
    (
      await db
        .selectFrom('inventory_item')
        .select('status')
        .where('account_id', '=', accountId)
        .where('id', '=', itemId)
        .executeTakeFirstOrThrow()
    ).status;
  const waiting = () =>
    db.selectFrom('phone_work').select('purpose').where('account_id', '=', accountId).execute();
  /** Today's cards that ask where an item sold. */
  const asked = async () =>
    (await loadToday(db, accountId, new Date())).cards.filter(
      (card) => card.kind === 'sold_unrecorded',
    );
  /** The product pages the phone opened since `from`, by slug. */
  const pagesRead = (from: number): string[] =>
    site.requests
      .slice(from)
      .flatMap((request) => /^\/products\/([^/]+)\/$/.exec(request.path)?.[1] ?? []);

  it('reads the own page of each listing a complete import no longer shows, and records it sold, ended, or still active', async () => {
    const tee = await held('Band tee');
    const skirt = await held('Plaid skirt');
    const boots = await held('Leather boots');
    const hat = await held('Bucket hat');

    // Everything Listora holds is still for sale: nothing to check.
    expect(await sync()).toEqual(['sale_check', 'listing_import']);
    expect(await waiting()).toEqual([]);

    // On Depop: the skirt is marked as sold by hand, the boots are deleted, and the hat's page
    // is a plain 404 (which could be a listing not visible yet).
    site.markAsSold(skirt.slug);
    site.gone(boots.slug);
    site.forget(hat.slug);
    const before = site.requests.length;
    // The check follows the import, and the sold listing with no sale asks for a sale check.
    expect(await sync()).toEqual(['sale_check', 'listing_import', 'listing_check', 'sale_check']);

    // Its own page, and nothing else: the tee the list still shows is not read.
    expect(pagesRead(before).sort()).toEqual([boots.slug, hat.slug, skirt.slug].sort());
    // Reads only: nothing on Depop changed.
    expect(site.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);
    expect(site.product(skirt.slug)?.status).toBe('MARKED_AS_SOLD');
    expect(site.product(tee.slug)?.status).toBe('ONSALE');

    // Sold: the listing says so, and its item is neither sold nor ready to list again.
    expect(await listing(skirt.listingId)).toMatchObject({
      status: 'sold',
      ended_at: expect.any(Date) as Date,
      absent_checked_at: expect.any(Date) as Date,
    });
    expect(await itemStatus(skirt.itemId)).toBe('listed');
    // Deleted (Depop says gone): ended, and its item can be listed again.
    expect(await listing(boots.listingId)).toMatchObject({ status: 'ended' });
    expect(await itemStatus(boots.itemId)).toBe('ready');
    // Not found, but not said gone: an absence alone decides nothing.
    expect(await listing(hat.listingId)).toMatchObject({
      status: 'active',
      ended_at: null,
      absent_checked_at: expect.any(Date) as Date,
    });
    expect(await itemStatus(hat.itemId)).toBe('listed');
    // Shown by the list: never checked.
    expect(await listing(tee.listingId)).toMatchObject({
      status: 'active',
      absent_checked_at: null,
    });

    // One visit: the first read takes its place in the seller's pacing and run limits, and the
    // others continue it.
    const reads = await db
      .selectFrom('automation_run')
      .select(['purpose', 'script', 'host', 'outcome', 'continues_session'])
      .where('account_id', '=', accountId)
      .where('script', '=', 'read listing')
      .orderBy('started_at')
      .execute();
    expect(reads).toEqual([
      {
        purpose: 'operation',
        script: 'read listing',
        host: 'phone',
        outcome: 'succeeded',
        continues_session: false,
      },
      {
        purpose: 'operation',
        script: 'read listing',
        host: 'phone',
        outcome: 'succeeded',
        continues_session: true,
      },
      {
        purpose: 'operation',
        script: 'read listing',
        host: 'phone',
        outcome: 'succeeded',
        continues_session: true,
      },
    ]);

    // Today asks about the one only the seller can explain, in plain words, and opens the item.
    expect(await asked()).toEqual([
      expect.objectContaining({
        id: `sold_unrecorded:${skirt.listingId}`,
        urgency: 'high',
        title: 'Where did Plaid skirt sell?',
        detail:
          "Depop shows this listing as sold, but Listora has no sale for it. Open the item and tap Mark as sold to say where it sold. If it didn't sell, put it back for sale on Depop.",
        action: expect.objectContaining({
          label: 'Open item',
          destination: 'item',
          itemId: skirt.itemId,
        }) as unknown,
      }),
    ]);

    // Her answer, Mark as sold: the card is gone, and nothing asks again.
    await recordSale(
      db,
      {
        accountId,
        marketplace: 'poshmark',
        externalOrderId: null,
        soldAt: new Date(),
        currency: 'USD',
        shippingChargedCents: 0,
        detectionSource: 'manual',
        inboundEventId: null,
        shipBy: null,
        lines: [{ itemId: skirt.itemId, listingId: null, quantity: 1, priceCents: 2400 }],
      },
      { adapters },
    );
    expect(await asked()).toEqual([]);
    expect(await itemStatus(skirt.itemId)).toBe('sold');
    // The next sync opens no page: the hat's decided nothing a moment ago, and the same page
    // is not read again within a day, however often the listings are.
    const again = site.requests.length;
    expect(await sync()).toEqual(['sale_check', 'listing_import']);
    expect(pagesRead(again)).toEqual([]);
    // A day later it is looked at again.
    await db
      .updateTable('marketplace_listing')
      .set({ absent_checked_at: sql<Date>`now() - interval '25 hours'` })
      .where('id', '=', hat.listingId)
      .execute();
    expect(await sync()).toEqual(['sale_check', 'listing_import', 'listing_check']);
    expect(pagesRead(again)).toEqual([hat.slug]);
  });

  it("leaves what the seller set up as it is: her shop is only read, no item's client, code, price, or words change, no item is added, and a listing still for sale is untouched", async () => {
    // A client she added by hand, and four of that client's items, each with the code, the
    // price, and the words she gave it.
    const clientId = await inTransaction(db, async (trx) => {
      const number = await allocateClientNumber(trx, accountId);
      const client = await trx
        .insertInto('client')
        .values({
          account_id: accountId,
          number,
          name: `Client ${String(number)}`,
          code_letters: 'ZQ',
          color: 'coral',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return client.id;
    });
    const sorted = (code: string): NewInventoryItem => ({
      ownership: 'client',
      client_id: clientId,
      client_code: code,
      description: 'Worn twice. Soft cotton.',
      brand: 'Fern & Field',
      list_price_cents: 2400,
      floor_price_cents: 1800,
    });
    const shown = await held('Band tee', sorted('ZQ001'));
    const unlisted = await held('Denim jacket', sorted('ZQ002'));
    const marked = await held('Plaid skirt', sorted('ZQ003'));
    const deleted = await held('Leather boots', sorted('ZQ004'));
    const items = () =>
      db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    const listings = () =>
      db
        .selectFrom('marketplace_listing')
        .selectAll()
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    /** The columns of a row that differ between two reads of it. */
    const changed = (before: object, after: object): string[] =>
      Object.keys(before)
        .filter(
          (key) =>
            JSON.stringify((before as Record<string, unknown>)[key]) !==
            JSON.stringify((after as Record<string, unknown>)[key]),
        )
        .sort();
    const itemsBefore = await items();
    const listingsBefore = await listings();
    const shop = () =>
      [shown, unlisted].map((held) => {
        const product = site.product(held.slug);
        return [product?.status, product?.description, product?.priceCents, product?.updatedAt];
      });
    const shopBefore = shop();

    // On Depop the skirt is marked as sold by hand and the boots are deleted. The tee and the
    // jacket are still for sale; the list Listora reads leaves the jacket out this once.
    site.markAsSold(marked.slug);
    site.gone(deleted.slug);
    const importId = await startImport();
    expect((await runPhoneOnce())?.purpose).toBe('listing_import');
    await db
      .deleteFrom('listing_import_entry')
      .where('import_id', '=', importId)
      .where('external_listing_id', '=', unlisted.slug)
      .execute();
    const before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_check', 'sale_check']);

    // Her shop was only read: three pages opened, the tee's not among them, nothing sent, and
    // the listings still for sale are on Depop exactly as she left them.
    expect(pagesRead(before).sort()).toEqual([deleted.slug, marked.slug, unlisted.slug].sort());
    expect(site.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);
    expect(shop()).toEqual(shopBefore);

    // No item was added, and none lost: the same items, each with its client, code, price, and
    // words. Only the status of the one whose listing is gone moved, to ready to list again
    // (and with it the row's own version counter).
    const itemsAfter = await items();
    expect(itemsAfter.map((item) => item.id)).toEqual(itemsBefore.map((item) => item.id));
    for (const [index, item] of itemsBefore.entries()) {
      const after = itemsAfter[index] ?? {};
      expect(changed(item, after).filter((column) => column !== 'updated_at')).toEqual(
        item.id === deleted.itemId ? ['status', 'version'] : [],
      );
      expect(after).toMatchObject({
        ownership: 'client',
        client_id: clientId,
        client_code: item.client_code,
        title: item.title,
        description: 'Worn twice. Soft cotton.',
        brand: 'Fern & Field',
        list_price_cents: 2400,
        floor_price_cents: 1800,
      });
    }
    expect(await itemStatus(deleted.itemId)).toBe('ready');

    // No listing was added either. The one the list showed is exactly as it was, to the last
    // column; the one the list left out, whose own page reads for sale, only has Listora's own
    // record of that read; and the two that left the shop changed their status, never their
    // price, words, link, or the item they belong to.
    const listingsAfter = await listings();
    expect(listingsAfter.map((row) => row.id)).toEqual(listingsBefore.map((row) => row.id));
    const row = (rows: typeof listingsBefore, id: string) => rows.find((one) => one.id === id);
    expect(row(listingsAfter, shown.listingId)).toEqual(row(listingsBefore, shown.listingId));
    expect(
      changed(
        row(listingsBefore, unlisted.listingId) ?? {},
        row(listingsAfter, unlisted.listingId) ?? {},
      ),
    ).toEqual([
      'absent_checked_at',
      'last_verified_at',
      'remote_revision',
      'remote_snapshot',
      'updated_at',
    ]);
    expect(row(listingsAfter, unlisted.listingId)).toMatchObject({ status: 'active' });
    for (const gone of [marked, deleted]) {
      const was = row(listingsBefore, gone.listingId);
      expect(row(listingsAfter, gone.listingId)).toMatchObject({
        item_id: was?.item_id,
        connection_id: was?.connection_id,
        external_listing_id: was?.external_listing_id,
        external_url: was?.external_url,
        title: was?.title,
        description: was?.description,
        price_cents: was?.price_cents,
        listed_at: was?.listed_at,
      });
    }
    expect(row(listingsAfter, marked.listingId)).toMatchObject({ status: 'sold' });
    expect(row(listingsAfter, deleted.listingId)).toMatchObject({ status: 'ended' });
  });

  it('records a listing a buyer bought as a sale, and never asks the seller about it', async () => {
    const jacket = await held('Denim jacket');
    const coat = await held('Wool coat');
    expect(await sync()).toEqual(['sale_check', 'listing_import']);

    // Bought on Depop, and the next sync's sale check sees its receipt: a sale like any other,
    // whose listing is sold from then on, so the import that follows has nothing to check.
    site.sell(jacket.slug);
    expect(await sync()).toEqual(['sale_check', 'listing_import']);
    expect(await listing(jacket.listingId)).toMatchObject({ status: 'sold' });
    expect(await itemStatus(jacket.itemId)).toBe('sold');
    expect(await asked()).toEqual([]);

    // Bought between a sync's sale check and its read of the listings: the listing's page
    // reads sold with no sale recorded yet.
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' });
    expect(await runPhone()).toEqual(['sale_check']);
    site.sell(coat.slug);
    await startImport();
    expect((await runPhoneOnce())?.purpose).toBe('listing_import');
    expect((await runPhoneOnce())?.purpose).toBe('listing_check');
    expect(await listing(coat.listingId)).toMatchObject({ status: 'sold' });
    expect(await itemStatus(coat.itemId)).toBe('listed');
    // The seller is not asked: Depop's own sales were not looked at since.
    expect(await asked()).toEqual([]);
    // The sale check the read asked for finds the receipt, and still nothing is asked while
    // the sale waits to be recorded.
    expect((await runPhoneOnce())?.purpose).toBe('sale_check');
    expect(await asked()).toEqual([]);
    await recordSaleOrders();
    expect(await itemStatus(coat.itemId)).toBe('sold');
    expect(await asked()).toEqual([]);
    const sales = await db
      .selectFrom('sale')
      .select(['marketplace', 'detection_source'])
      .where('account_id', '=', accountId)
      .execute();
    expect(sales).toEqual([
      { marketplace: 'depop', detection_source: 'poll' },
      { marketplace: 'depop', detection_source: 'poll' },
    ]);
  });

  it('opens no page for a listing that a sale the sync just found is about to explain', async () => {
    const jacket = await held('Denim jacket');
    expect(await sync()).toEqual(['sale_check', 'listing_import']);
    // Bought on Depop. The sync's sale check finds the receipt and hands the sale over, and
    // the listings are read before the worker has recorded it: the jacket is not on the list,
    // and Listora still holds its listing as active.
    site.sell(jacket.slug);
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace: 'depop' });
    expect(await runPhone()).toEqual(['sale_check']);
    await startImport();
    const before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_import']);
    expect(await listing(jacket.listingId)).toMatchObject({ status: 'active' });
    // The sale waiting to be recorded names it, so its page is not opened and nothing waits.
    expect(pagesRead(before)).toEqual([]);
    expect(await waiting()).toEqual([]);
    // The worker records the sale a moment later, which says the listing sold.
    await recordSaleOrders();
    expect(await listing(jacket.listingId)).toMatchObject({
      status: 'sold',
      absent_checked_at: null,
    });
    expect(await itemStatus(jacket.itemId)).toBe('sold');
    expect(await asked()).toEqual([]);
  });

  it('checks nothing after an import that did not read the whole list', async () => {
    // Twelve listings for sale over two pages of ten, the oldest (on the second page) held.
    const scarf = await held('Silk scarf');
    for (const number of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      site.seed({ seller, description: `Listing ${String(number)}.`, priceCents: 1000 + number });
    }
    // The second page stops at a check: the first page did not show the scarf, and that says
    // nothing about it.
    const stopped = await startImport();
    const before = site.requests.length;
    expect((await runPhoneOnce())?.purpose).toBe('listing_import');
    site.inject({ action: 'listings', fault: { type: 'bot_check' } });
    // The pause before the read's second page (docs/features/sync.md) goes by.
    await db
      .updateTable('phone_work')
      .set({ due_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .where('purpose', '=', 'listing_import')
      .execute();
    expect(await runPhone()).toEqual(['listing_import']);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'pages_read', 'error_code'])
        .where('id', '=', stopped)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'importing', pages_read: 1, error_code: 'stopped_for_check' });
    expect(await waiting()).toEqual([]);
    expect(pagesRead(before)).toEqual([]);
    expect(await listing(scarf.listingId)).toMatchObject({
      status: 'active',
      absent_checked_at: null,
    });
    const target = { accountId, importId: stopped, connectionId, marketplace: 'depop' as const };
    expect(await queueListingChecks(db, target)).toBe(false);
    expect(await prepareListingChecks({ db, adapters }, target)).toBeNull();

    // An import that ended at the page limit read only the newest listings.
    await db
      .updateTable('listing_import')
      .set({ error_code: 'page_limit', error_message: 'Listora read the newest 100 pages.' })
      .where('id', '=', stopped)
      .execute();
    expect(await queueListingChecks(db, target)).toBe(false);
    // And one still reading has shown only part of the list.
    await db
      .updateTable('listing_import')
      .set({ status: 'reading', read_at: null, error_code: null, error_message: null })
      .where('id', '=', stopped)
      .execute();
    expect(await queueListingChecks(db, target)).toBe(false);
    expect(await prepareListingChecks({ db, adapters }, target)).toBeNull();
  });

  it('keeps one check per connection, for the newest import that read the whole list', async () => {
    const scarf = await held('Silk scarf');
    site.gone(scarf.slug);
    // The check of one import still waits when the next one has read the whole list too.
    const first = await startImport();
    expect((await runPhoneOnce())?.purpose).toBe('listing_import');
    const checks = () =>
      db
        .selectFrom('phone_work')
        .select(['purpose', 'import_id'])
        .where('account_id', '=', accountId)
        .execute();
    expect(await checks()).toEqual([{ purpose: 'listing_check', import_id: first }]);
    const second = await startImport();
    await db.deleteFrom('phone_work').where('import_id', '=', second).execute();
    await db
      .updateTable('listing_import')
      .set({ status: 'importing', read_at: new Date() })
      .where('id', '=', second)
      .execute();
    expect(
      await queueListingChecks(db, {
        accountId,
        importId: second,
        connectionId,
        marketplace: 'depop',
      }),
    ).toBe(true);
    expect(await checks()).toEqual([{ purpose: 'listing_check', import_id: second }]);
    // One visit reads the scarf once, and nothing waits after it.
    const before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_check']);
    expect(pagesRead(before)).toEqual([scarf.slug]);
    expect(await listing(scarf.listingId)).toMatchObject({ status: 'ended' });
    expect(await waiting()).toEqual([]);
  });

  it('reads a read-only shop like any other, and never changes it', async () => {
    const skirt = await held('Plaid skirt');
    const boots = await held('Leather boots');
    await db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('id', '=', connectionId)
      .execute();
    site.markAsSold(skirt.slug);
    site.gone(boots.slug);
    const before = site.requests.length;
    handed = [];
    expect(await sync()).toEqual(['sale_check', 'listing_import', 'listing_check', 'sale_check']);

    // What its pages show is recorded in Listora.
    expect(await listing(skirt.listingId)).toMatchObject({ status: 'sold' });
    expect(await listing(boots.listingId)).toMatchObject({ status: 'ended' });
    // Every call the phone ran was a read, at the read-only pace, and said the account is read
    // only; none was refused, and nothing was sent to Depop but page loads.
    const checks = handed.filter((call) => call.purpose === 'listing_check');
    expect(checks.map((call) => call.input.call.script)).toEqual(['read', 'read']);
    for (const call of handed) {
      expect(INSTALLED_APP.readScripts).toContain(call.input.call.script);
      expect(call.input).toMatchObject({ readOnly: true, pacing: GENTLE_PACING });
    }
    expect(site.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);
    expect(site.product(skirt.slug)?.status).toBe('MARKED_AS_SOLD');
    // Nothing that could change the shop was queued or refused.
    expect(
      await db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([]);
    const runs = await db
      .selectFrom('automation_run')
      .select('error_code')
      .where('account_id', '=', accountId)
      .where('error_code', 'is not', null)
      .execute();
    expect(runs).toEqual([]);
  });

  it('never asks about a listing that sold with a sale Listora already has', async () => {
    // The item sold on Poshmark, as the seller told Listora. Its Depop shop is read only, so
    // Listora left the Depop listing alone, and the seller marked it as sold there by hand.
    const coat = await held('Wool coat');
    await db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('id', '=', connectionId)
      .execute();
    await recordSale(
      db,
      {
        accountId,
        marketplace: 'poshmark',
        externalOrderId: null,
        soldAt: new Date(),
        currency: 'USD',
        shippingChargedCents: 0,
        detectionSource: 'manual',
        inboundEventId: null,
        shipBy: null,
        lines: [{ itemId: coat.itemId, listingId: null, quantity: 1, priceCents: 5200 }],
      },
      { adapters },
    );
    expect(await listing(coat.listingId)).toMatchObject({ status: 'active' });
    site.markAsSold(coat.slug);

    // Its page reads sold, which the sale explains: no second sale check, and nothing to ask.
    expect(await sync()).toEqual(['sale_check', 'listing_import', 'listing_check']);
    expect(await listing(coat.listingId)).toMatchObject({ status: 'sold' });
    expect(
      await db
        .selectFrom('marketplace_listing')
        .select('sold_unrecorded_at')
        .where('id', '=', coat.listingId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ sold_unrecorded_at: null });
    expect(await asked()).toEqual([]);
  });

  it('never asks about a listing whose order was canceled and that Depop keeps as sold', async () => {
    const jacket = await held('Denim jacket');
    expect(await sync()).toEqual(['sale_check', 'listing_import']);
    // Bought on Depop and recorded as a sale.
    site.sell(jacket.slug);
    expect(await sync()).toEqual(['sale_check', 'listing_import']);
    expect(await listing(jacket.listingId)).toMatchObject({ status: 'sold' });
    expect(await itemStatus(jacket.itemId)).toBe('sold');

    // The order is canceled on Depop, which keeps the listing as sold, and the seller cancels
    // the sale in Listora. Listora never took the listing down, so it is hers again there.
    site.purchaseStatus(jacket.slug, 'cancelled');
    const { id: saleId } = await db
      .selectFrom('sale')
      .select('id')
      .where('account_id', '=', accountId)
      .executeTakeFirstOrThrow();
    await changeSale(db, { accountId, saleId, action: 'cancel', userId: null });
    expect(await listing(jacket.listingId)).toMatchObject({ status: 'active', ended_at: null });
    expect(await itemStatus(jacket.itemId)).toBe('listed');

    // The next sync's read of the listings does not show the jacket, whose page reads sold. The
    // canceled order explains that, and the sale's own "Relist it?" is what asks the seller: no
    // second sale check, no card.
    expect(await sync()).toEqual(['sale_check', 'listing_import', 'listing_check']);
    expect(await listing(jacket.listingId)).toMatchObject({ status: 'sold' });
    expect(await itemStatus(jacket.itemId)).toBe('listed');
    expect(
      await db
        .selectFrom('marketplace_listing')
        .select('sold_unrecorded_at')
        .where('id', '=', jacket.listingId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ sold_unrecorded_at: null });
    expect(await asked()).toEqual([]);
    expect(
      await db
        .selectFrom('sale_item')
        .select('relist_decision')
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ relist_decision: 'pending' });
  });

  it('checks a few listings per import, the longest unchecked first, and never one with a change under way', async () => {
    // Seven listings left the shop at once, and one is not served at all (a plain 404).
    const gone = [];
    for (const number of [1, 2, 3, 4, 5, 6]) {
      const one = await held(`Deleted tee ${String(number)}`);
      site.gone(one.slug);
      gone.push(one);
    }
    const lost = await held('Lost tee');
    site.forget(lost.slug);
    // The seller is ending one of them in Listora: its own read-back records what happened.
    const ending = await held('Tee being ended');
    site.gone(ending.slug);
    await enqueueOperation(db, {
      accountId,
      listingId: ending.listingId,
      kind: 'end',
      desired: { status: 'ended' },
      idempotencyKey: crypto.randomUUID(),
      origin: 'user',
      delistRunId: null,
      cause: { type: 'seller_tap', userId: await insertMember(db, accountId) },
    });
    await db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    // The lost one was looked at two days ago; the others never.
    await db
      .updateTable('marketplace_listing')
      .set({ absent_checked_at: sql<Date>`now() - interval '2 days'` })
      .where('id', '=', lost.listingId)
      .execute();

    await startImport();
    let before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_import', 'listing_check']);
    // The first five never checked, in one visit.
    const firstVisit = pagesRead(before);
    expect(firstVisit).toHaveLength(MAX_LISTING_CHECKS);
    expect(firstVisit).not.toContain(lost.slug);
    expect(firstVisit).not.toContain(ending.slug);
    const ended = async () => {
      const rows = await db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('account_id', '=', accountId)
        .where('status', '=', 'ended')
        .execute();
      return rows.length;
    };
    expect(await ended()).toBe(5);

    // The next import reads the one left, then the lost one again.
    await startImport();
    before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_import', 'listing_check']);
    const left = gone.find((one) => !firstVisit.includes(one.slug));
    expect(pagesRead(before)).toEqual([left?.slug, lost.slug]);
    expect(await ended()).toBe(6);
    expect(await listing(ending.listingId)).toMatchObject({ absent_checked_at: null });
  });

  it('puts a listing whose page cannot be read at the back, tells the owner, and reads the rest next time', async () => {
    const first = await held('Corduroy shirt');
    const second = await held('Linen shirt');
    site.gone(first.slug);
    site.gone(second.slug);
    // Depop answers the first read with a page Listora does not understand.
    await startImport();
    expect((await runPhoneOnce())?.purpose).toBe('listing_import');
    site.inject({ action: 'read', fault: { type: 'redesigned' } });
    let before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_check']);
    // The read that stopped ended the visit: the other listing was not opened.
    expect(pagesRead(before)).toHaveLength(1);
    const [stopped] = pagesRead(before);
    const unread = stopped === first.slug ? second : first;
    const failed = stopped === first.slug ? first : second;
    expect(await listing(failed.listingId)).toMatchObject({
      status: 'active',
      absent_checked_at: expect.any(Date) as Date,
    });
    expect(await listing(unread.listingId)).toMatchObject({
      status: 'active',
      absent_checked_at: null,
    });
    // It counts for the owner's alerts, as its own read.
    expect(
      await db
        .selectFrom('background_read_health')
        .select(['read', 'failures_in_a_row', 'last_error_code'])
        .where('account_id', '=', accountId)
        .where('read', '=', 'listing_check')
        .executeTakeFirstOrThrow(),
    ).toEqual({ read: 'listing_check', failures_in_a_row: 1, last_error_code: 'element_missing' });
    // The seller is shown nothing: no card, no task.
    expect(await asked()).toEqual([]);

    // Next time the unread one is read and recorded; the one that failed waits its day.
    await startImport();
    before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_import', 'listing_check']);
    expect(pagesRead(before)).toEqual([unread.slug]);
    expect(await listing(unread.listingId)).toMatchObject({ status: 'ended' });
    expect(await listing(failed.listingId)).toMatchObject({ status: 'active' });
    // A day later its page is read again, and recorded.
    await db
      .updateTable('marketplace_listing')
      .set({ absent_checked_at: sql<Date>`now() - interval '25 hours'` })
      .where('id', '=', failed.listingId)
      .execute();
    await startImport();
    before = site.requests.length;
    expect(await runPhone()).toEqual(['listing_import', 'listing_check']);
    expect(pagesRead(before)).toEqual([failed.slug]);
    expect(await listing(first.listingId)).toMatchObject({ status: 'ended' });
    expect(await listing(second.listingId)).toMatchObject({ status: 'ended' });
    expect(
      await db
        .selectFrom('background_read_health')
        .select(['failures_in_a_row'])
        .where('account_id', '=', accountId)
        .where('read', '=', 'listing_check')
        .executeTakeFirstOrThrow(),
    ).toEqual({ failures_in_a_row: 0 });
  });

  it('reaches the app installed before the checks: a purpose it does not know, running the read script it lets through', async () => {
    const skirt = await held('Plaid skirt');
    site.markAsSold(skirt.slug);
    await startImport();
    expect((await runPhoneOnce())?.purpose).toBe('listing_import');
    handed = [];
    const run = await runPhoneOnce();

    // The app keeps the purpose as a string and shows one it has no words for as "Working on
    // Depop...": this one is new to it.
    expect(run).toMatchObject({
      purpose: 'listing_check',
      marketplace: 'depop',
      operationId: null,
    });
    expect(INSTALLED_APP.purposes).not.toContain(run?.purpose);
    expect(run?.purpose.length).toBeLessThanOrEqual(64);
    // What it runs is the call's script, by name, in the version of calls it speaks: the read
    // script every read-back runs, which its own read-only guard lists as a read.
    expect(handed).toHaveLength(1);
    const input = handed[0]?.input;
    expect(input).toMatchObject({
      runtimeVersion: INSTALLED_APP.runtimeVersion,
      name: 'read listing',
      scriptSet: { name: 'depop', marketplace: 'depop' },
      call: {
        script: 'read',
        ref: { listingId: skirt.listingId, externalListingId: skirt.slug },
      },
    });
    expect(INSTALLED_APP.readScripts).toContain(input?.call.script);
    expect(SUPPORTED_PHONE_RUNTIME_VERSIONS).toContain(INSTALLED_APP.runtimeVersion);
    // And it ran: the listing is recorded as its page showed it.
    expect(await listing(skirt.listingId)).toMatchObject({ status: 'sold' });
  });
});
