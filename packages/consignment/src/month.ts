/**
 * Calendar months as `YYYY-MM` and days as `YYYY-MM-DD`, the seller's own: a statement closes a
 * month, and a line falls on a day. Both sort as text. Pure.
 */

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The first and last year a statement's month may be in, as Reports' years are. */
export const FIRST_MONTH_YEAR = 2000;
export const LAST_MONTH_YEAR = 2100;

/** Whether `value` is a month from 2000 to 2100, `YYYY-MM`. */
export function isMonth(value: string): boolean {
  const match = MONTH.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  return year >= FIRST_MONTH_YEAR && year <= LAST_MONTH_YEAR;
}

/** The month a day falls in. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function monthFirstDay(month: string): string {
  return `${month}-01`;
}

export function monthLastDay(month: string): string {
  const [year, index] = parts(month);
  // Day 0 of the next month is the last day of this one.
  return new Date(Date.UTC(year, index + 1, 0)).toISOString().slice(0, 10);
}

export function nextMonth(month: string): string {
  const [year, index] = parts(month);
  return new Date(Date.UTC(year, index + 1, 1)).toISOString().slice(0, 7);
}

/** Every month from `from` to `to`, both included; none when `from` is after `to`. */
export function monthsThrough(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = from; month <= to; month = nextMonth(month)) months.push(month);
  return months;
}

/** Whole days from `from` to `to`. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function parts(month: string): [year: number, monthIndex: number] {
  return [Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1];
}
