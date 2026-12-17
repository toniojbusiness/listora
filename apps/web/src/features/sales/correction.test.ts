// Edit on a sale, without a screen: the form opens as the sale is, only what differs is sent,
// a day is moved without losing the sale's time of day, and the sentences say whose the
// figures are.
import { expect, test } from 'vitest';

import {
  canEdit,
  feeNote,
  feesHint,
  feesOf,
  figuresNote,
  figuresOf,
  formOf,
  historyOf,
  movedTo,
  problemIn,
} from './correction.ts';
import type { Sale } from './words.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });
const NEW_YORK = 'America/New_York';

/** An invented bundle she marked sold herself on Depop: two items, estimated fees. */
const sale: Sale = {
  id: 'sale-1',
  marketplace: 'depop',
  items: [
    { itemId: 'item-1', sku: 'AJ-000001', title: 'Invented jacket', salePrice: usd(4000) },
    { itemId: 'item-2', sku: 'AJ-000002', title: 'Invented scarf', salePrice: usd(1500) },
  ],
  // December 13, 2026, 12:20 AM in New York.
  soldAt: '2026-12-13T05:20:00Z',
  salePrice: usd(5500),
  shippingCharged: usd(500),
  fees: [{ type: 'marketplace', amount: usd(550), source: 'estimated' }],
  feesEstimated: true,
  detectionSource: 'manual',
  status: 'confirmed',
  availableActions: [],
  isDoubleSale: false,
  delistRuns: [],
  doubleSales: [],
  createdAt: '2026-12-13T05:20:00Z',
  updatedAt: '2026-12-13T05:20:00Z',
};
const now = new Date('2026-12-17T18:00:00Z');

test('the form opens as the sale is, and with nothing changed there is nothing to send', () => {
  const form = formOf(sale, NEW_YORK);
  expect(form).toEqual({
    prices: { 'item-1': 4000, 'item-2': 1500 },
    shippingCharged: 500,
    soldOn: '2026-12-13',
    fees: 550,
    labelCost: null,
    marketplace: 'depop',
  });
  expect(figuresOf(sale, form, NEW_YORK, now)).toBeUndefined();
  expect(problemIn(sale, form, '2026-12-17')).toBeUndefined();
});

test('only the figures she changed are sent, each as she typed it', () => {
  const form = formOf(sale, NEW_YORK);
  expect(
    figuresOf(sale, { ...form, prices: { ...form.prices, 'item-2': 1200 } }, NEW_YORK, now),
  ).toEqual({ items: [{ itemId: 'item-2', salePrice: usd(1200) }] });
  expect(
    figuresOf(
      sale,
      { ...form, shippingCharged: null, fees: 610, labelCost: 525, marketplace: 'poshmark' },
      NEW_YORK,
      now,
    ),
  ).toEqual({
    marketplace: 'poshmark',
    shippingCharged: usd(0),
    fees: usd(610),
    shippingCost: usd(525),
  });
  // An emptied fees field leaves the fees as they are.
  expect(figuresOf(sale, { ...form, fees: null }, NEW_YORK, now)).toBeUndefined();
});

test('where it sold is never sent for a sale Listora read from a shop', () => {
  const read: Sale = { ...sale, detectionSource: 'poll' };
  const form = { ...formOf(read, NEW_YORK), marketplace: 'poshmark' };
  expect(figuresOf(read, form, NEW_YORK, now)).toBeUndefined();
});

test('several fees are not added up: the field opens empty, and one typed amount replaces them', () => {
  const two: Sale = {
    ...sale,
    fees: [
      { type: 'marketplace', amount: usd(400), source: 'actual' },
      { type: 'payment', amount: usd(150), source: 'actual' },
    ],
    feesEstimated: false,
  };
  expect(feesOf(two)).toBeNull();
  const form = formOf(two, NEW_YORK);
  expect(form.fees).toBeNull();
  expect(figuresOf(two, form, NEW_YORK, now)).toBeUndefined();
  expect(figuresOf(two, { ...form, fees: 600 }, NEW_YORK, now)).toEqual({ fees: usd(600) });
  expect(feesHint(two)).toBe(
    "As Depop reported them. Leave this empty to keep the 2 fees on the sale's page, or type one amount to stand for them all.",
  );
});

