/**
 * Taking listings off an item she said they were (docs/features/shop-removal.md, "Undoing
 * an answer"): what separating a second copy (doubles.ts) and undoing a "same item" answer about a
 * listing alone (same-item.ts) have in common. The listings go to another item with everything
 * that is theirs: the sales they made, with their place, price, and day, their offers, and
 * their tasks; and the item they leave is what it was before her answer.
 *
 * Only Listora's records change. Nothing is ended, hidden, or posted on a shop, a listing
 * Listora ended meanwhile stays ended, and no figure of a sale changes.
 */
import { sql } from 'kysely';

import type { DbTransaction, ItemStatus, ListingImportMatch, Marketplace } from '@listora/db';
import {
  cancelUnsentDelists,
  END_STILL_FOR_SALE,
  leaveDelistRun,
  syncItemListedStatus,
  UNFINISHED_STATUSES,
} from '@listora/operations';

import { AnswerRefusedError } from './answers.ts';
import type { WithdrawnPost } from './posts-not-up.ts';

/** The statuses of an item that sold. */
export const SOLD: readonly ItemStatus[] = ['sold_pending_delist', 'sold', 'shipped'];

/** A listing that leaves, and the row it is on the other item (the same row, or a new one). */
export interface LeavingListing {
  id: string;
  /** The listing's row on its new item; its own when it moves as it is. */
  becomes: string;
}

/** The sales that go with the listings, each line with the listing it sold through. */
export interface MovingSales {
  /** Each `sale_item` with the listing it named; `null` for one that named none. */
  lines: {
    id: string;
    saleId: string;
    listingId: string | null;
    standing: boolean;
    shipped: boolean;
  }[];
  /** What the item was before the first of them sold it, as its own history says. */
  soldFrom: ItemStatus | null;
}

/** Refuses while a change to one of the listings is under way: its result decides first. */
export async function refuseWhileBusy(
  trx: DbTransaction,
  accountId: string,
  listingIds: readonly string[],
): Promise<void> {
  if (listingIds.length === 0) return;
  const busy = await trx
    .selectFrom('marketplace_operation')
    .select('id')
    .where('account_id', '=', accountId)
    .where('listing_id', 'in', [...listingIds])
    .where('status', 'in', [...UNFINISHED_STATUSES])
    .executeTakeFirst();
  if (busy !== undefined) {
    throw new AnswerRefusedError(
      'listed_there',
      'Listora is still changing this listing. Answer again in a moment.',
    );
  }
}

/**
 * Lets go of the sales that go with the listings: the ones that sold through them, and
 * `alsoSaleIds` (the ones a second copy brought that name no listing). Their delists of the
 * item's other listings that reached no shop yet are stopped, as when a sale is canceled, and
 * the tasks that asked about those listings because of these sales are dismissed: the item did
 * not sell. Refused, with nothing changed, when one of them is on a statement she paid, or
 * while Listora is ending a listing because of it.
 */
