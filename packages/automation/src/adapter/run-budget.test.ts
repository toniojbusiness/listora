import { describe, expect, it } from 'vitest';

import { OPEN_APP_RUN_SHARE } from '../phone/open-app-reads.ts';
import { DEFAULT_LIMITS, LIMITS_CEILING } from '../profiles.ts';
import { VINTED_LIMITS } from '../vinted/site.ts';
import { AFTER_SALE_RESERVE, reservedRuns, runCeiling } from './run-budget.ts';

describe('who may use which part of a seller’s runs', () => {
  it('keeps a tenth of each limit from background work: 3 of 30 an hour, 20 of 200 a day', () => {
    expect(AFTER_SALE_RESERVE).toBe(0.1);
    expect(reservedRuns(DEFAULT_LIMITS.runsPerHour)).toBe(3);
    expect(reservedRuns(DEFAULT_LIMITS.runsPerDay)).toBe(20);
    expect(runCeiling(DEFAULT_LIMITS.runsPerHour, 'background')).toBe(27);
    expect(runCeiling(DEFAULT_LIMITS.runsPerDay, 'background')).toBe(180);
    // Vinted's tighter limits, and the most a setting may ask for.
    expect(reservedRuns(VINTED_LIMITS.runsPerHour)).toBe(2);
    expect(reservedRuns(VINTED_LIMITS.runsPerDay)).toBe(10);
    expect(reservedRuns(LIMITS_CEILING.runsPerHour)).toBe(12);
    expect(reservedRuns(LIMITS_CEILING.runsPerDay)).toBe(100);
  });

  it('rounds the reserve up, and never reserves a whole window', () => {
    expect([1, 2, 3, 9, 10, 11, 12, 16, 20, 21].map(reservedRuns)).toEqual([
      0, 1, 1, 1, 1, 2, 2, 2, 2, 3,
    ]);
    for (let limit = 1; limit <= LIMITS_CEILING.runsPerDay; limit += 1) {
      const reserved = reservedRuns(limit);
      expect(reserved).toBeLessThan(limit);
      if (limit > 1) expect(reserved).toBeGreaterThanOrEqual(1);
      expect(runCeiling(limit, 'background')).toBeGreaterThanOrEqual(1);
    }
  });

  it('leaves the limit itself as it was for the delist after a sale and for the seller', () => {
    for (let limit = 1; limit <= LIMITS_CEILING.runsPerDay; limit += 1) {
      expect(runCeiling(limit, 'after_sale')).toBe(limit);
      expect(runCeiling(limit, 'seller')).toBe(limit);
      expect(runCeiling(limit, 'background')).toBe(limit - reservedRuns(limit));
    }
  });

  it("takes nothing from the timer's reads, which stop at half of each limit", () => {
    for (let limit = 1; limit <= LIMITS_CEILING.runsPerDay; limit += 1) {
      expect(Math.floor(limit * OPEN_APP_RUN_SHARE)).toBeLessThanOrEqual(
        runCeiling(limit, 'background'),
      );
    }
  });
});
