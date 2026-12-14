import { describe, expect, it } from 'vitest';

import type { ConsignmentLine } from './lines.ts';
import { restockPace } from './supplies.ts';
import { takeHome } from './take-home.ts';

function line(sellerShareCents: number, more: Partial<ConsignmentLine> = {}): ConsignmentLine {
  const clientShareCents = more.clientShareCents ?? Math.round((sellerShareCents * 2) / 3);
  return {
    kind: 'sale',
    clientId: 'client-jane',
    saleId: 'sale',
    saleItemId: 'sale-item',
    itemId: 'item',
    occurredOn: '2026-11-12',
    marketplace: 'depop',
    clientCode: 'JR001',
    title: null,
    salePriceCents: 0,
    shippingChargedCents: 0,
    feesCents: 0,
    shippingCents: 0,
    netCents: sellerShareCents + clientShareCents,
    clientShareBasisPoints: 4000,
    clientShareCents,
    sellerShareCents,
    basis: 'marketplace',
    ...more,
  };
}

describe("the seller's take-home for a month", () => {
  it("is the seller's shares plus the own items' profit, minus supplies", () => {
    expect(
      takeHome({
        lines: [line(54_00), line(90_00, { clientShareCents: 90_00 })],
        ownSales: [{ netProfitCents: 21_50, estimated: false }],
        suppliesCents: 18_75,
      }),
    ).toEqual({
      clientItemsSold: 2,
      sellerShareCents: 144_00,
      clientShareCents: 126_00,
      ownItemsSold: 1,
      ownProfitCents: 21_50,
      suppliesCents: 18_75,
      takeHomeCents: 146_75,
      estimated: false,
    });
  });

  it('loses a paid sale returned in the month, and does not count it as an item sold', () => {
    const result = takeHome({
      lines: [line(54_00), line(-54_00, { kind: 'return', clientShareCents: -36_00 })],
      ownSales: [],
      suppliesCents: 0,
    });
    expect(result).toMatchObject({ clientItemsSold: 1, sellerShareCents: 0, takeHomeCents: 0 });
  });

  it('can be a loss in a month of supplies and no sales', () => {
    expect(takeHome({ lines: [], ownSales: [], suppliesCents: 40_00 }).takeHomeCents).toBe(-40_00);
  });

  it('is an estimate while any sale it counts has estimated fees', () => {
    expect(
      takeHome({ lines: [line(54_00, { basis: 'estimated' })], ownSales: [], suppliesCents: 0 })
        .estimated,
    ).toBe(true);
    expect(
      takeHome({
        lines: [line(54_00, { basis: 'entered' })],
        ownSales: [{ netProfitCents: 1, estimated: true }],
        suppliesCents: 0,
      }).estimated,
    ).toBe(true);
    expect(
      takeHome({ lines: [line(54_00, { basis: 'entered' })], ownSales: [], suppliesCents: 0 })
        .estimated,
    ).toBe(false);
  });
});

describe('how often supplies are restocked', () => {
  it('is unknown before two restock days', () => {
    expect(restockPace([])).toEqual({
      restockDays: 0,
      lastRestockedOn: null,
      averageDaysBetween: null,
    });
    expect(restockPace(['2026-11-03', '2026-11-03'])).toEqual({
      restockDays: 1,
      lastRestockedOn: '2026-11-03',
      averageDaysBetween: null,
    });
  });

  it('is the average gap between the days supplies were bought', () => {
    // Gaps of 14, 21, and 10 days.
    expect(restockPace(['2026-10-01', '2026-11-05', '2026-10-15', '2026-11-15'])).toEqual({
      restockDays: 4,
      lastRestockedOn: '2026-11-15',
      averageDaysBetween: 15,
    });
  });
});