export async function releaseSales(
  trx: DbTransaction,
  from: { accountId: string; itemId: string },
  listingIds: readonly string[],
  alsoSaleIds: readonly string[] = [],
): Promise<MovingSales> {
  const { accountId, itemId } = from;
  if (listingIds.length === 0 && alsoSaleIds.length === 0) return { lines: [], soldFrom: null };
  const rows = await trx
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .select(['sale_item.id', 'sale_item.sale_id', 'sale_item.listing_id', 'sale.status'])
    .where('sale_item.account_id', '=', accountId)
    .where('sale_item.item_id', '=', itemId)
    .where((eb) =>
      eb.or([
        ...(listingIds.length === 0 ? [] : [eb('sale_item.listing_id', 'in', [...listingIds])]),
        ...(alsoSaleIds.length === 0 ? [] : [eb('sale_item.sale_id', 'in', [...alsoSaleIds])]),
      ]),
    )
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale_item.id')
    .forUpdate('sale_item')
    .execute();
  if (rows.length === 0) return { lines: [], soldFrom: null };
  const lineIds = rows.map((row) => row.id);
  const saleIds = rows.map((row) => row.sale_id);
  const paid = await trx
    .selectFrom('consignment_statement_line')
    .select('id')
    .where('account_id', '=', accountId)
    .where('sale_item_id', 'in', lineIds)
    .limit(1)
    .executeTakeFirst();
  if (paid !== undefined) {
    throw new AnswerRefusedError(
      'listed_there',
      'The sale of this listing is on a statement you already paid, so the two stay one item.',
    );
  }
  const runs = await trx
    .selectFrom('delist_run')
    .select('id')
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('sale_id', 'in', saleIds)
    .execute();
  for (const run of runs) {
    const ending = await trx
      .selectFrom('marketplace_operation')
      .select('id')
      .where('account_id', '=', accountId)
      .where('delist_run_id', '=', run.id)
      .where('status', 'in', ['running', 'verifying'])
      .limit(1)
      .executeTakeFirst();
    if (ending !== undefined) {
      throw new AnswerRefusedError(
        'listed_there',
        'Listora is still ending another listing of this item. Answer again in a moment.',
      );
    }
    const stopped = await cancelUnsentDelists(trx, {
      accountId,
      delistRunId: run.id,
      reason: 'the sale is of another item',
    });
    await leaveDelistRun(trx, accountId, stopped);
  }
  await trx
    .updateTable('user_task')
    .set({ status: 'dismissed', completed_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('sale_id', 'in', saleIds)
    .where('status', '=', 'open')
    .where('operation_id', 'is', null)
    .where((eb) => eb(eb.ref('payload', '->>').key('ask'), '=', END_STILL_FOR_SALE))
    .$if(listingIds.length > 0, (query) => query.where('listing_id', 'not in', [...listingIds]))
    .execute();
  // What the item was when they sold it, before anything of its history is read otherwise.
  const said = await trx
    .selectFrom('audit_log')
    .select(sql<string | null>`changes->'status'->>'from'`.as('from'))
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('action', '=', 'item.sold')
    .where(sql<string>`changes->>'saleId'`, 'in', saleIds)
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirst();
  // A sale names its item and its listing together: it lets go of the listing while that
  // changes hands, and takes it up again with its new item (`settleSales`).
  await trx
    .updateTable('sale_item')
    .set({ listing_id: null })
    .where('account_id', '=', accountId)
    .where('id', 'in', lineIds)
    .execute();
  return {
    lines: rows.map((row) => ({
      id: row.id,
      saleId: row.sale_id,
      listingId: row.listing_id,
      standing: row.status !== 'canceled' && row.status !== 'returned',
      shipped: row.status === 'shipped',
    })),
    soldFrom: (said?.from ?? null) as ItemStatus | null,
  };
}

/** The sales `releaseSales` let go of are `itemId`'s now, through the listings they sold. */
export async function settleSales(
  trx: DbTransaction,
  to: { accountId: string; itemId: string },
  sales: MovingSales,
  listings: readonly LeavingListing[],
): Promise<void> {
  const becomes = new Map(listings.map((listing) => [listing.id, listing.becomes]));
  for (const line of sales.lines) {
    await moveSaleLine(trx, to.accountId, {
      lineId: line.id,
      itemId: to.itemId,
      listingId: line.listingId === null ? null : (becomes.get(line.listingId) ?? null),
    });
  }
}

/**
 * A sale's line becomes another item's, with what Listora did about it: the line and its
 * delist run in one statement, as their foreign key asks. No figure of the sale changes.
 */
export async function moveSaleLine(
  trx: DbTransaction,
  accountId: string,
  line: { lineId: string; itemId: string; listingId: string | null },
): Promise<void> {
  await sql`
    with was as (
      select sale_id, item_id from sale_item
      where account_id = ${accountId} and id = ${line.lineId}
    ), moved as (
      update sale_item set item_id = ${line.itemId}, listing_id = ${line.listingId}
      where account_id = ${accountId} and id = ${line.lineId}
    )
    update delist_run set item_id = ${line.itemId}
    from was
    where delist_run.account_id = ${accountId}
      and delist_run.sale_id = was.sale_id
      and delist_run.item_id = was.item_id
  `.execute(trx);
}

/**
 * The listings are `toId`'s, with their offers and tasks. A task that asked whether to end one
 * of them because the item it leaves had sold no longer holds; one about a sale that goes along
 * (`sales`) still does.
 */
export async function handOver(
  trx: DbTransaction,
  move: { accountId: string; fromId: string; toId: string; listingIds: readonly string[] },
  sales: MovingSales,
): Promise<void> {
  const { accountId, fromId, toId } = move;
  const listingIds = [...move.listingIds];
  if (listingIds.length === 0) return;
  await trx
    .updateTable('marketplace_listing')
    .set({
      item_id: toId,
      joined_by: null,
      join_confirmed_at: null,
      joined_from_item_id: null,
    })
    .where('account_id', '=', accountId)
    .where('id', 'in', listingIds)
    .execute();
  // What the marketplace said of the listing follows it: its offers, and what waits.
  await trx
    .updateTable('marketplace_offer')
    .set({ item_id: toId })
    .where('account_id', '=', accountId)
    .where('listing_id', 'in', listingIds)
    .execute();
  await trx
    .updateTable('user_task')
    .set({ item_id: toId })
    .where('account_id', '=', accountId)
    .where('listing_id', 'in', listingIds)
    .where('item_id', '=', fromId)
    .execute();
  const along = sales.lines.map((line) => line.saleId);
  await trx
    .updateTable('user_task')
    .set({ status: 'dismissed', completed_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('listing_id', 'in', listingIds)
    .where('status', '=', 'open')
    .where('operation_id', 'is', null)
    .where((eb) => eb(eb.ref('payload', '->>').key('ask'), '=', END_STILL_FOR_SALE))
    .$if(along.length > 0, (query) =>
      query.where((eb) => eb.or([eb('sale_id', 'is', null), eb('sale_id', 'not in', along)])),
    )
    .execute();
}

/** A listing as it was before a join, with its times as the database keeps them. */
export interface SoldMark {
  listingId: string;
  status: string;
  /** `sold_unrecorded_at` to the microsecond, as text; null when nothing was open about it. */
  unrecordedAt: string | null;
  /** How it had joined the item it was on, when it was not that item's own. */
  joinedBy: ListingImportMatch | null;
  confirmedAt: string | null;
  joinedFrom: string | null;
}

/** The marks of the item's listings as they are now, for `restoreSoldMarks` later. */
export async function soldMarks(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
): Promise<SoldMark[]> {
  const rows = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'status', 'joined_by', 'joined_from_item_id'])
    .select([
      sql<string | null>`sold_unrecorded_at::text`.as('unrecorded'),
      sql<string | null>`join_confirmed_at::text`.as('confirmed'),
    ])
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    listingId: row.id,
    status: row.status,
    unrecordedAt: row.unrecorded,
    joinedBy: row.joined_by,
    confirmedAt: row.confirmed,
    joinedFrom: row.joined_from_item_id,
  }));
}

