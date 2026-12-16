/**
 * The rule for reading an open app's marketplaces again (docs/features/sync.md, "While the app
 * stays open"), without a database: how long each wait is and how the waits of different shops
 * spread, and which reads fit in what is spare of the seller's runs. The reads the dispatcher
 * asks a device for are in open-app-reads.int.test.ts.
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { DEFAULT_LIMITS } from '../profiles.ts';
import {
  OPEN_APP_READ_INTERVAL_MS,
  OPEN_APP_RUN_SHARE,
  openAppReadDelayMs,
  openAppReadDue,
  openAppReadsThatFit,
  PHONE_WAITING_WINDOW_MS,
  type RunUsage,
} from './open-app-reads.ts';
import { PHONE_WAIT_MAX_SECONDS } from './work.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const [MIN, MAX] = OPEN_APP_READ_INTERVAL_MS;

const usage = (hour: [number, number], day: [number, number] = hour): RunUsage => ({
  hour: { runs: hour[0], saleChecks: hour[1] },
  day: { runs: day[0], saleChecks: day[1] },
});
const NOTHING_USED = usage([0, 0]);

describe('how often an open app is read again', () => {
  it('waits between 10 and 15 minutes, whatever the shop and the time', () => {
    expect([MIN, MAX]).toEqual([10 * MINUTE, 15 * MINUTE]);
    const since = Date.UTC(2026, 11, 15, 19, 22, 48);
    for (let index = 0; index < 2_000; index += 1) {
      const delay = openAppReadDelayMs(randomUUID(), new Date(since + index * 7_919));
      expect(delay).toBeGreaterThanOrEqual(MIN);
      expect(delay).toBeLessThan(MAX);
    }
  });

  it('spreads shops read in the same moment across the whole interval', () => {
    const since = new Date(Date.UTC(2026, 11, 15, 19, 0, 0));
    // How many of 1,000 shops come due in each minute after the tenth.
    const perMinute = [0, 0, 0, 0, 0];
    for (let index = 0; index < 1_000; index += 1) {
      const minute = Math.floor((openAppReadDelayMs(randomUUID(), since) - MIN) / MINUTE);
      perMinute[minute] = (perMinute[minute] ?? 0) + 1;
    }
    // Evenly: about 200 a minute, never most of them in one.
    for (const count of perMinute) {
      expect(count).toBeGreaterThan(140);
      expect(count).toBeLessThan(260);
    }
  });

  it("draws each of a shop's waits anew, the same one every time it is asked", () => {
    const connectionId = randomUUID();
    const first = new Date(Date.UTC(2026, 11, 15, 19, 0, 0));
    const waits = new Set<number>();
    let since = first;
    for (let round = 0; round < 20; round += 1) {
      const delay = openAppReadDelayMs(connectionId, since);
      expect(openAppReadDelayMs(connectionId, since)).toBe(delay);
      waits.add(delay);
      since = new Date(since.getTime() + delay);
    }
    expect(waits.size).toBeGreaterThan(15);
  });

  it('is due once its wait passed, and at once for a marketplace never read', () => {
    const connectionId = randomUUID();
    const since = new Date(Date.UTC(2026, 11, 15, 19, 0, 0));
    const delay = openAppReadDelayMs(connectionId, since);
    const at = (ms: number) => new Date(since.getTime() + ms);
    expect(openAppReadDue(connectionId, since, at(0))).toBe(false);
    expect(openAppReadDue(connectionId, since, at(MIN - 1))).toBe(false);
    expect(openAppReadDue(connectionId, since, at(delay - 1))).toBe(false);
    expect(openAppReadDue(connectionId, since, at(delay))).toBe(true);
    expect(openAppReadDue(connectionId, since, at(MAX))).toBe(true);
    expect(openAppReadDue(connectionId, null, since)).toBe(true);
  });

  it('counts an app as open for longer than one of its waits, and not for a minute after it closed', () => {
    expect(PHONE_WAITING_WINDOW_MS).toBeGreaterThan(PHONE_WAIT_MAX_SECONDS * 1000 + 10_000);
    expect(PHONE_WAITING_WINDOW_MS).toBeLessThan(MINUTE);
  });
});

describe("which reads fit in what is spare of the seller's runs", () => {
  const limits = DEFAULT_LIMITS;
  const hourShare = Math.floor(limits.runsPerHour * OPEN_APP_RUN_SHARE);
  const dayShare = Math.floor(limits.runsPerDay * OPEN_APP_RUN_SHARE);
  const both = { sales: true, listingPages: 1 };

  it('asks for both when nothing ran, and for nothing that is not due', () => {
    expect([hourShare, dayShare]).toEqual([15, 100]);
    expect(openAppReadsThatFit(NOTHING_USED, both, limits)).toEqual({
      sales: true,
      listings: true,
    });
    expect(openAppReadsThatFit(NOTHING_USED, { sales: false, listingPages: null }, limits)).toEqual(
      { sales: false, listings: false },
    );
    expect(openAppReadsThatFit(NOTHING_USED, { sales: true, listingPages: null }, limits)).toEqual({
      sales: true,
      listings: false,
    });
  });

  it("fills the hour and the day only to half, the seller's own runs counted", () => {
    const check = { sales: true, listingPages: null };
    // The hour: 14 runs leave room for one more, 15 for none; whose runs they were is the same.
    expect(openAppReadsThatFit(usage([14, 5], [14, 5]), check, limits).sales).toBe(true);
    expect(openAppReadsThatFit(usage([15, 5], [15, 5]), check, limits).sales).toBe(false);
    expect(openAppReadsThatFit(usage([15, 0], [15, 0]), check, limits).sales).toBe(false);
    // The day: the same at 100 of its 200, with a quiet last hour.
    expect(openAppReadsThatFit(usage([0, 0], [99, 40]), check, limits).sales).toBe(true);
    expect(openAppReadsThatFit(usage([0, 0], [100, 40]), check, limits).sales).toBe(false);
  });

  it("asks for a shop's listings only when the whole read fits beside the hour's sale checks", () => {
    const listings = (pages: number, used: RunUsage, sales = true) =>
      openAppReadsThatFit(used, { sales, listingPages: pages }, limits).listings;
    // Six sale checks an hour at most keep their room: nine runs are left for listings.
    expect(listings(9, NOTHING_USED)).toBe(true);
    expect(listings(10, NOTHING_USED)).toBe(false);
    // The hour's sale checks so far are part of that room, not on top of it.
    expect(listings(9, usage([4, 4]))).toBe(true);
    expect(listings(9, usage([6, 6]), false)).toBe(true);
    // Anything else that ran in the hour takes from the listings' nine: the seller's Sync now
    // of a nine-page shop (its listings, its sales, its offers) leaves no room for another read.
    expect(listings(9, usage([1, 0]))).toBe(false);
    expect(listings(1, usage([11, 1]))).toBe(false);
    // Eight runs in the hour, one of them a sale check: a page fits, three do not.
    expect(listings(1, usage([8, 1]))).toBe(true);
    expect(listings(3, usage([8, 1]))).toBe(false);
    // The sale check still goes when the listings do not fit.
    expect(openAppReadsThatFit(usage([11, 1]), { sales: true, listingPages: 9 }, limits)).toEqual({
      sales: true,
      listings: false,
    });
  });

  it("keeps half of the day's share for sale checks", () => {
    const listings = (used: RunUsage) =>
      openAppReadsThatFit(used, { sales: true, listingPages: 9 }, limits).listings;
    // 40 runs today, none in the last hour: 40 + the check + 9 pages + the 49 checks to come.
    expect(listings(usage([0, 0], [40, 0]))).toBe(true);
    expect(listings(usage([0, 0], [42, 0]))).toBe(false);
    // Sale checks already made today are part of the room kept, so more fits beside them.
    expect(listings(usage([0, 0], [60, 30]))).toBe(true);
    expect(listings(usage([0, 0], [91, 60]))).toBe(false);
  });

  it('scales with the limits a marketplace is configured with', () => {
    const tight = { runsPerHour: 4, runsPerDay: 200 };
    expect(openAppReadsThatFit(usage([1, 0]), both, tight)).toEqual({
      sales: true,
      listings: false,
    });
    expect(openAppReadsThatFit(usage([2, 0]), both, tight).sales).toBe(false);
    const none = { runsPerHour: 1, runsPerDay: 1 };
    expect(openAppReadsThatFit(NOTHING_USED, both, none)).toEqual({
      sales: false,
      listings: false,
    });
  });

  it.each([1, 3, 6, 9, 12])(
    'never fills more than half of either limit over a day of an open app, and never skips a sale check for a listing read (a shop of %i pages)',
    (pages) => {
      // Every run of the day, as the rate limit counts them; all of them the open app's reads.
      const runs: { at: number; saleCheck: boolean }[] = [];
      const used = (now: number, windowMs: number) => {
        const inWindow = runs.filter((run) => run.at > now - windowMs && run.at <= now);
        return {
          runs: inWindow.length,
          saleChecks: inWindow.filter((run) => run.saleCheck).length,
        };
      };
      const connectionId = randomUUID();
      const start = Date.UTC(2026, 11, 15, 8, 0, 0);
      let lastCheck: Date | null = null;
      let lastListings: Date | null = null;
      let skippedChecks = 0;
      let listingReads = 0;
      // The dispatcher looks every minute, for the 16 hours a seller could have the app open.
      for (let now = start; now < start + 16 * HOUR; now += MINUTE) {
        const cost = {
          sales: openAppReadDue(connectionId, lastCheck, new Date(now)),
          listingPages: openAppReadDue(connectionId, lastListings, new Date(now)) ? pages : null,
        };
        const fit = openAppReadsThatFit(
          { hour: used(now, HOUR), day: used(now, DAY) },
          cost,
          limits,
        );
        if (cost.sales && !fit.sales && now < start + 8 * HOUR) skippedChecks += 1;
        if (fit.sales) {
          runs.push({ at: now, saleCheck: true });
          lastCheck = new Date(now);
        }
        if (fit.listings) {
          for (let page = 0; page < pages; page += 1) runs.push({ at: now, saleCheck: false });
          lastListings = new Date(now);
          listingReads += 1;
        }
        expect(used(now, HOUR).runs).toBeLessThanOrEqual(hourShare);
        expect(used(now, DAY).runs).toBeLessThanOrEqual(dayShare);
      }
      // For the first eight hours every sale check that came due was made.
      expect(skippedChecks).toBe(0);
      // A shop of up to nine pages has its listings read, a larger one only when the seller asks.
      if (pages <= 9) expect(listingReads).toBeGreaterThan(0);
      else expect(listingReads).toBe(0);
    },
  );
});
