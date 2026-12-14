/**
 * What the seller keeps in Today's money, against a real Postgres (docs/features/today.md):
 * each week leads a seller with clients with their own figure, a sale counts in the week it
 * sold in by the instant, a return after payout on the day it came back, and a seller without
 * clients gets the money summary as it always was. Invented clients and items throughout.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { consignmentShop, usd } from '../profit/keep-test-support.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'today.keep.owner@example.com';
const NEW_YORK = 'America/New_York';
/** 3 pm in New York: this week began on December 6 at 3 pm, last week on November 29. */
const NOW = Date.parse('2026-12-13T20:00:00Z');

describe("what the seller keeps in Today's money (real Postgres)", () => {
  let api: TestApi;
  let token: string;
  let shop: ReturnType<typeof consignmentShop>;
  let samId: string;
  let vestSale: string;

  beforeAll(async () => {
    api = await createTestApi('today_keep');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    shop = consignmentShop(api, token, (await api.tenantOf(OWNER)).accountId, NEW_YORK);

    const janeId = (await shop.client('Jane Roe')).id;
    samId = (await shop.client('Sam Poe')).id;
    // This week: Jane's coat ($54 of $90 kept) and her own jacket ($24).
    const coat = await shop.clientItem(janeId, 'Invented wool coat');
    await shop.sold(coat.id, '2026-12-10T15:00:00Z', 100_00, 10_00);
    const jacket = await shop.ownItem('Invented denim jacket', 12_00);
    await shop.sold(jacket.id, '2026-12-08T15:00:00Z', 40_00, 4_00);
    // Last week: Jane's boots, over $150 ($90 of $180 kept), and Sam's skirt, sold one hour
    // before this week began ($27 of $45 kept).
    const boots = await shop.clientItem(janeId, 'Invented boots');
    await shop.sold(boots.id, '2026-12-01T15:00:00Z', 200_00, 20_00);
    const skirt = await shop.clientItem(samId, 'Invented skirt');
    await shop.sold(skirt.id, '2026-12-06T19:00:00Z', 50_00, 5_00);
    // October, long before either week: Sam's vest, $54 left, $21.60 to Sam and $32.40 kept.
    const vest = await shop.clientItem(samId, 'Invented vest');
    vestSale = await shop.sold(vest.id, '2026-10-10T15:00:00Z', 60_00, 6_00);
  });

  afterAll(async () => {
    await api.close();
  });

  const money = async (query: { timeZone?: string } = { timeZone: NEW_YORK }, as = token) => {
    const response = await api.call('getToday', { token: as, query });
    expect(response.status).toBe(200);
    return response.body.money;
  };

  it("leads each week with what she keeps, the whole shop and her clients' share under it", async () => {
    const { thisWeek, lastWeek } = await money();
    expect(thisWeek).toMatchObject({
      sales: 2,
      itemsSold: 2,
      salesTotal: usd(140_00),
      keep: {
        label: 'You keep',
        amount: usd(78_00),
        parts: [
          { label: 'Whole shop profit', amount: usd(114_00) },
          { label: "Clients' share", amount: usd(-36_00) },
        ],
        estimated: false,
      },
    });
    expect(lastWeek).toMatchObject({
      sales: 2,
      salesTotal: usd(250_00),
      keep: {
        amount: usd(117_00),
        parts: [
          { label: 'Whole shop profit', amount: usd(225_00) },
          { label: "Clients' share", amount: usd(-108_00) },
        ],
      },
    });
  });

  it('takes a return after payout off the week it came back in, whatever week it sold in', async () => {
    await shop.pay(samId, '2026-10', '2026-11-02');
    await shop.returned(vestSale, '2026-12-12T15:00:00Z');
    const expected = {
      // $78 less the $32.40 she had kept of the vest; Sam's $21.60 comes off his next statement.
      amount: usd(45_60),
      parts: [
        { label: 'Whole shop profit', amount: usd(114_00) },
        { label: "Clients' share", amount: usd(-14_40) },
        { label: 'Returns and changes after payout', amount: usd(-54_00) },
      ],
    };
    expect((await money()).thisWeek.keep).toMatchObject(expected);
    // Without the app's time zone the day is counted in UTC: the same day here.
    expect((await money({})).thisWeek.keep).toMatchObject(expected);
    expect((await money()).lastWeek.keep?.amount).toEqual(usd(117_00));
  });

  it('counts a sale with estimated fees and says the figure is an estimate', async () => {
    const hat = await shop.clientItem(samId, 'Invented hat');
    await shop.sale({
      soldAt: '2026-12-11T15:00:00Z',
      lines: [{ itemId: hat.id, priceCents: 30_00 }],
      fees: [{ amountCents: 3_00, estimated: true }],
    });
    expect((await money()).thisWeek.keep).toMatchObject({
      // $16.20 of the hat's $27 more.
      amount: usd(61_80),
      estimated: true,
      note: "An estimate until every sale's fees are final.",
    });
  });

  it('gives a seller without clients the money summary as it always was', async () => {
    const solo = await api.signIn('today.keep.solo@example.com');
    const { thisWeek, lastWeek } = await money({ timeZone: NEW_YORK }, solo);
    expect(thisWeek).not.toHaveProperty('keep');
    expect(lastWeek).not.toHaveProperty('keep');
  });
});
