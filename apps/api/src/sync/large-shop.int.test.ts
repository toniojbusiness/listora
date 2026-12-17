/**
 * A shop of a thousand listings, read again while the app stays open (docs/features/sync.md, "A
 * read of the listings is one visit"), end to end as the installed app runs it, with no change
 * to the app: real Postgres, the API's own routes, the fake Depop site with 1,000 listings for
 * sale (24 a page, as Depop shows them: 42 pages), the phone runtime in headless Chromium for
 * the device's web view, the worker's dispatcher on a clock the test moves, and the worker's
 * jobs run as the worker runs them.
 *
 * The whole re-read is one of the seller's runs, its pages 5 to 20 seconds apart. A sale made on
 * Depop while it pages through the shop is found by the timer's next sale check, which goes
 * ahead of the next page; her own Sync now in the middle of it is not refused, and its reads go
 * ahead of the next page too; and everything she sorted (a client, codes, her own words and
 * price) is exactly as she set it afterwards.
 *
 * The pauses between pages are real time. By default the test checks each one and then lets it
 * pass at once, and adds them up for the read's length; with `LARGE_SHOP_REAL_PACE=1` it waits
 * the re-read's pauses out as the installed app does (some nine minutes), and with
 * `LARGE_SHOP_REPORT=<file>` it writes the numbers it measured there.
 */
import { writeFile } from 'node:fs/promises';

import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  automationProfile,
  LIST_READ,
  OPEN_APP_READ_INTERVAL_MS,
  READING_LIMITS,
} from '@listora/automation';

import { openShop, type Shop } from './open-app-test-support.ts';

const MINUTE = 60_000;
const [, MAX] = OPEN_APP_READ_INTERVAL_MS;
const LISTINGS = 1_000;
const PAGE_SIZE = 24;
const PAGES = Math.ceil(LISTINGS / PAGE_SIZE);
const REAL_PACE = process.env['LARGE_SHOP_REAL_PACE'] === '1';
const REPORT = process.env['LARGE_SHOP_REPORT'];
/** The pause between two pages of a read of a Depop shop: 5 to 20 seconds. */
const PAGE_GAP_MS = automationProfile('depop').listRead?.pageGapMs ?? LIST_READ.pageGapMs;

