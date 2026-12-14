/**
 * The checks consignment requests share (docs/features/consignment.md): the seller's time
 * zone, a statement's month, and the sentences that say why a statement cannot be paid.
 */
import type { FieldError, Money } from '@listora/api-contract';
import { isMonth, monthOf, type PayBlocker, type StatementTotals } from '@listora/consignment';
import { assertNever } from '@listora/shared';

import { validationFailed } from '../errors.ts';
import { dayIn, isTimeZone } from '../profit/routes.ts';

/** The seller's today and current month in their time zone. */
export interface SellerDay {
  timeZone: string;
  today: string;
  month: string;
}

/** The seller's day in `timeZone`, or `422` for a zone the runtime does not know. */
export function sellerDay(timeZone: string, now: Date): SellerDay {
  if (!isTimeZone(timeZone)) {
    throw validationFailed([
      { field: 'timeZone', message: 'must be an IANA time zone, for example America/New_York' },
    ]);
  }
  const today = dayIn(timeZone, now);
  return { timeZone, today, month: monthOf(today) };
}

/** `422` unless `month` is a month from 2000 to 2100 and, with `current`, not after it. */
export function checkMonth(month: string, current?: string): void {
  if (!isMonth(month)) {
    throw validationFailed([{ field: 'month', message: 'must be a month from 2000 to 2100' }]);
  }
  if (current !== undefined && month > current) {
    throw validationFailed([{ field: 'month', message: 'must not be after this month' }]);
  }
}

/** What is wrong with an amount that must not be negative (the contract holds it to dollars). */
export function amountErrors(amount: Money, field: string): FieldError[] {
  return amount.amountCents < 0
    ? [{ field: `${field}.amountCents`, message: 'must not be negative' }]
    : [];
}

/** Why a statement cannot be marked paid, in a sentence the app shows as given. */
export function payBlockerMessage(blocker: PayBlocker, totals: StatementTotals): string {
  switch (blocker) {
    case 'no_lines':
      return 'Nothing is on this statement, so there is nothing to pay.';
    case 'estimated_lines':
      return totals.estimatedCount === 1
        ? '1 item on this statement still has estimated fees. Type the payout the site showed for its sale, then mark the statement paid.'
        : `${String(totals.estimatedCount)} items on this statement still have estimated fees. Type the payout the site showed for each sale, then mark the statement paid.`;
    case 'nothing_owed':
      return totals.clientTotalCents === 0
        ? 'Nothing is owed on this statement: its returns take off exactly what sold. It carries to the next statement.'
        : `Nothing to pay: returns outweigh what sold by ${dollars(-totals.clientTotalCents)}, which carries to the next statement.`;
    default:
      return assertNever(blocker);
  }
}

/** Cents as the seller reads them: `$12.50`, `-$3.00`. */
export function dollars(cents: number): string {
  const whole = Math.trunc(Math.abs(cents) / 100);
  const rest = String(Math.abs(cents) % 100).padStart(2, '0');
  return `${cents < 0 ? '-' : ''}$${whole.toLocaleString('en-US')}.${rest}`;
}

/** `2026-11` as the seller reads it: `November 2026`. */
export function monthName(month: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
}
