/**
 * The items on the pickups' clocks (docs/features/pickups.md). Every function takes the
 * request's `Tenant` and filters on its account. The queries only narrow what is read; what an
 * item's columns mean on the clock is `@listora/today`'s (`pickupItemState`), applied in views.
 */
import type { DbExecutor, DbTransaction, InventoryItem, Marketplace } from '@listora/db';
import type { Day } from '@listora/today';

import { NOT_LIVE_LISTING_STATUSES } from '../items/repository.ts';
import type { Tenant } from '../tenancy.ts';

/** A list of items holds at most this many (the contract's `maxItems`). */
export const MAX_CLOCK_ITEMS = 500;

/** An item that came in a pickup, with the pickup's day. */
export type PickupItemRow = Pick<
  InventoryItem,
  | 'id'
  | 'sku'
  | 'client_code'
  | 'title'
  | 'currency'
  | 'list_price_cents'
  | 'status'
  | 'pre_archive_status'
  | 'returned_on'
  | 'client_id'
  | 'pickup_id'
> & { picked_up_on: Day };

function pickupItems(db: DbExecutor, tenant: Tenant) {
  return db
    .selectFrom('inventory_item as item')
    .innerJoin('client_pickup as pickup', (join) =>
      join
        .onRef('pickup.account_id', '=', 'item.account_id')
        .onRef('pickup.id', '=', 'item.pickup_id'),
    )
    .select([
      'item.id',
      'item.sku',
      'item.client_code',
      'item.title',
      'item.currency',
      'item.list_price_cents',
      'item.status',
      'item.pre_archive_status',
      'item.returned_on',
      'item.client_id',
      'item.pickup_id',
      'pickup.picked_up_on',
    ])
    .where('item.account_id', '=', tenant.accountId);
}

export interface PickupItemScope {
  /** Only this client's items. */
  clientId?: string | undefined;
}

/**
 * Items not given back whose pickup day is from `from` (when given) through `through`, the
 * oldest pickup day first, then by code. Sold ones are among them: the caller leaves them out.
 */
export async function itemsPickedUpThrough(
  db: DbExecutor,
  tenant: Tenant,
  range: { from?: Day; through: Day },
  scope: PickupItemScope,
): Promise<PickupItemRow[]> {
  let query = pickupItems(db, tenant)
    .where('item.returned_on', 'is', null)
    .where('item.status', 'not in', ['sold_pending_delist', 'sold', 'shipped'])
    .where('pickup.picked_up_on', '<=', range.through);
  if (range.from !== undefined) query = query.where('pickup.picked_up_on', '>=', range.from);
  if (scope.clientId !== undefined) query = query.where('item.client_id', '=', scope.clientId);
  return query
    .orderBy('pickup.picked_up_on')
    .orderBy('item.client_code')
    .orderBy('item.id')
    .limit(MAX_CLOCK_ITEMS)
    .execute();
}

/** Items given back that still have a listing that may be live, the latest given back first. */
export async function returnedItemsStillListed(
  db: DbExecutor,
  tenant: Tenant,
  scope: PickupItemScope,
): Promise<PickupItemRow[]> {
  let query = pickupItems(db, tenant)
    .where('item.returned_on', 'is not', null)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('marketplace_listing as listing')
          .select('listing.id')
          .whereRef('listing.account_id', '=', 'item.account_id')
          .whereRef('listing.item_id', '=', 'item.id')
          .where('listing.status', 'not in', NOT_LIVE_LISTING_STATUSES),
      ),
    );
  if (scope.clientId !== undefined) query = query.where('item.client_id', '=', scope.clientId);
  return query
    .orderBy('item.returned_on', 'desc')
    .orderBy('item.client_code')
    .orderBy('item.id')
    .limit(MAX_CLOCK_ITEMS)
    .execute();
}

/** The items that came in one pickup, by code. */
export async function itemsOfPickup(
  db: DbExecutor,
  tenant: Tenant,
  pickupId: string,
): Promise<PickupItemRow[]> {
  return pickupItems(db, tenant)
    .where('item.pickup_id', '=', pickupId)
    .orderBy('item.client_code')
    .orderBy('item.id')
    .limit(MAX_CLOCK_ITEMS)
    .execute();
}

/** The marketplaces where a listing of each item may be live, by item id. */
export async function liveMarketplacesByItem(
  db: DbExecutor,
  tenant: Tenant,
  itemIds: readonly string[],
): Promise<Map<string, Marketplace[]>> {
  const live = new Map<string, Marketplace[]>();
  if (itemIds.length === 0) return live;
  const rows = await db
    .selectFrom('marketplace_listing')
    .select(['item_id', 'marketplace'])
    .distinct()
    .where('account_id', '=', tenant.accountId)
    .where('item_id', 'in', itemIds)
    .where('status', 'not in', NOT_LIVE_LISTING_STATUSES)
    .orderBy('item_id')
    .orderBy('marketplace')
    .execute();
  for (const row of rows) {
    const list = live.get(row.item_id) ?? [];
    list.push(row.marketplace);
    live.set(row.item_id, list);
  }
  return live;
}

/** The pickup with this id, whichever client's it is. */
export async function findPickupById(
  db: DbExecutor,
  tenant: Tenant,
  pickupId: string,
): Promise<{ id: string; client_id: string; picked_up_on: Day } | undefined> {
  return db
    .selectFrom('client_pickup')
    .select(['id', 'client_id', 'picked_up_on'])
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', pickupId)
    .executeTakeFirst();
}

/** Writes the day the item went back, or takes it away; the item's `version` goes up. */
export async function setReturnedOn(
  trx: DbTransaction,
  tenant: Tenant,
  itemId: string,
  returnedOn: Day | null,
): Promise<void> {
  await trx
    .updateTable('inventory_item')
    .set({ returned_on: returnedOn })
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', itemId)
    .execute();
}
