import { expect, test } from 'vitest';

import {
  activitySource,
  activityTone,
  binLabel,
  conditionLabel,
  countLabel,
  dayInWords,
  humanize,
  isSold,
  itemStatusLabel,
  itemTitle,
  lastChangeLine,
  marketplaceName,
  modeLabel,
  needsYou,
  noListingsNote,
  ownerLabel,
  standingLabel,
  timestampInWords,
  type ItemSummary,
  type Listing,
} from './words.ts';

const NOW = new Date('2026-12-14T12:00:00Z');

test('a status reads as on the iPad, and one this build does not know shows as sent', () => {
  expect(itemStatusLabel('ready')).toBe('Ready to list');
  expect(itemStatusLabel('sold_pending_delist')).toBe('Sold, delisting');
  expect(itemStatusLabel('on_hold')).toBe('on_hold');
  // A name every object has is still not a status.
  expect(itemStatusLabel('constructor')).toBe('constructor');
  expect(marketplaceName('ebay')).toBe('eBay');
  expect(marketplaceName('etsy')).toBe('etsy');
  expect(conditionLabel('pre_owned_good')).toBe('Pre-owned, good');
  expect(conditionLabel('mint')).toBe('mint');
});

test('a day is written as sent, with its year only when it is another year', () => {
  expect(dayInWords('2026-12-03', NOW)).toBe('Dec 3');
  expect(dayInWords('2025-12-31', NOW)).toBe('Dec 31, 2025');
  // The first and last hours of a day are still that day: no time zone moves it.
  expect(dayInWords('2026-01-01', NOW)).toBe('Jan 1');
  expect(dayInWords('2026-02-30', NOW)).toBe('2026-02-30');
  expect(dayInWords('soon', NOW)).toBe('soon');
});

test('a moment is written in words, and one that is no moment shows as sent', () => {
  expect(timestampInWords('2026-10-24T15:05:00')).toBe('Oct 24, 3:05 PM');
  expect(timestampInWords('later')).toBe('later');
});

test('an item given back says so in place of its status, unless it sold', () => {
  expect(standingLabel({ status: 'ready' }, NOW)).toBe('Ready to list');
  expect(standingLabel({ status: 'ready', returnedOn: '2026-12-03' }, NOW)).toBe('Returned Dec 3');
  expect(standingLabel({ status: 'sold', returnedOn: '2026-12-03' }, NOW)).toBe('Sold');
  expect(isSold({ status: 'shipped' })).toBe(true);
  expect(isSold({ status: 'listed' })).toBe(false);
});

test('an item on no marketplace says what comes next, and a returned one says nothing', () => {
  expect(noListingsNote({ status: 'ready' })).toBe('Not listed anywhere yet');
  expect(noListingsNote({ status: 'draft' })).toBe('Review it, then list it');
  expect(noListingsNote({ status: 'archived' })).toBeNull();
  expect(noListingsNote({ status: 'ready', returnedOn: '2026-12-03' })).toBeNull();
});

test('an item needs her when a listing failed or waits for her, the failure first', () => {
  const listing = (tone: string) =>
    ({ statusDisplay: { tone, label: 'x' } }) as ItemSummary['listings'][number];
  expect(needsYou({ listings: [listing('success')] })).toBeNull();
  expect(needsYou({ listings: [listing('action_needed')] })).toEqual({
    tone: 'action_needed',
    label: 'Needs you',
  });
  expect(needsYou({ listings: [listing('action_needed'), listing('failed')] })?.tone).toBe(
    'failed',
  );
});

test('how many items are loaded, and how many there are in all', () => {
  expect(countLabel(48, 456, true)).toBe('48 of 456 items');
  expect(countLabel(456, 456, false)).toBe('456 items');
  expect(countLabel(1, 1, false)).toBe('1 item');
  // Nothing to count; and more to load while the server has not said how many there are.
  expect(countLabel(0, 0, false)).toBeNull();
  expect(countLabel(48, undefined, true)).toBeNull();
  // A total read before the rows under it were is never less than what is loaded.
  expect(countLabel(96, 90, true)).toBe('96 of 96 items');
});

test('whose an item is, and what an item without a title is called', () => {
  expect(itemTitle(undefined)).toBe('Untitled item');
  expect(itemTitle('  ')).toBe('Untitled item');
  expect(itemTitle('Wool coat')).toBe('Wool coat');
  expect(
    ownerLabel({
      ownership: 'client',
      client: { id: 'c', number: 2, name: 'n', codeLetters: 'SP', color: 'teal' },
    }),
  ).toBe('Client 2');
  expect(ownerLabel({ ownership: 'own' })).toBe('My own');
  expect(ownerLabel({ ownership: 'unsorted' })).toBe('To sort');
  expect(humanize('navy_blue')).toBe('Navy blue');
  expect(binLabel({ id: 'b', code: 'B-12', label: 'Garage shelf 3' })).toBe(
    'B-12 · Garage shelf 3',
  );
  expect(binLabel({ id: 'b', code: 'B-12', label: 'B-12' })).toBe('B-12');
});

test('how Listora works with a marketplace', () => {
  expect(modeLabel({ marketplace: 'ebay', mode: 'api' })).toBe(
    'Listora does it for you through eBay',
  );
  expect(modeLabel({ marketplace: 'depop', mode: 'automation' })).toBe(
    'Listora does it for you in your linked Depop account',
  );
  expect(modeLabel({ marketplace: 'vinted', mode: 'assisted' })).toBe(
    'You finish each step in the Vinted app',
  );
});

test('the last change is named once it settled, in the server words', () => {
  const operation = (change: object) =>
    ({
      latestOperation: {
        kind: 'revise',
        status: 'succeeded',
        statusDisplay: { tone: 'success', label: 'Price changed (confirmed by eBay)' },
        updatedAt: '2026-10-24T15:05:00',
        ...change,
      },
    }) as Pick<Listing, 'latestOperation'>;
  expect(lastChangeLine({})).toBeNull();
  expect(lastChangeLine(operation({}))).toBe(
    'Last change: Price changed (confirmed by eBay), Oct 24, 3:05 PM',
  );
  // The status already says the listing went live.
  expect(lastChangeLine(operation({ kind: 'create' }))).toBeNull();
  expect(lastChangeLine(operation({ status: 'failed' }))).toBe('Since Oct 24, 3:05 PM');
  expect(
    lastChangeLine(operation({ status: 'needs_user_action', completedAt: '2026-10-25T09:00:00' })),
  ).toBe('Since Oct 25, 9:00 AM');
  expect(lastChangeLine(operation({ status: 'running' }))).toBeNull();
});

test('who did a step, and how it went', () => {
  expect(activitySource({ source: 'you' })).toBe('You');
  expect(activitySource({ source: 'marketplace', marketplace: 'poshmark' })).toBe('Poshmark');
  expect(activitySource({ source: 'marketplace' })).toBe('The marketplace');
  expect(activitySource({ source: 'iphone' })).toBe('Listora');
  expect(activityTone('succeeded')).toBe('success');
  expect(activityTone('waiting')).toBe('action_needed');
  // Only a confirmed outcome looks done.
  expect(activityTone('info')).toBe('neutral');
  expect(activityTone('finished')).toBe('neutral');
});
