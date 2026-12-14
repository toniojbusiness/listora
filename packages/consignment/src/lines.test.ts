/**
 * Statement lines' golden cases (docs/features/consignment.md): a sold item's fees and shipping
 * come off first, a bundle's items are each split by themselves, a typed payout stands in for
 * estimated fees, and a return after payout undoes what was paid. Invented items throughout.
 */
import type { ProfitFeeRow } from '@listora/sales';
import { describe, expect, it } from 'vitest';

import { itemNets, returnLine, saleLines, type ConsignmentSaleRow } from './lines.ts';
import { STANDARD_TERMS, type ConsignmentTerms } from './terms.ts';

const JANE = 'client-jane';
const SAM = 'client-sam';

function row(
  saleId: string,
  saleItemId: string,
  priceCents: number,
  more: Partial<ConsignmentSaleRow> = {},
): ConsignmentSaleRow {
  return {
    saleId,
    marketplace: 'depop',
    soldOn: '2026-11-20',
    shippingChargedCents: 0,
    shippingCostCents: null,
    saleItemId,
    salePriceCents: priceCents,
    costCents: null,
    brand: null,
    category: null,
    daysToSell: 0,
    itemId: `item-${saleItemId}`,
    clientId: JANE,
    clientCode: 'JR001',
    title: 'Invented wool coat',
    paid: false,
    ...more,
  };
}

function fee(saleId: string, amountCents: number, more: Partial<ProfitFeeRow> = {}): ProfitFeeRow {
  return { saleId, saleItemId: null, shippingLabel: false, amountCents, estimated: false, ...more };
}

/** `entered` names the sales whose fee lines are the payout the seller typed. */
function lines(
  rows: ConsignmentSaleRow[],
  fees: ProfitFeeRow[],
  entered: string[] = [],
  terms: ConsignmentTerms[] = [],
) {
  return saleLines(itemNets(rows, fees, new Set(entered)), terms);
}

describe('a sold item of a client', () => {
  it('is the $100 example: $10 of fees off, then $36 to the client and $54 to the seller', () => {
    expect(lines([row('s1', 'a', 100_00)], [fee('s1', 10_00)])).toEqual([
      {
        kind: 'sale',
        clientId: JANE,
        saleId: 's1',
        saleItemId: 'a',
        itemId: 'item-a',
        occurredOn: '2026-11-20',
        marketplace: 'depop',
        clientCode: 'JR001',
        title: 'Invented wool coat',
        salePriceCents: 100_00,
        shippingChargedCents: 0,
        feesCents: 10_00,
        shippingCents: 0,
        netCents: 90_00,
        clientShareBasisPoints: 4000,
        clientShareCents: 36_00,
        sellerShareCents: 54_00,
        basis: 'marketplace',
      },
    ]);
  });

  it('is the $200 example: $20 of fees off, then $90 each', () => {
    const [line] = lines([row('s1', 'a', 200_00)], [fee('s1', 20_00)]);
    expect(line).toMatchObject({
      netCents: 180_00,
      clientShareBasisPoints: 5000,
      clientShareCents: 90_00,
      sellerShareCents: 90_00,
    });
  });

  it('adds the shipping the buyer paid and takes off the label, deducted or bought outside', () => {
    const [line] = lines(
      [row('s1', 'a', 60_00, { shippingChargedCents: 8_00, shippingCostCents: 2_50 })],
      [fee('s1', 6_00), fee('s1', 7_25, { shippingLabel: true })],
    );
    expect(line).toMatchObject({
      shippingChargedCents: 8_00,
      feesCents: 6_00,
      // The marketplace's label and the one bought outside the payout.
      shippingCents: 9_75,
      netCents: 52_25,
      clientShareCents: 20_90,
      sellerShareCents: 31_35,
    });
  });

  it('gives the client nothing when fees and shipping leave a loss', () => {
    const [line] = lines([row('s1', 'a', 5_00, { shippingCostCents: 8_00 })], [fee('s1', 1_25)]);
    expect(line).toMatchObject({ netCents: -4_25, clientShareCents: 0, sellerShareCents: -4_25 });
  });

  it("leaves out the seller's own and unsorted items", () => {
    expect(lines([row('s1', 'a', 40_00, { clientId: null, clientCode: null })], [])).toEqual([]);
  });

  it('takes the terms of the day it sold', () => {
    const later: ConsignmentTerms = {
      ...STANDARD_TERMS,
      id: 'later',
      effectiveFrom: '2026-12-01',
      clientShareBasisPoints: 4500,
    };
    const sold = (soldOn: string) =>
      lines([row('s1', 'a', 100_00, { soldOn })], [fee('s1', 10_00)], [], [later])[0];
    expect(sold('2026-11-30')).toMatchObject({
      clientShareBasisPoints: 4000,
      clientShareCents: 36_00,
    });
    expect(sold('2026-12-01')).toMatchObject({
      clientShareBasisPoints: 4500,
      clientShareCents: 40_50,
    });
  });
});

