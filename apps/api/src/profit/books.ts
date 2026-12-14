/**
 * A period's books (docs/features/profit.md#what-the-seller-keeps): its sold items with their
 * money and, for a seller with clients, the statement lines that say whose each share is. One
 * read for the profit dashboard, Today's money, and Reports, so the three count the same rows.
 */
import { loadOpenLines, loadPaidLines } from '@listora/consignment';
import type { DbExecutor } from '@listora/db';
import { soldItemMoney, type ProfitFeeRow, type SoldItemMoney } from '@listora/sales';

import type { Tenant } from '../tenancy.ts';
import {
  keepBy,
  keepTotals,
  keptLines,
  unplacedSaleItemIds,
  unsplitItem,
  type KeepLines,
  type KeepRow,
  type KeepTotals,
  type KeptLine,
} from './keep.ts';
import { feeRows, hasClients, standingSaleItemIds, type SaleWindow } from './repository.ts';

/** The days a period's lines fall on, both included, in the seller's time zone. */
export interface KeepDays {
  from: string;
  to: string;
  timeZone: string;
}

/**
 * How far a paid line's day can sit from its sale's day here: the line keeps the day of the
 * time zone its statement was paid in, which may not be this request's.
 */
const ZONE_SLACK_DAYS = 2;

export interface Books<Row extends KeepRow> {
  rows: Row[];
  fees: ProfitFeeRow[];
  /** Each row's money, in the rows' sale order. */
  sold: SoldItemMoney<Row>[];
  /** Null for a seller without clients: there is no share to take off. */
  consignment: { lines: KeepLines; standingElsewhere: ReadonlySet<string> } | null;
}

/**
 * Reads the window's sold items (`rows`), their fee lines, and the lines of `days`. The reads
 * are not one snapshot, so a statement paid between them can leave a client's item with no
 * line in either list; the books are then read once more.
 */
export async function loadBooks<Row extends KeepRow>(
  db: DbExecutor,
  tenant: Tenant,
  input: { window: SaleWindow; days: KeepDays; rows: () => Promise<Row[]> },
): Promise<Books<Row>> {
  const consigns = await hasClients(db, tenant);
  const read = async () => {
    const [rows, fees, lines] = await Promise.all([
      input.rows(),
      feeRows(db, tenant, input.window),
      consigns ? loadKeepLines(db, tenant, input.days) : null,
    ]);
    return { rows, fees, sold: soldItemMoney(rows, fees), lines };
  };
  let books = await read();
  if (books.lines !== null && unsplitItem(books.sold, books.lines) !== undefined) {
    books = await read();
  }
  const { lines, ...rest } = books;
  if (lines === null) return { ...rest, consignment: null };
  const standingElsewhere = await standingSaleItemIds(
    db,
    tenant,
    unplacedSaleItemIds(rest.sold, lines),
  );
  return { ...rest, consignment: { lines, standingElsewhere } };
}

async function loadKeepLines(db: DbExecutor, tenant: Tenant, days: KeepDays): Promise<KeepLines> {
  const [paid, open] = await Promise.all([
    loadPaidLines(db, tenant.accountId, {
      from: shiftedDay(days.from, -ZONE_SLACK_DAYS),
      to: shiftedDay(days.to, ZONE_SLACK_DAYS),
    }),
    loadOpenLines(db, tenant.accountId, days.timeZone),
  ]);
  return { paid, open };
}

/** A part of the books' period: some of its sold items and the lines that count with them. */
export interface KeepSlice<Row extends KeepRow> {
  items: SoldItemMoney<Row>[];
  lines: KeptLine<Row>[];
  totals: KeepTotals;
}

/**
 * What the seller keeps of the sold items that `holds` and the days that `inPeriod`; null for
 * a seller without clients. The dashboard's period is all of the books; each of Today's weeks
 * is a part of them.
 */
export function keepSlice<Row extends KeepRow>(
  books: Books<Row>,
  inPeriod: (day: string) => boolean,
  holds: (item: SoldItemMoney<Row>) => boolean = () => true,
): KeepSlice<Row> | null {
  if (books.consignment === null) return null;
  const items = books.sold.filter(holds);
  const standingElsewhere = new Set(books.consignment.standingElsewhere);
  // An item of the books outside this slice stands too: its paid line counts in its own slice.
  for (const item of books.sold) {
    if (!holds(item)) standingElsewhere.add(item.row.saleItemId);
  }
  const lines = keptLines({
    items,
    lines: books.consignment.lines,
    inPeriod,
    standingElsewhere,
  });
  return { items, lines, totals: keepTotals(items, lines) };
}

/** The slice's totals by group: its items by `itemKey`, its lines by `lineKey`. */
export function sliceBy<Row extends KeepRow>(
  slice: KeepSlice<Row>,
  itemKey: (item: SoldItemMoney<Row>) => string,
  lineKey: (line: KeptLine<Row>) => string,
): Map<string, KeepTotals> {
  return keepBy(slice.items, slice.lines, itemKey, lineKey);
}

/** Whether `day` is one of `days`. */
export function within(days: { from: string; to: string }): (day: string) => boolean {
  return (day) => day >= days.from && day <= days.to;
}

function shiftedDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
