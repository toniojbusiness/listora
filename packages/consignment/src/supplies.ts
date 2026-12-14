/**
 * How often the seller restocks shipping supplies (docs/features/consignment.md), from the days
 * supplies were bought. Pure.
 */
import { daysBetween } from './month.ts';

export interface RestockPace {
  /** The days supplies were bought on, however many purchases each had. */
  restockDays: number;
  lastRestockedOn: string | null;
  /** The average gap between restock days, rounded; null with fewer than two. */
  averageDaysBetween: number | null;
}

export function restockPace(boughtOn: readonly string[]): RestockPace {
  const days = [...new Set(boughtOn)].sort();
  const first = days.at(0);
  const last = days.at(-1);
  return {
    restockDays: days.length,
    lastRestockedOn: last ?? null,
    averageDaysBetween:
      first === undefined || last === undefined || days.length < 2
        ? null
        : Math.round(daysBetween(first, last) / (days.length - 1)),
  };
}
