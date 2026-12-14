import { expect, test } from 'vitest';

import {
  costNote,
  exportDone,
  feesNote,
  mileageDetail,
  rowResult,
  type ReportTotals,
} from './words.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

const totals = (extra: Partial<ReportTotals> = {}): ReportTotals => ({
  salesCount: 3,
  itemsSold: 3,
  revenue: usd(30000),
  shipping: usd(0),
  feesUnknownCount: 0,
  missingCostCount: 0,
  ...extra,
});

test('a number the server left out is explained, never worked out', () => {
  expect(feesNote(totals({ feesUnknownCount: 1 }))).toBe(
    "1 sale's fees aren't final from the marketplace",
  );
  expect(feesNote(totals({ feesUnknownCount: 13 }))).toBe(
    "13 sales' fees aren't final from the marketplace",
  );
  expect(costNote(totals({ missingCostCount: 1 }))).toBe('1 sold item has no cost');
  expect(costNote(totals({ missingCostCount: 2 }))).toBe('2 sold items have no cost');
});

test("a row's result is the server's profit, or what it waits for", () => {
  expect(rowResult(totals({ netProfit: usd(5400) }))).toBe('Profit $54.00');
  expect(rowResult(totals({ netProfit: usd(-250) }))).toBe('Profit -$2.50');
  expect(rowResult(totals({ feesUnknownCount: 2 }))).toBe('Profit waits for final fees');
  expect(rowResult(totals({ missingCostCount: 1 }))).toBe('Profit waits for item costs');
});

test('a seller with clients reads what she keeps of the row, in the server’s word', () => {
  const keep = { label: 'You keep', parts: [], estimated: false };
  // The whole shop's profit is known, but the row leads with her own figure.
  expect(rowResult(totals({ netProfit: usd(9000), keep: { ...keep, amount: usd(5400) } }))).toBe(
    'You keep $54.00',
  );
  expect(rowResult(totals({ netProfit: usd(9000), feesUnknownCount: 1, keep }))).toBe(
    'You keep waits for final fees',
  );
  expect(rowResult(totals({ missingCostCount: 1, keep }))).toBe('You keep waits for item costs');
});

test('the mileage line says the miles, the trips, and whose rate prices them', () => {
  const rate = { year: 2026, setBySeller: false };
  expect(mileageDetail({ miles: 0, trips: 0, rate: { ...rate, tenthCentsPerMile: 725 } })).toBe(
    '0 miles, 0 trips · 72.5¢ a mile, IRS rate',
  );
  expect(
    mileageDetail({
      miles: 1,
      trips: 1,
      rate: { year: 2026, setBySeller: true, tenthCentsPerMile: 700 },
    }),
  ).toBe('1 mile, 1 trip · 70¢ a mile, your rate');
  expect(mileageDetail({ miles: 12, trips: 3, rate: { ...rate, tenthCentsPerMile: 5 } })).toBe(
    '12 miles, 3 trips · 0.5¢ a mile, IRS rate',
  );
  expect(mileageDetail({ miles: 12, trips: 3, rate })).toBe(
    "12 miles, 3 trips · set this year's rate to price them",
  );
});

test('a download is confirmed with its name and its rows', () => {
  expect(exportDone('listora-sales-2026.csv', 1)).toBe('listora-sales-2026.csv, 1 row');
  expect(exportDone('listora-inventory.csv', 12)).toBe('listora-inventory.csv, 12 rows');
});
