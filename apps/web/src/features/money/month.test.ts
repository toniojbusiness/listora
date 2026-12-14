import { expect, test } from 'vitest';

import {
  currentMonthIn,
  isMonth,
  monthNameOf,
  monthOfDay,
  monthTitle,
  shiftMonth,
  shortDayText,
  todayIn,
  yearOf,
} from './month.ts';

test("today and this month are the seller's, in their time zone", () => {
  // 3 am UTC on December 1 is still November 30 in New York, and already December 1 in Paris.
  const now = new Date('2026-12-01T03:00:00Z');
  expect(todayIn('America/New_York', now)).toBe('2026-11-30');
  expect(currentMonthIn('America/New_York', now)).toBe('2026-11');
  expect(todayIn('Europe/Paris', now)).toBe('2026-12-01');
  expect(currentMonthIn('Europe/Paris', now)).toBe('2026-12');
  expect(monthOfDay('2026-12-14')).toBe('2026-12');
});

test('a month steps to the ones around it, across a year', () => {
  expect(shiftMonth('2026-11', 1)).toBe('2026-12');
  expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  expect(shiftMonth('2026-03', -14)).toBe('2025-01');
  expect(shiftMonth('not a month', 1)).toBe('not a month');
});

test('only a month as the contract writes it is a month', () => {
  expect(isMonth('2026-11')).toBe(true);
  expect(isMonth('2026-13')).toBe(false);
  expect(isMonth('2026-1')).toBe(false);
  expect(isMonth('2026-11-01')).toBe(false);
  expect(isMonth(null)).toBe(false);
  expect(isMonth(undefined)).toBe(false);
});

test('a month and a day are written out as on the iPad', () => {
  expect(monthNameOf('2026-11')).toBe('November');
  expect(monthTitle('2026-11')).toBe('November 2026');
  expect(monthTitle('soon')).toBe('soon');
  expect(yearOf('2026-11')).toBe(2026);
  expect(yearOf('2026-11-20')).toBe(2026);
  expect(yearOf('soon')).toBeUndefined();
  // The year is left out only for a day of the year the screen is about.
  expect(shortDayText('2026-11-20', 2026)).toBe('Nov 20');
  expect(shortDayText('2025-11-20', 2026)).toBe('Nov 20, 2025');
  expect(shortDayText('2026-12-05')).toBe('Dec 5, 2026');
  // Never another day than the one sent.
  expect(shortDayText('2026-02-31', 2026)).toBe('2026-02-31');
  expect(shortDayText('yesterday')).toBe('yesterday');
});
