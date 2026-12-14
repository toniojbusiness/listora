// The money summary's words: this week next to last week, as the iPad's `MoneySummaryContent`.
// Every amount is one the server sent. Nothing here adds, subtracts, or compares two amounts: the
// iPad writes "$12 more than last week" by subtracting, and the web shows last week's own figure
// beside this week's instead, until the server sends that sentence.
import type { components } from '@listora/api-contract/types';

import type { MoneyAmount } from '../../design/index.ts';

type TodayMoney = components['schemas']['TodayMoney'];
type TodayMoneyPeriod = components['schemas']['TodayMoneyPeriod'];

/** One of the lines under what the seller keeps, as the server named and signed it. */
export interface KeepPart {
  readonly label: string;
  readonly amount: MoneyAmount;
}

export interface KeepContent {
  /** "You keep", or "You keep (estimated)" while a sale it counts has estimated fees. */
  readonly title: string;
  readonly amount: MoneyAmount;
  readonly parts: readonly KeepPart[];
  /** The server's sentence about the figure, for example that it is an estimate. */
  readonly note: string | undefined;
}

export interface MoneyContent {
  /** False when neither week had a sale, so the summary has nothing to say. */
  readonly hasSales: boolean;
  readonly sales: MoneyAmount;
  /** "1 item sold", "15 items sold". */
  readonly itemsSold: string;
  /** For a seller with clients: their own figure, which leads. */
  readonly keep: KeepContent | undefined;
  /**
   * Last week's figure of the kind that leads: what she kept when this week leads with what she
   * keeps, the sales otherwise. Undefined when the server sent no figure of that kind for last
   * week, so two different kinds of amount are never put side by side.
   */
  readonly lastWeek: MoneyAmount | undefined;
  /** Undefined while no sale's profit is known. */
  readonly profit: MoneyAmount | undefined;
  /** Why the profit is missing or partial; undefined when every sale is counted. */
  readonly profitNote: string | undefined;
}

function keepOf(period: TodayMoneyPeriod): KeepContent | undefined {
  const keep = period.keep;
  if (keep?.amount === undefined) return undefined;
  return {
    title: keep.estimated ? `${keep.label} (estimated)` : keep.label,
    amount: keep.amount,
    parts: keep.parts.map((part) => ({ label: part.label, amount: part.amount })),
    note: keep.note,
  };
}

function profitNote(week: TodayMoneyPeriod): string | undefined {
  const missing = week.profitPendingSales;
  if (missing === 0) return undefined;
  if (week.profit === undefined) return "Shows once each sale's fees and item costs are in.";
  return missing === 1
    ? "Not counting 1 sale whose fees or cost aren't in yet."
    : `Not counting ${String(missing)} sales whose fees or costs aren't in yet.`;
}

export function moneyContent(money: TodayMoney): MoneyContent {
  const week = money.thisWeek;
  const last = money.lastWeek;
  const keep = keepOf(week);
  const keptBefore = last.keep?.amount;
  // A return after payout moves what she keeps in a week with no sale: still worth showing.
  const keepMoved = [week, last].some((period) => (period.keep?.amount?.amountCents ?? 0) !== 0);
  return {
    hasSales: week.sales > 0 || last.sales > 0 || keepMoved,
    sales: week.salesTotal,
    itemsSold: week.itemsSold === 1 ? '1 item sold' : `${String(week.itemsSold)} items sold`,
    keep,
    lastWeek: keep === undefined ? last.salesTotal : keptBefore,
    profit: week.profit,
    profitNote: profitNote(week),
  };
}
