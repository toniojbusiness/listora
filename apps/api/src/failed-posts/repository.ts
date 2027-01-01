/**
 * The listings that did not go through (docs/features/failed-posts.md), and what each failed
 * change keeps about its form. Like every repository, each function takes the request's `Tenant`
 * and filters on its account. Nothing here writes.
 */
import type { DbExecutor, InventoryItem, JsonValue } from '@listora/db';
import type { ValidationIssue } from '@listora/marketplaces';
import { type NotNull } from 'kysely';

import { LISTABLE_ITEM_STATUSES } from '../listings/views.ts';
import type { OperationRow } from '../listings/repository.ts';
import type { Tenant } from '../tenancy.ts';

export interface FailedPostFilter {
  itemId: string | undefined;
  listingId: string | undefined;
  /** Return only failed posts older than this one (keyset pagination). */
  beforeId: string | undefined;
  limit: number;
}

/**
 * The failed listings and relists that are their listing's newest change that was not canceled
 * (the one the listing's row shows), on items that can still be listed, newest first.
 * Operation ids are UUIDv7, so id order is creation order. Returns up to `limit + 1` rows so the
 * caller can tell whether another page exists.
 */
export async function failedPostRows(
  db: DbExecutor,
  tenant: Tenant,
  filter: FailedPostFilter,
): Promise<OperationRow[]> {
  let query = db
    .selectFrom('marketplace_operation as op')
    .innerJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'op.account_id')
        .onRef('listing.id', '=', 'op.listing_id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .selectAll('op')
    .$narrowType<{ listing_id: NotNull }>()
    .where('op.account_id', '=', tenant.accountId)
    .where('op.status', '=', 'failed')
    .where('op.kind', 'in', ['create', 'relist'])
    .where('item.status', 'in', [...LISTABLE_ITEM_STATUSES] as InventoryItem['status'][])
    .where('item.returned_on', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_operation as newer')
            .select('newer.id')
            .whereRef('newer.account_id', '=', 'op.account_id')
            .whereRef('newer.listing_id', '=', 'op.listing_id')
            .where('newer.status', '<>', 'canceled')
            .where((newer) =>
              newer(
                newer.refTuple('newer.created_at', 'newer.id'),
                '>',
                newer.refTuple('op.created_at', 'op.id'),
              ),
            ),
        ),
      ),
    );
  if (filter.itemId !== undefined) query = query.where('listing.item_id', '=', filter.itemId);
  if (filter.listingId !== undefined) query = query.where('op.listing_id', '=', filter.listingId);
  if (filter.beforeId !== undefined) query = query.where('op.id', '<', filter.beforeId);
  return query
    .orderBy('op.id', 'desc')
    .limit(filter.limit + 1)
    .execute();
}

/** The items with these ids (of the tenant's account), keyed by id. */
export async function itemsById(
  db: DbExecutor,
  tenant: Tenant,
  itemIds: readonly string[],
): Promise<Map<string, InventoryItem>> {
  if (itemIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('inventory_item')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('id', 'in', itemIds)
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * What Listora's own check refused on each operation's last step (`issues`, executor.ts), keyed
 * by operation id; an operation whose last step ran no check, or passed it, is left out.
 */
export async function refusedByCheck(
  db: DbExecutor,
  tenant: Tenant,
  operationIds: readonly string[],
): Promise<Map<string, Pick<ValidationIssue, 'field' | 'message'>[]>> {
  const byOperation = new Map<string, Pick<ValidationIssue, 'field' | 'message'>[]>();
  if (operationIds.length === 0) return byOperation;
  const rows = await db
    .selectFrom('operation_event')
    .select(['operation_id', 'detail'])
    .distinctOn('operation_id')
    .where('account_id', '=', tenant.accountId)
    .where('operation_id', 'in', operationIds)
    .orderBy('operation_id')
    .orderBy('id', 'desc')
    .execute();
  for (const row of rows) {
    const issues = row.detail['issues'];
    if (!Array.isArray(issues)) continue;
    const read = issues.flatMap((issue) => {
      if (typeof issue !== 'object' || issue === null || Array.isArray(issue)) return [];
      const { field, message } = issue;
      return typeof field === 'string' && typeof message === 'string' ? [{ field, message }] : [];
    });
    if (read.length > 0) byOperation.set(row.operation_id, read);
  }
  return byOperation;
}

/**
 * What the script of each operation's newest run saw of the shop's form (`seen` on the run's
 * last step, adapter/runner-sessions.ts), keyed by operation id; only runs that kept it.
 */
export async function seenByScript(
  db: DbExecutor,
  tenant: Tenant,
  operationIds: readonly string[],
): Promise<Map<string, JsonValue>> {
  const byOperation = new Map<string, JsonValue>();
  if (operationIds.length === 0) return byOperation;
  const rows = await db
    .selectFrom('automation_run')
    .select(['operation_id', 'steps'])
    .$narrowType<{ operation_id: NotNull }>()
    .distinctOn('operation_id')
    .where('account_id', '=', tenant.accountId)
    .where('operation_id', 'in', operationIds)
    .orderBy('operation_id')
    .orderBy('started_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  for (const row of rows) {
    const last = row.steps?.at(-1);
    if (typeof last !== 'object' || last === null || Array.isArray(last)) continue;
    const { seen } = last;
    if (seen !== undefined) byOperation.set(row.operation_id, seen);
  }
  return byOperation;
}
