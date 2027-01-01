/**
 * An item's sale as the lists know it: whether the item sold, when, and for how much. One rule
 * for the order of an owner's page (`./sort.ts`) and for what a card says (`ItemSummary.sale`).
 */
import type { ItemSummary, ItemSummarySale } from '@listora/api-contract';
import type { DbExecutor, InventoryItem, SaleStatus } from '@listora/db';
import { sql } from 'kysely';

import { hasStatus, SOLD_ITEM_STATUSES } from '../pickups/stock.ts';
import type { Tenant } from '../tenancy.ts';

/** A sale that was undone is no sale of its items any more. */
const UNDONE_SALE_STATUSES = ['canceled', 'returned'] as const satisfies readonly SaleStatus[];

/** SQL: the `inventory_item` row sold; the sale is what became of it, given back before or not. */
export const IS_SOLD = hasStatus(SOLD_ITEM_STATUSES);

/**
 * SQL: when the `inventory_item` row sold, by the newest of its sales that stands; null for an
 * item no such sale is recorded for.
 */
export const SOLD_AT = sql`(
  select max(sale.sold_at) from sale_item
  join sale on sale.account_id = sale_item.account_id and sale.id = sale_item.sale_id
  where sale_item.account_id = inventory_item.account_id
    and sale_item.item_id = inventory_item.id
    and sale.status not in (${sql.join(UNDONE_SALE_STATUSES.map((status) => sql.lit(status)))})
)`;

/**
 * What a list says of each sold item's sale, by item id: the newest of its sales that stands.
 * Sold is the item's stored status (sold, still being taken down elsewhere, or shipped),
 * whatever a view words it as. One lookup for any number of items, sold or not, so a page reads
 * in as many statements whatever is on it.
 */
export async function itemSummarySales(
  db: DbExecutor,
  tenant: Tenant,
  items: readonly InventoryItem[],
): Promise<Map<string, ItemSummarySale>> {
  if (items.length === 0) return new Map();
  const rows = await db
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .distinctOn('sale_item.item_id')
    .select([
      'sale_item.item_id',
      'sale_item.sale_price_cents',
      'sale_item.currency',
      'sale.marketplace',
      'sale.sold_at',
    ])
    .where('sale_item.account_id', '=', tenant.accountId)
    .where(
      'sale_item.item_id',
      'in',
      items.map((item) => item.id),
    )
    .where('sale.status', 'not in', UNDONE_SALE_STATUSES)
    .orderBy('sale_item.item_id')
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale.id', 'desc')
    .execute();
  const sold = new Set(
    items.filter((item) => SOLD_ITEM_STATUSES.includes(item.status)).map((item) => item.id),
  );
  return new Map(
    rows
      .filter((row) => sold.has(row.item_id))
      .map((row) => [
        row.item_id,
        {
          soldOn: row.marketplace,
          soldAt: row.sold_at.toISOString(),
          salePrice: { amountCents: row.sale_price_cents, currency: row.currency },
        },
      ]),
  );
}

/** The newest sale of a sold item that stands; none for an item that is not sold. */
export async function standingSaleId(
  db: DbExecutor,
  tenant: Tenant,
  item: InventoryItem,
): Promise<string | undefined> {
  if (!SOLD_ITEM_STATUSES.includes(item.status)) return undefined;
  const row = await db
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .select('sale.id')
    .where('sale_item.account_id', '=', tenant.accountId)
    .where('sale_item.item_id', '=', item.id)
    .where('sale.status', 'not in', UNDONE_SALE_STATUSES)
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale.id', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row?.id;
}

/** The summary with its sale, when its item sold and the sale is among `sales`. */
export function withSale(
  summary: ItemSummary,
  sales: ReadonlyMap<string, ItemSummarySale>,
): ItemSummary {
  const sale = sales.get(summary.id);
  return sale === undefined ? summary : { ...summary, sale };
}
