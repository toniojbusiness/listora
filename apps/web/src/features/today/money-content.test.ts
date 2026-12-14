import { expect, test } from 'vitest';

import { moneyContent } from './money-content.ts';
import { QUIET_WEEK, usd } from './testing/app.ts';

const week = {
  ...QUIET_WEEK,
  sales: 3,
  itemsSold: 4,
  salesTotal: usd(90_900),
  profit: usd(72_219),
} as const;

test("a seller with clients is led with what they keep, in the server's words and amounts", () => {
  const keep = {
    label: 'You keep',
    amount: usd(56_019),
    estimated: true,
    note: "An estimate until every sale's fees are final.",
    parts: [
      { label: 'Whole shop profit', amount: usd(72_219) },
      { label: "Clients' share", amount: usd(-16_200) },
    ],
  };
  const content = moneyContent({
    thisWeek: { ...week, keep },
    lastWeek: {
      ...QUIET_WEEK,
      keep: { label: 'You keep', amount: usd(1_250), estimated: false, parts: [] },
    },
  });
  expect(content.keep).toEqual({
    title: 'You keep (estimated)',
    amount: usd(56_019),
    note: "An estimate until every sale's fees are final.",
    parts: keep.parts,
  });
  expect(content.itemsSold).toBe('4 items sold');
  expect(content.sales).toEqual(usd(90_900));
  // Last week's own figure, as sent: the two weeks are never subtracted here.
  expect(content.lastWeek).toEqual(usd(1_250));
});

test('last week is left out when the server sent no figure of the kind that leads', () => {
  const content = moneyContent({
    thisWeek: {
      ...week,
      keep: { label: 'You keep', amount: usd(100), estimated: false, parts: [] },
    },
    lastWeek: { ...QUIET_WEEK, salesTotal: usd(5_000) },
  });
  expect(content.keep?.title).toBe('You keep');
  expect(content.lastWeek).toBeUndefined();
});

test("a seller without clients is led with the sales, next to last week's sales", () => {
  const content = moneyContent({
    thisWeek: { ...week, itemsSold: 1 },
    lastWeek: { ...QUIET_WEEK, sales: 1, salesTotal: usd(4_000) },
  });
  expect(content.keep).toBeUndefined();
  expect(content.itemsSold).toBe('1 item sold');
  expect(content.lastWeek).toEqual(usd(4_000));
  expect(content.profit).toEqual(usd(72_219));
  expect(content.profitNote).toBeUndefined();
});

test('a profit the server does not know is never a number, and a partial one says so', () => {
  const unknown = { ...QUIET_WEEK, sales: 3, itemsSold: 4, salesTotal: usd(90_900) };
  expect(
    moneyContent({ thisWeek: { ...unknown, profitPendingSales: 3 }, lastWeek: QUIET_WEEK }),
  ).toMatchObject({
    profit: undefined,
    profitNote: "Shows once each sale's fees and item costs are in.",
  });
  expect(
    moneyContent({ thisWeek: { ...week, profitPendingSales: 1 }, lastWeek: QUIET_WEEK }).profitNote,
  ).toBe("Not counting 1 sale whose fees or cost aren't in yet.");
  expect(
    moneyContent({ thisWeek: { ...week, profitPendingSales: 2 }, lastWeek: QUIET_WEEK }).profitNote,
  ).toBe("Not counting 2 sales whose fees or costs aren't in yet.");
});

test('the summary has something to say when either week had a sale or moved what she keeps', () => {
  expect(moneyContent({ thisWeek: QUIET_WEEK, lastWeek: QUIET_WEEK }).hasSales).toBe(false);
  expect(
    moneyContent({ thisWeek: QUIET_WEEK, lastWeek: { ...QUIET_WEEK, sales: 1 } }).hasSales,
  ).toBe(true);
  // A return after payout, in a week with no sale.
  const returned = { label: 'You keep', amount: usd(-1_200), estimated: false, parts: [] };
  expect(
    moneyContent({ thisWeek: { ...QUIET_WEEK, keep: returned }, lastWeek: QUIET_WEEK }).hasSales,
  ).toBe(true);
});