/**
 * The mark of a listing she marked as sold by hand is open again: its shop, its price, and its
 * day never left the listing's row, but on the item she had joined it to a sale explained it.
 * On an item of its own nothing does, so it says so again, and Today asks where it sold where
 * it asked before. The mark comes back exactly where `was` kept it; for a join made before it
 * was kept, it is since the listing came into Listora, or since the read that found it sold.
 * One that had itself joined the item it goes back to says so again.
 */
export async function restoreSoldMarks(
  trx: DbTransaction,
  accountId: string,
  listingIds: readonly string[],
  was: readonly SoldMark[] = [],
): Promise<void> {
  for (const listingId of listingIds) {
    const mark = was.find((kept) => kept.listingId === listingId);
    if (mark !== undefined && mark.joinedBy !== null) {
      await trx
        .updateTable('marketplace_listing')
        .set({
          joined_by: mark.joinedBy,
          join_confirmed_at: sql<Date | null>`${mark.confirmedAt}::timestamptz`,
          joined_from_item_id: mark.joinedFrom,
        })
        .where('account_id', '=', accountId)
        .where('id', '=', listingId)
        .execute();
    }
    // It was sold then too, and nothing was open about it: nothing is now.
    if (mark?.status === 'sold' && mark.unrecordedAt === null) continue;
    await trx
      .updateTable('marketplace_listing')
      .set({
        sold_unrecorded_at:
          mark?.unrecordedAt === undefined || mark.unrecordedAt === null
            ? sql<Date>`case when marked_sold_at is not null then greatest(created_at, ended_at)
                else ended_at end`
            : sql<Date>`${mark.unrecordedAt}::timestamptz`,
      })
      .where('account_id', '=', accountId)
      .where('id', '=', listingId)
      .where('status', '=', 'sold')
      .where('ended_at', 'is not', null)
      .where('sold_unrecorded_at', 'is', null)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('sale_item')
              .select('sale_item.id')
              .whereRef('sale_item.account_id', '=', 'marketplace_listing.account_id')
              .whereRef('sale_item.listing_id', '=', 'marketplace_listing.id'),
          ),
        ),
      )
      .execute();
  }
}

