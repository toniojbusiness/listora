// The calendar month or year a report is asked for. This names a period on the calendar and
// steps it; it never counts days or adds amounts: the server does both for the period it is
// given (docs/features/profit.md).

export type PeriodRange = 'month' | 'year';

export interface Period {
  readonly range: PeriodRange;
  readonly year: number;
  /** 1 to 12; ignored for a year. */
  readonly month: number;
}

const two = (value: number): string => String(value).padStart(2, '0');

/** The month and year on this computer's calendar now. */
export function currentPeriod(range: PeriodRange, now: Date = new Date()): Period {
  return { range, year: now.getFullYear(), month: now.getMonth() + 1 };
}

/** The period before (`-1`) or after (`1`) this one. */
export function stepPeriod(period: Period, by: -1 | 1): Period {
  if (period.range === 'year') return { ...period, year: period.year + by };
  const month = period.month + by;
  if (month < 1) return { ...period, year: period.year - 1, month: 12 };
  if (month > 12) return { ...period, year: period.year + 1, month: 1 };
  return { ...period, month };
}

/** Whether the period is the current one or a later one: there is nothing after today to show. */
export function isLatest(period: Period, now: Date = new Date()): boolean {
  const current = currentPeriod(period.range, now);
  if (period.year !== current.year) return period.year > current.year;
  return period.range === 'year' || period.month >= current.month;
}

/** The period's first and last calendar day, as the API takes them: `2026-12-01`, `2026-12-31`. */
export function periodDays(period: Period): { readonly from: string; readonly to: string } {
  const year = String(period.year).padStart(4, '0');
  if (period.range === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
  // Day 0 of the next month is the calendar's last day of this one.
  const last = new Date(Date.UTC(period.year, period.month, 0)).getUTCDate();
  return {
    from: `${year}-${two(period.month)}-01`,
    to: `${year}-${two(period.month)}-${two(last)}`,
  };
}

/** `2026-12` for a month, as `monthName` reads it. */
export function periodMonth(period: Period): string {
  return `${String(period.year).padStart(4, '0')}-${two(period.month)}`;
}