describe('a shop of 1,000 listings read again while the app stays open (real Postgres, the fake Depop site, the phone runtime in headless Chromium)', () => {
  let shop: Shop;
  /** The oldest listing, on the list's last page: the one a buyer buys during the read. */
  let oldest: string;

  beforeAll(async () => {
    shop = await openShop('large_shop', {}, { pageSize: PAGE_SIZE });
    for (let number = 1; number <= LISTINGS; number += 1) {
      const slug = shop.site.seed({
        seller: shop.seller,
        description: `Invented listing ${String(number)}.`,
        priceCents: 1_000 + number,
      });
      if (number === 1) oldest = slug;
    }
  }, 120_000);

  afterAll(async () => {
    await shop.close();
  }, 60_000);

  /** The read of her listings under way or newest, as Listora records it. */
  const newestRead = () =>
    shop.api.db
      .selectFrom('listing_import')
      .selectAll()
      .where('account_id', '=', shop.accountId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();

  /**
   * The read's next page as it waits in the queue: how long after the page before it ended it
   * is due (its pause), and how much of that is left; `undefined` when none waits.
   */
  const nextPage = () =>
    shop.api.db
      .selectFrom('phone_work as work')
      .select([
        sql<number>`extract(epoch from work.due_at - now())::float8`.as('leftSeconds'),
        sql<number>`extract(epoch from work.due_at - (
          select max(run.finished_at) from automation_run run
          where run.account_id = work.account_id and run.connection_id = work.connection_id
            and run.script = 'list listings'
        ))::float8`.as('pauseSeconds'),
      ])
      .where('work.account_id', '=', shop.accountId)
      .where('work.purpose', '=', 'listing_import')
      .executeTakeFirst();

  /**
   * The app and the worker until the read's next page waits out its pause, or the read is over:
   * what the device ran. Then the pause passes: waited out as the installed app waits for work
   * (`realPace`), or let pass at once. Returns the pause, in milliseconds (`null` once no page
   * waits).
   */
  async function untilTheNextPage(ran: string[], realPace = false): Promise<number | null> {
    for (;;) {
      const round = await shop.app.runWaitingWork();
      await shop.runWorkerJobs();
      ran.push(...round);
      const page = await nextPage();
      if (page === undefined) {
        if (round.length === 0 && (await shop.work()).length === 0) return null;
        continue;
      }
      if (page.leftSeconds <= 0) continue;
      if (realPace) {
        while (!(await shop.app.waitForWork(20))) {
          // The installed app's waits follow each other until work is ready.
        }
      } else {
        await shop.api.db
          .updateTable('phone_work')
          .set({ due_at: sql<Date>`now()` })
          .where('account_id', '=', shop.accountId)
          .where('purpose', '=', 'listing_import')
          .execute();
      }
      return page.pauseSeconds * 1000;
    }
  }

  /** A whole read with nothing else going on: the app until nothing waits for the device. */
  async function readThrough(): Promise<string[]> {
    const ran: string[] = [];
    while ((await untilTheNextPage(ran)) !== null) {
      // The next page.
    }
    return ran;
  }

  /** The connection's runs since `since`, oldest first, as the limits see them. */
  const runsSince = (since: Date) =>
    shop.api.db
      .selectFrom('automation_run')
      .select(['purpose', 'script', 'continues_session', 'outcome', 'started_at', 'finished_at'])
      .where('account_id', '=', shop.accountId)
      .where('started_at', '>=', since)
      .orderBy('started_at')
      .orderBy('id')
      .execute();

  it('reads the whole shop as one visit with a pause between pages, finds a sale made meanwhile within the timed check, runs her own Sync now in the middle, and leaves what she sorted as she set it', async () => {
    const { api, site, app, token, accountId } = shop;

    // She opens the app: linking's check, her sales, her offers, and her listings, all 1,000 of
    // them, each new one's own page read once. One run for the listings, 42 pages.
    expect((await api.call('requestSync', { token })).status).toBe(200);
    const firstRuns = (await readThrough()).filter((purpose) => purpose === 'listing_import');
    expect(firstRuns).toHaveLength(PAGES);
    expect(await newestRead()).toMatchObject({
      status: 'finished',
      pages_read: PAGES,
      listings_read: LISTINGS,
      imported: LISTINGS,
      failed: 0,
      error_code: null,
    });

    // She sorts three of them: a client she adds by hand, codes she types, and her own words
    // and price on one.
    const sorted = await api.db
      .selectFrom('inventory_item')
      .select('id')
      .where('account_id', '=', accountId)
      .where('title', 'in', [
        'Invented listing 500.',
        'Invented listing 501.',
        'Invented listing 502.',
      ])
      .orderBy('title')
      .execute();
    const [first, second, third] = sorted;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error('the three items are in Listora');
    }
    const client = await api.call('createClient', {
      token,
      body: { name: 'Jo Roe', codeLetters: 'JR' },
    });
    expect(client.status).toBe(201);
    const moved = await api.call('setItemsOwner', {
      token,
      body: {
        itemIds: [first.id, second.id, third.id],
        owner: { ownership: 'client', clientId: client.body.id },
      },
    });
    expect(moved.status).toBe(200);
    for (const [item, code] of [
      [first, 'JR001'],
      [second, 'JR002'],
      [third, 'JR003'],
    ] as const) {
      const set = await api.call('setItemClientCode', {
        token,
        params: { itemId: item.id },
        body: { code },
      });
      expect(set.status).toBe(200);
    }
    const coded = await api.call('getItem', { token, params: { itemId: first.id } });
    expect(coded.status).toBe(200);
    const edited = await api.call('replaceItem', {
      token,
      params: { itemId: first.id },
      body: {
        expectedVersion: coded.body.version,
        details: {
          ...coded.body.details,
          title: 'Her own title',
          description: 'Her own words about it.',
          listPrice: { amountCents: 55_00, currency: 'USD' },
        },
      },
    });
    expect(edited.status).toBe(200);
    await readThrough();

    // Everything Listora holds of her shop, before the read: every item's row as stored (its
    // client, code, text, price, status, and when it last changed), her clients, her listings.
    const itemRows = () =>
      api.db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    const clientRows = () =>
      api.db.selectFrom('client').selectAll().where('account_id', '=', accountId).execute();
    const listingRows = () =>
      api.db
        .selectFrom('marketplace_listing')
        .select(['id', 'item_id', 'external_listing_id', 'status', 'price_cents'])
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    const itemsBefore = await itemRows();
    const clientsBefore = await clientRows();
    const listingsBefore = await listingRows();
    expect(itemsBefore).toHaveLength(LISTINGS);
    expect(listingsBefore).toHaveLength(LISTINGS);
    expect(itemsBefore.filter((item) => item.client_code !== null)).toHaveLength(3);
    const soldListing = listingsBefore.find((listing) => listing.external_listing_id === oldest);
    if (soldListing === undefined) throw new Error('the oldest listing is held');

    // The app stays open. A quarter of an hour later the dispatcher's minute comes: a sale
    // check, and the read of her listings again. Two runs asked for.
    const requestsBefore = site.requests.length;
    const started = new Date();
    let waiting = await app.startWaiting();
    api.clock.now = Date.now() + MAX;
    await shop.dispatch();
    expect(await waiting.answer).toBe(true);
    expect((await shop.work()).sort()).toEqual(['listing_import', 'sale_check']);

    const pauses: number[] = [];
    const ran: string[] = [];
    let pagesRead = 0;
    let soldAt: Date | null = null;
    let tapped = false;
    let afterTheSale: string[] = [];
    let afterTheTap: string[] = [];
    for (;;) {
      const from = ran.length;
      const pause = await untilTheNextPage(ran, REAL_PACE);
      const round = ran.slice(from);
      pagesRead += round.filter((purpose) => purpose === 'listing_import').length;
      if (afterTheSale.length === 0 && soldAt !== null) afterTheSale = round;
      if (afterTheTap.length === 0 && tapped) afterTheTap = round;
      if (pause === null) break;
      pauses.push(pause);

      if (pagesRead === 10 && soldAt === null) {
        // A buyer buys her oldest listing on Depop while the device pages through the shop.
        // The dispatcher's next minutes come: once the timer's interval since the last sale
        // check passed, it asks for the next one. The read under way is not started again.
        site.sell(oldest);
        soldAt = new Date();
        waiting = await app.startWaiting();
        api.clock.now = Date.now() + MAX;
        await shop.dispatch();
        expect(await waiting.answer).toBe(true);
        expect((await shop.work()).sort()).toEqual(['listing_import', 'sale_check']);
      }
      if (pagesRead === 20 && !tapped) {
        // She taps Sync now herself, minutes later, in the middle of the read. Nothing is
        // refused: her sales and her offers are asked for, and the read under way stays the one.
        await sql`
          update sale_check_schedule set last_started_at = last_started_at - interval '3 minutes'
          where account_id = ${accountId}
        `.execute(api.db);
        await sql`
          update offer_check set requested_at = requested_at - interval '3 minutes'
          where account_id = ${accountId}
        `.execute(api.db);
        const answered = await api.call('requestSync', { token });
        expect(answered.status).toBe(200);
        expect(answered.body.data.map((each) => each.state)).toEqual(['syncing']);
        expect((await shop.work()).sort()).toEqual(['listing_import', 'offer_check', 'sale_check']);
        tapped = true;
      }
    }
    const finished = new Date();

    // Both went ahead of the read's next page: the device ran them first, then the page.
    expect(afterTheSale).toEqual(['sale_check', 'listing_import']);
    expect(afterTheTap).toEqual(['sale_check', 'offer_check', 'listing_import']);

    // The whole read: 42 pages (999 listings now), every one read, none new, none doubled.
    const read = await newestRead();
    expect(read).toMatchObject({
      status: 'finished',
      pages_read: PAGES,
      listings_read: LISTINGS - 1,
      imported: 0,
      merged: 0,
      already_listed: LISTINGS - 1,
      needs_you: 0,
      failed: 0,
      error_code: null,
    });

    // One visit: of the 42 page loads, the first is one of her runs and the other 41 are part
    // of it. Every pause between two pages was 5 to 20 seconds.
    const runs = await runsSince(started);
    for (const run of runs) expect(run.outcome).toBe('succeeded');
    const pages = runs.filter((run) => run.script === 'list listings');
    expect(pages).toHaveLength(PAGES);
    expect(pages.filter((page) => !page.continues_session)).toHaveLength(1);
    expect(pauses).toHaveLength(PAGES - 1);
    expect(PAGE_GAP_MS).toEqual([5_000, 20_000]);
    for (const pause of pauses) {
      // From the end of the page's read on the device to the moment the next is due: the pause
      // drawn, and the moment it took the server to record the page.
      expect(pause).toBeGreaterThanOrEqual(PAGE_GAP_MS[0]);
      expect(pause).toBeLessThanOrEqual(PAGE_GAP_MS[1] + 1_000);
    }
    // The quarter of an hour's runs, as her limits count them: the read, the timer's two sale
    // checks, and her own tap's sale check and offer read. Five of the hour's 60.
    const counted = runs.filter((run) => !run.continues_session).map((run) => run.purpose);
    expect([...counted].sort()).toEqual([
      'import',
      'offer_check',
      'sale_check',
      'sale_check',
      'sale_check',
    ]);
    expect(counted.length).toBeLessThan(READING_LIMITS.runsPerHour / 2);
    // Nothing on Depop was changed: every request of the read, the checks, and the tap is a read.
    expect(
      site.requests.slice(requestsBefore).filter((request) => request.method !== 'GET'),
    ).toEqual([]);

    // The sale made during the read is in Listora: found by the timer's own check (nobody
    // asked), which started within the timer's interval of the one before it.
    const checks = await api.db
      .selectFrom('sale_check_run')
      .select(['reason', 'outcome', 'started_at', 'new_orders'])
      .where('account_id', '=', accountId)
      .where('started_at', '>=', started)
      .orderBy('started_at')
      .execute();
    expect(checks.map((check) => [check.reason, check.outcome, check.new_orders])).toEqual([
      ['scheduled', 'succeeded', 0],
      ['scheduled', 'succeeded', 1],
      ['sync', 'succeeded', 0],
    ]);
    const sales = await api.call('listSales', { token });
    expect(sales.status).toBe(200);
    expect(sales.body.data.map((sale) => sale.items.map((item) => item.title))).toEqual([
      ['Invented listing 1.'],
    ]);
    const found = checks[1]?.started_at ?? finished;
    if (soldAt === null) throw new Error('the listing sold during the read');

    // What she sorted is as she set it. No item was added, removed, re-coded, renamed, moved,
    // or re-priced: every row is exactly as it was, but the sold item's, which the sale alone
    // changed (its status, with the row's own version and time), and every listing is the
    // listing of the item it was.
    const soldItem = soldListing.item_id;
    expect(await itemRows()).toEqual(
      itemsBefore.map((item) =>
        item.id === soldItem
          ? {
              ...item,
              status: 'sold',
              version: expect.any(Number) as unknown,
              updated_at: expect.any(Date) as unknown,
            }
          : item,
      ),
    );
    expect(await clientRows()).toEqual(clientsBefore);
    expect(await listingRows()).toEqual(
      listingsBefore.map((listing) =>
        listing.id === soldListing.id
          ? { ...listing, status: expect.stringMatching(/^(active|sold)$/) as unknown }
          : listing,
      ),
    );
    const shown = await api.call('getItem', { token, params: { itemId: first.id } });
    expect(shown.body).toMatchObject({
      clientCode: 'JR001',
      client: { id: client.body.id },
      details: {
        title: 'Her own title',
        description: 'Her own words about it.',
        listPrice: { amountCents: 55_00, currency: 'USD' },
      },
    });

    // The numbers (`LARGE_SHOP_REPORT`): how long the read took, pauses and all.
    const pausesMs = pauses.reduce((sum, pause) => sum + pause, 0);
    const pageLoadsMs = pages.reduce(
      (sum, page) => sum + ((page.finished_at?.getTime() ?? 0) - page.started_at.getTime()),
      0,
    );
    const wallMs = finished.getTime() - started.getTime();
    const report = {
      listings: LISTINGS,
      pageSize: PAGE_SIZE,
      pages: pages.length,
      realPace: REAL_PACE,
      visitsCounted: {
        listingRead: pages.filter((page) => !page.continues_session).length,
        allRunsOfTheRead: counted,
        hourLimit: READING_LIMITS.runsPerHour,
      },
      pauseBetweenPagesMs: {
        shortest: Math.round(Math.min(...pauses)),
        longest: Math.round(Math.max(...pauses)),
        mean: Math.round(pausesMs / pauses.length),
        total: Math.round(pausesMs),
      },
      pageLoadsMs: Math.round(pageLoadsMs),
      // The pauses and the page loads; with the real pace, close to the time on the wall.
      readTookMs: Math.round(pausesMs + pageLoadsMs),
      wallClockMs: wallMs,
      sale: {
        madeAfterPages: 10,
        foundBy: checks[1]?.reason,
        // Here the timer's interval passes right after the sale, so this is how long the check
        // that was due waited for the device in the middle of the read. With the app open the
        // interval itself is 10 to 15 minutes from the check before.
        secondsFromSaleToItsCheck: Math.round((found.getTime() - soldAt.getTime()) / 1000),
        timerIntervalMinutes: OPEN_APP_READ_INTERVAL_MS.map((ms) => ms / MINUTE),
      },
      herTap: { afterPages: 20, refused: false, ranBeforeTheNextPage: afterTheTap },
      setup: { items: itemsBefore.length, changedItems: 1, changedBy: 'the sale' },
    };
    if (REPORT !== undefined) await writeFile(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    // A shop of 1,000 is read in about nine minutes: 41 pauses of 5 to 20 seconds, and the pages.
    expect(report.readTookMs).toBeGreaterThan(41 * PAGE_GAP_MS[0] - 30_000);
    expect(report.readTookMs).toBeLessThan(41 * PAGE_GAP_MS[1] + 5 * MINUTE);
  }, 1_500_000);
});
