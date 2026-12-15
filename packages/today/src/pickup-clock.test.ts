import { describe, expect, it } from 'vitest';

import {
  addDays,
  dayIn,
  daysBetween,
  daysLeftLabel,
  EMPTY_TALLY,
  isDay,
  isOpenPickup,
  isStillOut,
  isTimeZone,
  pickupClock,
  pickupItemStage,
  pickupItemState,
  PICKUP_RULES,
  tallied,
  type PickupItemFact,
} from './pickup-clock.ts';

describe('calendar days', () => {
  it('knows a real day from one that is not', () => {
    expect(isDay('2026-12-01')).toBe(true);
    expect(isDay('2028-02-29')).toBe(true);
    expect(isDay('2026-02-29')).toBe(false);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('2026-1-5')).toBe(false);
    expect(isDay('12/01/2026')).toBe(false);
    expect(isDay('')).toBe(false);
  });

  it('adds days across month ends, year ends, and leap days', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-06-15', 0)).toBe('2026-06-15');
  });

  it('adds a whole day across a clock change, when a local day is 23 or 25 hours long', () => {
    // US clocks: forward on 2026-03-08, back on 2026-11-01.
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02');
    expect(daysBetween('2026-03-01', '2026-03-31')).toBe(30);
    expect(daysBetween('2026-10-25', '2026-11-08')).toBe(14);
  });

  it('counts days between two days, either way', () => {
    expect(daysBetween('2026-12-01', '2026-12-01')).toBe(0);
    expect(daysBetween('2026-12-01', '2027-03-01')).toBe(90);
    expect(daysBetween('2027-03-01', '2026-12-01')).toBe(-90);
    expect(daysBetween('2027-12-01', '2028-03-01')).toBe(91);
  });

  it('refuses a day that is not one', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
    expect(() => daysBetween('yesterday', '2026-12-01')).toThrow(RangeError);
  });
});

