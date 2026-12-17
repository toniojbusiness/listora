/**
 * An app that stays open (docs/features/sync.md, "While the app stays open"), end to end as the
 * installed app runs it, with no change to the app: real Postgres, the API's own routes, the
 * fake Depop site, the phone runtime in headless Chromium for the device's web view, the worker's
 * dispatcher on a clock the test moves, and the worker's jobs run as the worker runs them.
 *
 * The app here does what the installed build does (`PhoneRunner.follow`): it claims what waits
 * for it, then waits for work (`waitForPhoneWork`), and claims again only when a wait says work
 * is ready. Nobody taps Sync now after the app opened. A sale made on Depop meanwhile is
 * recorded, and a listing added there comes in, within one interval; a timed re-read of
 * listings Listora already has makes no second item and leaves what the seller sorted (client,
 * code, words, price) exactly as she set it; nothing is queued for an app that was closed; and with the run limits tight, the dispatcher's reads stop at half of
 * them, and the seller's own Sync now still reads everything.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { OPEN_APP_READ_INTERVAL_MS } from '@listora/automation';

import { countedRuns, openShop, saleCheckReasons, type Shop } from './open-app-test-support.ts';

const MINUTE = 60_000;
const [MIN, MAX] = OPEN_APP_READ_INTERVAL_MS;

describe('an app that stays open (real Postgres, the fake Depop site, the phone runtime in headless Chromium)', () => {
  let shop: Shop;
  let scarf: string;

  beforeAll(async () => {
    shop = await openShop('open_app', {});
    scarf = shop.site.seed({ seller: shop.seller, description: 'Wool scarf.', priceCents: 1500 });
    shop.site.seed({ seller: shop.seller, description: 'Denim jacket.', priceCents: 4200 });
  }, 60_000);

  afterAll(async () => {
    await shop.close();
  }, 60_000);

  const itemTitles = async (status: string) => {
    const items = await shop.api.call('listItems', { token: shop.token, query: { status } });
    expect(items.status).toBe(200);
    return items.body.data.map((item) => item.title).sort();
  };
  const sales = async () => {
    const listed = await shop.api.call('listSales', { token: shop.token });
    expect(listed.status).toBe(200);
    return listed.body.data.map((sale) => ({
      marketplace: sale.marketplace,
      titles: sale.items.map((item) => item.title),
    }));
  };

  /**
   * When the earlier of the shop's two newest reads started (its sale check, its listings): no
   * read is due until 10 minutes after it, however long the device and the worker took since.
   */
  const firstReadStarted = async (): Promise<number> => {
    const schedule = await shop.api.db
      .selectFrom('sale_check_schedule')
      .select('last_started_at')
      .where('account_id', '=', shop.accountId)
      .executeTakeFirstOrThrow();
    const read = await shop.api.db
      .selectFrom('listing_import')
      .select('created_at')
      .where('account_id', '=', shop.accountId)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
    return Math.min(schedule.last_started_at?.getTime() ?? Infinity, read.created_at.getTime());
  };

  it('records a sale made on Depop and brings in a listing added there within one interval, with no tap', async () => {
    const { api, site, app } = shop;
    // The seller opens the app: it syncs once, and the device runs what linking and the sync
    // asked for (the sign-in check, the sales history, the listings, the offers).
    expect((await api.call('requestSync', { token: shop.token })).status).toBe(200);
    await shop.settle();
    expect(await itemTitles('listed')).toEqual(['Denim jacket.', 'Wool scarf.']);
    expect(await sales()).toEqual([]);
    const reasonsOnOpening = await saleCheckReasons(shop);
    const runsOnOpening = await countedRuns(shop);

    // The app stays open and waits. Nothing is asked of it until 10 minutes passed since its
    // reads started.
    api.clock.now = Date.now();
    const opened = api.clock.now;
    expect(await app.waitForWork()).toBe(false);
    await shop.dispatch();
    api.clock.now = (await firstReadStarted()) + MIN - 1;
    await shop.dispatch();
    expect(await shop.work()).toEqual([]);

    // Meanwhile a buyer buys the scarf on Depop, and the seller lists a hat there by hand.
    site.sell(scarf);
    site.seed({ seller: shop.seller, description: 'Felt hat.', priceCents: 2300 });
    const before = site.requests.length;

    // 15 minutes after the app opened, the dispatcher's minute comes while the app waits: the
    // wait ends at once, and the app claims and runs the reads.
    const waiting = await app.startWaiting();
    api.clock.now = opened + MAX;
    await shop.dispatch();
    expect(await waiting.answer).toBe(true);
    const ran = await shop.settle();
    expect(ran.sort()).toEqual(['listing_import', 'sale_check']);

    // The sale is recorded and the scarf is sold; the hat is an item, listed on Depop.
    expect(await sales()).toEqual([{ marketplace: 'depop', titles: ['Wool scarf.'] }]);
    expect(await itemTitles('listed')).toEqual(['Denim jacket.', 'Felt hat.']);
    expect(await itemTitles('sold')).toEqual(['Wool scarf.']);
    // Nobody asked: the check ran on its schedule, not for a sync, and only read Depop.
    expect((await saleCheckReasons(shop)).slice(reasonsOnOpening.length)).toEqual(['scheduled']);
    expect((await countedRuns(shop)).slice(runsOnOpening.length).sort()).toEqual([
      'import',
      'sale_check',
    ]);
    expect(site.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);

    // The minutes after ask for nothing more: each read waits out its 10 to 15 minutes again,
    // from when the device ran it (just now, on the clock everything else here runs on).
    api.clock.now = Date.now() + MINUTE;
    await shop.dispatch();
    api.clock.now = (await firstReadStarted()) + MIN - 1;
    await shop.dispatch();
    expect(await shop.work()).toEqual([]);
  }, 120_000);

  it('leaves what she sorted as she set it: a timed re-read settles the listings Listora has as already known', async () => {
    const { api, site, app, token, accountId } = shop;
    // She sorts the jacket: a client she adds by hand, a code she types, her own words and price.
    const listed = await api.call('listItems', { token, query: { status: 'listed' } });
    const jacket = listed.body.data.find((item) => item.title === 'Denim jacket.');
    if (jacket === undefined) throw new Error('the jacket is listed');
    const client = await api.call('createClient', {
      token,
      body: { name: 'Jo Roe', codeLetters: 'JR' },
    });
    expect(client.status).toBe(201);
    const moved = await api.call('setItemsOwner', {
      token,
      body: { itemIds: [jacket.id], owner: { ownership: 'client', clientId: client.body.id } },
    });
    expect(moved.status).toBe(200);
    const coded = await api.call('setItemClientCode', {
      token,
      params: { itemId: jacket.id },
      body: { code: 'JR007' },
    });
    expect(coded.status).toBe(200);
    const edited = await api.call('replaceItem', {
      token,
      params: { itemId: jacket.id },
      body: {
        expectedVersion: coded.body.version,
        details: {
          ...coded.body.details,
          title: 'Vintage denim jacket',
          description: 'Her own words about the jacket.',
          listPrice: { amountCents: 55_00, currency: 'USD' },
        },
      },
    });
    expect(edited.status).toBe(200);
    await shop.settle();

    // Everything Listora holds of her items, before the read: every item's row as stored
    // (its client, code, text, price, status, and when it last changed), and what the app shows.
    const rows = () =>
      api.db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    const shown = async () => {
      const item = await api.call('getItem', { token, params: { itemId: jacket.id } });
      expect(item.status).toBe(200);
      const { clientCode, client: owner, details, status, version, sku } = item.body;
      return { clientCode, owner, details, status, version, sku };
    };
    /** Her listings as Listora holds them: which item each is, and what it is listed for. */
    const listings = () =>
      api.db
        .selectFrom('marketplace_listing')
        .select(['id', 'item_id', 'external_listing_id', 'status', 'price_cents'])
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    const rowsBefore = await rows();
    const shownBefore = await shown();
    const listingsBefore = await listings();
    expect(rowsBefore).toHaveLength(3);
    expect(listingsBefore).toHaveLength(3);
    expect(shownBefore).toMatchObject({
      clientCode: 'JR007',
      owner: { id: client.body.id },
      details: {
        title: 'Vintage denim jacket',
        description: 'Her own words about the jacket.',
        listPrice: { amountCents: 55_00, currency: 'USD' },
      },
    });
    const before = site.requests.length;

    // The app stays open; a quarter of an hour later the device reads the shop again.
    const waiting = await app.startWaiting();
    api.clock.now = Date.now() + MAX;
    await shop.dispatch();
    expect(await waiting.answer).toBe(true);
    expect((await shop.settle()).sort()).toEqual(['listing_import', 'sale_check']);

    // The read found the two listings for sale and knew both: nothing imported, nothing merged,
    // no question for her, each settled on the item it already was.
    const read = await api.db
      .selectFrom('listing_import')
      .selectAll()
      .where('account_id', '=', accountId)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
    expect(read).toMatchObject({
      status: 'finished',
      listings_read: 2,
      imported: 0,
      merged: 0,
      already_listed: 2,
      needs_you: 0,
      failed: 0,
      error_code: null,
    });
    const entries = await api.db
      .selectFrom('listing_import_entry')
      .select(['outcome', 'item_id'])
      .where('import_id', '=', read.id)
      .execute();
    expect(entries.map((entry) => entry.outcome)).toEqual(['already_listed', 'already_listed']);
    expect(entries.map((entry) => entry.item_id).sort()).toEqual(
      rowsBefore
        .filter((row) => row.status === 'listed')
        .map((row) => row.id)
        .sort(),
    );
    // No second item, and no item touched: every row is exactly as it was, and the jacket shows
    // her client, her code, her words, and her price, on the same version.
    expect(await rows()).toEqual(rowsBefore);
    expect(await shown()).toEqual(shownBefore);
    expect(await listings()).toEqual(listingsBefore);
    expect(await sales()).toHaveLength(1);
    expect(site.requests.slice(before).filter((request) => request.method !== 'GET')).toEqual([]);
  }, 120_000);

  it('asks nothing of the device once the app was closed', async () => {
    const { api, app } = shop;
    // The app's last wait ended a minute ago and no other followed: it was closed.
    expect(await app.waitForWork()).toBe(false);
    await sql`
      update app_device set waiting_at = now() - interval '1 minute'
      where account_id = ${shop.accountId}
    `.execute(api.db);
    api.clock.now = Date.now() + MAX;
    await shop.dispatch();
    expect(await shop.work()).toEqual([]);

    // Opened again, it waits again, and its reads are due at once.
    const waiting = await app.startWaiting();
    await shop.dispatch();
    expect(await waiting.answer).toBe(true);
    expect((await shop.settle()).sort()).toEqual(['listing_import', 'sale_check']);
  }, 120_000);
});