/**
 * The item the listings left has the status it had before her answer, as far as its own sales
 * and listings do not say otherwise since: a sale of its own keeps it sold; an item that was
 * sold stays sold; else it is for sale again, listed where a listing of it still is.
 */
export async function restoreItemStatus(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  before: ItemStatus | null,
  sales: MovingSales,
): Promise<void> {
  const item = await trx
    .selectFrom('inventory_item')
    .select('status')
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .executeTakeFirstOrThrow();
  if (item.status === 'archived') return;
  const sold = SOLD.includes(item.status);
  if (sold) {
    // Sold by something that did not leave: nothing to give back.
    if (sales.lines.length === 0) return;
    const own = await trx
      .selectFrom('sale_item')
      .innerJoin('sale', (join) =>
        join
          .onRef('sale.account_id', '=', 'sale_item.account_id')
          .onRef('sale.id', '=', 'sale_item.sale_id'),
      )
      .select('sale_item.id')
      .where('sale_item.account_id', '=', accountId)
      .where('sale_item.item_id', '=', itemId)
      .where('sale.status', 'not in', ['canceled', 'returned'])
      .limit(1)
      .executeTakeFirst();
    if (own !== undefined) return;
  }
  const was = before ?? sales.soldFrom ?? (await markedSold(trx, accountId, itemId));
  if (sold && was !== null && SOLD.includes(was)) {
    await setStatus(trx, accountId, itemId, was);
    return;
  }
  if (sold) await setStatus(trx, accountId, itemId, was === 'draft' ? 'draft' : 'ready');
  await syncItemListedStatus(trx, accountId, itemId);
  if (was !== 'draft') return;
  // It was a draft she had posted nowhere: it is one again, unless a listing of it is up.
  await trx
    .updateTable('inventory_item')
    .set({ status: 'draft' })
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .where('status', '=', 'ready')
    .execute();
}

/** `sold` for an item with a listing she marked as sold by hand: it was sold with no sale. */
async function markedSold(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
): Promise<ItemStatus | null> {
  const marked = await trx
    .selectFrom('marketplace_listing')
    .select('id')
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('status', '=', 'sold')
    .where('marked_sold_at', 'is not', null)
    .limit(1)
    .executeTakeFirst();
  return marked === undefined ? null : 'sold';
}

/** What an item that took the listings is, by the sales that came with them. */
export function soldBy(sales: MovingSales): 'sold' | 'shipped' | null {
  const standing = sales.lines.filter((line) => line.standing);
  if (standing.length === 0) return null;
  return standing.some((line) => line.shipped) ? 'shipped' : 'sold';
}

