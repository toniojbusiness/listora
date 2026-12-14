/**
 * What the seller keeps of a period (docs/features/profit.md#what-the-seller-keeps): the profit
 * of their own items plus their share of each client's sale, for the profit dashboard, Today's
 * money, and Reports. Pure, in integer cents.
 *
 * - **No split is computed here.** Each share is a statement line's, read from
 *   `@listora/consignment`: frozen once its statement is paid, computed from the sale before
 *   that. They are summed by `takeHome`, the Money screen's own sum, with no supplies taken
 *   off, so a month here is that screen's take-home before supplies, to the cent.
 * - **Which lines count.** The sale line of each client's item sold in the period, on the day
 *   it sold. And every other line that fell in the period: the return of a sale already paid
 *   out, and a sale that was paid out and has been returned since. A paid sale that stands
 *   outside the period counts there, with its item.
 * - **The parts add up.** The whole shop's profit (every sold item's, a client's item at no
 *   cost), minus the clients' share, plus what paid statements add or take off that the sales
 *   standing now do not show, is what the seller keeps.
 */
import type { SellerKeep } from '@listora/api-contract';
import { takeHome, type ConsignmentLine, type PaidLine } from '@listora/consignment';
import type { ProfitItemRow, SoldItemMoney } from '@listora/sales';

/** A sold item with whose it is. */
export interface KeepRow extends ProfitItemRow {
  /** The client it was sold for; null for the seller's own and for unsorted items. */
  clientId: string | null;
}

/** The lines a period may count, as `@listora/consignment` gives them. */
export interface KeepLines {
  /** Frozen on a paid statement. */
  paid: readonly PaidLine[];
  /** Not paid yet: computed from the sales as they are now. */
  open: readonly ConsignmentLine[];
}

/** A line that counts in the period. */
export interface KeptLine<Row extends KeepRow = KeepRow> {
  line: ConsignmentLine;
  /** The day it counts on: its item's sale day or, with no item in the period, its own. */
  day: string;
  /** The period's sold item it splits; null for a return after payout or a sale returned since. */
  item: SoldItemMoney<Row> | null;
}

/** A client's item sold on a sale that stands has no statement line: the books do not add up. */
export class MissingLineError extends Error {
  constructor(saleItemId: string) {
    super(`a client's sold item has no statement line (sale item ${saleItemId})`);
    this.name = 'MissingLineError';
  }
}

/** The sale line of each sold item, a paid statement's first. */
function saleLines(lines: KeepLines): Map<string, ConsignmentLine> {
  const bySaleItem = new Map<string, ConsignmentLine>();
  for (const line of [...lines.paid, ...lines.open]) {
    if (line.kind !== 'sale' || line.saleItemId === null) continue;
    if (!bySaleItem.has(line.saleItemId)) bySaleItem.set(line.saleItemId, line);
  }
  return bySaleItem;
}

/** The first client's item among `items` that no sale line splits, if any. */
export function unsplitItem<Row extends KeepRow>(
  items: readonly SoldItemMoney<Row>[],
  lines: KeepLines,
): SoldItemMoney<Row> | undefined {
  const bySaleItem = saleLines(lines);
  return items.find((item) => item.row.clientId !== null && !bySaleItem.has(item.row.saleItemId));
}

/**
 * The paid sale lines that fell in the period with no item of it: the caller must know whether
 * each one's sale stands (then it counts in the period its item sold in, not here).
 */
export function unplacedSaleItemIds(
  items: readonly SoldItemMoney<KeepRow>[],
  lines: KeepLines,
): string[] {
  const sold = new Set(items.map((item) => item.row.saleItemId));
  return lines.paid.flatMap((line) =>
    line.kind === 'sale' && line.saleItemId !== null && !sold.has(line.saleItemId)
      ? [line.saleItemId]
      : [],
  );
}

export interface KeptLinesInput<Row extends KeepRow> {
  /** The period's sold items on sales that stand. */
  items: readonly SoldItemMoney<Row>[];
  lines: KeepLines;
  /** Whether a day is one of the period's. */
  inPeriod: (day: string) => boolean;
  /** Sold items outside the period whose sale stands (`unplacedSaleItemIds`, checked). */
  standingElsewhere: ReadonlySet<string>;
}

/** The lines that count in the period, the sold items' first. */
export function keptLines<Row extends KeepRow>(input: KeptLinesInput<Row>): KeptLine<Row>[] {
  const bySaleItem = saleLines(input.lines);
  const sold = new Set(input.items.map((item) => item.row.saleItemId));
  const kept: KeptLine<Row>[] = [];
  for (const item of input.items) {
    if (item.row.clientId === null) continue;
    const line = bySaleItem.get(item.row.saleItemId);
    if (line === undefined) throw new MissingLineError(item.row.saleItemId);
    kept.push({ line, day: item.row.soldOn, item });
  }
  for (const line of input.lines.paid) {
    const countedWithItsItem =
      line.kind === 'sale' &&
      line.saleItemId !== null &&
      (sold.has(line.saleItemId) || input.standingElsewhere.has(line.saleItemId));
    if (countedWithItsItem || !input.inPeriod(line.occurredOn)) continue;
    kept.push({ line, day: line.occurredOn, item: null });
  }
  for (const line of input.lines.open) {
    // A sale line not paid yet is of a sale that stands: it counts with its item.
    if (line.kind === 'sale' || !input.inPeriod(line.occurredOn)) continue;
    kept.push({ line, day: line.occurredOn, item: null });
  }
  return kept;
}

