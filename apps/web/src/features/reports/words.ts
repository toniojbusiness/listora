// How the year report reads, in the iPad's words (`ReportsView.swift`, `KeepContent.swift`,
// `ReportsExpensesSection.swift`). A number the server left out is said to be not known, with
// why; nothing here works one out.
import type { components } from '@listora/api-contract/types';

import { formatMoney } from '../../design/index.ts';
import { plural } from '../sales/words.ts';

type Schemas = components['schemas'];
export type YearReport = Schemas['YearReport'];
export type ReportTotals = Schemas['ReportTotals'];
export type YearExpenses = Schemas['YearExpenses'];
export type CsvExport = Schemas['CsvExport'];

export const NOT_KNOWN = 'Not known yet';

/** Why the fees are not known: "13 sales' fees aren't final from the marketplace". */
export function feesNote(totals: ReportTotals): string {
  return totals.feesUnknownCount === 1
    ? "1 sale's fees aren't final from the marketplace"
    : `${String(totals.feesUnknownCount)} sales' fees aren't final from the marketplace`;
}

/** Why the cost of goods is not known: "2 sold items have no cost". */
export function costNote(totals: ReportTotals): string {
  return totals.missingCostCount === 1
    ? '1 sold item has no cost'
    : `${String(totals.missingCostCount)} sold items have no cost`;
}

export const PROFIT_NOTE = 'Shown once every fee and cost is known';

/**
 * The profit of a month's or marketplace's row, or what it waits for. A seller with clients
 * reads what she keeps of the row instead: "You keep $54.00", "You keep waits for final fees".
 */
export function rowResult(totals: ReportTotals): string {
  const label = totals.keep?.label ?? 'Profit';
  const amount = totals.keep === undefined ? totals.netProfit : totals.keep.amount;
  if (amount !== undefined) return `${label} ${formatMoney(amount)}`;
  return totals.feesUnknownCount > 0
    ? `${label} waits for final fees`
    : `${label} waits for item costs`;
}

/** "72.5" for 725 tenths of a cent, "70" for 700: a rate as its digits, with no arithmetic. */
function centsAMile(tenthCents: number): string {
  const digits = String(Math.trunc(tenthCents));
  const whole = digits.slice(0, -1) === '' ? '0' : digits.slice(0, -1);
  const tenth = digits.slice(-1);
  return tenth === '0' ? whole : `${whole}.${tenth}`;
}

/** "12 miles, 3 trips · 72.5¢ a mile, IRS rate", or what the miles wait for. */
export function mileageDetail(mileage: YearExpenses['mileage']): string {
  const driven = `${plural(mileage.miles, 'mile', 'miles')}, ${plural(mileage.trips, 'trip', 'trips')}`;
  const rate = mileage.rate.tenthCentsPerMile;
  if (rate === undefined) return `${driven} · set this year's rate to price them`;
  return `${driven} · ${centsAMile(rate)}¢ a mile${mileage.rate.setBySeller ? ', your rate' : ', IRS rate'}`;
}

/** "listora-sales-2026.csv, 12 rows". */
export function exportDone(fileName: string, rowCount: number): string {
  return `${fileName}, ${plural(rowCount, 'row', 'rows')}`;
}
