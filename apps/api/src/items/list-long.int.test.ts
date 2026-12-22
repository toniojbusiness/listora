/**
 * What a long Inventory list asks of `listItems` (docs/features/inventory.md, "A long list"),
 * on real Postgres: how many items there are in all (`includeTotal`), and reading again a part
 * of the list a client already shows, where it stands (`until`). A request with neither is
 * answered as it always was, and reading the list changes nothing the seller set up.
 *
 * Every client, item and code is invented.
 */
import { itemSortValues, type ItemSort } from '@listora/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const SELLER = 'long.list@example.com';

describe('listItems for a long list: the total, and a part read again (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  let clientId: string;

  /** Prices with ties and gaps, so every order has rows that differ only late in its terms. */
  const PRICES = [1200, 3000, undefined, 3000, 800, 3000, undefined, 4500, 1200, 6400, 800];

  beforeAll(async () => {
    api = await createTestApi('items_long_list');
    token = await api.signIn(SELLER);
    accountId = (await api.tenantOf(SELLER)).accountId;
    const client = await api.call('createClient', {
      token,
      body: { name: 'Invented Client', codeLetters: 'IC' },
    });
    expect(client.status).toBe(201);
    clientId = client.body.id;
    for (const [index, amountCents] of PRICES.entries()) {
      const created = await api.call('createItem', {
        token,
        body: {
          details: {
            title: `${index % 2 === 0 ? 'Wool coat' : 'Denim jacket'} ${String(index)}`,
            ...(index % 3 === 0 ? { brand: 'Invented Brand' } : {}),
            ...(amountCents === undefined ? {} : { listPrice: { amountCents, currency: 'USD' } }),
          },
          // Her client's (each takes the client's next code), her own, and not sorted yet.
          ...(index % 3 === 0
            ? { owner: { ownership: 'client', clientId } }
            : index % 3 === 1
              ? { owner: { ownership: 'own' } }
              : {}),
        },
      });
      expect(created.status).toBe(201);
    }
  });

  afterAll(async () => {
    await api.close();
  });

  type Query = Record<string, string | number | readonly string[]>;
  const list = (query: Query = {}) => api.call('listItems', { token, query });
  const idsOf = (body: { data: { id: string }[] }) => body.data.map((item) => item.id);

  /** The whole list in pages of `limit`: every id in order, and each page's `nextCursor`. */
  const pagesOf = async (query: Query, limit: number) => {
    const ids: string[] = [];
    const cursors: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const response = await list({ ...query, limit, ...(cursor ? { cursor } : {}) });
      expect(response.status).toBe(200);
      ids.push(...idsOf(response.body));
      cursor = response.body.nextCursor;
      if (cursor === undefined) return { ids, cursors };
      cursors.push(cursor);
    }
    throw new Error('more pages than items');
  };

  /** Everything she set up, row for row and column for column. */
  async function setup() {
    const rows = (table: 'client' | 'inventory_item' | 'marketplace_listing') =>
      api.db
        .selectFrom(table)
        .selectAll()
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    return {
      clients: await rows('client'),
      items: await rows('inventory_item'),
      listings: await rows('marketplace_listing'),
    };
  }

  it('answers a request that does not ask for the total exactly as before: data and nextCursor, nothing more', async () => {
    const before = await list({ limit: 4 });
    expect(before.status).toBe(200);
    expect(Object.keys(before.body).sort()).toEqual(['data', 'nextCursor']);
    const last = await list({ limit: 100 });
    expect(Object.keys(last.body)).toEqual(['data']);
    // Asked for, the total is the one thing added: the items and the cursor are the same.
    const asked = await list({ limit: 4, includeTotal: 'true' });
    expect(asked.status).toBe(200);
    const { total, ...rest } = asked.body;
    expect(total).toBe(PRICES.length);
    expect(rest).toEqual(before.body);
    // Turned off by name, it is as left out.
    expect((await list({ limit: 4, includeTotal: 'false' })).body).toEqual(before.body);
  });

  it('counts every item the filters and the search leave, on any page', async () => {
    const total = async (query: Query) =>
      (await list({ ...query, includeTotal: 'true' })).body.total;
    expect(await total({})).toBe(11);
    expect(await total({ limit: 2 })).toBe(11);
    const first = await list({ limit: 2 });
    expect(await total({ limit: 2, cursor: first.body.nextCursor ?? '' })).toBe(11);
    expect(await total({ until: first.body.nextCursor ?? '' })).toBe(11);
    expect(await total({ q: 'wool' })).toBe(6);
    expect(await total({ brand: 'invented brand' })).toBe(4);
    expect(await total({ ownership: 'own' })).toBe(4);
    expect(await total({ clientId })).toBe(4);
    expect(await total({ ownership: 'unsorted', q: 'denim' })).toBe(1);
    expect(await total({ status: 'draft', sort: 'price_low' })).toBe(11);
    expect(await total({ status: 'listed' })).toBe(0);
    expect(await total({ attention: 'true' })).toBe(0);
    expect(await total({ marketplace: 'poshmark' })).toBe(0);
  });

  it.each(itemSortValues)(
    'reads again the part of the list between two places, sorted by %s',
    async (sort: ItemSort) => {
      const { ids, cursors } = await pagesOf({ sort }, 2);
      expect(ids).toHaveLength(PRICES.length);
      expect(new Set(ids).size).toBe(PRICES.length);
      // The cursor after page n names the place of row 2n + 1 (counting from 0).
      for (const [end, until] of cursors.entries()) {
        const upTo = await list({ sort, until, limit: 100 });
        expect(idsOf(upTo.body), `up to page ${String(end)}`).toEqual(ids.slice(0, 2 * (end + 1)));
        expect(upTo.body).not.toHaveProperty('nextCursor');
        for (const [start, cursor] of cursors.slice(0, end).entries()) {
          const between = await list({ sort, cursor, until, limit: 100 });
          expect(idsOf(between.body), `pages ${String(start)} to ${String(end)}`).toEqual(
            ids.slice(2 * (start + 1), 2 * (end + 1)),
          );
          expect(between.body).not.toHaveProperty('nextCursor');
        }
      }
    },
  );

  it("reads again a part of an owner's page, which keeps what is for sale on top", async () => {
    const page = { ownership: 'client', sort: 'client_code' };
    const { ids, cursors } = await pagesOf(page, 1);
    expect(ids).toHaveLength(4);
    const between = await list({ ...page, cursor: cursors[0] ?? '', until: cursors[2] ?? '' });
    expect(idsOf(between.body)).toEqual(ids.slice(1, 3));
  });

  it('goes on with a nextCursor when the part holds more than a page now, and never past its end', async () => {
    const { ids, cursors } = await pagesOf({}, 4);
    const until = cursors[1] ?? '';
    const first = await list({ until, limit: 3 });
    expect(idsOf(first.body)).toEqual(ids.slice(0, 3));
    const second = await list({ until, limit: 3, cursor: first.body.nextCursor ?? '' });
    expect(idsOf(second.body)).toEqual(ids.slice(3, 6));
    const third = await list({ until, limit: 3, cursor: second.body.nextCursor ?? '' });
    expect(idsOf(third.body)).toEqual(ids.slice(6, 8));
    expect(third.body).not.toHaveProperty('nextCursor');
    // A part that ends exactly at its page's last row has nothing to go on to.
    expect((await list({ until, limit: 8 })).body).not.toHaveProperty('nextCursor');
    // A place before the one to start after: nothing is between them.
    expect((await list({ cursor: until, until: cursors[0] ?? '' })).body.data).toEqual([]);
  });

  it('refuses an until it did not issue, or one issued for another order, with 400', async () => {
    const byPrice = await list({ sort: 'price_high', limit: 2 });
    const until = byPrice.body.nextCursor ?? '';
    for (const query of [
      { until: 'nope' },
      { until: '' },
      { until },
      { sort: 'price_low', until },
    ]) {
      const response = await list(query);
      expect(response.status, JSON.stringify(query)).toBe(400);
      expect(response.error.code).toBe('invalid_request');
    }
    expect((await list({ sort: 'price_high', until })).status).toBe(200);
    expect((await list({ includeTotal: 'yes' })).status).toBe(422);
  });

  it('reading the list, its total, and its parts leaves every client, item, code, price and text as it was', async () => {
    // A code she typed by hand, and a listing of hers for sale, as the list finds them.
    const [theirs] = idsOf((await list({ clientId, sort: 'client_code', limit: 1 })).body);
    const typed = await api.call('setItemClientCode', {
      token,
      params: { itemId: theirs ?? '' },
      body: { code: 'IC014' },
    });
    expect(typed.status).toBe(200);
    await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: theirs ?? '',
        marketplace: 'poshmark',
        status: 'active',
        listed_at: new Date('2026-12-01T10:00:00Z'),
      })
      .execute();
    const before = await setup();
    expect(before.items).toHaveLength(PRICES.length);
    expect(before.clients).toHaveLength(1);
    expect(before.listings).toHaveLength(1);

    for (const sort of itemSortValues) {
      const { ids, cursors } = await pagesOf({ sort, includeTotal: 'true' }, 3);
      expect(ids).toHaveLength(PRICES.length);
      for (const until of cursors) {
        const part = await list({ sort, until, includeTotal: 'true', limit: 100 });
        expect(part.body.total).toBe(PRICES.length);
      }
    }
    expect((await list({ marketplace: 'poshmark', includeTotal: 'true' })).body.total).toBe(1);
    expect((await list({ q: 'ic14', includeTotal: 'true' })).body.total).toBe(1);

    expect(await setup()).toEqual(before);
  });
});
