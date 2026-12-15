/**
 * The first moment of a calendar month in the seller's time zone (docs/features/imports.md,
 * "From when a client's sales count"). A client the import makes from a code counts as added
 * then, so the month's sales of their items are theirs and earlier months stay the seller's.
 * Pure: no I/O.
 */

/** Zones run from 12 hours behind UTC to 14 ahead; these bounds leave an hour to spare. */
const BEFORE_MS = 15 * 3_600_000;
const AFTER_MS = 13 * 3_600_000;

export interface MonthStart {
  /** The month's first day there, `YYYY-MM-01`. */
  day: string;
  /** The moment that day begins there. */
  at: Date;
}

/**
 * The start of the month `at` falls in, as `timeZone` (an IANA name) counts days. Throws a
 * `RangeError` for a zone the runtime does not know.
 */
export function monthStartIn(timeZone: string, at: Date): MonthStart {
  const days = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const dayOf = (moment: number): string => {
    const parts = days.formatToParts(moment);
    const part = (type: string): string => parts.find((found) => found.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
  const day = `${dayOf(at.getTime()).slice(0, 7)}-01`;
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
  return { day, at: new Date(onOrAfter) };
}

/** Whether the runtime knows this time zone. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone });
    return true;
  } catch {
    return false;
  }
}
