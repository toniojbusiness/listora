import { expect, test } from 'vitest';

import {
  belongs,
  cardHeightRatio,
  clientHeading,
  displayTitle,
  everyoneGroups,
  byCode,
  isForSale,
  isSold,
  needsCode,
  shownPrice,
  soldLabel,
  statusDisplay,
  statusLabel,
  uncodedFirst,
} from './items.ts';
import { client, clientItem, item } from './testing/fixtures.ts';

const jane = client(1, 'Jane Roe', 'JR');
const sam = client(2, 'Sam Poe', 'SP', { color: 'teal' });

test('an item is named by its title, then its code, then "Untitled item"', () => {
  expect(displayTitle({ title: ' Blue jacket ', clientCode: 'JR001' })).toBe('Blue jacket');
  expect(displayTitle({ title: '  ', clientCode: 'JR001' })).toBe('JR001');
  expect(displayTitle({})).toBe('Untitled item');
  expect(clientHeading(jane)).toBe('Client 1 - Jane Roe - JR');
});

test('a status reads as on the iPad, an unknown one as sent, and only sold looks done', () => {
  expect(statusLabel({ status: 'ready' })).toBe('Ready to list');
  expect(statusLabel({ status: 'sold_pending_delist' })).toBe('Sold, delisting');
  // A status added after this build shows as sent.
  expect(statusLabel({ status: 'on_hold' as never })).toBe('on_hold');
  expect(statusDisplay({ status: 'listed' })).toEqual({ tone: 'neutral', label: 'Listed' });
  expect(statusDisplay({ status: 'shipped' })).toEqual({ tone: 'success', label: 'Shipped' });
  expect(isSold({ status: 'sold' })).toBe(true);
  expect(isSold({ status: 'archived' })).toBe(false);
});

test('an unsold item given back says so with the day, written out as sent', () => {
  expect(statusLabel({ status: 'listed', returnedOn: '2026-03-01' }, 2026)).toBe('Returned Mar 1');
  expect(statusLabel({ status: 'listed', returnedOn: '2025-12-31' }, 2026)).toBe(
    'Returned Dec 31, 2025',
  );
  expect(statusLabel({ status: 'ready', returnedOn: 'soon' }, 2026)).toBe('Returned soon');
  // A sold item stays sold.
  expect(statusLabel({ status: 'sold', returnedOn: '2026-03-01' }, 2026)).toBe('Sold');
});

test("only a client's item without a code waits for one", () => {
  expect(needsCode(clientItem('A', jane, undefined))).toBe(true);
  expect(needsCode(clientItem('A', jane, 'JR001'))).toBe(false);
  expect(needsCode(item('A', { ownership: 'own' }))).toBe(false);
});

test("Check codes lines one client's items up by code, the ones without a code first", () => {
  const items = [
    clientItem('ten', jane, 'JR010'),
    clientItem('thousand', jane, 'JR1000'),
    clientItem('two', jane, 'JR002', { status: 'sold' }),
    clientItem('first uncoded', jane, undefined),
    clientItem('second uncoded', jane, undefined),
  ];
  expect(byCode(items).map((entry) => entry.title)).toEqual([
    'first uncoded',
    'second uncoded',
    'two',
    'ten',
    'thousand',
  ]);
});

test("a page keeps the server's order, with the ones for sale that wait for a code first", () => {
  // As the server sends a client's page: for sale by code and the uncoded after them, then
  // sold with the newest sale first, then given back.
  const items = [
    clientItem('ten', jane, 'JR010'),
    clientItem('thousand', jane, 'JR1000'),
    clientItem('uncoded', jane, undefined),
    clientItem('sold last week', jane, 'JR002', { status: 'shipped' }),
    clientItem('sold before, no code', jane, undefined, { status: 'sold' }),
    clientItem('given back', jane, 'JR001', { returnedOn: '2026-12-02' }),
    clientItem('given back, no code', jane, undefined, { returnedOn: '2026-12-02' }),
  ];
  expect(uncodedFirst(items).map((entry) => entry.title)).toEqual([
    'uncoded',
    'ten',
    'thousand',
    'sold last week',
    'sold before, no code',
    'given back',
    'given back, no code',
  ]);
  // No item of the seller's own waits for a code: the list is the server's.
  const own = [item('a', { ownership: 'own' }), item('b', { ownership: 'own', status: 'sold' })];
  expect(uncodedFirst(own)).toEqual(own);
});

