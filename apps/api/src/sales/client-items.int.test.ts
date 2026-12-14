/**
 * A client's item in the sales views, against a real Postgres (docs/features/sales.md): it cost
 * the seller nothing, so its sale has a profit with no cost to enter, in the sale, in the list,
 * in the order by profit, and in Today's money, as the profit dashboard and Reports already
 * count it; a sale from before the item's client was added stays the seller's own, with its
 * cost. Invented clients and items throughout.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { consignmentShop, usd } from '../profit/keep-test-support.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'sales.client-items@example.com';
const NEW_YORK = 'America/New_York';
/** 3 pm in New York on a Sunday: this week began on November 8 at 3 pm. */
const NOW = Date.parse('2026-11-15T20:00:00Z');

describe("a client's item in the sales views (real Postgres)", () => {
  let api: TestApi;
  let token: string;
  let coatSale: string;
  let bundleSale: string;
  let scarfSale: string;
  let hatSale: string;
  let vestSale: string;
  let bootsId: string;
  let jacketId: string;

  beforeAll(async () => {
    api = await createTestApi('sales_client_items');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    const shop = consignmentShop(api, token, (await api.tenantOf(OWNER)).accountId, NEW_YORK);
    const jane = await shop.client('Jane Roe');

    // A client's coat: no cost was ever entered for it, and none is owed.
    const coat = await shop.clientItem(jane.id, 'Invented wool coat');
    coatSale = await shop.sold(coat.id, '2026-11-10T15:00:00Z', 100_00, 10_00);
    // One order of a client's boots and her own jacket, which cost her $12.00.
    const boots = await shop.clientItem(jane.id, 'Invented boots');
    const jacket = await shop.ownItem('Invented denim jacket', 12_00);
    bootsId = boots.id;
    jacketId = jacket.id;
    bundleSale = await shop.sale({
      soldAt: '2026-11-11T15:00:00Z',
      lines: [
        { itemId: boots.id, priceCents: 60_00 },
        { itemId: jacket.id, priceCents: 40_00 },
      ],
      fees: [{ amountCents: 10_00 }],
    });
    // Her own scarf, with no cost entered yet, and her own hat, which cost $5.00.
    const scarf = await shop.ownItem('Invented scarf');
    scarfSale = await shop.sold(scarf.id, '2026-11-12T15:00:00Z', 30_00, 3_00);
    const hat = await shop.ownItem('Invented hat', 5_00);
    hatSale = await shop.sold(hat.id, '2026-11-13T15:00:00Z', 20_00, 2_00);
    // Old stock of hers that sold in October, sorted since to a client added on November 1:
    // the sale was hers, so the vest keeps its $7.00 cost.
    const sam = await shop.client('Sam Poe');
    await sql`update client set created_at = '2026-11-01T00:00:00Z' where id = ${sam.id}`.execute(
      api.db,
    );
    const vest = await shop.clientItem(sam.id, 'Invented vest');
    await api.db
      .updateTable('inventory_item')
      .set({ cost_cents: 7_00 })
      .where('id', '=', vest.id)
      .execute();
    vestSale = await shop.sold(vest.id, '2026-10-20T15:00:00Z', 50_00, 5_00);
  });

  afterAll(async () => {
    await api.close();
  });

  it("gives the sale of a client's item its profit, with no cost to enter", async () => {
    const sale = await api.call('getSale', { token, params: { saleId: coatSale } });
    expect(sale.status).toBe(200);
    expect(sale.body.netProceeds).toEqual(usd(90_00));
    expect(sale.body.profit).toEqual(usd(90_00));
    expect(sale.body).not.toHaveProperty('cost');
    expect(sale.body).not.toHaveProperty('roiBasisPoints');
    const [item] = sale.body.items;
    expect(item?.profit).toEqual(usd(90_00));
    expect(item).not.toHaveProperty('cost');
    expect(item).not.toHaveProperty('roiBasisPoints');

    const listed = await api.call('listSales', { token });
    expect(listed.body.data.find((each) => each.id === coatSale)?.profit).toEqual(usd(90_00));
  });

  it("counts only her own item's cost in an order with a client's item", async () => {
    const sale = await api.call('getSale', { token, params: { saleId: bundleSale } });
    expect(sale.status).toBe(200);
    expect(sale.body.cost).toEqual(usd(12_00));
    expect(sale.body.profit).toEqual(usd(78_00));
    const boots = sale.body.items.find((item) => item.itemId === bootsId);
    const jacket = sale.body.items.find((item) => item.itemId === jacketId);
    // The $10.00 fee is shared by price: $6.00 on the boots, $4.00 on the jacket.
    expect(boots?.profit).toEqual(usd(54_00));
    expect(boots).not.toHaveProperty('cost');
    expect(jacket?.cost).toEqual(usd(12_00));
    expect(jacket?.profit).toEqual(usd(24_00));
  });

  it('still waits for the cost of her own item', async () => {
    const sale = await api.call('getSale', { token, params: { saleId: scarfSale } });
    expect(sale.status).toBe(200);
    expect(sale.body.netProceeds).toEqual(usd(27_00));
    expect(sale.body).not.toHaveProperty('profit');
    expect(sale.body).not.toHaveProperty('cost');
  });

  it('keeps the cost of an item that sold before its client was added: that sale was hers', async () => {
    const sale = await api.call('getSale', { token, params: { saleId: vestSale } });
    expect(sale.status).toBe(200);
    expect(sale.body.cost).toEqual(usd(7_00));
    expect(sale.body.profit).toEqual(usd(38_00));
    expect(sale.body.items[0]?.cost).toEqual(usd(7_00));
  });

  it("orders by profit with a client's sale in its place, not with the ones without a profit", async () => {
    const sorted = await api.call('listSales', { token, query: { sort: 'profit_high' } });
    expect(sorted.status).toBe(200);
    expect(sorted.body.data.map((sale) => sale.id)).toEqual([
      coatSale,
      bundleSale,
      vestSale,
      hatSale,
      scarfSale,
    ]);
  });

  it("counts a client's sale in Today's profit, not among the sales waiting for a cost", async () => {
    const today = await api.call('getToday', { token, query: { timeZone: NEW_YORK } });
    expect(today.status).toBe(200);
    // The coat ($90.00), the order ($78.00), and the hat ($13.00); only the scarf waits.
    expect(today.body.money.thisWeek).toMatchObject({
      sales: 4,
      profit: usd(181_00),
      profitPendingSales: 1,
    });
  });
});
