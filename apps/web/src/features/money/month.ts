// A calendar month and a day as the contract writes them (`2026-11`, `2026-11-20`), in the
// seller's time zone. Statements, payday, the supplies log, and take-home are each for one month.
// This file names months and days and steps from one month to the next. It never counts days:
// how long ago, how many left, and every gap are the server's.

/** The seller's IANA time zone, as the browser has it: `America/New_York`. */
export function sellerTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** `2026-12-14` for the day `now` falls on in `timeZone`: the seller's today. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  let format = dayFormats.get(timeZone);
  if (format === undefined) {
    // en-CA writes a day as the contract does: year, month, day, with dashes.
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayFormats.set(timeZone, format);
  }
  return format.format(now);
}

/** `2026-12` for the month `now` falls in, in `timeZone`. */
export function currentMonthIn(timeZone: string, now: Date = new Date()): string {
  return monthOfDay(todayIn(timeZone, now));
}

/** `2026-12` of `2026-12-14`. */
export function monthOfDay(day: string): string {
  return day.slice(0, 7);
}

interface MonthParts {
  readonly year: number;
  /** 1 for January. */
  readonly month: number;
}

function parseMonth(text: string): MonthParts | undefined {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (match === null) return undefined;
  return { year: Number(match[1]), month: Number(match[2]) };
}

/** Whether `text` is a month as the contract writes it. */
export function isMonth(text: string | null | undefined): text is string {
  return typeof text === 'string' && parseMonth(text) !== undefined;
}

/** The month `steps` later (earlier for a negative number); the text as given if it is no month. */
export function shiftMonth(month: string, steps: number): string {
  const parts = parseMonth(month);
  if (parts === undefined) return month;
  const index = parts.year * 12 + (parts.month - 1) + steps;
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** The year of `2026-11` or `2026-11-20`; undefined for anything else. */
export function yearOf(text: string): number | undefined {
  const match = /^(\d{4})-/.exec(text);
  return match === null ? undefined : Number(match[1]);
}

const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });

/** "November" for `2026-11`; the text as given when it is not a month. */
export function monthNameOf(month: string): string {
  const parts = parseMonth(month);
  if (parts === undefined) return month;
  return monthName.format(new Date(Date.UTC(parts.year, parts.month - 1, 15, 12)));
}

/** "November 2026" for `2026-11`; the text as given when it is not a month. */
export function monthTitle(month: string): string {
  const parts = parseMonth(month);
  return parts === undefined ? month : `${monthNameOf(month)} ${String(parts.year)}`;
}

const shortDay = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const shortDayWithYear = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * "Nov 20" for a day of `year`, "Nov 20, 2025" for one of another year (or when no year is
 * given); the text as given when it is not a day.
 */
export function shortDayText(day: string, year?: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return day;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  // A day that does not exist (February 31) is shown as sent, never as another day.
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return day;
  return (y === year ? shortDay : shortDayWithYear).format(date);
}
