/**
 * What the seller keeps: golden cases on invented sales that add up to the cent
 * (docs/features/profit.md#what-the-seller-keeps). The lines are `@listora/consignment`'s own,
 * made by its rules from the same rows the whole shop's money is; nothing is split here.
 */
import {
  itemNets,
  returnLine,
  saleLines,
  takeHome,
  type ConsignmentLine,
  type ConsignmentSaleRow,
  type ConsignmentTerms,
  type PaidLine,
} from '@listora/consignment';
import { soldItemMoney, type ProfitFeeRow } from '@listora/sales';
import { describe, expect, it } from 'vitest';

import {
  finalKeepView,
  keepBy,
  keepTotals,
  keepView,
  keptLines,
  MissingLineError,
  NOTHING_KEPT,
  unplacedSaleItemIds,
  unsplitItem,
  type KeepLines,
  type KeepTotals,
} from './keep.ts';

const JANE = 'client-jane';
const NOVEMBER = (day: string) => day >= '2026-11-01' && day <= '2026-11-30';
const DECEMBER = (day: string) => day >= '2026-12-01' && day <= '2026-12-31';
const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

/** A sold item; a client's unless `clientId` is null. A client's item is sold at no cost. */
function row(
  saleId: string,
  saleItemId: string,
  priceCents: number,
  more: Partial<ConsignmentSaleRow> = {},
): ConsignmentSaleRow {
  const clientId = more.clientId === undefined ? JANE : more.clientId;
  return {
    saleId,
    marketplace: 'depop',
    soldOn: '2026-11-20',
    shippingChargedCents: 0,
    shippingCostCents: null,
    saleItemId,
    salePriceCents: priceCents,
    costCents: clientId === null ? null : 0,
    brand: null,
    category: null,
    daysToSell: 0,
    itemId: `item-${saleItemId}`,
    clientCode: clientId === null ? null : 'JR001',
    title: 'Invented wool coat',
    paid: false,
    ...more,
    clientId,
  };
}

const own = (saleId: string, saleItemId: string, priceCents: number, costCents: number | null) =>
  row(saleId, saleItemId, priceCents, { clientId: null, costCents });

function fee(saleId: string, amountCents: number, more: Partial<ProfitFeeRow> = {}): ProfitFeeRow {
  return { saleId, saleItemId: null, shippingLabel: false, amountCents, estimated: false, ...more };
}

/** The lines the consignment rules make of the rows, not paid yet. */
function open(
  rows: ConsignmentSaleRow[],
  fees: ProfitFeeRow[],
  terms: ConsignmentTerms[] = [],
): ConsignmentLine[] {
  return saleLines(itemNets(rows, fees, new Set()), terms);
}

/** The first line the rules make of the rows: the one of a sale of one item. */
function openLine(
  rows: ConsignmentSaleRow[],
  fees: ProfitFeeRow[],
  terms: ConsignmentTerms[] = [],
): ConsignmentLine {
  const [line] = open(rows, fees, terms);
  if (line === undefined) throw new Error('the rows have no client item');
  return line;
}

/** A line as a paid statement froze it. */
function paid(line: ConsignmentLine): PaidLine {
  if (line.basis === 'estimated') throw new Error('an estimated line is never paid');
  return { ...line, basis: line.basis, statementId: 'statement-1' };
}

/** The period's totals: its sold items as they stand now, and the lines read for it. */
function totals(
  rows: ConsignmentSaleRow[],
  fees: ProfitFeeRow[],
  lines: Partial<KeepLines>,
  inPeriod = NOVEMBER,
  standingElsewhere: string[] = [],
): KeepTotals {
  const items = soldItemMoney(rows, fees);
  return keepTotals(
    items,
    keptLines({
      items,
      lines: { paid: lines.paid ?? [], open: lines.open ?? [] },
      inPeriod,
      standingElsewhere: new Set(standingElsewhere),
    }),
  );
}

/** The parts the app shows under the figure add up to it. */
function expectAddsUp(result: KeepTotals) {
  expect(result.wholeShopCents - result.clientShareCents + result.afterPayoutCents).toBe(
    result.keepCents,
  );
  const view = keepView(result);
  expect(view.parts.reduce((sum, part) => sum + part.amount.amountCents, 0)).toBe(
    view.amount?.amountCents,
  );
}

