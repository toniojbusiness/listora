import { expect, test } from 'vitest';

import {
  dayLabel,
  itemDaysLeft,
  itemName,
  itemStateWords,
  marketplaceName,
  pickupDaysLeft,
  stillUpWords,
  tallyLine,
  wordList,
  type ClockItem,
  type ClockPickup,
} from './words.ts';

const client = {
  id: 'client-1',
  number: 1,
  name: 'Invented Name',
  codeLetters: 'JR',
  color: 'coral',
} as const;

/**
 * A value the server added after this build. The contract's sets are open, but the generated
 * types name only the known ones.
 */
const later = (value: string): never => value as never;

function pickup(changes: Partial<ClockPickup> = {}): ClockPickup {
  return {
    id: 'pickup-1',
    client,
    pickedUpOn: '2026-09-13',
    finishListingBy: '2026-09-27',
    headsUpOn: '2026-11-27',
    goesBackOn: '2026-12-12',
    day: 92,
    daysLeft: 0,
    daysOver: 2,
    daysLeftLabel: 'Due back 2 days ago',
    stage: 'give_back',
    open: true,
    listingOverdue: true,
    tally: { items: 6, toList: 1, listed: 1, archived: 0, sold: 3, returned: 1, out: 2 },
    ...changes,
  };
}

function item(changes: Partial<ClockItem> = {}): ClockItem {
  return {
    id: 'item-1',
    sku: 'LS-000001',
    clientCode: 'JR001',
    title: 'Invented Denim Jacket',
    status: 'listed',
    state: 'listed',
    stage: 'give_back',
    client,
    pickup: { id: 'pickup-1', pickedUpOn: '2026-09-13' },
    goesBackOn: '2026-12-12',
    daysLeft: 0,
    daysOver: 2,
    daysLeftLabel: 'Due back 2 days ago',
    liveOn: [],
    ...changes,
  };
}

test('a calendar day is written as sent, with its year only when that is not this year', () => {
  expect(dayLabel('2026-12-15', '2026-12-14')).toBe('Dec 15');
  expect(dayLabel('2027-03-01', '2026-12-14')).toBe('Mar 1, 2027');
  expect(dayLabel('2025-12-31', '2026-01-01')).toBe('Dec 31, 2025');
  // The first and last day of a year stay themselves: a day is never moved through a time zone.
  expect(dayLabel('2026-01-01', '2026-06-01')).toBe('Jan 1');
  expect(dayLabel('2026-12-31', '2026-06-01')).toBe('Dec 31');
  expect(dayLabel('2028-02-29', '2028-03-01')).toBe('Feb 29');
});

test('what is not a real day is shown as it came', () => {
  expect(dayLabel('2026-02-30', '2026-12-14')).toBe('2026-02-30');
  expect(dayLabel('2026-13-01', '2026-12-14')).toBe('2026-13-01');
  expect(dayLabel('soon', '2026-12-14')).toBe('soon');
  expect(dayLabel('', '2026-12-14')).toBe('');
});

test("a pickup's items in a line leave out what it has none of", () => {
  expect(tallyLine(pickup().tally)).toBe('1 to list · 1 listed · 3 sold · 1 returned');
  expect(
    tallyLine({ items: 2, toList: 0, listed: 0, archived: 2, sold: 0, returned: 0, out: 2 }),
  ).toBe('2 put away');
  expect(
    tallyLine({ items: 0, toList: 0, listed: 0, archived: 0, sold: 0, returned: 0, out: 0 }),
  ).toBe('No items yet');
});

test("a pickup's days are the server's words, and only how pressing they look is chosen here", () => {
  expect(pickupDaysLeft(pickup())).toEqual({
    label: 'Due back 2 days ago',
    icon: 'clock',
    tone: 'danger',
  });
  expect(pickupDaysLeft(pickup({ stage: 'heads_up', daysLeftLabel: '12 days left' }))).toEqual({
    label: '12 days left',
    icon: 'clock',
    tone: 'warning',
  });
  for (const stage of ['listing', 'selling', later('a_stage_added_later')] as const) {
    expect(pickupDaysLeft(pickup({ stage, daysLeftLabel: '62 days left' })).tone).toBeUndefined();
  }
  // Everything sold or went back: nothing is pressing, whatever the stage.
  expect(pickupDaysLeft(pickup({ open: false })).tone).toBeUndefined();
});

test("an item's place on the clock: only a sale looks done", () => {
  expect(itemDaysLeft(item()).tone).toBe('danger');
  expect(itemDaysLeft(item({ stage: 'heads_up' })).tone).toBe('warning');
  expect(itemDaysLeft(item({ stage: 'on_time' }))).toEqual({
    label: 'Due back 2 days ago',
    icon: 'clock',
    tone: undefined,
  });
  expect(itemDaysLeft(item({ stage: 'done', state: 'sold', daysLeftLabel: 'Sold' }))).toEqual({
    label: 'Sold',
    icon: 'check',
    tone: 'success',
  });
  expect(
    itemDaysLeft(item({ stage: 'done', state: 'returned', daysLeftLabel: 'Returned' })).tone,
  ).toBeUndefined();
  expect(itemDaysLeft(item({ stage: later('a_stage_added_later') })).tone).toBeUndefined();
});

test("an item's name and state", () => {
  expect(itemName(item())).toBe('Invented Denim Jacket');
  expect(itemName(item({ title: '  ' }))).toBe('JR001');
  const bare = item();
  delete bare.title;
  delete bare.clientCode;
  expect(itemName(bare)).toBe('Untitled item');

  const today = '2026-12-14';
  expect(itemStateWords(item({ state: 'to_list' }), today)).toBe('To list');
  expect(itemStateWords(item({ state: 'listed' }), today)).toBe('Listed');
  expect(itemStateWords(item({ state: 'archived' }), today)).toBe('Put away');
  expect(itemStateWords(item({ state: 'sold' }), today)).toBe('Sold');
  expect(itemStateWords(item({ state: 'returned', returnedOn: '2026-12-01' }), today)).toBe(
    'Returned Dec 1',
  );
  expect(itemStateWords(item({ state: 'returned' }), today)).toBe('Returned');
  expect(itemStateWords(item({ state: later('a_state_added_later') }), today)).toBe(
    'a_state_added_later',
  );
});

test('where a returned item is still up', () => {
  expect(stillUpWords(item({ state: 'returned', liveOn: ['depop'] }))).toBe('Still up on Depop');
  expect(stillUpWords(item({ state: 'returned', liveOn: ['ebay', 'poshmark'] }))).toBe(
    'Still up on eBay and Poshmark',
  );
  expect(stillUpWords(item({ state: 'returned', liveOn: ['ebay', 'vinted', 'mercari'] }))).toBe(
    'Still up on eBay, Vinted, and Mercari',
  );
  expect(stillUpWords(item({ state: 'returned', liveOn: [] }))).toBeUndefined();
  // An item still with the seller is meant to be listed.
  expect(stillUpWords(item({ state: 'listed', liveOn: ['ebay'] }))).toBeUndefined();
  expect(marketplaceName('a_site_added_later')).toBe('a_site_added_later');
  expect(marketplaceName('constructor')).toBe('constructor');
  expect(wordList([])).toBe('');
  expect(wordList(['a'])).toBe('a');
});
