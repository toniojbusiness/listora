import { expect, test } from 'vitest';

import { saleLine, summary, supplies, totals, usd, without } from './testing/fixtures.ts';
import {
  blockerTitle,
  canPay,
  clientHeading,
  clientLabel,
  isEstimated,
  itemsText,
  lineMarks,
  lineName,
  lineOccurred,
  marketplaceName,
  paidWithText,
  paydayEstimatedText,
  payoutMethodText,
  rateText,
  restockPace,
  restocksText,
  sitePayoutLabel,
  standing,
} from './words.ts';

test('a rate, a count, a marketplace, and a client read as on the iPad', () => {
  expect(rateText(4000)).toBe('40%');
  expect(rateText(5000)).toBe('50%');
  expect(rateText(3750)).toBe('37.5%');
  expect(rateText(3333)).toBe('33.33%');
  expect(rateText(5)).toBe('0.05%');
  expect(itemsText(1)).toBe('1 item');
  expect(itemsText(3)).toBe('3 items');
  expect(marketplaceName('ebay')).toBe('eBay');
  expect(marketplaceName('poshmark')).toBe('Poshmark');
  // A marketplace added after this build shows as sent, and a name of Object's is no marketplace.
  expect(marketplaceName('newsite')).toBe('newsite');
  expect(marketplaceName('constructor')).toBe('constructor');
  expect(clientLabel({ number: 3 })).toBe('Client 3');
  expect(
    clientHeading({ id: 'c', number: 1, name: 'Invented Name', codeLetters: 'IN', color: 'coral' }),
  ).toBe('Client 1 - Invented Name - IN');
  expect(payoutMethodText({ label: 'Venmo', handle: '@invented' })).toBe('Venmo @invented');
  expect(payoutMethodText({ label: 'Cash' })).toBe('Cash');
  expect(payoutMethodText(undefined)).toBeUndefined();
});

test('where a statement stands, in a few words', () => {
  expect(standing(summary())).toEqual({ label: 'Owed', tone: 'action_needed' });
  expect(
    standing(summary({ payBlocker: 'estimated_lines', totals: totals({ estimatedCount: 2 }) })),
  ).toEqual({ label: '2 estimated', tone: 'action_needed' });
  expect(standing(summary({ payBlocker: 'nothing_owed' }))).toEqual({
    label: 'Nothing owed',
    tone: 'neutral',
  });
  expect(standing(summary({ payBlocker: 'no_lines' })).label).toBe('Nothing owed');
  // A reason added after this build still stops the payout.
  expect(standing(summary({ payBlocker: 'on_hold' as never })).label).toBe("Can't be paid yet");
  // Only a payout the seller marked looks done.
  expect(
    standing(
      summary({
        status: 'paid',
        payout: { paidOn: '2026-12-05', amount: usd(36_00), markedAt: '2026-12-05T18:00:00Z' },
      }),
    ),
  ).toEqual({ label: 'Paid Dec 5', tone: 'success' });
  expect(
    standing(summary({ month: '2026-11', status: 'settled', settledByMonth: '2026-12' })),
  ).toEqual({ label: 'Settled in December', tone: 'neutral' });
  // A status added after this build is shown as sent, as closed.
  expect(standing(summary({ status: 'disputed' as never }))).toEqual({
    label: 'disputed',
    tone: 'neutral',
  });
});

test('"Mark paid" is offered only for an open statement with nothing in the way', () => {
  expect(canPay(summary())).toBe(true);
  expect(canPay(summary({ payBlocker: 'estimated_lines' }))).toBe(false);
  expect(canPay(summary({ payBlocker: 'on_hold' as never }))).toBe(false);
  expect(canPay(summary({ status: 'paid' }))).toBe(false);
  expect(canPay(summary({ status: 'settled' }))).toBe(false);
  expect(canPay(summary({ status: 'disputed' as never }))).toBe(false);
  expect(blockerTitle('estimated_lines')).toBe('Not ready to pay');
  expect(blockerTitle('no_lines')).toBe('Nothing sold');
  expect(blockerTitle('nothing_owed')).toBe('Nothing to pay');
  expect(blockerTitle('on_hold')).toBe("Can't be paid yet");
});

test("a line's name, day, and marks", () => {
  const line = saleLine();
  expect(lineName(line)).toBe('Linen Blend Blazer');
  expect(lineName(saleLine({ title: '  ' }))).toBe('QAB001');
  expect(lineName(without(line, 'title', 'clientCode'))).toBe('Untitled item');
  expect(lineOccurred(line, 2026)).toBe('Sold Dec 14 on Poshmark');
  expect(lineOccurred(saleLine({ kind: 'return', occurredOn: '2027-01-02' }), 2026)).toBe(
    'Returned Jan 2, 2027',
  );

  expect(lineMarks(line, 2026)).toEqual([]);
  expect(lineMarks(saleLine({ basis: 'estimated' }), 2026)).toEqual([
    { label: 'Estimated fees', tone: 'action_needed' },
  ]);
  // A basis added after this build is not final.
  expect(isEstimated(saleLine({ basis: 'guessed' as never }))).toBe(true);
  expect(isEstimated(saleLine({ basis: 'marketplace' }))).toBe(false);
  expect(
    lineMarks(
      saleLine({
        kind: 'return',
        carriedOver: true,
        paidWith: { month: '2026-12', paidOn: '2026-12-05' },
      }),
      2026,
    ).map((mark) => mark.label),
  ).toEqual(['Return', 'Carried over', 'Paid Dec 5']);
  expect(paidWithText({ month: '2026-12', paidOn: '2026-12-05' })).toBe(
    "Paid Dec 5 with December's statement",
  );
});

test("supplies and payday in words; every count is the server's", () => {
  expect(restocksText(supplies({ restockDays: 0 }))).toBe('No restock this month');
  expect(restocksText(supplies())).toBe('1 restock');
  expect(restocksText(supplies({ restockDays: 3 }))).toBe('3 restocks');
  expect(restockPace(supplies())).toBe('Last restocked Dec 2. You restock about every 14 days.');
  expect(restockPace(supplies({ averageDaysBetweenRestocks: 1 }))).toBe(
    'Last restocked Dec 2. You restock about every day.',
  );
  const once = without(supplies(), 'averageDaysBetweenRestocks');
  expect(restockPace(once)).toBe('Last restocked Dec 2.');
  expect(restockPace(without(once, 'lastRestockedOn'))).toBeUndefined();

  expect(paydayEstimatedText(0)).toBeUndefined();
  expect(paydayEstimatedText(1)).toBe(
    '1 sold item still has estimated fees. Type the payout its site showed before paying.',
  );
  expect(paydayEstimatedText(2)).toBe(
    '2 sold items still have estimated fees. Type the payout each site showed before paying.',
  );
});

test('the split’s payout is called typed, or what her corrected fees come to, as the server says', () => {
  expect(sitePayoutLabel({})).toBe('Payout you typed');
  expect(sitePayoutLabel({ sitePayoutFromCorrection: false })).toBe('Payout you typed');
  expect(sitePayoutLabel({ sitePayoutFromCorrection: true })).toBe(
    'Payout after the fees you corrected',
  );
});
