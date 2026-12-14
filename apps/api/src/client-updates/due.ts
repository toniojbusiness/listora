/**
 * Who is due an update (docs/features/client-updates.md). Pure: the seller's own calendar days
 * in, a day and a sentence out.
 *
 * - **Weekly.** A week after the last update the seller sent, or after the client was added
 *   when none was sent yet.
 * - **Before payday.** Statements are calendar months and the seller pays one once its month is
 *   over, so the update is due in the last week of the month. It stays due into the next month
 *   until the seller sends it or marks that month's statement paid: after the payout there is
 *   no "before payday" left to write, and the next one is due in the last week of the month
 *   that follows.
 * - **Nothing to say.** A client with no item at all is never due.
 */
import { monthLastDay, monthOf, nextMonth } from '@listora/consignment';
import type { ClientUpdateCadence } from '@listora/db';
import { assertNever } from '@listora/shared';

import { addDays, daysFrom, previousMonth, shortDay, type Day } from './days.ts';

export const UPDATE_RULES = {
  /** A weekly client is due this many days after their last update. */
  weeklyDays: 7,
  /** A before-payday client is due from this many days before the month ends, the last day included. */
  paydayNoticeDays: 7,
} as const;

export interface DueInput {
  cadence: ClientUpdateCadence;
  /** The seller's today. */
  today: Day;
  /** The seller's day the client was added; nothing was due before it. */
  clientSince: Day;
  /** The day of the latest update in the sent log. */
  lastSentOn: Day | null;
  /** The latest month whose statement is paid, `YYYY-MM`. */
  latestPaidMonth: string | null;
  /** Whether the client has any item, or any sale not paid out yet. */
  hasItems: boolean;
}

export interface UpdateDue {
  due: boolean;
  /** The day the update became due, or becomes due next; absent while the client has no item. */
  dueOn: Day | null;
  /** The month whose payday a before-payday update is due before; absent otherwise. */
  paydayMonth: string | null;
}

/** The first day a before-payday update for `month` is due. */
export function paydayUpdateOpens(month: string): Day {
  return addDays(monthLastDay(month), 1 - UPDATE_RULES.paydayNoticeDays);
}

export function updateDue(input: DueInput): UpdateDue {
  if (!input.hasItems) return { due: false, dueOn: null, paydayMonth: null };
  switch (input.cadence) {
    case 'weekly': {
      const dueOn = addDays(input.lastSentOn ?? input.clientSince, UPDATE_RULES.weeklyDays);
      return { due: input.today >= dueOn, dueOn, paydayMonth: null };
    }
    case 'before_payday': {
      const current = monthOf(input.today);
      // The latest month whose last week has begun: this one, or the one just over.
      const month = input.today >= paydayUpdateOpens(current) ? current : previousMonth(current);
      const opens = paydayUpdateOpens(month);
      const sent = input.lastSentOn !== null && input.lastSentOn >= opens;
      const paid = input.latestPaidMonth !== null && input.latestPaidMonth >= month;
      const wasClient = input.clientSince <= monthLastDay(month);
      if (wasClient && !sent && !paid) return { due: true, dueOn: opens, paydayMonth: month };
      const next = month === current ? nextMonth(current) : current;
      return { due: false, dueOn: paydayUpdateOpens(next), paydayMonth: next };
    }
    default:
      return assertNever(input.cadence);
  }
}

/** "Due today", "Due 3 days ago", "Next due Dec 25", "No items yet". */
export function dueLabel(due: UpdateDue, today: Day): string {
  if (due.dueOn === null) return 'No items yet';
  const days = daysFrom(due.dueOn, today);
  if (due.due) {
    if (days <= 0) return 'Due today';
    return days === 1 ? 'Due yesterday' : `Due ${String(days)} days ago`;
  }
  return days === -1 ? 'Due tomorrow' : `Next due ${shortDay(due.dueOn, today)}`;
}

/** Due clients first, the longest due first; then the rest by the day they come due. */
export function byDue<Row extends { due: UpdateDue; number: number }>(a: Row, b: Row): number {
  if (a.due.due !== b.due.due) return a.due.due ? -1 : 1;
  return (a.due.dueOn ?? '9999').localeCompare(b.due.dueOn ?? '9999') || a.number - b.number;
}