describe("the seller's today", () => {
  it('is the calendar day in their time zone, not the server’s', () => {
    // One instant, three calendar days apart at the extremes.
    const instant = new Date('2026-03-01T05:30:00.000Z');
    expect(dayIn('UTC', instant)).toBe('2026-03-01');
    expect(dayIn('America/Los_Angeles', instant)).toBe('2026-02-28');
    expect(dayIn('America/New_York', instant)).toBe('2026-03-01');
    expect(dayIn('Asia/Tokyo', instant)).toBe('2026-03-01');
    expect(dayIn('Pacific/Kiritimati', new Date('2026-03-01T11:00:00.000Z'))).toBe('2026-03-02');
    expect(dayIn('Pacific/Pago_Pago', new Date('2026-03-01T10:00:00.000Z'))).toBe('2026-02-28');
  });

  it('turns over at the seller’s midnight', () => {
    expect(dayIn('America/Chicago', new Date('2026-12-15T05:59:59.000Z'))).toBe('2026-12-14');
    expect(dayIn('America/Chicago', new Date('2026-12-15T06:00:00.000Z'))).toBe('2026-12-15');
  });

  it('follows the clock change', () => {
    // New York is UTC-5 in winter and UTC-4 in summer.
    expect(dayIn('America/New_York', new Date('2026-01-15T04:30:00.000Z'))).toBe('2026-01-14');
    expect(dayIn('America/New_York', new Date('2026-07-15T04:30:00.000Z'))).toBe('2026-07-15');
  });

  it('knows an IANA time zone from a made-up one', () => {
    expect(isTimeZone('America/New_York')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});

describe('the clock of a pickup', () => {
  const pickedUpOn = '2026-12-01';
  const on = (today: string) => pickupClock(pickedUpOn, today);

  it('has the rules the seller chose: 2 weeks to list, a heads-up at day 75, back at day 90', () => {
    expect(PICKUP_RULES).toMatchObject({ finishListingDays: 14, headsUpDay: 75, giveBackDay: 90 });
  });

  it('starts on the pickup day with the three dates that follow from it', () => {
    expect(on('2026-12-01')).toEqual({
      pickedUpOn: '2026-12-01',
      finishListingBy: '2026-12-15',
      headsUpOn: '2027-02-14',
      goesBackOn: '2027-03-01',
      day: 0,
      daysLeft: 90,
      daysOver: 0,
      stage: 'listing',
    });
  });

  it('is in its listing days through day 14, and selling from day 15', () => {
    expect(on('2026-12-14')).toMatchObject({ day: 13, daysLeft: 77, stage: 'listing' });
    expect(on('2026-12-15')).toMatchObject({ day: 14, daysLeft: 76, stage: 'listing' });
    expect(on('2026-12-16')).toMatchObject({ day: 15, daysLeft: 75, stage: 'selling' });
  });

  it('gives the heads-up from day 75, not a day sooner', () => {
    expect(on('2027-02-13')).toMatchObject({ day: 74, daysLeft: 16, stage: 'selling' });
    expect(on('2027-02-14')).toMatchObject({ day: 75, daysLeft: 15, stage: 'heads_up' });
    expect(on('2027-02-28')).toMatchObject({ day: 89, daysLeft: 1, stage: 'heads_up' });
  });

  it('goes back on day 90, and counts the days since', () => {
    expect(on('2027-03-01')).toMatchObject({
      day: 90,
      daysLeft: 0,
      daysOver: 0,
      stage: 'give_back',
    });
    expect(on('2027-03-02')).toMatchObject({
      day: 91,
      daysLeft: 0,
      daysOver: 1,
      stage: 'give_back',
    });
    expect(on('2027-06-01')).toMatchObject({ daysLeft: 0, daysOver: 92, stage: 'give_back' });
  });

  it('lands on the right days whatever the months between are long', () => {
    // 90 days from the end of November ends on the last day of February, or on leap day.
    expect(pickupClock('2026-11-30', '2026-11-30').goesBackOn).toBe('2027-02-28');
    expect(pickupClock('2027-11-30', '2027-11-30').goesBackOn).toBe('2028-02-28');
    expect(pickupClock('2027-12-01', '2027-12-01').goesBackOn).toBe('2028-02-29');
    // 14 days from the end of a 31-, 30-, 28-, and 29-day month.
    expect(pickupClock('2026-01-31', '2026-01-31').finishListingBy).toBe('2026-02-14');
    expect(pickupClock('2026-04-30', '2026-04-30').finishListingBy).toBe('2026-05-14');
    expect(pickupClock('2026-02-28', '2026-02-28').finishListingBy).toBe('2026-03-14');
    expect(pickupClock('2028-02-29', '2028-02-29').finishListingBy).toBe('2028-03-14');
    // Across the year's end.
    expect(pickupClock('2026-12-31', '2026-12-31')).toMatchObject({
      finishListingBy: '2027-01-14',
      headsUpOn: '2027-03-16',
      goesBackOn: '2027-03-31',
    });
    // Day 75 from a leap day.
    expect(pickupClock('2028-02-29', '2028-02-29').headsUpOn).toBe('2028-05-14');
  });

  it('counts the same 90 days across a clock change', () => {
    // 2026-01-10 to 2026-04-10 spans the US change of 2026-03-08: still 90 days.
    expect(pickupClock('2026-01-10', '2026-04-10')).toMatchObject({ day: 90, stage: 'give_back' });
    expect(pickupClock('2026-01-10', '2026-04-09')).toMatchObject({ day: 89, daysLeft: 1 });
  });

  it('reads one instant as two different days in two time zones, a day apart on the clock', () => {
    // 05:30 UTC on the day it goes back: already that day in New York, the evening before in
    // Los Angeles, where the item still has a day.
    const instant = new Date('2027-03-01T05:30:00.000Z');
    expect(pickupClock(pickedUpOn, dayIn('America/New_York', instant))).toMatchObject({
      daysLeft: 0,
      stage: 'give_back',
    });
    expect(pickupClock(pickedUpOn, dayIn('America/Los_Angeles', instant))).toMatchObject({
      daysLeft: 1,
      stage: 'heads_up',
    });
  });

  it('crosses day 14 and day 75 at the seller’s midnight', () => {
    const zone = 'America/Chicago';
    const before = new Date('2026-12-16T05:59:00.000Z');
    const after = new Date('2026-12-16T06:00:00.000Z');
    expect(pickupClock(pickedUpOn, dayIn(zone, before)).stage).toBe('listing');
    expect(pickupClock(pickedUpOn, dayIn(zone, after)).stage).toBe('selling');
    expect(pickupClock(pickedUpOn, dayIn(zone, new Date('2027-02-14T05:59:00.000Z'))).stage).toBe(
      'selling',
    );
    expect(pickupClock(pickedUpOn, dayIn(zone, new Date('2027-02-14T06:00:00.000Z'))).stage).toBe(
      'heads_up',
    );
  });

  it('gives a pickup dated ahead its full 90 days and more', () => {
    expect(on('2026-11-29')).toMatchObject({
      day: -2,
      daysLeft: 92,
      daysOver: 0,
      stage: 'listing',
    });
  });

  it('says the days left in words', () => {
    expect(daysLeftLabel(on('2026-12-29'))).toBe('62 days left');
    expect(daysLeftLabel(on('2027-02-28'))).toBe('1 day left');
    expect(daysLeftLabel(on('2027-03-01'))).toBe('Goes back today');
    expect(daysLeftLabel(on('2027-03-02'))).toBe('Due back yesterday');
    expect(daysLeftLabel(on('2027-03-04'))).toBe('Due back 3 days ago');
  });
});

describe('an item on the clock', () => {
  const fact = (values: Partial<PickupItemFact>): PickupItemFact => ({
    status: 'ready',
    preArchiveStatus: null,
    returnedOn: null,
    ...values,
  });

  it('is to list, listed, sold, archived, or returned', () => {
    expect(pickupItemState(fact({ status: 'draft' }))).toBe('to_list');
    expect(pickupItemState(fact({ status: 'ready' }))).toBe('to_list');
    expect(pickupItemState(fact({ status: 'listed' }))).toBe('listed');
    expect(pickupItemState(fact({ status: 'sold_pending_delist' }))).toBe('sold');
    expect(pickupItemState(fact({ status: 'sold' }))).toBe('sold');
    expect(pickupItemState(fact({ status: 'shipped' }))).toBe('sold');
    expect(pickupItemState(fact({ status: 'archived', preArchiveStatus: 'ready' }))).toBe(
      'archived',
    );
    expect(pickupItemState(fact({ status: 'archived', preArchiveStatus: 'listed' }))).toBe(
      'archived',
    );
    expect(pickupItemState(fact({ status: 'archived' }))).toBe('archived');
  });

  it('stays sold when it was archived after its sale', () => {
    expect(pickupItemState(fact({ status: 'archived', preArchiveStatus: 'shipped' }))).toBe('sold');
    expect(pickupItemState(fact({ status: 'archived', preArchiveStatus: 'sold' }))).toBe('sold');
  });

  it('is returned once given back, whatever its listing says', () => {
    expect(pickupItemState(fact({ status: 'listed', returnedOn: '2027-03-02' }))).toBe('returned');
    expect(pickupItemState(fact({ status: 'archived', returnedOn: '2027-03-02' }))).toBe(
      'returned',
    );
  });

  it('is still out while unsold and not given back', () => {
    expect(isStillOut('to_list')).toBe(true);
    expect(isStillOut('listed')).toBe(true);
    expect(isStillOut('archived')).toBe(true);
    expect(isStillOut('sold')).toBe(false);
    expect(isStillOut('returned')).toBe(false);
  });

  it('needs a heads-up from day 75 and goes back at day 90, unless it sold or went back', () => {
    const at = (today: string) => pickupClock('2026-12-01', today);
    expect(pickupItemStage('listed', at('2027-02-13'))).toBe('on_time');
    expect(pickupItemStage('listed', at('2027-02-14'))).toBe('heads_up');
    expect(pickupItemStage('to_list', at('2027-02-28'))).toBe('heads_up');
    expect(pickupItemStage('listed', at('2027-03-01'))).toBe('give_back');
    expect(pickupItemStage('archived', at('2027-04-01'))).toBe('give_back');
    expect(pickupItemStage('sold', at('2027-04-01'))).toBe('done');
    expect(pickupItemStage('returned', at('2027-04-01'))).toBe('done');
    expect(pickupItemStage('sold', at('2026-12-02'))).toBe('done');
  });
});

describe('a pickup’s tally', () => {
  it('counts every item once, and the ones still out', () => {
    let tally = EMPTY_TALLY;
    tally = tallied(tally, 'to_list', 2);
    tally = tallied(tally, 'listed', 3);
    tally = tallied(tally, 'archived');
    tally = tallied(tally, 'sold', 4);
    tally = tallied(tally, 'returned');
    expect(tally).toEqual({
      items: 11,
      toList: 2,
      listed: 3,
      archived: 1,
      sold: 4,
      returned: 1,
      out: 6,
    });
    expect(EMPTY_TALLY.items).toBe(0);
  });

  it('is open while it is empty or something is still out, and finished after', () => {
    expect(isOpenPickup(EMPTY_TALLY)).toBe(true);
    expect(isOpenPickup(tallied(EMPTY_TALLY, 'listed'))).toBe(true);
    expect(isOpenPickup(tallied(tallied(EMPTY_TALLY, 'sold'), 'returned'))).toBe(false);
  });
});
