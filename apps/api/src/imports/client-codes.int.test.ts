/**
 * A client the import makes from a code, through the API on real Postgres
 * (docs/features/imports.md, "From when a client's sales count"): what the client's page says of
 * it, the mark that it needs its details and what ends it, and which sales its statements
 * hold. A sale counts for it from the first of the month it was made in, in the seller's time
 * zone; a sale on the last day of the month before stays the seller's own; and a client the
 * seller added keeps the rule it had: from the moment it was added. Every client, listing, and
 * amount is invented.
 */
import { jsonb, type JsonObject } from '@listora/db';
import { applyListingImport, sortImportedItems } from '@listora/imports';
import type { ListedListing } from '@listora/marketplaces';
import { createLogger } from '@listora/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'import-codes.owner@example.com';
const LATER = 'import-codes.later@example.com';
const SETUP = 'import-codes.setup@example.com';
const IN_THE_CLOUD = {
  automationEnv: { AUTOMATION_DEPOP_CLOUD_ALLOWED: 'true', AUTOMATION_DEPOP_RUNS_ON: 'cloud' },
};
const NEW_YORK = 'America/New_York';
const ZONE = { timeZone: NEW_YORK };
/** The import runs at 5 pm on December 15, 2026 in New York. */
const NOW = new Date('2026-12-15T22:00:00Z');
const logger = createLogger({ service: 'import-codes-test', level: 'silent' });
const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('a client the import made from a code (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  let order = 0;

  beforeAll(async () => {
    api = await createTestApi('import_codes_api', IN_THE_CLOUD);
    api.clock.now = NOW.getTime();
    token = await api.signIn(OWNER);
    accountId = (await api.tenantOf(OWNER)).accountId;
    // The app reports the seller's time zone with the Today screen.
    const zone = await api.call('replaceTodaySettings', {
      token,
      body: { enabled: false, time: '08:00', timeZone: NEW_YORK },
    });
    expect(zone.status).toBe(200);
  });

  afterAll(async () => {
    await api.close();
  });

  /** A Depop listing for sale whose text ends with `code` on a line of its own. */
  function listing(id: string, code: string | null): ListedListing {
    return {
      found: true,
      externalListingId: id,
      externalUrl: `https://www.depop.com/products/${id}/`,
      status: 'active',
      title: null,
      description: code === null ? `Invented item ${id}` : `Invented item ${id}\n\n${code}`,
      priceCents: 10_000,
      currency: 'USD',
      revision: 1_761_000_000_000,
      refreshedAt: null,
      details: {
        photoUrls: [],
        brand: null,
        size: null,
        condition: null,
        categoryRef: null,
        categoryPath: [],
        colors: [],
        originalPriceCents: null,
        sku: null,
      },
    };
  }

  async function link(as: string): Promise<void> {
    const linked = await api.call('linkMarketplaceSession', {
      token: as,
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
            sameSite: 'lax',
          },
        ],
      },
    });
    expect(linked.status).toBeLessThan(300);
    // Linking started an import; these tests settle their own, one at a time.
    await sql`
      update listing_import set status = 'finished', read_at = now(), finished_at = now()
      where status <> 'finished'
    `.execute(api.db);
  }

  /** Imports these Depop listings as the worker settles them, and answers each one's item. */
  async function imported(listings: ListedListing[], account = accountId) {
    const connection = await api.db
      .selectFrom('marketplace_connection')
      .select('id')
      .where('account_id', '=', account)
      .where('marketplace', '=', 'depop')
      .executeTakeFirstOrThrow();
    const { id: importId } = await api.db
      .insertInto('listing_import')
      .values({
        account_id: account,
        connection_id: connection.id,
        marketplace: 'depop',
        host: 'runner',
        status: 'importing',
        read_at: new Date(),
        pages_read: 1,
        listings_read: listings.length,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const read of listings) {
      await api.db
        .insertInto('listing_import_entry')
        .values({
          account_id: account,
          import_id: importId,
          marketplace: 'depop',
          external_listing_id: read.externalListingId,
          listing: jsonb(JSON.parse(JSON.stringify(read)) as JsonObject),
        })
        .execute();
    }
    await applyListingImport(
      {
        db: api.db,
        storage: api.storage,
        photos: { fetch: () => Promise.reject(new Error('these listings have no photos')) },
        logger,
        now: () => NOW,
      },
      { accountId: account, importId },
    );
    const entries = await api.db
      .selectFrom('listing_import_entry')
      .select(['external_listing_id', 'item_id'])
      .where('import_id', '=', importId)
      .execute();
    return new Map(entries.map((entry) => [entry.external_listing_id, entry.item_id ?? '']));
  }

  /** A $100.00 Depop sale of the item with $10.00 of Depop's own fees, as the intake leaves it. */
  async function sold(itemId: string, soldAt: string, account = accountId): Promise<void> {
    order += 1;
    const at = new Date(soldAt);
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: account,
        marketplace: 'depop',
        external_order_id: `invented-order-${String(order)}`,
        sold_at: at,
        shipping_charged_cents: 0,
        detection_source: 'history',
        status: 'confirmed',
        confirmed_at: at,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: account,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: itemId,
        sale_price_cents: 10_000,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: account,
        sale_id: sale.id,
        kind: 'marketplace',
        amount_cents: 1_000,
        source: 'actual',
      })
      .execute();
  }

  const clientsOf = async (as = token) => (await api.call('listClients', { token: as })).body.data;

  const statement = (clientId: string, month: string, as = token) =>
    api.call('getClientStatement', { token: as, params: { clientId, month }, query: ZONE });

  it('shows the client under its letters, marked as needing its details, with the day its sales count from', async () => {
    await link(token);
    await imported([listing('jacket', 'JR001'), listing('plain', null)]);
    const [jr, ...more] = await clientsOf();
    expect(more).toEqual([]);
    expect(jr).toMatchObject({
      number: 1,
      name: 'JR',
      codeLetters: 'JR',
      itemCount: 1,
      nextCode: 'JR002',
      needsDetails: true,
      // The first of the month the import made it in, on the seller's calendar.
      salesCountFrom: '2026-12-01',
      salesNote: "This client's sales count from December 1, 2026. Earlier sales stay yours.",
    });
    // Midnight on December 1 in New York is the moment the statements read; the day the
    // client was added stays the day it was added.
    const row = await api.db
      .selectFrom('client')
      .select(['sales_count_from', 'created_at'])
      .where('id', '=', jr?.id ?? '')
      .executeTakeFirstOrThrow();
    expect(row.sales_count_from?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(Math.abs(row.created_at.getTime() - Date.now())).toBeLessThan(60_000);
    // Nothing is made up about them: no phone, no email, no way to pay.
    expect(jr).not.toHaveProperty('phone');
    expect(jr).not.toHaveProperty('email');
    expect(jr).not.toHaveProperty('payoutMethod');
    const listed = await api.call('listClients', { token });
    expect(listed.body).toMatchObject({ unsortedItemCount: 0, ownItemCount: 1 });
  });

  it('keeps asking for the details until the seller gives the client a name of its own', async () => {
    const [jr] = await clientsOf();
    const save = (name: string, color: 'coral' | 'violet') =>
      api.call('replaceClient', {
        token,
        params: { clientId: jr?.id ?? '' },
        body: { name, codeLetters: 'JR', color, updateCadence: 'weekly' },
      });
    // Another color under the same placeholder name: still no name.
    const recolored = await save('JR', 'violet');
    expect(recolored.body).toMatchObject({ name: 'JR', color: 'violet', needsDetails: true });
    const named = await save('Jane Roe', 'violet');
    expect(named.status).toBe(200);
    expect(named.body).toMatchObject({ name: 'Jane Roe' });
    expect(named.body).not.toHaveProperty('needsDetails');
    // The day its sales count from stays, and the page still says it.
    expect(named.body).toMatchObject({
      salesCountFrom: '2026-12-01',
      salesNote: "This client's sales count from December 1, 2026. Earlier sales stay yours.",
    });
    // And it is not asked for again, whatever the seller names them later.
    const back = await save('JR', 'violet');
    expect(back.body).not.toHaveProperty('needsDetails');
  });

  it('counts a sale from the first of the month in the seller time zone, and leaves the month before with the seller', async () => {
    const items = await imported([
      listing('november-last', 'JR010'),
      listing('november-utc', 'JR011'),
      listing('december-first', 'JR012'),
      listing('december-later', 'JR013'),
    ]);
    const item = (id: string) => items.get(id) ?? '';
    // 11:59 pm on November 30 in New York: the month before.
    await sold(item('november-last'), '2026-12-01T04:59:59Z');
    // 9 pm on November 30 in New York, which is already December 1 in UTC: still the month before.
    await sold(item('november-utc'), '2026-12-01T02:00:00Z');
    // Midnight on December 1 in New York, and a week later.
    await sold(item('december-first'), '2026-12-01T05:00:00Z');
    await sold(item('december-later'), '2026-12-08T17:00:00Z');

    const [jr] = await clientsOf();
    const december = await statement(jr?.id ?? '', '2026-12');
    expect(december.status).toBe(200);
    expect(december.body.lines.map((line) => [line.occurredOn, line.clientCode])).toEqual([
      ['2026-12-01', 'JR012'],
      ['2026-12-08', 'JR013'],
    ]);
    // Two $100.00 sales, $10.00 of fees each: $36.00 to the client for each.
    expect(december.body.totals).toMatchObject({ lineCount: 2, clientTotal: usd(7_200) });
    // November holds nothing of the client's: those two sales stay the seller's own.
    const november = await statement(jr?.id ?? '', '2026-11');
    expect(november.body.lines).toEqual([]);
    const months = await api.call('listClientStatements', {
      token,
      params: { clientId: jr?.id ?? '' },
      query: ZONE,
    });
    expect(months.body.data.map((entry) => entry.month)).toEqual(['2026-12']);
    // The seller keeps all of the November sales: $180.00 after fees, with no client's share.
    const takeHome = await api.call('getTakeHome', { token, query: { month: '2026-11', ...ZONE } });
    expect(takeHome.body).toMatchObject({
      clientItemsSold: 0,
      clientShare: usd(0),
      ownItemsSold: 2,
      ownProfit: usd(18_000),
    });
    const payday = await api.call('getPayday', { token, query: { month: '2026-11', ...ZONE } });
    expect(payday.body).toMatchObject({ owedTotal: usd(0) });
  });

  it('leaves a client the seller added on the rule it had: from the moment it was added, whatever the import reads', async () => {
    const added = await api.call('createClient', {
      token,
      body: { name: 'Tess Wren', codeLetters: 'TW' },
    });
    expect(added.status).toBe(201);
    // Added by the seller at 10 am on December 10 in New York.
    await sql`
      update client set created_at = '2026-12-10T15:00:00Z'::timestamptz where id = ${added.body.id}
    `.execute(api.db);
    const items = await imported([
      listing('before-added', 'TW001'),
      listing('after-added', 'TW002'),
    ]);
    await sold(items.get('before-added') ?? '', '2026-12-09T17:00:00Z');
    await sold(items.get('after-added') ?? '', '2026-12-10T16:00:00Z');

    const tw = (await clientsOf()).find((client) => client.codeLetters === 'TW');
    // The import moved nothing of the client: not its date, its name, or what its page says.
    expect(tw).toMatchObject({
      id: added.body.id,
      name: 'Tess Wren',
      itemCount: 2,
      nextCode: 'TW003',
      createdAt: '2026-12-10T15:00:00.000Z',
    });
    expect(tw).not.toHaveProperty('needsDetails');
    expect(tw).not.toHaveProperty('salesCountFrom');
    expect(tw).not.toHaveProperty('salesNote');
    // December 9 was before the seller added them, though it is after the first of the month.
    const december = await statement(added.body.id, '2026-12');
    expect(december.body.lines.map((line) => [line.occurredOn, line.clientCode])).toEqual([
      ['2026-12-10', 'TW002'],
    ]);
  });

  it('leaves what the seller set up through the app as it is: her clients, her sorting, her codes', async () => {
    const hers = await api.signIn(SETUP);
    const hersAccount = (await api.tenantOf(SETUP)).accountId;
    await link(hers);
    // She added her two clients by hand.
    const added = async (name: string, codeLetters: string) => {
      const created = await api.call('createClient', {
        token: hers,
        body: { name, codeLetters, payoutMethod: { label: 'Venmo', handle: '@invented' } },
      });
      expect(created.status).toBe(201);
      return created.body;
    };
    const jane = await added('Jane Roe', 'JR');
    const tess = await added('Tess Wren', 'TW');
    // Her listings came in before client codes were read, so every item waited under To sort.
    const read = [
      listing('own-coded', 'JR201'),
      listing('own-plain', null),
      listing('next-code', 'JR202'),
      listing('typed', null),
      listing('uncoded', 'JR203'),
    ];
    const items = await imported(read, hersAccount);
    const id = (name: string) => items.get(name) ?? '';
    await api.db
      .updateTable('inventory_item')
      .set({ ownership: 'unsorted', client_id: null, client_code: null })
      .where('account_id', '=', hersAccount)
      .execute();

    // She sorted them in the app: two to her own, one to a client under the client's next
    // code, one to a client under a code she typed, and one to a client with no code yet.
    const move = (itemIds: string[], owner: object, assignCodes = false) =>
      api.call('setItemsOwner', { token: hers, body: { itemIds, owner, assignCodes } });
    expect((await move([id('own-coded'), id('own-plain')], { ownership: 'own' })).status).toBe(200);
    expect(
      (await move([id('next-code')], { ownership: 'client', clientId: jane.id }, true)).status,
    ).toBe(200);
    expect((await move([id('typed')], { ownership: 'client', clientId: tess.id })).status).toBe(
      200,
    );
    const typed = await api.call('setItemClientCode', {
      token: hers,
      params: { itemId: id('typed') },
      body: { code: 'TW400' },
    });
    expect(typed.status).toBe(200);
    expect((await move([id('uncoded')], { ownership: 'client', clientId: jane.id })).status).toBe(
      200,
    );

    const setUp = async () => ({
      clients: (await api.call('listClients', { token: hers })).body,
      items: await api.db
        .selectFrom('inventory_item')
        .select(['id', 'ownership', 'client_id', 'client_code'])
        .where('account_id', '=', hersAccount)
        .orderBy('id')
        .execute(),
      listings: await api.db
        .selectFrom('marketplace_listing')
        .select(['id', 'item_id', 'external_listing_id'])
        .where('account_id', '=', hersAccount)
        .orderBy('id')
        .execute(),
    });
    const before = await setUp();
    expect(before.clients.data.map((client) => [client.name, client.itemCount])).toEqual([
      ['Jane Roe', 2],
      ['Tess Wren', 1],
    ]);
    expect(before.clients).toMatchObject({ unsortedItemCount: 0, ownItemCount: 2 });
    // Jane's next code was JR001: the codes the first read gave her items were taken off them
    // again above, so none of her items had one.
    expect(before.items.map((item) => item.client_code).sort()).toEqual([
      'JR001',
      'TW400',
      null,
      null,
      null,
    ]);

    // Her listings are read again, as they were, and then with other codes typed onto them.
    expect([...(await imported(read, hersAccount)).values()].sort()).toEqual(
      before.items.map((item) => item.id).sort(),
    );
    expect(await setUp()).toEqual(before);
    await imported(
      [
        listing('own-coded', 'TW999'),
        listing('own-plain', 'JR998'),
        listing('next-code', 'TW997'),
        listing('typed', 'JR996'),
        listing('uncoded', 'TW995'),
      ],
      hersAccount,
    );
    expect(await setUp()).toEqual(before);
    const reads = await api.call('listListingImports', { token: hers });
    expect(reads.body.marketplaces[0]?.latest?.counts).toMatchObject({
      read: 5,
      imported: 0,
      merged: 0,
      alreadyListed: 5,
    });

    // The one sort of earlier items finds nothing of hers under To sort, and changes nothing.
    await api.db.insertInto('imported_item_sort').values({ account_id: hersAccount }).execute();
    const counts = await sortImportedItems({ db: api.db, logger, now: () => NOW });
    expect(counts).toMatchObject({ accounts: 1, clientsMade: 0, toClients: 0, toOwn: 0 });
    expect(await setUp()).toEqual(before);
  });

  it('holds the one sort of earlier imported items to the same rule', async () => {
    const later = await api.signIn(LATER);
    const laterAccount = (await api.tenantOf(LATER)).accountId;
    await api.call('replaceTodaySettings', {
      token: later,
      body: { enabled: false, time: '08:00', timeZone: NEW_YORK },
    });
    await link(later);
    // Two sold items an import left under "To sort" before this change, each with its code.
    const items = await imported(
      [listing('old-november', 'JR020'), listing('old-december', 'JR021')],
      laterAccount,
    );
    const ids = [...items.values()];
    await api.db
      .updateTable('inventory_item')
      .set({ ownership: 'unsorted', client_id: null, client_code: null })
      .where('id', 'in', ids)
      .execute();
    await api.db.deleteFrom('client').where('account_id', '=', laterAccount).execute();
    await api.db.insertInto('imported_item_sort').values({ account_id: laterAccount }).execute();
    await sold(items.get('old-november') ?? '', '2026-11-30T20:00:00Z', laterAccount);
    await sold(items.get('old-december') ?? '', '2026-12-02T20:00:00Z', laterAccount);

    const counts = await sortImportedItems({ db: api.db, logger, now: () => NOW });
    expect(counts).toMatchObject({ accounts: 1, clientsMade: 1, toClients: 2, toOwn: 0 });
    const [jr] = await clientsOf(later);
    expect(jr).toMatchObject({
      name: 'JR',
      needsDetails: true,
      itemCount: 2,
      salesCountFrom: '2026-12-01',
      salesNote: "This client's sales count from December 1, 2026. Earlier sales stay yours.",
    });
    const december = await statement(jr?.id ?? '', '2026-12', later);
    expect(december.body.lines.map((line) => [line.occurredOn, line.clientCode])).toEqual([
      ['2026-12-02', 'JR021'],
    ]);
    expect((await statement(jr?.id ?? '', '2026-11', later)).body.lines).toEqual([]);
  });
});
