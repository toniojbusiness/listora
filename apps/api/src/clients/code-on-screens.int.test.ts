/**
 * The code the seller sees, on every screen that names an item (docs/features/clients.md): each
 * view that carries the system code (`sku`) for machine work also carries the item's client code
 * when it has one, and nothing in its place when it has none. Real Postgres.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'code.screens@example.com';
const DAY = 86_400_000;

describe('the client code on the screens that name an item (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  /** A client's item with its code, and one of the seller's own, which has none. */
  let coded: { id: string; sku: string; clientCode: string };
  let plain: { id: string; sku: string };
  /** The same pair again, never sold: what a bin, dead stock, and a price drop rule show. */
  let stock: { id: string; sku: string; clientCode: string | undefined }[];
  let saleId: string;

  beforeAll(async () => {
    api = await createTestApi('code_screens');
    token = await api.signIn(OWNER);
    accountId = (await api.tenantOf(OWNER)).accountId;

    const client = await api.call('createClient', {
      token,
      body: { name: 'Jane Roe', codeLetters: 'JR' },
    });
    expect(client.status).toBe(201);
    const theirs = await api.call('createItem', {
      token,
      body: {
        details: { title: 'Silk scarf' },
        owner: { ownership: 'client', clientId: client.body.id },
      },
    });
    const mine = await api.call('createItem', {
      token,
      body: { details: { title: 'Denim jacket' }, owner: { ownership: 'own' } },
    });
    expect([theirs.status, mine.status]).toEqual([201, 201]);
    if (theirs.body.clientCode === undefined) throw new Error("a client's item has a code");
    coded = { id: theirs.body.id, sku: theirs.body.sku, clientCode: theirs.body.clientCode };
    plain = { id: mine.body.id, sku: mine.body.sku };

    const unsold = await Promise.all([
      api.call('createItem', {
        token,
        body: { details: {}, owner: { ownership: 'client', clientId: client.body.id } },
      }),
      api.call('createItem', { token, body: { details: {}, owner: { ownership: 'own' } } }),
    ]);
    stock = unsold.map(({ body }) => ({ id: body.id, sku: body.sku, clientCode: body.clientCode }));
    expect(stock.map((item) => item.clientCode)).toEqual(['JR002', undefined]);

    // The first pair sold in one order that still needs packing.
    await api.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', 'in', [coded.id, plain.id])
      .execute();
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        external_order_id: 'order-code-screens',
        sold_at: new Date(api.clock.now - 3_600_000),
        detection_source: 'poll',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    saleId = sale.id;
    await api.db
      .insertInto('sale_item')
      .values(
        [coded.id, plain.id].map((itemId) => ({
          account_id: accountId,
          sale_id: sale.id,
          marketplace: 'depop' as const,
          item_id: itemId,
          sale_price_cents: 2500,
        })),
      )
      .execute();
  });

  afterAll(async () => {
    await api.close();
  });

  /** The codes of the two items in a list of views, in the order client's, own. */
  function codes(rows: readonly { sku?: string; clientCode?: string }[]): (string | undefined)[] {
    return [coded.sku, plain.sku].map((sku) => {
      const row = rows.find((found) => found.sku === sku);
      if (row === undefined) throw new Error(`no row for ${sku}`);
      return row.clientCode;
    });
  }

  it('is JR001 for the first item of a client with the letters JR', () => {
    expect(coded.clientCode).toBe('JR001');
  });

  it('is on a sale, and in the sales list', async () => {
    const sale = await api.call('getSale', { token, params: { saleId } });
    expect(sale.status).toBe(200);
    expect(codes(sale.body.items)).toEqual(['JR001', undefined]);

    const sales = await api.call('listSales', { token });
    expect(codes(sales.body.data.flatMap((row) => row.items))).toEqual(['JR001', undefined]);
  });

  it('is on an order to pack', async () => {
    const orders = await api.call('listPackOrders', { token });
    expect(orders.status).toBe(200);
    expect(codes(orders.body.data.flatMap((order) => order.items))).toEqual(['JR001', undefined]);
  });

  it("is on a bin's items", async () => {
    const bin = await api.call('createStorageLocation', { token, body: { code: 'B-1' } });
    expect(bin.status).toBe(201);
    // A bin lists what has not sold.
    const put = await api.call('addStorageLocationItems', {
      token,
      params: { storageLocationId: bin.body.id },
      body: { itemIds: stock.map((item) => item.id) },
    });
    expect(put.status).toBe(200);
    const shown = await api.call('getStorageLocation', {
      token,
      params: { storageLocationId: bin.body.id },
    });
    const byId = new Map(shown.body.items.map((row) => [row.itemId, row.clientCode]));
    expect(stock.map((item) => byId.get(item.id))).toEqual(['JR002', undefined]);
  });

  it("is on a task's item", async () => {
    await api.db
      .insertInto('user_task')
      .values(
        [coded.id, plain.id].map((itemId) => ({
          account_id: accountId,
          item_id: itemId,
          kind: 'confirm_sale' as const,
        })),
      )
      .execute();
    const tasks = await api.call('listTasks', { token, query: { status: ['open'] } });
    expect(tasks.status).toBe(200);
    const items = tasks.body.data.flatMap((task) => (task.item === undefined ? [] : [task.item]));
    expect(codes(items)).toEqual(['JR001', undefined]);
  });

  it('is on dead stock', async () => {
    // Bought 100 days ago and still not sold.
    await api.db
      .updateTable('inventory_item')
      .set({ purchase_date: new Date(Date.now() - 100 * DAY).toISOString().slice(0, 10) })
      .where(
        'id',
        'in',
        stock.map((item) => item.id),
      )
      .execute();
    const today = new Date().toISOString().slice(0, 10);
    const profit = await api.call('getProfit', {
      token,
      query: { from: today, to: today, timeZone: 'UTC' },
    });
    expect(profit.status).toBe(200);
    const shown = new Map(profit.body.deadStock.oldest.map((row) => [row.sku, row.clientCode]));
    expect(stock.map((item) => [shown.has(item.sku), shown.get(item.sku)])).toEqual([
      [true, 'JR002'],
      [true, undefined],
    ]);
  });

  it("is on an item's price drop rule", async () => {
    for (const item of stock) {
      const rule = await api.call('createPriceDropRule', {
        token,
        body: {
          itemId: item.id,
          percent: 10,
          afterDays: 21,
          floor: { amountCents: 1000, currency: 'USD' },
        },
      });
      expect(rule.status).toBe(201);
      expect(rule.body.clientCode).toBe(item.clientCode);
    }
    const listed = await api.call('listPriceDrops', { token });
    const byItem = new Map(listed.body.rules.map((rule) => [rule.itemId, rule.clientCode]));
    expect(stock.map((item) => byItem.get(item.id))).toEqual(['JR002', undefined]);
  });
});
