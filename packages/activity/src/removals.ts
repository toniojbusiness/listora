/**
 * The history of listings Listora ended by itself after a sale (docs/features/auto-delist.md,
 * "The history of removals"): one entry per listing, newest first, with what became of it, on
 * which shop, where the item sold, and why that listing was the one to end (the code both
 * carry, or the item both are listings of). Read from the delist operations and from the item's
 * line about the sale (`item.sold`), which keeps what the two codes said for as long as the item
 * is kept, while an operation's steps go after 180 days (docs/features/privacy.md).
 */
import { sql, type NotNull } from 'kysely';

import { delistResultState } from '@listora/auto-delist';
import type { DbExecutor, JsonObject } from '@listora/db';
import { skuCheckOf, type SkuCheck } from '@listora/operations';

import type { ActivityEntry } from './entry.ts';
import { removalDetail, removalOutcome, removalReason, removalTitle } from './words.ts';

/** An entry, and the cursor that continues after it. */
export interface RemovalEntry {
  entry: ActivityEntry;
  after: RemovalCursor;
}

/** Where a page ended: the entry's time in milliseconds, and its operation. */
export interface RemovalCursor {
  atMs: number;
  operationId: string;
}

export interface RemovalsPage {
  accountId: string;
  /** The last entry of the page before. */
  after?: RemovalCursor;
  limit: number;
}

/** The item as the seller knows it: its title, else its code. */
function itemName(item: { title: string | null; client_code: string | null }): string {
  const title = item.title?.trim() ?? '';
  if (title !== '') return title;
  return item.client_code === null ? 'An item' : `Item ${item.client_code}`;
}

/** What the codes said about the listing, on the item's line about the sale; none on an old line. */
function skuOf(line: JsonObject | null, listingId: string): SkuCheck | undefined {
  const delists = line?.['delists'];
  if (!Array.isArray(delists)) return undefined;
  for (const delist of delists) {
    if (typeof delist !== 'object' || delist === null || Array.isArray(delist)) continue;
    if (delist['listingId'] === listingId) return skuCheckOf(delist['sku']);
  }
  return undefined;
}

/** The account's automatic removals, newest first (by the last step of each). */
export async function loadRemovals(db: DbExecutor, page: RemovalsPage): Promise<RemovalEntry[]> {
  // Whole milliseconds, as a cursor carries them, so no entry falls between two pages.
  const at = sql<Date>`date_trunc('milliseconds', coalesce(last_step.at, op.updated_at))`;
  const rows = await db
    .selectFrom('marketplace_operation as op')
    .innerJoin('delist_run as run', (join) =>
      join.onRef('run.account_id', '=', 'op.account_id').onRef('run.id', '=', 'op.delist_run_id'),
    )
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'run.account_id').onRef('sale.id', '=', 'run.sale_id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join.onRef('item.account_id', '=', 'run.account_id').onRef('item.id', '=', 'run.item_id'),
    )
    .innerJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'op.account_id')
        .onRef('listing.id', '=', 'op.listing_id'),
    )
    // The step that ended it, or the newest one so far: a row's own time moves with any change.
    .innerJoinLateral(
      (eb) =>
        eb
          .selectFrom('operation_event as step')
          .select((step) => step.fn.max('step.created_at').as('at'))
          .whereRef('step.account_id', '=', 'op.account_id')
          .whereRef('step.operation_id', '=', 'op.id')
          .as('last_step'),
      (join) => join.onTrue(),
    )
    .select((eb) => [
      'op.id',
      'op.status',
      'op.success_evidence',
      'op.listing_id',
      at.as('at'),
      'listing.marketplace',
      'item.id as item_id',
      'item.title',
      'item.client_code',
      'sale.id as sale_id',
      'sale.marketplace as sold_on',
      // The item's line about the sale names each listing it ended, and what the codes said.
      eb
        .selectFrom('audit_log as line')
        .select('line.changes')
        .whereRef('line.account_id', '=', 'run.account_id')
        .whereRef('line.item_id', '=', 'run.item_id')
        .where('line.action', '=', 'item.sold')
        .where(sql<boolean>`line.changes->>'delistRunId' = run.id::text`)
        .limit(1)
        .as('sold_line'),
    ])
    .$narrowType<{ listing_id: NotNull }>()
    .where('op.account_id', '=', page.accountId)
    .where('op.origin', '=', 'auto_delist')
    .$if(page.after !== undefined, (query) =>
      query.where(
        sql<boolean>`(${at}, op.id) < (${new Date(page.after?.atMs ?? 0)}, ${page.after?.operationId ?? null}::uuid)`,
      ),
    )
    .orderBy(at, 'desc')
    .orderBy('op.id', 'desc')
    .limit(page.limit)
    .execute();
  return rows.map((row) => {
    const state = delistResultState({
      status: row.status,
      successEvidence: row.success_evidence,
    });
    return {
      entry: {
        id: `removal:${row.id}`,
        at: row.at,
        kind: 'delist',
        source: state === 'user_confirmed' ? 'you' : 'listora',
        outcome: removalOutcome(state),
        marketplace: row.marketplace,
        title: removalTitle(state, row.marketplace),
        detail: removalDetail({
          item: itemName(row),
          soldOn: row.sold_on,
          reason: removalReason(skuOf(row.sold_line, row.listing_id)),
        }),
        itemId: row.item_id,
        listingId: row.listing_id,
        operationId: row.id,
        saleId: row.sale_id,
        durationMs: null,
        steps: null,
        error: null,
        reference: null,
        photoKey: null,
      },
      after: { atMs: row.at.getTime(), operationId: row.id },
    };
  });
}