describe('an item that sold before its client was added', () => {
  // The store reads such a sale as the seller's own: the row names no client, though the item
  // has a client's code by now (`SOLD_FOR_CLIENT` in store.ts).
  const before = { clientId: null, clientCode: 'JR001' };

  it("has no line: the $100 example stays the seller's whole $90", () => {
    const rows = [row('s1', 'a', 100_00, before)];
    expect(lines(rows, [fee('s1', 10_00)])).toEqual([]);
    expect(itemNets(rows, [fee('s1', 10_00)], new Set())).toMatchObject([
      { feesCents: 10_00, netCents: 90_00 },
    ]);
  });

  it('is left out of a bundle that is split, and still takes its own share of the fees', () => {
    // $60 sold for a client added by then and $40 sold before its client was: $10 of fees.
    const rows = [row('s1', 'a', 60_00), row('s1', 'b', 40_00, before)];
    const split = lines(rows, [fee('s1', 10_00)]);
    expect(split).toMatchObject([
      {
        clientId: JANE,
        salePriceCents: 60_00,
        feesCents: 6_00,
        netCents: 54_00,
        clientShareCents: 21_60,
        sellerShareCents: 32_40,
      },
    ]);
    expect(itemNets(rows, [fee('s1', 10_00)], new Set()).map((net) => net.netCents)).toEqual([
      54_00, 36_00,
    ]);
  });
});

describe('a bundle', () => {
  it('tests each item by itself: $90 and $80 in one $170 order both stay 60/40', () => {
    const split = lines(
      [row('s1', 'a', 90_00), row('s1', 'b', 80_00, { clientCode: 'JR002' })],
      [fee('s1', 17_00)],
    );
    expect(split.map((line) => line.clientShareBasisPoints)).toEqual([4000, 4000]);
    // The order's $17 of fees by sale price: $9 and $8.
    expect(split.map((line) => line.feesCents)).toEqual([9_00, 8_00]);
    expect(split.map((line) => line.clientShareCents)).toEqual([32_40, 28_80]);
    expect(split.map((line) => line.sellerShareCents)).toEqual([48_60, 43_20]);
  });

  it('splits by item when one is over $150 and one is not', () => {
    const split = lines(
      [row('s1', 'a', 160_00), row('s1', 'b', 40_00, { clientCode: 'JR002' })],
      [fee('s1', 20_00)],
    );
    expect(split.map((line) => line.clientShareBasisPoints)).toEqual([5000, 4000]);
    expect(split.map((line) => line.netCents)).toEqual([144_00, 36_00]);
    expect(split.map((line) => line.clientShareCents)).toEqual([72_00, 14_40]);
  });

  it("shares the order's fees and shipping to the cent, whoever the items are", () => {
    const rows = [
      row('s1', 'a', 33_33, { shippingChargedCents: 10_00, shippingCostCents: 4_01 }),
      row('s1', 'b', 33_33, {
        shippingChargedCents: 10_00,
        shippingCostCents: 4_01,
        clientId: SAM,
        clientCode: 'SP001',
      }),
      // The seller's own item in the same order takes its share of the fees too.
      row('s1', 'c', 33_34, {
        shippingChargedCents: 10_00,
        shippingCostCents: 4_01,
        clientId: null,
        clientCode: null,
      }),
    ];
    const nets = itemNets(rows, [fee('s1', 13_01)], new Set());
    expect(nets.reduce((total, net) => total + net.netCents, 0)).toBe(
      100_00 + 10_00 - 13_01 - 4_01,
    );
    const split = saleLines(nets, []);
    expect(split.map((line) => line.clientId)).toEqual([JANE, SAM]);
    for (const line of split) {
      expect(line.clientShareCents + line.sellerShareCents).toBe(line.netCents);
      expect(line.netCents).toBe(
        line.salePriceCents + line.shippingChargedCents - line.feesCents - line.shippingCents,
      );
    }
  });
});

