/**
 * A client's garment that sold outside Depop, as the app installed on the seller's iPad meets
 * it over the API (docs/features/sales.md, "Sold outside the marketplace"; real Postgres). She
 * marked its Depop listing as sold by hand, so Listora brought it in as a sold item with no
 * sale: there is no sale price, and none is made up.
 *
 * - **A client's page** lists it with the client's sold items, as sold, with no sale on its
 *   card: its code, its photo, and the price it was listed for.
 * - **Money.** It counts for nothing: the client's statements, payday, and her take-home are to
 *   the cent what they were without it, and no statement can be paid for it.
 * - **Its own screen** says it is sold, and its Depop listing reads "Marked as sold on Depop".
 *   Today asks nothing about it.
 * - **Where it sold and for how much** is a sale she records on it (`createSale`, the app's
 *   Mark as sold). From then on it is a sale like any other: on the client's statement by its
 *   own day, at its own price, with the price it was listed for kept apart.
 *
 * Every client, item, and amount is invented.
 */
import { handOverSoldElsewhere, recordSaleOrder } from '@listora/automation';
import { soldItemMaker } from '@listora/imports';
import type { SoldElsewhereListing } from '@listora/marketplaces';
import { createLogger } from '@listora/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';
import type { Tenant } from '../tenancy.ts';

