/**
 * What counts as stock (docs/features/pickups.md, "A returned item is not stock"): an item the
 * seller holds to sell, so one that is a draft, ready, or listed and was not given back to its
 * client. An item given back keeps its status (so undoing the return puts it back exactly as
 * it was), and every read that counts or offers stock asks here instead of reading the status
 * alone: Inventory's lists and its oldest-first order, dead stock, and sell-through. A file that
 * lists every item says "Returned" for it (`showsAsReturned`): the inventory export.
 */
import { STOCK_ITEM_STATUSES, type ItemStatus } from '@listora/db';
import { sql, type RawBuilder } from 'kysely';

const isStockStatus = (status: ItemStatus): boolean =>
  (STOCK_ITEM_STATUSES as readonly ItemStatus[]).includes(status);

/** The statuses of an item that sold: the sale is what became of it, given back or not. */
export const SOLD_ITEM_STATUSES: readonly ItemStatus[] = ['sold_pending_delist', 'sold', 'shipped'];

/**
 * Whether a list shows the item as returned in place of its status, as the apps do ("Returned
 * Mar 1"): it was given back and did not sell since. Such an item is never stock.
 */
export function showsAsReturned(item: { status: ItemStatus; returnedOn: string | null }): boolean {
  return item.returnedOn !== null && !SOLD_ITEM_STATUSES.includes(item.status);
}

function statusList(statuses: readonly ItemStatus[]): RawBuilder<unknown> {
  return sql.join(statuses.map((status) => sql.lit(status)));
}

/** SQL: the `inventory_item` row named `table` is stock. */
export function isStock(table = 'inventory_item'): RawBuilder<boolean> {
  return hasStatus(STOCK_ITEM_STATUSES, table);
}

/**
 * SQL: the `inventory_item` row named `table` is in one of `statuses`, as a list of items
 * filters by status. An item given back answers to none of the stock statuses, whatever its
 * own says; it still answers to the others (`sold`, `archived`), which say what became of it.
 */
export function hasStatus(
  statuses: readonly ItemStatus[],
  table = 'inventory_item',
): RawBuilder<boolean> {
  const status = sql.ref(`${table}.status`);
  const stock = statuses.filter(isStockStatus);
  const others = statuses.filter((value) => !isStockStatus(value));
  const terms: RawBuilder<boolean>[] = [];
  if (stock.length > 0) {
    terms.push(
      sql<boolean>`(${status} in (${statusList(stock)}) and ${sql.ref(`${table}.returned_on`)} is null)`,
    );
  }
  if (others.length > 0) terms.push(sql<boolean>`${status} in (${statusList(others)})`);
  return terms.length === 0 ? sql<boolean>`false` : sql<boolean>`(${sql.join(terms, sql` or `)})`;
}