export interface KeepTotals {
  /** Every sold item's profit, before any client's share; a client's item at no cost. */
  wholeShopCents: number;
  /** What the clients earned, returns of paid sales taken off. */
  clientShareCents: number;
  /**
   * What paid statements add or take off that the sales standing now do not show: a return
   * after payout, a sale paid out and returned since, a paid line whose sale changed later.
   */
  afterPayoutCents: number;
  /** `wholeShopCents - clientShareCents + afterPayoutCents`: the seller's own. */
  keepCents: number;
  /** True while a sale it counts has estimated fees. */
  estimated: boolean;
  /** False while it is estimated or one of the seller's own items sold has no cost. */
  final: boolean;
}

/** What the seller keeps of some sold items and the lines that count with them. */
export function keepTotals<Row extends KeepRow>(
  items: readonly SoldItemMoney<Row>[],
  lines: readonly KeptLine<Row>[],
): KeepTotals {
  const own = items.filter((item) => item.row.clientId === null);
  const kept = takeHome({
    lines: lines.map((entry) => entry.line),
    ownSales: own.map((item) => ({
      netProfitCents: item.netProfitCents,
      estimated: item.feeSource !== 'actual',
    })),
    suppliesCents: 0,
  });
  const wholeShopCents = items.reduce((total, item) => total + item.netProfitCents, 0);
  return {
    wholeShopCents,
    clientShareCents: kept.clientShareCents,
    afterPayoutCents: kept.takeHomeCents + kept.clientShareCents - wholeShopCents,
    keepCents: kept.takeHomeCents,
    estimated: kept.estimated,
    final: !kept.estimated && !own.some((item) => item.row.costCents === null),
  };
}

/** Nothing sold and no line: a month or a marketplace the period left empty. */
export const NOTHING_KEPT: KeepTotals = keepTotals([], []);

/** `keepTotals` of each group: the items by `itemKey`, the lines by `lineKey`. */
export function keepBy<Row extends KeepRow>(
  items: readonly SoldItemMoney<Row>[],
  lines: readonly KeptLine<Row>[],
  itemKey: (item: SoldItemMoney<Row>) => string,
  lineKey: (line: KeptLine<Row>) => string,
): Map<string, KeepTotals> {
  const itemsOf = Map.groupBy(items, itemKey);
  const linesOf = Map.groupBy(lines, lineKey);
  return new Map(
    [...new Set([...itemsOf.keys(), ...linesOf.keys()])].map((key) => [
      key,
      keepTotals(itemsOf.get(key) ?? [], linesOf.get(key) ?? []),
    ]),
  );
}

// Words ----------------------------------------------------------------------------------------

export const KEEP_LABEL = 'You keep';
export const WHOLE_SHOP_LABEL = 'Whole shop profit';
export const CLIENT_SHARE_LABEL = "Clients' share";
export const AFTER_PAYOUT_LABEL = 'Returns and changes after payout';
export const KEEP_ESTIMATED_NOTE = "An estimate until every sale's fees are final.";
export const KEEP_NOT_FINAL_NOTE = 'Shown once every fee and cost is known';
/** What the dashboard says about its numbers that still count the whole sale. */
export const WHOLE_SHOP_NOTE =
  "The averages and the brand and category rankings count the whole sale, before your clients' shares.";

/** The seller's figure with the lines that add up to it; an estimate is given and marked. */
export function keepView(totals: KeepTotals): SellerKeep {
  return {
    label: KEEP_LABEL,
    amount: usd(totals.keepCents),
    parts: [
      { label: WHOLE_SHOP_LABEL, amount: usd(totals.wholeShopCents) },
      { label: CLIENT_SHARE_LABEL, amount: usd(negated(totals.clientShareCents)) },
      ...(totals.afterPayoutCents === 0
        ? []
        : [{ label: AFTER_PAYOUT_LABEL, amount: usd(totals.afterPayoutCents) }]),
    ],
    estimated: totals.estimated,
    ...(totals.estimated ? { note: KEEP_ESTIMATED_NOTE } : {}),
  };
}

/** The seller's figure for a report that guesses nothing: left out, with why, until final. */
export function finalKeepView(totals: KeepTotals): SellerKeep {
  return totals.final
    ? keepView(totals)
    : { label: KEEP_LABEL, parts: [], estimated: false, note: KEEP_NOT_FINAL_NOTE };
}

function usd(amountCents: number) {
  return { amountCents, currency: 'USD' as const };
}

/** `-value`, with zero staying a plain zero. */
function negated(value: number): number {
  return value === 0 ? 0 : -value;
}