async function setStatus(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  status: ItemStatus,
): Promise<void> {
  await trx
    .updateTable('inventory_item')
    .set({ status, pre_archive_status: null })
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .execute();
}

/** The answer whose own time says what gave way with it, to the microsecond. */
export interface AnsweredAt {
  table: 'import_double' | 'same_item_answer';
  id: string;
}

function answeredAt(accountId: string, answer: AnsweredAt) {
  return sql<Date>`(select answered_at from ${sql.table(answer.table)}
    where account_id = ${accountId} and id = ${answer.id})`;
}

/**
 * For an answer given before what it changed was kept: the records Listora held without an id
 * on the shop that it closed, which are the ones closed in the same moment.
 */
export async function heldClosedWith(
  trx: DbTransaction,
  closed: { accountId: string; itemId: string; marketplaces: readonly Marketplace[] },
  answer: AnsweredAt,
): Promise<string[]> {
  if (closed.marketplaces.length === 0) return [];
  const rows = await trx
    .selectFrom('marketplace_listing')
    .select('id')
    .where('account_id', '=', closed.accountId)
    .where('item_id', '=', closed.itemId)
    .where('marketplace', 'in', [...closed.marketplaces])
    .where('status', '=', 'ended')
    .where('external_listing_id', 'is', null)
    .where('ended_at', '=', answeredAt(closed.accountId, answer))
    .orderBy('id')
    .execute();
  return rows.map((row) => row.id);
}

/**
 * And the post that did not go up that it withdrew, as that post's own history tells it (while
 * the history is kept).
 */
export async function postWithdrawnWith(
  trx: DbTransaction,
  withdrawn: { accountId: string; itemId: string; marketplaces: readonly Marketplace[] },
  answer: AnsweredAt,
): Promise<WithdrawnPost | null> {
  const { accountId } = withdrawn;
  if (withdrawn.marketplaces.length === 0) return null;
  const at = answeredAt(accountId, answer);
  const post = await trx
    .selectFrom('operation_event as event')
    .innerJoin('marketplace_operation as operation', (join) =>
      join
        .onRef('operation.account_id', '=', 'event.account_id')
        .onRef('operation.id', '=', 'event.operation_id'),
    )
    .innerJoin('marketplace_listing as record', (join) =>
      join
        .onRef('record.account_id', '=', 'operation.account_id')
        .onRef('record.id', '=', 'operation.listing_id'),
    )
    .select(['operation.id', 'record.id as listing_id', 'event.from_status'])
    .where('event.account_id', '=', accountId)
    .where('event.created_at', '=', at)
    .where('event.from_status', 'in', ['failed', 'needs_user_action'])
    .where(sql<boolean>`event.detail->>'action' = 'withdraw'`)
    .where('record.item_id', '=', withdrawn.itemId)
    .where('record.marketplace', 'in', [...withdrawn.marketplaces])
    .executeTakeFirst();
  if (post === undefined) return null;
  // What it was: the last time it failed, or went to her.
  const last = await trx
    .selectFrom('operation_event')
    .select([
      'attempt',
      'error_code',
      sql<string | null>`detail->'error'->>'message'`.as('message'),
    ])
    .where('account_id', '=', accountId)
    .where('operation_id', '=', post.id)
    .where('to_status', '=', post.from_status)
    .where('created_at', '<', at)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  const tasks = await trx
    .selectFrom('user_task')
    .select('id')
    .where('account_id', '=', accountId)
    .where('operation_id', '=', post.id)
    .where('status', '=', 'dismissed')
    .where('completed_at', '=', at)
    .orderBy('id')
    .execute();
  return {
    listingId: post.listing_id,
    operationId: post.id,
    status: post.from_status === 'needs_user_action' ? 'needs_user_action' : 'failed',
    attempts: last?.attempt ?? 0,
    error:
      last === undefined || last.error_code === null || last.message === null
        ? null
        : { code: last.error_code, message: last.message },
    taskIds: tasks.map((task) => task.id),
  };
}
