import { describe, expect, it } from 'vitest';

import {
  daysBetween,
  isMonth,
  monthFirstDay,
  monthLastDay,
  monthOf,
  monthsThrough,
  nextMonth,
} from './month.ts';

describe('months', () => {
  it('are YYYY-MM from 2000 to 2100', () => {
    expect(isMonth('2026-12')).toBe(true);
    expect(isMonth('2000-01')).toBe(true);
    expect(isMonth('2100-12')).toBe(true);
    for (const bad of ['1999-12', '2101-01', '2026-13', '2026-00', '2026-1', '2026-12-01', '']) {
      expect(isMonth(bad), bad).toBe(false);
    }
  });

  it('know their first and last day, leap years included', () => {
    expect(monthOf('2026-12-13')).toBe('2026-12');
    expect(monthFirstDay('2026-12')).toBe('2026-12-01');
    expect(monthLastDay('2026-12')).toBe('2026-12-31');
    expect(monthLastDay('2026-11')).toBe('2026-11-30');
    expect(monthLastDay('2027-02')).toBe('2027-02-28');
    expect(monthLastDay('2028-02')).toBe('2028-02-29');
  });

  it('follow one another across a year', () => {
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2027-01')).toBe('2027-02');
    expect(monthsThrough('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(monthsThrough('2026-12', '2026-12')).toEqual(['2026-12']);
    expect(monthsThrough('2027-01', '2026-12')).toEqual([]);
  });

  it('count the days between two days', () => {
    expect(daysBetween('2026-12-01', '2026-12-13')).toBe(12);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    // Across a daylight-saving change, where a local day is not 24 hours.
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2);
  });
});
