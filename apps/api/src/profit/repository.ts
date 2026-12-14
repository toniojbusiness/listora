/**
 * The profit dashboard's queries (docs/features/profit.md). Each takes the request's `Tenant`
 * and filters on its account. A period is a range of days in the seller's time zone, turned
 * into instants by Postgres (`<day>::timestamp at time zone <zone>`), so the range scan uses
 * `sale_sold_at_idx` on (account_id, sold_at).
 */
import { SALE_CLIENT_ID, SOLD_FOR_CLIENT } from '@listora/consignment';
import type { DbExecutor, ItemStatus } from '@listora/db';
import type { ProfitFeeRow, ProfitItemRow, ProfitPeriodDays } from '@listora/sales';
import { STANDING_SALE_STATUSES } from '@listora/sales';
import { sql, type RawBuilder } from 'kysely';

import { hasStatus, isStock } from '../pickups/stock.ts';
import type { Tenant } from '../tenancy.ts';

export interface ProfitPeriodQuery extends ProfitPeriodDays {
  /** An IANA time zone the caller checked. */
  timeZone: string;
}

export function periodStart(period: ProfitPeriodQuery): RawBuilder<Date> {
  return sql<Date>`(${period.from}::date)::timestamp at time zone ${period.timeZone}`;
}

export function periodEnd(period: ProfitPeriodQuery): RawBuilder<Date> {
  return sql<Date>`(${period.to}::date + 1)::timestamp at time zone ${period.timeZone}`;
}

/**
 * The sales a read covers: those sold from `start` up to, not including, `end`. `timeZone` says
 * which day each sold on.
 */
export interface SaleWindow {
  start: RawBuilder<Date>;
  end: RawBuilder<Date>;
  timeZone: string;
}

/** A period's days as the instants they span in its time zone. */
export function periodWindow(period: ProfitPeriodQuery): SaleWindow {
  return { start: periodStart(period), end: periodEnd(period), timeZone: period.timeZone };
}

/** The window of a read given either as a window or as a period of days. */
function windowOf(range: SaleWindow | ProfitPeriodQuery): SaleWindow {
  return 'from' in range ? periodWindow(range) : range;
}

/** The sales sold from `start` up to, not including, `end`. */
export function instantWindow(start: Date, end: Date, timeZone: string): SaleWindow {
  return { start: sql<Date>`${start}`, end: sql<Date>`${end}`, timeZone };
}

/**
 * An item sold for a client cost the seller nothing (docs/features/consignment.md), so it is
 * sold at a cost of zero, never at a missing one, whatever its row holds. A sale from before
 * the item's client was added is the seller's own and keeps its cost (`SOLD_FOR_CLIENT`). For a
 * query that names the sale `sale`, the item `item`, and its client (left joined) `client`.
 */
export const SOLD_ITEM_COST = sql<
  number | null
>`case when ${SOLD_FOR_CLIENT} then 0 else item.cost_cents end`;

/** A sold item with whose it is: what the seller keeps of it depends on that (keep.ts). */
export interface SoldItemRow extends ProfitItemRow {
  /**
   * The client it was sold for; null for the seller's own and unsorted items, and for a sale
   * from before the item's client was added.
   */
  clientId: string | null;
  soldAt: Date;
}

/**
 * One row per item sold in the window on a sale that stands, in sale then item order. The days
 * to sell run from the item's first listing before the sale or, never listed through Listora,
 * from when it was added.
 */
export async function soldItemRows(
  db: DbExecutor,
  tenant: Tenant,
  window: SaleWindow,
): Promise<SoldItemRow[]> {
  const rows = await db
    .selectFrom('sale')
    .innerJoin('sale_item', (join) =>
      join
        .onRef('sale_item.account_id', '=', 'sale.account_id')
        .onRef('sale_item.sale_id', '=', 'sale.id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'sale_item.account_id')
        .onRef('item.id', '=', 'sale_item.item_id'),
    )
    .leftJoin('client', (join) =>
      join
        .onRef('client.account_id', '=', 'item.account_id')
        .onRef('client.id', '=', 'item.client_id'),
    )
    .select((eb) => [
      'sale.id as saleId',
      'sale.marketplace',
      'sale.sold_at as soldAt',
      'sale.shipping_charged_cents as shippingChargedCents',
      'sale.shipping_cost_cents as shippingCostCents',
      'sale_item.id as saleItemId',
      'sale_item.sale_price_cents as salePriceCents',
      SALE_CLIENT_ID.as('clientId'),
      SOLD_ITEM_COST.as('costCents'),
      'item.brand',
      'item.category',
      sql<string>`to_char(sale.sold_at at time zone ${window.timeZone}, 'YYYY-MM-DD')`.as('soldOn'),
      sql<number>`greatest(0, extract(epoch from sale.sold_at - coalesce(${eb
        .selectFrom('marketplace_listing as listing')
        .select((inner) => inner.fn.min('listing.listed_at').as('first'))
        .whereRef('listing.account_id', '=', 'sale_item.account_id')
        .whereRef('listing.item_id', '=', 'sale_item.item_id')
        .whereRef(
          'listing.listed_at',
          '<=',
          'sale.sold_at',
        )}, item.created_at)) / 86400)::float8`.as('daysToSell'),
    ])
    .where('sale.account_id', '=', tenant.accountId)
    .where('sale.status', 'in', STANDING_SALE_STATUSES)
    .where('sale.sold_at', '>=', window.start)
    .where('sale.sold_at', '<', window.end)
    .orderBy('sale.id')
    .orderBy('sale_item.id')
    .execute();
  return rows;
}

/**
 * The fee lines of a window, or of a period's days, summed per sale, item (null for the order),
 * and label or not.
 */
export async function feeRows(
  db: DbExecutor,
  tenant: Tenant,
  range: SaleWindow | ProfitPeriodQuery,
): Promise<ProfitFeeRow[]> {
  const window = windowOf(range);
  return db
    .selectFrom('fee_line as fee')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'fee.account_id').onRef('sale.id', '=', 'fee.sale_id'),
    )
    .select([
      'fee.sale_id as saleId',
      'fee.sale_item_id as saleItemId',
      sql<boolean>`fee.kind = 'shipping_label'`.as('shippingLabel'),
      sql<number>`sum(fee.amount_cents)::bigint`.as('amountCents'),
      sql<boolean>`bool_or(fee.source = 'estimated')`.as('estimated'),
    ])
    .where('fee.account_id', '=', tenant.accountId)
    .where('sale.status', 'in', STANDING_SALE_STATUSES)
    .where('sale.sold_at', '>=', window.start)
    .where('sale.sold_at', '<', window.end)
    .groupBy(['fee.sale_id', 'fee.sale_item_id', sql`fee.kind = 'shipping_label'`])
    .execute();
}