const SELLER = 'sold-outside.seller@example.com';
const NEW_YORK = 'America/New_York';
/** The seller's today: December 13, 2026 in New York. */
const NOW = Date.parse('2026-12-13T20:00:00Z');
const ZONE = { timeZone: NEW_YORK };
const logger = createLogger({ service: 'sold-outside-test', level: 'silent' });

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('a client garment that sold outside Depop, for the installed app (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;
  let janeId: string;
  let teeId: string;
  let coatId: string;
  let skirtId: string;

  /** What the money says, everywhere it is said. */
  async function money() {
    const [november, december, statements, payday, takeHome] = await Promise.all([
      api.call('getClientStatement', {
        token,
        params: { clientId: janeId, month: '2026-11' },
        query: ZONE,
      }),
      api.call('getClientStatement', {
        token,
        params: { clientId: janeId, month: '2026-12' },
        query: ZONE,
      }),
      api.call('listClientStatements', { token, params: { clientId: janeId }, query: ZONE }),
      api.call('getPayday', { token, query: { month: '2026-12', ...ZONE } }),
      api.call('getTakeHome', { token, query: { month: '2026-12', ...ZONE } }),
    ]);
    for (const answer of [november, december, statements, payday, takeHome]) {
      expect(answer.status).toBe(200);
    }
    return {
      november: november.body,
      december: december.body,
      statements: statements.body,
      payday: payday.body,
      takeHome: takeHome.body,
    };
  }

  const clientPage = () =>
    api.call('listItems', {
      token,
      query: { ownership: 'client', clientId: janeId, sort: 'client_code', limit: 50 },
    });

  beforeAll(async () => {
    api = await createTestApi('sold_outside');
    api.clock.now = NOW;
    token = await api.signIn(SELLER);
    tenant = await api.tenantOf(SELLER);

    // Her client, added in January, with a tee still for sale and a coat that sold on Depop in
    // November for $100.00, of which Depop kept $10.00.
    const jane = await api.call('createClient', {
      token,
      body: { name: 'Jane Roe', codeLetters: 'JR', payoutMethod: { label: 'Venmo', handle: '@x' } },
    });
    expect(jane.status).toBe(201);
    janeId = jane.body.id;
    await sql`update client set created_at = '2026-01-01T00:00:00Z' where id = ${janeId}`.execute(
      api.db,
    );
    const owner = { ownership: 'client' as const, clientId: janeId };
    const tee = await api.call('createItem', {
      token,
      body: { details: { title: 'Invented tee' }, owner },
    });
    const coat = await api.call('createItem', {
      token,
      body: { details: { title: 'Invented coat' }, owner },
    });
    teeId = tee.body.id;
    coatId = coat.body.id;
    const soldAt = new Date('2026-11-20T15:00:00Z');
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: tenant.accountId,
        marketplace: 'depop',
        external_order_id: 'invented-order-1',
        sold_at: soldAt,
        shipping_charged_cents: 0,
        detection_source: 'manual',
        status: 'confirmed',
        confirmed_at: soldAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: tenant.accountId,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: coatId,
        sale_price_cents: 100_00,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: tenant.accountId,
        sale_id: sale.id,
        kind: 'marketplace',
        source: 'actual',
        amount_cents: 10_00,
        description: "Depop's fees",
      })
      .execute();
    await api.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', '=', coatId)
      .execute();
  });

  afterAll(async () => {
    await api.close();
  });

  it('counts for nothing in her money, lists with the sold items of its client, and asks nothing', async () => {
    const before = await money();
    expect(before.november.lines).toHaveLength(1);

    // Her Depop shop is linked, and a sale check's read of her sold listings shows a skirt she
    // marked as sold on November 25, listed for $28.00, with her client's code in its text.
    const linked = await api.call('linkMarketplaceSession', {
      token,
      params: { marketplace: 'depop' },
      body: {
        cookies: [
          {
            name: 'access_token',
            value: 'signed-in',
            domain: '.depop.com',
            path: '/',
            expires: Math.floor(Date.now() / 1000) + 86_400,
            httpOnly: false,
            secure: true,
            sameSite: 'lax' as const,
          },
        ],
      },
    });
    expect(linked.status).toBeLessThan(300);
    await sql`delete from graphile_worker._private_jobs`.execute(api.db);
    const { id: connectionId } = await api.db
      .selectFrom('marketplace_connection')
      .select('id')
      .where('account_id', '=', tenant.accountId)
      .where('marketplace', '=', 'depop')
      .executeTakeFirstOrThrow();
    const skirt: SoldElsewhereListing = {
      listing: {
        found: true,
        externalListingId: 'invented-plaid-skirt',
        externalUrl: 'https://www.depop.com/products/invented-plaid-skirt/',
        status: 'sold',
        title: null,
        description: 'Plaid skirt\nPleated, lined.\n\nJR050',
        priceCents: 28_00,
        currency: 'USD',
        revision: Date.parse('2026-11-25T18:00:00Z'),
        refreshedAt: null,
        details: {
          photoUrls: [],
          brand: null,
          size: 'M',
          condition: 'pre_owned_good',
          categoryRef: null,
          categoryPath: [],
          colors: [],
          originalPriceCents: null,
          sku: null,
        },
      },
      markedSoldAt: new Date('2026-11-25T18:00:00Z'),
    };
    await handOverSoldElsewhere(
      api.db,
      {
        key: { accountId: tenant.accountId, connectionId },
        marketplace: 'depop',
        runId: crypto.randomUUID(),
      },
      [skirt],
    );
    const { id: eventId } = await api.db
      .selectFrom('inbound_event')
      .select('id')
      .where('account_id', '=', tenant.accountId)
      .where('provider_event_id', '=', 'sold-elsewhere:invented-plaid-skirt')
      .executeTakeFirstOrThrow();
    await recordSaleOrder(
      {
        db: api.db,
        adapters: () => undefined,
        logger,
        soldItems: soldItemMaker({
          storage: api.storage,
          photos: { fetch: () => Promise.reject(new Error('no photo is fetched here')) },
          photoJobs: { enqueue: () => Promise.resolve() },
          logger,
        }),
      },
      { accountId: tenant.accountId, inboundEventId: eventId },
    );
    skirtId = (
      await api.db
        .selectFrom('marketplace_listing')
        .select('item_id')
        .where('account_id', '=', tenant.accountId)
        .where('external_listing_id', '=', 'invented-plaid-skirt')
        .executeTakeFirstOrThrow()
    ).item_id;

    // Every figure is to the cent what it was: the statements, payday, and her take-home.
    expect(await money()).toEqual(before);

    // Her client's page: what is for sale first, then what sold. The skirt is sold, with its
    // code and the price it was listed for, and no sale on its card.
    const page = await clientPage();
    expect(page.status).toBe(200);
    expect(page.body.data.map((item) => item.id)).toEqual([teeId, coatId, skirtId]);
    const card = page.body.data.find((item) => item.id === skirtId);
    expect(card).toMatchObject({
      status: 'sold',
      clientCode: 'JR050',
      title: 'Plaid skirt',
      listPrice: usd(28_00),
    });
    expect(card).not.toHaveProperty('sale');
    expect(page.body.data.find((item) => item.id === coatId)).toMatchObject({
      status: 'sold',
      sale: { salePrice: usd(100_00), soldOn: 'depop' },
    });

    // Its own screen: sold, with no sale, and its Depop listing says what happened there.
    const shown = await api.call('getItem', { token, params: { itemId: skirtId } });
    expect(shown.status).toBe(200);
    expect(shown.body.status).toBe('sold');
    expect(shown.body).not.toHaveProperty('saleSummary');
    expect(shown.body.listings.map((listing) => listing.statusDisplay.label)).toEqual([
      'Marked as sold on Depop',
    ]);
    // Nothing of it can be put back on a marketplace.
    expect(shown.body.listings.flatMap((listing) => listing.availableActions ?? [])).toEqual([]);

    // Today asks nothing about it.
    const today = await api.call('getToday', { token, query: ZONE });
    expect(today.status).toBe(200);
    expect(JSON.stringify(today.body)).not.toContain(skirtId);
  });

  it('takes where it sold and for how much as a sale she records, which then counts by its own day and price', async () => {
    const before = await money();
    const sold = await api.call('createSale', {
      token,
      body: {
        marketplace: 'poshmark',
        items: [{ itemId: skirtId, salePrice: usd(30_00) }],
        shippingCharged: usd(0),
        soldAt: '2026-12-02T15:00:00.000Z',
      },
    });
    expect(sold.status).toBe(201);
    expect(sold.body).toMatchObject({ marketplace: 'poshmark', detectionSource: 'manual' });

    // One sale of it, and no double sale: it had none before.
    const shown = await api.call('getItem', { token, params: { itemId: skirtId } });
    expect(shown.body.status).toBe('sold');
    expect(shown.body.saleSummary).toMatchObject({ salePrice: usd(30_00) });
    expect(shown.body.listings.map((listing) => listing.statusDisplay.label)).toEqual([
      'Marked as sold on Depop',
    ]);
    // What it sold for is the sale's; what it was listed for is still the listing's.
    expect(shown.body.details.listPrice).toEqual(usd(28_00));
    expect(
      await api.db
        .selectFrom('user_task')
        .select('kind')
        .where('account_id', '=', tenant.accountId)
        .execute(),
    ).toEqual([]);

    // December's statement has its line now, at the price she typed, and November's is as it
    // was. Its fees are an estimate until she types the payout, so it cannot be paid yet.
    const after = await money();
    expect(after.november).toEqual(before.november);
    expect(after.december.lines.map((line) => line.itemId)).toContain(skirtId);
    expect(after.december.lines.find((line) => line.itemId === skirtId)).toMatchObject({
      salePrice: usd(30_00),
      basis: 'estimated',
    });
    const card = (await clientPage()).body.data.find((item) => item.id === skirtId);
    expect(card).toMatchObject({
      status: 'sold',
      listPrice: usd(28_00),
      sale: { salePrice: usd(30_00), soldOn: 'poshmark', soldAt: '2026-12-02T15:00:00.000Z' },
    });
  });
});
