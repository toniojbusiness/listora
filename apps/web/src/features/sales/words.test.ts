import { expect, test } from 'vitest';

import {
  currentPeriod,
  isLatest,
  periodDays,
  periodMonth,
  stepPeriod,
  type Period,
} from './period.ts';
import {
  calendarDay,
  categoryName,
  day,
  feeLabel,
  hasClientItem,
  isSaleSort,
  isUndone,
  itemName,
  marketplaceName,
  monthName,
  percent,
  plural,
  roi,
  SALE_SORTS,
  salesCounts,
  saleStatus,
  saleTitle,
  type Sale,
} from './words.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

function sale(items: Sale['items']): Sale {
  return {
    id: 'sale-1',
    marketplace: 'poshmark',
    items,
    soldAt: '2026-12-14T12:00:00Z',
    salePrice: usd(10000),
    detectionSource: 'manual',
    status: 'detected',
    availableActions: [],
    isDoubleSale: false,
    delistRuns: [],
    doubleSales: [],
    createdAt: '2026-12-14T12:00:00Z',
    updatedAt: '2026-12-14T12:00:00Z',
  };
}

test('a marketplace reads in its own spelling, and one this build does not know as sent', () => {
  expect(['ebay', 'depop', 'poshmark', 'mercari', 'vinted'].map(marketplaceName)).toEqual([
    'eBay',
    'Depop',
    'Poshmark',
    'Mercari',
    'Vinted',
  ]);
  expect(marketplaceName('grailed')).toBe('grailed');
  // A name of an object's own machinery is not a marketplace.
  expect(marketplaceName('constructor')).toBe('constructor');
});

test("a sale's status has the iPad's words, and only a confirmed or shipped one looks done", () => {
  expect(saleStatus('detected')).toEqual({ label: 'New', tone: 'in_progress' });
  expect(saleStatus('confirmed')).toEqual({ label: 'Confirmed', tone: 'success' });
  expect(saleStatus('shipped')).toEqual({ label: 'Shipped', tone: 'success' });
  expect(saleStatus('canceled')).toEqual({ label: 'Canceled', tone: 'neutral' });
  expect(saleStatus('returned')).toEqual({ label: 'Returned', tone: 'neutral' });
  // A status added later shows as sent and never looks done.
  expect(saleStatus('disputed')).toEqual({ label: 'disputed', tone: 'neutral' });
  expect(['detected', 'confirmed', 'shipped', 'canceled', 'returned'].map(isUndone)).toEqual([
    false,
    false,
    false,
    true,
    true,
  ]);
});

test('an item is named by its title, else its code, and a bundle says how many more', () => {
  expect(itemName({ title: ' Linen Blend Blazer ', clientCode: 'JR001' })).toBe(
    'Linen Blend Blazer',
  );
  expect(itemName({ title: '  ', clientCode: 'JR001' })).toBe('JR001');
  expect(itemName({})).toBe('Untitled item');

  const blazer = { itemId: 'i1', sku: 'AJ-000001', title: 'Linen Blend Blazer', salePrice: usd(1) };
  const jacket = { itemId: 'i2', sku: 'AJ-000002', clientCode: 'JR002', salePrice: usd(1) };
  expect(saleTitle(sale([blazer]))).toBe('Linen Blend Blazer');
  expect(saleTitle(sale([blazer, jacket, jacket]))).toBe('Linen Blend Blazer + 2 more');
  expect(hasClientItem(sale([blazer]))).toBe(false);
  expect(hasClientItem(sale([blazer, jacket]))).toBe(true);
});

test('counts read as on the iPad', () => {
  expect(salesCounts(1, 1)).toBe('1 sale');
  expect(salesCounts(15, 15)).toBe('15 sales');
  expect(salesCounts(41, 44)).toBe('41 sales, 44 items');
  expect(salesCounts(1, 2, '2026-09-15T12:00:00Z')).toBe('1 sale, 2 items, since Sep 2026');
  expect(plural(1, 'row', 'rows')).toBe('1 row');
  expect(plural(0, 'row', 'rows')).toBe('0 rows');
});