describe('what the seller keeps', () => {
  it("is all of the profit of the seller's own item", () => {
    const rows = [own('s1', 'a', 40_00, 12_00)];
    const fees = [fee('s1', 4_00)];
    const result = totals(rows, fees, { open: open(rows, fees) });
    expect(result).toEqual({
      wholeShopCents: 24_00,
      clientShareCents: 0,
      afterPayoutCents: 0,
      keepCents: 24_00,
      estimated: false,
      final: true,
    });
    expectAddsUp(result);
  });

  it("is 60% of a client's item under $150 after fees: the $100 example keeps $54", () => {
    const rows = [row('s1', 'a', 100_00)];
    const fees = [fee('s1', 10_00)];
    const result = totals(rows, fees, { open: open(rows, fees) });
    expect(result).toMatchObject({
      wholeShopCents: 90_00,
      clientShareCents: 36_00,
      afterPayoutCents: 0,
      keepCents: 54_00,
    });
    expectAddsUp(result);
  });

  it('is half of an item sold for over $150: the $200 example keeps $90', () => {
    const rows = [row('s1', 'a', 200_00)];
    const fees = [fee('s1', 20_00)];
    const result = totals(rows, fees, { open: open(rows, fees) });
    expect(result).toMatchObject({
      wholeShopCents: 180_00,
      clientShareCents: 90_00,
      keepCents: 90_00,
    });
    expectAddsUp(result);
  });

  it('keeps 60% at exactly $150.00 and half at $150.01', () => {
    const exactly = [row('s1', 'a', 150_00)];
    const cent = [row('s2', 'b', 150_01)];
    const fees = [fee('s1', 15_00), fee('s2', 15_00)];
    expect(totals(exactly, fees, { open: open(exactly, fees) })).toMatchObject({
      clientShareCents: 54_00,
      keepCents: 81_00,
    });
    // $135.01 left: the client's half is rounded up to $67.51, the seller keeps the rest.
    expect(totals(cent, fees, { open: open(cent, fees) })).toMatchObject({
      wholeShopCents: 135_01,
      clientShareCents: 67_51,
      keepCents: 67_50,
    });
  });

  it('splits a bundle item by item, each with its own share of the order: $170 stays 60/40', () => {
    const rows = [
      row('s1', 'a', 90_00, { shippingChargedCents: 8_00, shippingCostCents: 6_50 }),
      row('s1', 'b', 80_00, { shippingChargedCents: 8_00, shippingCostCents: 6_50 }),
    ];
    const fees = [fee('s1', 17_33)];
    const lines = open(rows, fees);
    expect(lines.map((line) => line.clientShareBasisPoints)).toEqual([4000, 4000]);
    const result = totals(rows, fees, { open: lines });
    // What the buyer paid less the fees and the label: 170.00 + 8.00 - 17.33 - 6.50.
    expect(result.wholeShopCents).toBe(154_17);
    expect(result.clientShareCents).toBe(
      lines.reduce((total, line) => total + line.clientShareCents, 0),
    );
    expect(result.keepCents).toBe(154_17 - result.clientShareCents);
    expectAddsUp(result);
  });

  it("adds the seller's own item of a bundle whole and a client's by its share", () => {
    const rows = [row('s1', 'a', 100_00), own('s1', 'b', 50_00, 5_00)];
    const fees = [fee('s1', 15_00)];
    const result = totals(rows, fees, { open: open(rows, fees) });
    // $10 of the fees is the client's item's and $5 the seller's own: $90 and $40 left.
    expect(result).toMatchObject({
      wholeShopCents: 90_00 + 40_00,
      clientShareCents: 36_00,
      keepCents: 54_00 + 40_00,
      afterPayoutCents: 0,
    });
    expectAddsUp(result);
  });

  it('never moves a paid statement: fees that change after the payout show as their own part', () => {
    const rows = [row('s1', 'a', 100_00)];
    const frozen = openLine(rows, [fee('s1', 10_00)]);
    // The marketplace reports $5 more in fees once the client was paid $36.
    const later = [fee('s1', 15_00)];
    const result = totals(rows, later, { paid: [paid(frozen)] });
    expect(result).toEqual({
      wholeShopCents: 85_00,
      clientShareCents: 36_00,
      afterPayoutCents: 5_00,
      keepCents: 54_00,
      estimated: false,
      final: true,
    });
    expect(keepView(result).parts).toEqual([
      { label: 'Whole shop profit', amount: usd(85_00) },
      { label: "Clients' share", amount: usd(-36_00) },
      { label: 'Returns and changes after payout', amount: usd(5_00) },
    ]);
    expectAddsUp(result);
  });

  it('counts a paid sale once: with its item, never again as a line of the period', () => {
    const rows = [row('s1', 'a', 100_00)];
    const fees = [fee('s1', 10_00)];
    const result = totals(rows, fees, { paid: [paid(openLine(rows, fees))] });
    expect(result).toMatchObject({
      clientShareCents: 36_00,
      keepCents: 54_00,
      afterPayoutCents: 0,
    });
  });

  describe('a return after payout', () => {
    const rows = [row('s1', 'a', 100_00)];
    const fees = [fee('s1', 10_00)];
    const sale = paid(openLine(rows, fees));

    it('still counts the sale in the month it sold and was paid for', () => {
      // The sale no longer stands, so the whole shop has nothing of it; the paid line does.
      const result = totals([], [], { paid: [sale] }, NOVEMBER);
      expect(result).toMatchObject({
        wholeShopCents: 0,
        clientShareCents: 36_00,
        afterPayoutCents: 90_00,
        keepCents: 54_00,
      });
      expectAddsUp(result);
    });

    it("takes the seller's share and the client's back in the month it came back", () => {
      const result = totals(
        [],
        [],
        { paid: [sale], open: [returnLine(sale, '2026-12-10', [])] },
        DECEMBER,
      );
      expect(result).toMatchObject({
        wholeShopCents: 0,
        clientShareCents: -36_00,
        afterPayoutCents: -90_00,
        keepCents: -54_00,
      });
      expect(keepView(result).parts).toEqual([
        { label: 'Whole shop profit', amount: usd(0) },
        { label: "Clients' share", amount: usd(36_00) },
        { label: 'Returns and changes after payout', amount: usd(-90_00) },
      ]);
      expectAddsUp(result);
    });

    it('costs the seller the whole sale when the deal says the seller covers a return', () => {
      const covers: ConsignmentTerms = {
        id: 'terms-1',
        effectiveFrom: '2026-12-01',
        clientShareBasisPoints: 4000,
        highValueThresholdCents: 150_00,
        highValueClientShareBasisPoints: 5000,
        returnAfterPayout: 'seller_covers',
      };
      const result = totals(
        [],
        [],
        { paid: [sale], open: [returnLine(sale, '2026-12-10', [covers])] },
        DECEMBER,
      );
      expect(result).toMatchObject({
        clientShareCents: 0,
        keepCents: -90_00,
        afterPayoutCents: -90_00,
      });
      expectAddsUp(result);
    });

    it('comes off once: the return on a paid statement counts as it did while it was open', () => {
      const back = paid(returnLine(sale, '2026-12-10', []));
      expect(totals([], [], { paid: [sale, back] }, DECEMBER)).toMatchObject({ keepCents: -54_00 });
    });
  });

  it('leaves a paid sale that stands outside the period to the period it sold in', () => {
    // Paid in a time zone where it sold on December 1; here it sold on November 30.
    const rows = [row('s1', 'a', 100_00, { soldOn: '2026-11-30' })];
    const fees = [fee('s1', 10_00)];
    const line = paid({ ...openLine(rows, fees), occurredOn: '2026-12-01' });
    expect(unplacedSaleItemIds([], { paid: [line], open: [] })).toEqual(['a']);
    expect(totals([], [], { paid: [line] }, DECEMBER, ['a'])).toEqual(NOTHING_KEPT);
    expect(totals(rows, fees, { paid: [line] }, NOVEMBER)).toMatchObject({ keepCents: 54_00 });
  });

  describe('estimated fees', () => {
    const rows = [row('s1', 'a', 100_00), own('s2', 'b', 30_00, 10_00)];
    const fees = [fee('s1', 10_00, { estimated: true }), fee('s2', 3_00)];
    const result = totals(rows, fees, { open: open(rows, fees) });

    it('are counted and flagged, with a sentence that says so', () => {
      expect(result).toMatchObject({ keepCents: 54_00 + 17_00, estimated: true, final: false });
      expect(keepView(result)).toMatchObject({
        label: 'You keep',
        amount: usd(71_00),
        estimated: true,
        note: "An estimate until every sale's fees are final.",
      });
      expectAddsUp(result);
    });

    it('leave a report that guesses nothing without the figure', () => {
      expect(finalKeepView(result)).toEqual({
        label: 'You keep',
        parts: [],
        estimated: false,
        note: 'Shown once every fee and cost is known',
      });
    });

    it('flag a sale with no fee line at all, and an own item with estimated fees', () => {
      const none = [row('s1', 'a', 100_00)];
      expect(totals(none, [], { open: open(none, []) })).toMatchObject({ estimated: true });
      const mine = [own('s1', 'a', 30_00, 10_00)];
      expect(totals(mine, [fee('s1', 3_00, { estimated: true })], {})).toMatchObject({
        estimated: true,
        final: false,
      });
    });
  });

  it('is not final while an own item has no cost, though a client item never needs one', () => {
    const mine = [own('s1', 'a', 30_00, null)];
    expect(totals(mine, [fee('s1', 3_00)], {})).toMatchObject({
      keepCents: 27_00,
      estimated: false,
      final: false,
    });
    const theirs = [row('s1', 'a', 100_00)];
    const fees = [fee('s1', 10_00)];
    expect(totals(theirs, fees, { open: open(theirs, fees) }).final).toBe(true);
  });

  it("is the Money screen's take-home before supplies, to the cent", () => {
    const rows = [
      row('s1', 'a', 100_00),
      row('s2', 'b', 200_00),
      own('s3', 'c', 40_00, 12_00),
      own('s3', 'd', 25_00, null),
    ];
    const fees = [fee('s1', 10_00), fee('s2', 20_00), fee('s3', 6_51)];
    const lines = open(rows, fees);
    const items = soldItemMoney(rows, fees);
    const month = takeHome({
      lines,
      ownSales: items
        .filter((item) => item.row.clientId === null)
        .map((item) => ({ netProfitCents: item.netProfitCents, estimated: false })),
      suppliesCents: 0,
    });
    const result = totals(rows, fees, { open: lines });
    expect(result.keepCents).toBe(month.takeHomeCents);
    expect(result.clientShareCents).toBe(month.clientShareCents);
    expectAddsUp(result);
  });

  it('adds up by day and by marketplace to the period, a return on its own day', () => {
    const rows = [
      row('s1', 'a', 100_00, { soldOn: '2026-12-03' }),
      row('s2', 'b', 200_00, { soldOn: '2026-12-03', marketplace: 'poshmark' }),
      { ...own('s3', 'c', 40_00, 12_00), soldOn: '2026-12-05' },
    ];
    const fees = [fee('s1', 10_00), fee('s2', 20_00), fee('s3', 4_00)];
    const earlier = paid(
      openLine([row('s0', 'z', 60_00, { marketplace: 'vinted' })], [fee('s0', 6_00)]),
    );
    const lines = {
      paid: [earlier],
      open: [...open(rows, fees), returnLine(earlier, '2026-12-09', [])],
    };
    const items = soldItemMoney(rows, fees);
    const kept = keptLines({ items, lines, inPeriod: DECEMBER, standingElsewhere: new Set() });
    const whole = keepTotals(items, kept);
    const sum = (groups: Map<string, KeepTotals>) =>
      [...groups.values()].reduce((total, group) => total + group.keepCents, 0);
    const byDay = keepBy(
      items,
      kept,
      (item) => item.row.soldOn,
      (line) => line.day,
    );
    const byMarketplace = keepBy(
      items,
      kept,
      (item) => item.row.marketplace,
      (line) => line.line.marketplace,
    );
    expect([...byDay.keys()].sort()).toEqual(['2026-12-03', '2026-12-05', '2026-12-09']);
    expect(byDay.get('2026-12-09')?.keepCents).toBe(-32_40);
    expect(byMarketplace.get('vinted')).toMatchObject({ wholeShopCents: 0, keepCents: -32_40 });
    expect(sum(byDay)).toBe(whole.keepCents);
    expect(sum(byMarketplace)).toBe(whole.keepCents);
    for (const group of [...byDay.values(), ...byMarketplace.values()]) expectAddsUp(group);
  });

  it("refuses to add up while a client's sold item has no line", () => {
    const rows = [row('s1', 'a', 100_00)];
    const items = soldItemMoney(rows, [fee('s1', 10_00)]);
    const none = { paid: [], open: [] };
    expect(unsplitItem(items, none)?.row.saleItemId).toBe('a');
    expect(() =>
      keptLines({ items, lines: none, inPeriod: NOVEMBER, standingElsewhere: new Set() }),
    ).toThrow(MissingLineError);
  });

  it('shows nothing taken off and no extra part for a period with no sale', () => {
    expect(keepView(NOTHING_KEPT)).toEqual({
      label: 'You keep',
      amount: usd(0),
      parts: [
        { label: 'Whole shop profit', amount: usd(0) },
        { label: "Clients' share", amount: usd(0) },
      ],
      estimated: false,
    });
  });
});
