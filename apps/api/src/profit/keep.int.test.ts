/**
 * What the seller keeps on the profit dashboard, against a real Postgres
 * (docs/features/profit.md#what-the-seller-keeps): `getProfit` leads a seller with clients with
 * their own figure, the whole shop and the clients' share add up to it, a paid statement never
 * moves it, a return after payout comes off in the month it came back, and a seller without
 * clients gets the report as it always was. Invented clients and items throughout.
 */
import { createInventoryItem } from '@listora/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';
import { consignmentShop, usd } from './keep-test-support.ts';

const OWNER = 'keep.owner@example.com';
const SOLO = 'keep.solo@example.com';
const NEW_YORK = 'America/New_York';
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30', timeZone: NEW_YORK };
const DECEMBER = { from: '2026-12-01', to: '2026-12-31', timeZone: NEW_YORK };
const NOW = Date.parse('2026-12-13T20:00:00Z');

describe('what the seller keeps on the profit dashboard (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let shop: ReturnType<typeof consignmentShop>;
  let janeId: string;
  let samId: string;
  let coatSale: string;
  let bootsSale: string;

  beforeAll(async () => {
    api = await createTestApi('profit_keep');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    shop = consignmentShop(api, token, (await api.tenantOf(OWNER)).accountId, NEW_YORK);

    janeId = (await shop.client('Jane Roe')).id;
    samId = (await shop.client('Sam Poe')).id;
    // Her own jacket: $40 less $4 of fees and its $12 cost is $24, all hers.
    const jacket = await shop.ownItem('Invented denim jacket', 12_00);
    await shop.sold(jacket.id, '2026-11-05T15:00:00Z', 40_00, 4_00);
    // Jane's coat, under $150: $90 left, $36 to Jane and $54 kept.
    const coat = await shop.clientItem(janeId, 'Invented wool coat');
    coatSale = await shop.sold(coat.id, '2026-11-10T15:00:00Z', 100_00, 10_00);
    // Jane's boots, over $150: $180 left, half each.
    const boots = await shop.clientItem(janeId, 'Invented boots');
    bootsSale = await shop.sold(boots.id, '2026-11-12T15:00:00Z', 200_00, 20_00, 'poshmark');
    // Sam's bundle: $90 and $80 in one $170 order, $17 of fees. Each stays 60/40:
    // $81.00 and $72.00 left, $32.40 and $28.80 to Sam, $48.60 and $43.20 kept.
    const skirt = await shop.clientItem(samId, 'Invented skirt');
    const vest = await shop.clientItem(samId, 'Invented vest');
    await shop.sale({
      soldAt: '2026-11-20T15:00:00Z',
      lines: [
        { itemId: skirt.id, priceCents: 90_00 },
        { itemId: vest.id, priceCents: 80_00 },
      ],
      fees: [{ amountCents: 17_00 }],
    });
  });

  afterAll(async () => {
    await api.close();
  });

  const profit = async (query: typeof NOVEMBER, as = token) => {
    const response = await api.call('getProfit', { token: as, query });
    expect(response.status).toBe(200);
    return response.body;
  };

  const sumOf = (amounts: ({ amountCents: number } | undefined)[]) =>
    amounts.reduce((total, amount) => total + (amount?.amountCents ?? 0), 0);

  it("leads with her own figure: her own item's profit plus her share of each client's sale", async () => {
    const report = await profit(NOVEMBER);
    expect(report.summary).toMatchObject({
      revenue: usd(510_00),
      fees: usd(51_00),
      shipping: usd(0),
      costOfGoods: usd(12_00),
      // The whole shop: $24 + $90 + $180 + $153.
      netProfit: usd(447_00),
      // A client's item cost her nothing: none of the four counts as missing a cost.
      missingCostCount: 0,
      feesEstimated: false,
      keep: {
        label: 'You keep',
        // $24 + $54 + $90 + $48.60 + $43.20.
        amount: usd(259_80),
        parts: [
          { label: 'Whole shop profit', amount: usd(447_00) },
          // $36 + $90 + $32.40 + $28.80.
          { label: "Clients' share", amount: usd(-187_20) },
        ],
        estimated: false,
      },
    });
    // Profit over cost says nothing once clients' items earn at no cost.
    expect(report.summary.roiBasisPoints).toBeUndefined();
    expect(report.wholeShopNote).toBe(
      "The averages and the brand and category rankings count the whole sale, before your clients' shares.",
    );

    // Each day and each marketplace says what she keeps of it, and they add up.
    const day = (start: string) => report.series.find((bucket) => bucket.start === start);
    expect(day('2026-11-05')).toMatchObject({ netProfit: usd(24_00), keep: usd(24_00) });
    expect(day('2026-11-10')).toMatchObject({ netProfit: usd(90_00), keep: usd(54_00) });
    expect(day('2026-11-12')).toMatchObject({ netProfit: usd(180_00), keep: usd(90_00) });
    expect(day('2026-11-20')).toMatchObject({ netProfit: usd(153_00), keep: usd(91_80) });
    expect(day('2026-11-21')).toMatchObject({ netProfit: usd(0), keep: usd(0) });
    expect(sumOf(report.series.map((bucket) => bucket.keep))).toBe(259_80);
    expect(report.marketplaces.map((row) => [row.marketplace, row.netProfit, row.keep])).toEqual([
      ['depop', usd(267_00), usd(169_80)],
      ['poshmark', usd(180_00), usd(90_00)],
    ]);
  });

  it("agrees with the Money screen: the month's take-home before supplies", async () => {
    const takeHome = await api.call('getTakeHome', {
      token,
      query: { month: '2026-11', timeZone: NEW_YORK },
    });
    expect(takeHome.status).toBe(200);
    expect(takeHome.body.takeHome.amountCents + takeHome.body.supplies.amountCents).toBe(259_80);
    expect(takeHome.body.clientShare).toEqual(usd(187_20));
  });

  it('never moves a paid statement: later fees show as their own part, and she keeps the same', async () => {
    await shop.pay(janeId, '2026-11', '2026-12-05');
    // The marketplace reports $5 more in fees for the coat once Jane was paid.
    await shop.feesBecome(coatSale, 15_00);
    const report = await profit(NOVEMBER);
    expect(report.summary).toMatchObject({
      fees: usd(56_00),
      netProfit: usd(442_00),
      keep: {
        amount: usd(259_80),
        parts: [
          { label: 'Whole shop profit', amount: usd(442_00) },
          { label: "Clients' share", amount: usd(-187_20) },
          { label: 'Returns and changes after payout', amount: usd(5_00) },
        ],
      },
    });
    expect(sumOf(report.series.map((bucket) => bucket.keep))).toBe(259_80);
  });

  it('takes a return after payout off in the month it came back, not the month it sold', async () => {
    await shop.returned(bootsSale, '2026-12-10T15:00:00Z');

    // November: the boots no longer stand, so the whole shop has lost them; the statement
    // that paid Jane has not, and what she kept that month is what it was.
    const november = await profit(NOVEMBER);
    expect(november.summary).toMatchObject({
      netProfit: usd(262_00),
      keep: {
        amount: usd(259_80),
        parts: [
          { label: 'Whole shop profit', amount: usd(262_00) },
          { label: "Clients' share", amount: usd(-187_20) },
          { label: 'Returns and changes after payout', amount: usd(185_00) },
        ],
      },
    });

    // December: Jane's $90 comes off her next statement, and the seller's $90 goes back too.
    const december = await profit(DECEMBER);
    expect(december.summary).toMatchObject({
      itemsSold: 0,
      netProfit: usd(0),
      keep: {
        amount: usd(-90_00),
        parts: [
          { label: 'Whole shop profit', amount: usd(0) },
          { label: "Clients' share", amount: usd(90_00) },
          { label: 'Returns and changes after payout', amount: usd(-180_00) },
        ],
        estimated: false,
      },
    });
    expect(december.series.find((bucket) => bucket.start === '2026-12-10')?.keep).toEqual(
      usd(-90_00),
    );
    // Poshmark had no sale in December; it is listed for the return, so the rows add up.
    expect(december.marketplaces).toEqual([
      {
        marketplace: 'poshmark',
        salesCount: 0,
        itemsSold: 0,
        revenue: usd(0),
        fees: usd(0),
        shipping: usd(0),
        costOfGoods: usd(0),
        netProfit: usd(0),
        keep: usd(-90_00),
      },
    ]);
  });

  it('counts a sale with estimated fees and says the figure is an estimate', async () => {
    const hat = await shop.clientItem(samId, 'Invented hat');
    await shop.sale({
      soldAt: '2026-12-11T15:00:00Z',
      lines: [{ itemId: hat.id, priceCents: 50_00 }],
      fees: [{ amountCents: 5_00, estimated: true }],
    });
    const december = await profit(DECEMBER);
    expect(december.summary).toMatchObject({
      netProfit: usd(45_00),
      feesEstimated: true,
      keep: {
        // $27 of the hat, less the $90 of the boots.
        amount: usd(-63_00),
        parts: [
          { label: 'Whole shop profit', amount: usd(45_00) },
          { label: "Clients' share", amount: usd(72_00) },
          { label: 'Returns and changes after payout', amount: usd(-180_00) },
        ],
        estimated: true,
        note: "An estimate until every sale's fees are final.",
      },
    });
  });

  it('shows a seller without clients the report as it always was', async () => {
    const solo = await api.signIn(SOLO);
    const { accountId } = await api.tenantOf(SOLO);
    const mine = await createInventoryItem(api.db, accountId, {
      title: 'Invented scarf',
      cost_cents: 10_00,
      status: 'sold',
    });
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        external_order_id: 'invented-solo-1',
        sold_at: new Date('2026-11-10T15:00:00Z'),
        detection_source: 'manual',
        status: 'confirmed',
        confirmed_at: new Date('2026-11-10T15:00:00Z'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: accountId,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: mine.id,
        sale_price_cents: 30_00,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: accountId,
        sale_id: sale.id,
        kind: 'marketplace',
        amount_cents: 3_00,
        source: 'actual',
      })
      .execute();

    const report = await profit(NOVEMBER, solo);
    expect(report.summary).toMatchObject({ netProfit: usd(17_00), roiBasisPoints: 17000 });
    expect(report.summary).not.toHaveProperty('keep');
    expect(report).not.toHaveProperty('wholeShopNote');
    expect(report.series.every((bucket) => !('keep' in bucket))).toBe(true);
    expect(report.marketplaces).toEqual([
      {
        marketplace: 'depop',
        salesCount: 1,
        itemsSold: 1,
        revenue: usd(30_00),
        fees: usd(3_00),
        shipping: usd(0),
        costOfGoods: usd(10_00),
        netProfit: usd(17_00),
      },
    ]);
  });
});
