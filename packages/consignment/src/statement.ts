/**
 * A client's statement for a month (docs/features/consignment.md). Pure.
 *
 * - **What is on it.** Every line not paid yet that falls on or before the month's last day.
 *   So a line from an earlier month that was never paid (a sale recorded late, a return after
 *   payout, a month whose total was nothing to pay) is carried onto the next statement the
 *   seller pays, and nothing is left behind.
 * - **Paid in order.** Marking a month paid settles everything through it, so a month on or
 *   before the client's latest paid month is closed: `paid` when it was marked itself, `settled`
 *   when a later month's payout covered it.
 * - **What stops a payout.** No line, a line still from estimated fees, or a total of nothing
 *   (zero or less: a return larger than the month's sales carries to the next statement).
 */
import type { ConsignmentLine } from './lines.ts';
import { monthFirstDay, monthLastDay, monthOf, monthsThrough, nextMonth } from './month.ts';

export interface StatementTotals {
  lineCount: number;
  /** Lines still from estimated fees. */
  estimatedCount: number;
  salePriceCents: number;
  /** Fees and shipping taken off before the split, less the shipping buyers paid. */
  deductionsCents: number;
  netCents: number;
  /** What the client is owed. */
  clientTotalCents: number;
  /** What the seller keeps. */
  sellerTotalCents: number;
  /** The part of `clientTotalCents` from lines before the month began. */
  carriedClientTotalCents: number;
}

export type PayBlocker = 'no_lines' | 'estimated_lines' | 'nothing_owed';

export type StatementStatus =
  | { status: 'open' }
  | { status: 'paid' }
  /** Closed by the payout of a later month. */
  | { status: 'settled'; settledByMonth: string };

/** The unpaid lines a month's statement holds, oldest first. */
export function linesThrough(lines: readonly ConsignmentLine[], month: string): ConsignmentLine[] {
  const lastDay = monthLastDay(month);
  return sortedLines(lines.filter((line) => line.occurredOn <= lastDay));
}

/** Lines by day, a sale before a return, then by code. */
export function sortedLines(lines: readonly ConsignmentLine[]): ConsignmentLine[] {
  return [...lines].sort(
    (a, b) =>
      a.occurredOn.localeCompare(b.occurredOn) ||
      (a.kind === b.kind ? 0 : a.kind === 'sale' ? -1 : 1) ||
      (a.clientCode ?? '').localeCompare(b.clientCode ?? '') ||
      (a.saleItemId ?? '').localeCompare(b.saleItemId ?? ''),
  );
}

/** Whether a line of a month's statement comes from before the month. */
export function isCarriedOver(line: ConsignmentLine, month: string): boolean {
  return line.occurredOn < monthFirstDay(month);
}

export function statementTotals(lines: readonly ConsignmentLine[], month: string): StatementTotals {
  const sum = (pick: (line: ConsignmentLine) => number, of = lines) =>
    of.reduce((total, line) => total + pick(line), 0);
  return {
    lineCount: lines.length,
    estimatedCount: lines.filter((line) => line.basis === 'estimated').length,
    salePriceCents: sum((line) => line.salePriceCents),
    deductionsCents: sum((line) => line.salePriceCents - line.netCents),
    netCents: sum((line) => line.netCents),
    clientTotalCents: sum((line) => line.clientShareCents),
    sellerTotalCents: sum((line) => line.sellerShareCents),
    carriedClientTotalCents: sum(
      (line) => line.clientShareCents,
      lines.filter((line) => isCarriedOver(line, month)),
    ),
  };
}

/** Why an open statement cannot be marked paid now; null when it can. */
export function payBlocker(totals: StatementTotals): PayBlocker | null {
  if (totals.lineCount === 0) return 'no_lines';
  if (totals.estimatedCount > 0) return 'estimated_lines';
  if (totals.clientTotalCents <= 0) return 'nothing_owed';
  return null;
}

/** Whether a client's month is open, paid, or was settled by a later month's payout. */
export function statementStatus(paidMonths: readonly string[], month: string): StatementStatus {
  if (paidMonths.includes(month)) return { status: 'paid' };
  const later = paidMonths.filter((paid) => paid > month).sort()[0];
  return later === undefined ? { status: 'open' } : { status: 'settled', settledByMonth: later };
}

/**
 * The months a client has an open statement for, oldest first: from the first month with an
 * unpaid line (never one on or before the latest paid month) through the current month, which
 * is always there unless it is paid.
 */
export function openMonths(input: {
  paidMonths: readonly string[];
  unpaidLines: readonly ConsignmentLine[];
  currentMonth: string;
}): string[] {
  const latestPaid = [...input.paidMonths].sort().at(-1);
  const afterPaid = latestPaid === undefined ? undefined : nextMonth(latestPaid);
  const firstLine = input.unpaidLines
    .map((line) => monthOf(line.occurredOn))
    .sort()
    .at(0);
  let from = firstLine ?? input.currentMonth;
  if (afterPaid !== undefined && afterPaid > from) from = afterPaid;
  return monthsThrough(from, input.currentMonth);
}
