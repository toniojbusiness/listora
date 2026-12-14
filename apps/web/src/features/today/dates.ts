// Dates as Today writes them. These only write a date out: nothing here counts days, compares a
// date with today, or decides that something is late. Those are the server's (its card titles,
// details, and urgency say them).

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * "Mar 1" for the server's calendar day `2027-03-01`, with the year when it is not `thisYear`;
 * the day as sent when it is not one. A calendar day is no moment in time, so it reads the same
 * in every time zone.
 */
export function calendarDay(day: string, thisYear: number): string {
  const match = CALENDAR_DAY.exec(day);
  if (match === null) return day;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const noon = new Date(Date.UTC(year, month - 1, date, 12));
  if (noon.getUTCMonth() !== month - 1 || noon.getUTCDate() !== date) return day;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(year === thisYear ? {} : { year: 'numeric' }),
  }).format(noon);
}

/**
 * "Oct 24", or "Fri, Oct 30" with the weekday, for a moment the server sent, on the computer's
 * own calendar (`timeZone` is for tests). The timestamp as sent when it is not one.
 */
export function momentDay(
  timestamp: string,
  options: { readonly weekday?: boolean; readonly timeZone?: string } = {},
): string {
  const moment = new Date(timestamp);
  if (Number.isNaN(moment.getTime())) return timestamp;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(options.weekday === true ? { weekday: 'short' } : {}),
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
  }).format(moment);
}

/** The computer's IANA time zone, which says what day it is for the seller. */
export function browserTimeZone(): string | undefined {
  const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone === '' ? undefined : zone;
}