test('days and months are written as the calendar day the server meant', () => {
  expect(day('2026-12-14T12:00:00Z')).toBe('Dec 14, 2026');
  expect(calendarDay('2026-12-05')).toBe('Dec 5, 2026');
  expect(calendarDay('2026-01-01')).toBe('Jan 1, 2026');
  expect(monthName('2026-12')).toBe('December');
  expect(monthName('2026-01', true)).toBe('January 2026');
  // Text that is not a date is shown as sent, never as "Invalid Date".
  expect(calendarDay('soon')).toBe('soon');
  expect(monthName('13th')).toBe('13th');
});

test('a rate reads as a percentage', () => {
  expect(percent(4000)).toBe('40%');
  expect(percent(6670)).toBe('66.7%');
  expect(percent(10000)).toBe('100%');
  expect(roi(12550)).toBe('+125.5%');
  expect(roi(-1200)).toBe('-12%');
  expect(roi(0)).toBe('0%');
});

test("a fee is named in the marketplace's words, else by its type", () => {
  const fee = { amount: usd(612), source: 'actual' as const };
  expect(feeLabel({ ...fee, type: 'marketplace', description: 'Final value fee' })).toBe(
    'Final value fee',
  );
  expect(feeLabel({ ...fee, type: 'marketplace' })).toBe('Marketplace fee');
  expect(feeLabel({ ...fee, type: 'shipping_label', description: ' ' })).toBe('Shipping label');
  expect(feeLabel({ ...fee, type: 'other' })).toBe('Other fee');
});

test("the list's orders are the contract's, with the iPad's names", () => {
  expect(SALE_SORTS.map((sort) => sort.label)).toEqual([
    'Recently sold',
    'Date sold: oldest',
    'Price: high to low',
    'Price: low to high',
    'Profit: high to low',
  ]);
  expect(isSaleSort('profit_high')).toBe(true);
  expect(isSaleSort('cheapest')).toBe(false);
});

test('a month or a year is asked for by its first and last calendar day', () => {
  const december: Period = { range: 'month', year: 2026, month: 12 };
  expect(periodDays(december)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(periodDays({ range: 'month', year: 2026, month: 2 })).toEqual({
    from: '2026-02-01',
    to: '2026-02-28',
  });
  // A leap year's February ends on the 29th.
  expect(periodDays({ range: 'month', year: 2028, month: 2 }).to).toBe('2028-02-29');
  expect(periodDays({ range: 'month', year: 2026, month: 4 }).to).toBe('2026-04-30');
  expect(periodDays({ range: 'year', year: 2026, month: 7 })).toEqual({
    from: '2026-01-01',
    to: '2026-12-31',
  });
  expect(periodMonth({ range: 'month', year: 2026, month: 3 })).toBe('2026-03');
});

test('stepping a period crosses the year, and nothing comes after the current one', () => {
  const december: Period = { range: 'month', year: 2026, month: 12 };
  expect(stepPeriod(december, 1)).toEqual({ range: 'month', year: 2027, month: 1 });
  expect(stepPeriod({ range: 'month', year: 2026, month: 1 }, -1)).toEqual({
    range: 'month',
    year: 2025,
    month: 12,
  });
  expect(stepPeriod({ range: 'year', year: 2026, month: 5 }, -1).year).toBe(2025);

  const now = new Date(2026, 11, 14);
  expect(currentPeriod('month', now)).toEqual(december);
  expect(isLatest(december, now)).toBe(true);
  expect(isLatest(stepPeriod(december, -1), now)).toBe(false);
  expect(isLatest({ range: 'year', year: 2026, month: 1 }, now)).toBe(true);
  expect(isLatest({ range: 'year', year: 2025, month: 12 }, now)).toBe(false);
  expect(isLatest({ range: 'month', year: 2027, month: 1 }, now)).toBe(true);
});

test('a category reads in words, as on the iPad', () => {
  expect(categoryName('clothing/tops/t_shirts')).toBe('Clothing › Tops › T-shirts');
  expect(categoryName('clothing/outerwear/denim_jackets')).toBe(
    'Clothing › Outerwear › Denim jackets',
  );
  expect(categoryName('bags')).toBe('Bags');
  expect(categoryName('')).toBe('');
});