describe('estimated fees', () => {
  it('flag the line as estimated, from the fee table or with no fee line at all', () => {
    const [fromTable] = lines([row('s1', 'a', 100_00)], [fee('s1', 10_00, { estimated: true })]);
    expect(fromTable).toMatchObject({ basis: 'estimated', netCents: 90_00 });
    const [unknown] = lines([row('s2', 'b', 100_00)], []);
    expect(unknown).toMatchObject({ basis: 'estimated', feesCents: 0, netCents: 100_00 });
  });

  it('give way to the payout the seller typed, which is then what is shared', () => {
    // The estimate said $10 of fees; the site paid $88.25, so the sale's fee line is $11.75.
    const [line] = lines([row('s1', 'a', 100_00)], [fee('s1', 11_75)], ['s1']);
    expect(line).toMatchObject({
      basis: 'entered',
      feesCents: 11_75,
      netCents: 88_25,
      clientShareCents: 35_30,
      sellerShareCents: 52_95,
    });
  });

  it('are still estimated when a payout was typed but the fee lines are an estimate again', () => {
    const [line] = lines([row('s1', 'a', 100_00)], [fee('s1', 10_00, { estimated: true })], ['s1']);
    expect(line).toMatchObject({ basis: 'estimated', netCents: 90_00 });
  });

  it('count a typed payout of everything the buyer paid as final, with no fees', () => {
    const [line] = lines([row('s1', 'a', 24_00)], [fee('s1', 0)], ['s1']);
    expect(line).toMatchObject({ basis: 'entered', feesCents: 0, netCents: 24_00 });
  });

  it("split a bundle's typed payout by sale price, and still take off the outside label", () => {
    // The buyer paid $126.00 and the site paid out $110.00, so the sale's fee line is $16.00.
    const split = lines(
      [
        row('s1', 'a', 90_00, { shippingChargedCents: 6_00, shippingCostCents: 5_00 }),
        row('s1', 'b', 30_00, {
          shippingChargedCents: 6_00,
          shippingCostCents: 5_00,
          clientCode: 'JR002',
        }),
      ],
      [fee('s1', 16_00)],
      ['s1'],
    );
    expect(split.map((line) => line.basis)).toEqual(['entered', 'entered']);
    // $110.00 by 90:30 is $82.50 and $27.50; the $5.00 label is $3.75 and $1.25.
    expect(split.map((line) => line.netCents)).toEqual([78_75, 26_25]);
    expect(split.map((line) => line.shippingCents)).toEqual([3_75, 1_25]);
    for (const line of split) {
      expect(line.netCents).toBe(
        line.salePriceCents + line.shippingChargedCents - line.feesCents - line.shippingCents,
      );
    }
  });
});

describe('a return after payout', () => {
  const [paid] = lines([row('s1', 'a', 100_00)], [fee('s1', 10_00)]);
  if (paid === undefined) throw new Error('no paid line');

  it("takes back both shares on the day of the return, so the client's comes off their next statement", () => {
    expect(returnLine(paid, '2026-12-09', [])).toEqual({
      ...paid,
      kind: 'return',
      occurredOn: '2026-12-09',
      salePriceCents: -100_00,
      feesCents: -10_00,
      netCents: -90_00,
      clientShareCents: -36_00,
      sellerShareCents: -54_00,
    });
  });

  it('is all the seller’s once the terms of that day say the seller covers returns', () => {
    const covers: ConsignmentTerms = {
      ...STANDARD_TERMS,
      id: 'covers',
      effectiveFrom: '2026-12-01',
      returnAfterPayout: 'seller_covers',
    };
    expect(returnLine(paid, '2026-12-09', [covers])).toMatchObject({
      kind: 'return',
      netCents: -90_00,
      clientShareBasisPoints: 0,
      clientShareCents: 0,
      sellerShareCents: -90_00,
    });
    // A return from before those terms still comes off the client's statement.
    expect(returnLine(paid, '2026-11-30', [covers]).clientShareCents).toBe(-36_00);
  });

  it('of a sale that lost money takes nothing from the client', () => {
    const [loss] = lines([row('s1', 'a', 5_00, { shippingCostCents: 8_00 })], [fee('s1', 1_25)]);
    if (loss === undefined) throw new Error('no line');
    const back = returnLine(loss, '2026-12-09', []);
    expect(back).toMatchObject({ netCents: 4_25, clientShareCents: 0, sellerShareCents: 4_25 });
    expect(Object.is(back.clientShareCents, 0)).toBe(true);
  });
});
