/**
 * Moments a calendar day or month begins in a time zone. The server counts a seller's days in
 * the seller's own zone, and some rules name a day ("sales count from December 1"): these turn
 * that day into the moment it begins there. Pure: no I/O.
 */

/** Zones run from 12 hours behind UTC to 14 ahead; these bounds leave an hour to spare. */
const BEFORE_MS = 15 * 3_600_000;
const AFTER_MS = 13 * 3_600_000;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export interface ZonedDayStart {
  /** The day, `YYYY-MM-DD`. */
  day: string;
  /** The moment that day begins in the zone. */
  at: Date;
}

/** Whether the runtime knows this IANA time zone. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** Whether `day` is a calendar day written `YYYY-MM-DD` (February 30 is not one). */
export function isCalendarDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

/**
 * The first moment of `day` (`YYYY-MM-DD`) as `timeZone` (an IANA name) counts days. Throws a
 * `RangeError` for a zone the runtime does not know or a day that is none.
 */
export function dayStartIn(timeZone: string, day: string): Date {
  if (!isCalendarDay(day)) throw new RangeError(`${day} is not a calendar day (YYYY-MM-DD)`);
  const dayOf = localDays(timeZone);
  // The day begins there within these bounds of its start in UTC. Days only go forward, so the
  // first moment that is on or after it is found by halving: exact across a clock change, and
  // in a zone whose clocks skip that midnight.
  const utcStart = Date.parse(`${day}T00:00:00Z`);
  let before = utcStart - BEFORE_MS;
  let onOrAfter = utcStart + AFTER_MS;
  while (onOrAfter - before > 1) {
    const middle = before + Math.floor((onOrAfter - before) / 2);
    if (dayOf(middle) >= day) onOrAfter = middle;
    else before = middle;
  }
  return new Date(onOrAfter);
}

/**
 * The start of the month `at` falls in, as `timeZone` counts days: its first day and the
 * moment that day begins there. Throws a `RangeError` for a zone the runtime does not know.
 */
export function monthStartIn(timeZone: string, at: Date): ZonedDayStart {
  const day = `${localDays(timeZone)(at.getTime()).slice(0, 7)}-01`;
  return { day, at: dayStartIn(timeZone, day) };
}

/** The calendar day a moment falls on in the zone, `YYYY-MM-DD`. */
function localDays(timeZone: string): (moment: number) => string {
  const days = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return (moment) => {
    const parts = days.formatToParts(moment);
    const part = (type: string): string => parts.find((found) => found.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
}
