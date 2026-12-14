/**
 * What the seller keeps of Today's two weeks (docs/features/today.md#money), for a seller with
 * clients: the same books and the same sum as the profit dashboard (../profit/keep.ts), so the
 * two agree. A sale counts in the week it sold in, by the instant; a line with no sale in the
 * weeks (a return after payout) on its day in the seller's time zone, each week being the seven
 * days that end on its last one.
 */
import type { DbExecutor } from '@listora/db';
import { loadSummarySettings, type MoneyPeriod, type MoneySummary } from '@listora/today';

import { keepSlice, loadBooks } from '../profit/books.ts';
import type { KeepTotals } from '../profit/keep.ts';
import { hasClients, instantWindow, soldItemRows } from '../profit/repository.ts';
import { dayIn } from '../profit/routes.ts';
import type { Tenant } from '../tenancy.ts';

export interface TodayKeep {
  thisWeek: KeepTotals;
  lastWeek: KeepTotals;
}

/**
 * Null for a seller without clients: the weeks' money is all theirs, and nothing more is read.
 * The seller's day is counted as the pickup cards count it: in the app's `timeZone`, else the
 * one the morning summary keeps, else UTC.
 */
export async function loadTodayKeep(
  db: DbExecutor,
  tenant: Tenant,
  money: MoneySummary,
  appTimeZone: string | undefined,
): Promise<TodayKeep | null> {
  if (!(await hasClients(db, tenant))) return null;
  const timeZone =
    appTimeZone ?? (await loadSummarySettings(db, tenant.accountId)).timeZone ?? 'UTC';
  const window = instantWindow(money.lastWeek.start, money.thisWeek.end, timeZone);
  const books = await loadBooks(db, tenant, {
    window,
    days: {
      from: dayIn(timeZone, money.lastWeek.start),
      to: dayIn(timeZone, money.thisWeek.end),
      timeZone,
    },
    rows: () => soldItemRows(db, tenant, window),
  });
  const week = (period: MoneyPeriod) => {
    // The period's days: after the day it starts on, through the day it ends on.
    const after = dayIn(timeZone, period.start);
    const through = dayIn(timeZone, period.end);
    return keepSlice(
      books,
      (day) => day > after && day <= through,
      (item) => item.row.soldAt >= period.start && item.row.soldAt < period.end,
    );
  };
  const thisWeek = week(money.thisWeek);
  const lastWeek = week(money.lastWeek);
  return thisWeek === null || lastWeek === null
    ? null
    : { thisWeek: thisWeek.totals, lastWeek: lastWeek.totals };
}