test('for sale is a draft, ready, or listed item that was not given back', () => {
  expect(isForSale({ status: 'draft' })).toBe(true);
  expect(isForSale({ status: 'listed' })).toBe(true);
  expect(isForSale({ status: 'listed', returnedOn: '2026-12-02' })).toBe(false);
  expect(isForSale({ status: 'sold' })).toBe(false);
  expect(isForSale({ status: 'archived' })).toBe(false);
});

test('a sold item says what it sold for and the day it sold', () => {
  const sale = {
    soldAt: '2026-12-07T15:00:00.000Z',
    salePrice: { amountCents: 4200, currency: 'USD' },
  } as const;
  const listPrice = { amountCents: 4800, currency: 'USD' } as const;
  expect(soldLabel({ status: 'sold', sale }, 2026, 'UTC')).toBe('Sold Dec 7');
  expect(soldLabel({ status: 'shipped', sale }, 2027, 'UTC')).toBe('Sold Dec 7, 2026');
  // The day is the computer's own: late on Dec 7 in New York is already Dec 8 in UTC.
  const late = { ...sale, soldAt: '2026-12-08T03:30:00.000Z' };
  expect(soldLabel({ status: 'sold', sale: late }, 2026, 'America/New_York')).toBe('Sold Dec 7');
  expect(soldLabel({ status: 'sold', sale: late }, 2026, 'UTC')).toBe('Sold Dec 8');
  // No sale recorded yet, or a day that is not one: sold all the same.
  expect(soldLabel({ status: 'sold' })).toBe('Sold');
  expect(soldLabel({ status: 'sold', sale: { ...sale, soldAt: 'soon' } })).toBe('Sold');

  expect(statusLabel({ status: 'sold', sale }, 2026, 'UTC')).toBe('Sold Dec 7');
  expect(statusLabel({ status: 'shipped', sale }, 2026, 'UTC')).toBe('Shipped, sold Dec 7');
  expect(statusLabel({ status: 'sold_pending_delist', sale }, 2026, 'UTC')).toBe(
    'Sold Dec 7, delisting',
  );
  expect(statusLabel({ status: 'shipped' }, 2026, 'UTC')).toBe('Shipped');

  expect(shownPrice({ status: 'sold', sale, listPrice })).toEqual(sale.salePrice);
  expect(shownPrice({ status: 'sold', listPrice })).toEqual(listPrice);
  // A sale that was undone is not on an item that is for sale again; were it, the list price shows.
  expect(shownPrice({ status: 'listed', sale, listPrice })).toEqual(listPrice);
  expect(shownPrice({ status: 'draft' })).toBeUndefined();
});

test('an item belongs to the list of whose it is', () => {
  const janes = clientItem('A', jane, 'JR001');
  expect(belongs(janes, { kind: 'clients' })).toBe(true);
  expect(belongs(janes, { kind: 'client', clientId: jane.id })).toBe(true);
  expect(belongs(janes, { kind: 'client', clientId: sam.id })).toBe(false);
  expect(belongs(item('B', { ownership: 'own' }), { kind: 'own' })).toBe(true);
  expect(belongs(item('C'), { kind: 'unsorted' })).toBe(true);
  expect(belongs(item('D', { ownership: 'on_loan' as never }), { kind: 'unsorted' })).toBe(true);
});

test("Everyone's groups: each client by number, one with no items too, then My own", () => {
  const mo = {
    id: 'client-9',
    number: 9,
    name: 'Mo Vance',
    codeLetters: 'MV',
    color: 'violet' as const,
  };
  const groups = everyoneGroups(
    [sam, jane],
    [
      clientItem('a', jane, 'JR001'),
      clientItem('b', jane, 'JR002'),
      // A client added a moment ago elsewhere: read with the items, not yet with the clients.
      item('c', { ownership: 'client', client: mo, clientCode: 'MV001' }),
    ],
    [item('mine', { ownership: 'own' })],
  );
  expect(
    groups.map((group) => [group.client?.number, group.items.map((entry) => entry.title)]),
  ).toEqual([
    [1, ['a', 'b']],
    [2, []],
    [9, ['c']],
    [undefined, ['mine']],
  ]);
});

test("a card's height follows its photo, held between 1:2 and 2:1", () => {
  const photo = (width: number, height: number) =>
    ({ coverPhoto: { width, height } }) as Parameters<typeof cardHeightRatio>[0];
  expect(cardHeightRatio({})).toBeCloseTo(1.75);
  expect(cardHeightRatio(photo(1000, 1000))).toBeCloseTo(1.5);
  expect(cardHeightRatio(photo(4000, 1000))).toBeCloseTo(1);
  expect(cardHeightRatio(photo(1000, 4000))).toBeCloseTo(2.5);
});
