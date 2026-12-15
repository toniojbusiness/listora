/**
 * Golden cases for the day a client the import makes counts from (month-start.ts): the first
 * of the month in the seller's time zone, and which sales that leaves the seller's own.
 */
import { describe, expect, it } from 'vitest';

import { isTimeZone, monthStartIn } from './month-start.ts';

function start(timeZone: string, at: string): { day: string; at: string } {
  const found = monthStartIn(timeZone, new Date(at));
  return { day: found.day, at: found.at.toISOString() };
}

describe('the first of the month in the seller time zone', () => {
  it.each([
    [
      'New York, mid December',
      'America/New_York',
      '2026-12-15T22:00:00Z',
      '2026-12-01T05:00:00.000Z',
    ],
    ['Los Angeles', 'America/Los_Angeles', '2026-12-15T22:00:00Z', '2026-12-01T08:00:00.000Z'],
    ['Chicago', 'America/Chicago', '2026-12-15T22:00:00Z', '2026-12-01T06:00:00.000Z'],
    ['UTC', 'UTC', '2026-12-15T22:00:00Z', '2026-12-01T00:00:00.000Z'],
    ['Berlin, ahead of UTC', 'Europe/Berlin', '2026-12-15T22:00:00Z', '2026-11-30T23:00:00.000Z'],
    ['Tokyo', 'Asia/Tokyo', '2026-12-15T22:00:00Z', '2026-11-30T15:00:00.000Z'],
    [
      'Kolkata, a half hour zone',
      'Asia/Kolkata',
      '2026-12-15T22:00:00Z',
      '2026-11-30T18:30:00.000Z',
    ],
    [
      'the zone furthest ahead',
      'Pacific/Kiritimati',
      '2026-12-15T22:00:00Z',
      '2026-11-30T10:00:00.000Z',
    ],
    ['the zone furthest behind', 'Etc/GMT+12', '2026-12-15T22:00:00Z', '2026-12-01T12:00:00.000Z'],
  ])('%s', (_name, timeZone, at, expected) => {
    expect(start(timeZone, at)).toEqual({ day: '2026-12-01', at: expected });
  });

  it('is the month the seller is in, not the month UTC is in', () => {
    // 10 pm on December 31 in New York is already January in UTC.
    expect(start('America/New_York', '2027-01-01T03:00:00Z')).toEqual({
      day: '2026-12-01',
      at: '2026-12-01T05:00:00.000Z',
    });
    // 6 am on December 1 in Tokyo is still November in UTC.
    expect(start('Asia/Tokyo', '2026-11-30T21:00:00Z')).toEqual({
      day: '2026-12-01',
      at: '2026-11-30T15:00:00.000Z',
    });
  });

  it('is the very first moment of the month, and the moment before is the month before', () => {
    expect(start('America/New_York', '2026-12-01T05:00:00.000Z').day).toBe('2026-12-01');
    expect(start('America/New_York', '2026-12-01T04:59:59.999Z').day).toBe('2026-11-01');
  });

  it('uses the clock the month began on, across a daylight saving change', () => {
    // Clocks went back on November 1, 2026: the month began on summer time, four hours behind.
    expect(start('America/New_York', '2026-11-20T15:00:00Z')).toEqual({
      day: '2026-11-01',
      at: '2026-11-01T04:00:00.000Z',
    });
    // Clocks went forward on March 8, 2026: the month began on winter time, five hours behind.
    expect(start('America/New_York', '2026-03-20T15:00:00Z')).toEqual({
      day: '2026-03-01',
      at: '2026-03-01T05:00:00.000Z',
    });
  });

  it('finds the first moment of a day whose midnight the clocks skipped', () => {
    // Paraguay's clocks went from midnight on October 1, 2017 straight to 1 am, so that month
    // began at 1 am there: the moment after 11:59 pm on September 30.
    expect(start('America/Asuncion', '2017-10-15T12:00:00Z')).toEqual({
      day: '2017-10-01',
      at: '2017-10-01T04:00:00.000Z',
    });
  });
});

describe('which sales count for a client added at the start of the month', () => {
  // The rule every statement reads (SOLD_FOR_CLIENT in @listora/sales): the client was added on
  // or before the moment of the sale.
  const added = monthStartIn('America/New_York', new Date('2026-12-15T22:00:00Z')).at;
  const counts = (soldAt: string): boolean => added.getTime() <= new Date(soldAt).getTime();

  it('leaves a sale on the last day of the month before with the seller', () => {
    // 11:59 pm on November 30 in New York.
    expect(counts('2026-12-01T04:59:59Z')).toBe(false);
    expect(counts('2026-11-30T17:00:00Z')).toBe(false);
  });

  it('counts a sale from the first moment of the month on', () => {
    // Midnight on December 1 in New York, then later that day, then the day of the import.
    expect(counts('2026-12-01T05:00:00Z')).toBe(true);
    expect(counts('2026-12-01T20:00:00Z')).toBe(true);
    expect(counts('2026-12-15T21:00:00Z')).toBe(true);
  });

  it('counts by the seller time zone, not by UTC', () => {
    // 9 pm on November 30 in New York is December 1 in UTC: still the seller's own.
    expect(counts('2026-12-01T02:00:00Z')).toBe(false);
    // In Tokyo the month began nine hours before UTC's: a sale at 8 am on December 1 there counts.
    const tokyo = monthStartIn('Asia/Tokyo', new Date('2026-12-15T22:00:00Z')).at;
    expect(tokyo.getTime() <= new Date('2026-11-30T23:00:00Z').getTime()).toBe(true);
  });
});

describe('a time zone the runtime knows', () => {
  it('tells one from a name that is none', () => {
    expect(isTimeZone('America/New_York')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });

  it('refuses to count days in one it does not know', () => {
    expect(() => monthStartIn('Mars/Olympus', new Date('2026-12-15T22:00:00Z'))).toThrow(
      RangeError,
    );
  });
});