/**
 * Whether the account sells for clients: it has a client. Only then is there a share to take
 * off, so a seller without one is shown exactly the whole shop's numbers.
 */
export async function hasClients(db: DbExecutor, tenant: Tenant): Promise<boolean> {
  const row = await db
    .selectFrom('client')
    .select('id')
    .where('account_id', '=', tenant.accountId)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** Which of the sold items given are on a sale that stands. */
export async function standingSaleItemIds(
  db: DbExecutor,
  tenant: Tenant,
  saleItemIds: readonly string[],
): Promise<Set<string>> {
  if (saleItemIds.length === 0) return new Set();
  const rows = await db
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .select('sale_item.id')
    .where('sale_item.account_id', '=', tenant.accountId)
    .where('sale_item.id', 'in', [...new Set(saleItemIds)])
    .where('sale.status', 'in', STANDING_SALE_STATUSES)
    .execute();
  return new Set(rows.map((row) => row.id));
}

/**
 * Items listed now that were added by the period's end (sell-through's unsold side). An item
 * given back to its client is not among them, even while its listing is still coming down.
 */
export async function listedItemCount(
  db: DbExecutor,
  tenant: Tenant,
  period: ProfitPeriodQuery,
): Promise<number> {
  const row = await db
    .selectFrom('inventory_item')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where('account_id', '=', tenant.accountId)
    .where(hasStatus(['listed']))
    .where('created_at', '<', periodEnd(period))
    .executeTakeFirstOrThrow();
  return row.count;
}

export interface DeadStockTotals {
  itemCount: number;
  costCents: number;
  missingCostCount: number;
}

export interface DeadStockItemRow {
  id: string;
  sku: string;
  clientCode: string | null;
  title: string | null;
  status: ItemStatus;
  costCents: number | null;
  ageDays: number;
}

export interface DeadStockRows {
  over60Days: DeadStockTotals;
  over90Days: DeadStockTotals;
  /** Up to `limit` items over 60 days, oldest first. */
  oldest: DeadStockItemRow[];
}

/**
 * Stock (items for sale or being prepared, and not given back to a client: `isStock`) by its
 * age on `today` (a day in `timeZone`): whole days since the purchase date or, without one,
 * since the item was added.
 */
export async function deadStockRows(
  db: DbExecutor,
  tenant: Tenant,
  options: { today: string; timeZone: string; limit: number },
): Promise<DeadStockRows> {
  const aged = db
    .selectFrom('inventory_item')
    .select([
      'id',
      'sku',
      'client_code as clientCode',
      'title',
      'status',
      'cost_cents as costCents',
      sql<number>`${options.today}::date - coalesce(purchase_date, (created_at at time zone ${options.timeZone})::date)`.as(
        'ageDays',
      ),
    ])
    .where('account_id', '=', tenant.accountId)
    .where(isStock());

  const [totals, oldest] = await Promise.all([
    db
      .selectFrom(aged.as('aged'))
      .select([
        sql<number>`count(*) filter (where "ageDays" > 60)`.as('over60Count'),
        sql<number>`coalesce(sum("costCents") filter (where "ageDays" > 60), 0)::bigint`.as(
          'over60Cost',
        ),
        sql<number>`count(*) filter (where "ageDays" > 60 and "costCents" is null)`.as(
          'over60WithoutCost',
        ),
        sql<number>`count(*) filter (where "ageDays" > 90)`.as('over90Count'),
        sql<number>`coalesce(sum("costCents") filter (where "ageDays" > 90), 0)::bigint`.as(
          'over90Cost',
        ),
        sql<number>`count(*) filter (where "ageDays" > 90 and "costCents" is null)`.as(
          'over90WithoutCost',
        ),
      ])
      .executeTakeFirstOrThrow(),
    db
      .selectFrom(aged.as('aged'))
      .selectAll()
      .where('ageDays', '>', 60)
      .orderBy('ageDays', 'desc')
      .orderBy('sku')
      .limit(options.limit)
      .execute(),
  ]);
  return {
    over60Days: {
      itemCount: totals.over60Count,
      costCents: totals.over60Cost,
      missingCostCount: totals.over60WithoutCost,
    },
    over90Days: {
      itemCount: totals.over90Count,
      costCents: totals.over90Cost,
      missingCostCount: totals.over90WithoutCost,
    },
    oldest,
  };
}