test('a new day keeps the time of day it sold, in her time zone, and is never after now', () => {
  expect(movedTo('2026-12-13', sale.soldAt, NEW_YORK, now)).toBeUndefined();
  expect(movedTo('2026-12-10', sale.soldAt, NEW_YORK, now)).toBe('2026-12-10T05:20:00.000Z');
  // Across the end of daylight time (November 1, 2026) the same clock time is an hour later
  // in UTC before it: 12:20 AM stays on the day she picked.
  expect(movedTo('2026-10-30', sale.soldAt, NEW_YORK, now)).toBe('2026-10-30T05:20:00.000Z');
  const late = '2026-12-13T04:30:00Z'; // December 12, 11:30 PM in New York
  expect(movedTo('2026-10-30', late, NEW_YORK, now)).toBe('2026-10-31T03:30:00.000Z');
  // Today, later than now: now.
  const morning = new Date('2026-12-17T05:10:00Z');
  expect(movedTo('2026-12-17', sale.soldAt, NEW_YORK, morning)).toBe('2026-12-17T05:10:00.000Z');
});

test('a form with an empty price or a day after today is not saved', () => {
  const form = formOf(sale, NEW_YORK);
  expect(
    problemIn(sale, { ...form, prices: { 'item-1': 4000, 'item-2': null } }, '2026-12-17'),
  ).toBe('Type what each item sold for.');
  expect(problemIn(sale, { ...form, soldOn: '2026-12-18' }, '2026-12-17')).toBe(
    'Choose the day it sold, today or earlier.',
  );
  expect(problemIn(sale, { ...form, soldOn: '' }, '2026-12-17')).toBe(
    'Choose the day it sold, today or earlier.',
  );
});

test('the history is the sale’s own changes, and only once she corrected a figure', () => {
  const entry = (id: string, kind: 'item' | 'sale_check', title: string) => ({
    id,
    at: '2026-12-15T15:30:00Z',
    kind,
    source: 'you' as const,
    outcome: 'info' as const,
    title,
  });
  const explanation = {
    saleId: 'sale-1',
    marketplace: 'depop' as const,
    soldAt: sale.soldAt,
    recordedAt: sale.soldAt,
    detectionSource: 'manual' as const,
    detection: 'You marked it sold.',
    delists: [],
    entries: [
      entry('item:2', 'item', 'You changed the fees from $5.50 to $6.10'),
      entry('sale_check:1', 'sale_check', 'Checked Depop for sales'),
      entry('item:1', 'item', 'Sold on Depop'),
    ],
  };
  expect(historyOf(explanation, sale)).toEqual([]);
  expect(
    historyOf(explanation, { ...sale, correctedFigures: ['fees'] }).map((one) => one.title),
  ).toEqual(['You changed the fees from $5.50 to $6.10', 'Sold on Depop']);
});

test('Edit is offered only on a sale that stands', () => {
  expect(canEdit(sale)).toBe(true);
  expect(canEdit({ ...sale, status: 'shipped' })).toBe(true);
  expect(canEdit({ ...sale, status: 'canceled' })).toBe(false);
  expect(canEdit({ ...sale, status: 'returned' })).toBe(false);
});

test('the note says which figures the shop reported and which she corrected', () => {
  expect(figuresNote(sale)).toBeUndefined();
  expect(figuresNote({ ...sale, correctedFigures: ['shipping_cost', 'fees'] })).toBe(
    'You corrected the fees and the label cost.',
  );
  const read: Sale = { ...sale, detectionSource: 'poll' };
  expect(figuresNote(read)).toBe('Depop reported what it sold for and the day.');
  expect(figuresNote({ ...read, correctedFigures: ['sold_at', 'fees', 'shipping_charged'] })).toBe(
    'Depop reported what it sold for. You corrected the day, the shipping the buyer paid, and the fees.',
  );
  expect(feeNote({ source: 'estimated' }, sale)).toBe('Estimated');
  expect(feeNote({ source: 'actual' }, read)).toBe('From Depop');
  expect(feeNote({ source: 'actual' }, { ...read, correctedFigures: ['fees'] })).toBe(
    'Corrected by you',
  );
  expect(feesHint(sale)).toBe("Listora's estimate. Type what Depop took to make it exact.");
  expect(feesHint({ ...sale, correctedFigures: ['fees'], feesEstimated: false })).toBe(
    'As you corrected them. A later read of Depop leaves them.',
  );
});
