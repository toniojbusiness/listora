import { expect, test } from 'vitest';

import {
  belongs,
  cardHeightRatio,
  clientHeading,
  displayTitle,
  everyoneGroups,
  isSold,
  linedUp,
  needsCode,
  statusDisplay,
  statusLabel,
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

test("one client's items line up by code, the ones without a code first", () => {
  const items = [
    clientItem('ten', jane, 'JR010'),
    clientItem('thousand', jane, 'JR1000'),
    clientItem('two', jane, 'JR002'),
    clientItem('first uncoded', jane, undefined),
    clientItem('second uncoded', jane, undefined),
  ];
  expect(linedUp(items, { kind: 'client', clientId: jane.id }).map((entry) => entry.title)).toEqual(
    ['first uncoded', 'second uncoded', 'two', 'ten', 'thousand'],
  );
  // Every other list keeps the server's order.
  expect(linedUp(items, { kind: 'clients' })).toBe(items);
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
