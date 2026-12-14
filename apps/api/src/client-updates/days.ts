/**
 * Calendar days as `YYYY-MM-DD`, the seller's own (docs/features/client-updates.md): a day an
 * update went out, a day it is due, a day an item goes back. They sort as text. Pure.
 */

/** A calendar day, `YYYY-MM-DD`. */
export type Day = string;

const DAY_MS = 86_400_000;

function time(day: Day): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** The day `days` after `day` (before it, for a negative count). */
export function addDays(day: Day, days: number): Day {
  return new Date(time(day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** How many days `to` is after `from`; negative when it is before. */
export function daysFrom(from: Day, to: Day): number {
  return Math.round((time(to) - time(from)) / DAY_MS);
}

/** The month before `month`, both `YYYY-MM`. */
export function previousMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  return new Date(Date.UTC(year, index - 1, 1)).toISOString().slice(0, 7);
}

/**
 * A day as a message names it: `Jan 14`, with the year once it is not `today`'s
 * (`Jan 14, 2027`).
 */
export function shortDay(day: Day, today: Day): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(time(day)));
}