describe("an open app's reads and the seller's Sync now, inside tight run limits", () => {
  let shop: Shop;

  beforeAll(async () => {
    // 12 runs an hour instead of 30: the dispatcher's reads may fill the hour to 6.
    shop = await openShop('open_app_limits', {
      AUTOMATION_DEPOP_RUNS_PER_HOUR: '12',
    });
    shop.site.seed({ seller: shop.seller, description: 'Wool scarf.', priceCents: 1500 });
  }, 60_000);

  afterAll(async () => {
    await shop.close();
  }, 60_000);

  const sync = async () => {
    const answered = await shop.api.call('requestSync', { token: shop.token });
    expect(answered.status).toBe(200);
    return answered.body.data;
  };
  const status = async () => {
    const answered = await shop.api.call('getSyncStatus', { token: shop.token });
    expect(answered.status).toBe(200);
    return answered.body.data.map((each) => ({ state: each.state, text: each.statusText }));
  };
  /** Two minutes go by for the sync's own gap (sync.int.test.ts does the same). */
  const twoMinutesLater = async () => {
    await sql`
      update sale_check_schedule set last_started_at = last_started_at - interval '3 minutes'
      where account_id = ${shop.accountId}
    `.execute(shop.api.db);
    await sql`
      update offer_check set requested_at = requested_at - interval '3 minutes'
      where account_id = ${shop.accountId}
    `.execute(shop.api.db);
    await sql`
      update listing_import set created_at = created_at - interval '3 minutes'
      where account_id = ${shop.accountId}
    `.execute(shop.api.db);
  };

  it('stops at half of the hour, and her own Sync now still reads everything', async () => {
    const { api, app } = shop;
    // Opening the app: the sign-in check, the sales, the listings, and the offers. 4 runs.
    await sync();
    await shop.settle();
    expect((await countedRuns(shop)).sort()).toEqual([
      'health',
      'import',
      'offer_check',
      'sale_check',
    ]);
    api.clock.now = Date.now();
    const opened = api.clock.now;

    // The first quarter of an hour: a sale check fits (5 of the 6). The listings, one page,
    // would leave the hour's later sale checks no room, so they wait for her.
    let waiting = await app.startWaiting();
    api.clock.now = opened + MAX;
    await shop.dispatch();
    expect(await waiting.answer).toBe(true);
    expect(await shop.settle()).toEqual(['sale_check']);

    // She taps Sync now seconds after that check: nothing is refused, the tap says what the
    // check just found, and Depop's sold page is not read twice within two minutes.
    const tapped = await sync();
    expect(tapped.map((each) => each.state)).not.toContain('failed');
    expect(await shop.work()).not.toContain('sale_check');
    await shop.settle();
    expect(await status()).toEqual([
      { state: 'synced', text: expect.stringContaining('No new sales') as string },
    ]);
    const beforeSecondCheck = await countedRuns(shop);

    // The second quarter: the last run of the dispatcher's half.
    waiting = await app.startWaiting();
    api.clock.now = opened + 2 * MAX;
    await shop.dispatch();
    expect(await waiting.answer).toBe(true);
    expect(await shop.settle()).toEqual(['sale_check']);
    const atHalf = await countedRuns(shop);
    expect(atHalf).toHaveLength(Math.max(6, beforeSecondCheck.length + 1));

    // The third: half of her 12 runs are used, so nothing more is asked of the device.
    api.clock.now = opened + 3 * MAX;
    expect(await app.waitForWork()).toBe(false);
    await shop.dispatch();
    expect(await shop.work()).toEqual([]);
    expect(await countedRuns(shop)).toEqual(atHalf);

    // Her own Sync now, minutes later: every read is asked for, runs, and gets through.
    await twoMinutesLater();
    await sync();
    expect((await shop.work()).sort()).toEqual(['listing_import', 'offer_check', 'sale_check']);
    expect((await shop.settle()).sort()).toEqual(['listing_import', 'offer_check', 'sale_check']);
    expect(await status()).toEqual([
      { state: 'synced', text: expect.stringContaining('No new sales') as string },
    ]);
    // Every run of the hour succeeded (`countedRuns`), and together they are inside the limit.
    const all = await countedRuns(shop);
    expect(all).toHaveLength(atHalf.length + 3);
    expect(all.length).toBeLessThanOrEqual(12);
    expect((await saleCheckReasons(shop)).slice(-1)).toEqual(['sync']);
  }, 120_000);
});
