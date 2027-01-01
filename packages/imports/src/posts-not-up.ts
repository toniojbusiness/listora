/**
 * A post that did not go up (docs/features/imports.md, "A post that did not go up").
 *
 * When Listora's own post of an item to a shop fails, or waits for the seller to post it by
 * hand and she never confirms it, the item keeps a draft record on that shop and has no
 * listing there. A seller who then posts the garment on the shop herself leaves the shop's
 * listing with nothing that ties it to the item: Listora wrote no code and holds no words of
 * it, and her own photos and title on the shop are no closer to the item's than another
 * garment's are (measured on a seller's shop, 2026-12-21, `import-doubles`). So an import
 * reads it as a new garment, and she has the garment twice.
 *
 * What ties the two is the post itself: the shop's listing came into Listora after she asked
 * for the post and within a week of its last try. This module finds those posts and, for a
 * listing, the items it may be: only ever to ask her, with the import's own question.
 */
import { sql } from 'kysely';

import type { DbExecutor, DbTransaction, ItemStatus, Marketplace } from '@listora/db';
import {
  reinstateWithdrawn,
  withdrawOperation,
  type WithdrawnOperation,
} from '@listora/operations';

/** How long after a post's last try the shop's own listing of the garment may come in. */
export const AFTER_POST_MS = 7 * 24 * 60 * 60 * 1000;

/** An item's post to a shop that did not go up: the item has a draft record there, no listing. */
export interface PostNotUp {
  itemId: string;
  itemStatus: ItemStatus;
  /** When the item came to be: a second copy is one made after it. */
  itemCreatedAt: Date;
  /** The code the seller set on the item: a listing that carries another is another garment. */
  itemClientCode: string | null;
  /** The draft record the post left on the shop, and the post. */
  listingId: string;
  operationId: string;
  /**
   * `failed`: Listora's own post failed. `by_hand`: it went to her to post by hand, and she
   * has not confirmed it, or dismissed the task.
   */
  how: 'failed' | 'by_hand';
  /** When she asked for the post, and when it last failed or went to her. */
  startedAt: Date;
  lastAt: Date;
}

/**
 * The posts to `marketplace` that did not go up, of items the account still has: the item's
 * record there is a draft with no id on the shop and none waiting for a read-back, of no shop
 * that was unlinked, and the newest thing asked of that record is a post that failed or waits
 * for her. A post under way, one she canceled, and a record that got its listing some other
 * way are none of these.
 */
export async function postsNotUp(
  executor: DbExecutor,
  accountId: string,
  marketplace: Marketplace,
): Promise<PostNotUp[]> {
  const rows = await executor
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .innerJoin('marketplace_operation as post', (join) =>
      join
        .onRef('post.account_id', '=', 'listing.account_id')
        .onRef('post.listing_id', '=', 'listing.id'),
    )
    .select((eb) => [
      'listing.id as listing_id',
      'item.id as item_id',
      'item.status as item_status',
      'item.created_at as item_created_at',
      'item.client_code as item_client_code',
      'post.id as operation_id',
      'post.status',
      'post.error_code',
      'post.created_at',
      'post.updated_at',
      // When it last failed or went to her: the post's own history says, while it is kept.
      eb
        .selectFrom('operation_event as event')
        .select((event) => event.fn.max('event.created_at').as('at'))
        .whereRef('event.account_id', '=', 'post.account_id')
        .whereRef('event.operation_id', '=', 'post.id')
        .where('event.to_status', 'in', ['failed', 'needs_user_action'])
        // Put back when she undid an answer (`restorePostNotUp`), which is no try of the post.
        .where(sql<boolean>`event.detail->>'action' is distinct from 'reinstate'`)
        .as('last_try_at'),
    ])
    .where('listing.account_id', '=', accountId)
    .where('listing.marketplace', '=', marketplace)
    .where('listing.status', '=', 'draft')
    .where('listing.external_listing_id', 'is', null)
    .where('listing.pending_external_listing_id', 'is', null)
    .where('listing.shop_unlinked_at', 'is', null)
    .where('item.status', '<>', 'archived')
    .where('post.kind', '=', 'create')
    .where('post.status', 'in', ['failed', 'needs_user_action'])
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_operation as later')
            .select('later.id')
            .whereRef('later.account_id', '=', 'post.account_id')
            .whereRef('later.listing_id', '=', 'post.listing_id')
            .where((or) =>
              or.or([
                or('later.created_at', '>', or.ref('post.created_at')),
                or.and([
                  or('later.created_at', '=', or.ref('post.created_at')),
                  or('later.id', '>', or.ref('post.id')),
                ]),
              ]),
            ),
        ),
      ),
    )
    .orderBy('item.id')
    .execute();
  return rows.map((row) => ({
    itemId: row.item_id,
    itemStatus: row.item_status,
    itemCreatedAt: row.item_created_at,
    itemClientCode: row.item_client_code,
    listingId: row.listing_id,
    operationId: row.operation_id,
    how:
      row.status === 'needs_user_action' || row.error_code === 'dismissed_by_user'
        ? 'by_hand'
        : 'failed',
    startedAt: row.created_at,
    lastAt: row.last_try_at ?? row.updated_at,
  }));
}

/**
 * The posts whose garment a shop listing may be, the nearest in time first: the listing came
 * into Listora after she asked for the post and within a week of its last try, the item is
 * another one than the listing's own (`itemId`; `null` for a listing that is no item yet) and
 * was there before it, the two carry no two different codes (`clientCode`: the listing's, or
 * its item's), and she has not said the listing is a different item than it.
 */
export function postsItMayBe(
  posts: readonly PostNotUp[],
  listing: {
    itemId: string | null;
    itemCreatedAt: Date | null;
    clientCode?: string | null;
    cameIn: Date;
  },
  saidDifferent: ReadonlySet<string> = new Set(),
): PostNotUp[] {
  const cameIn = listing.cameIn.getTime();
  const code = listing.clientCode ?? null;
  return posts
    .filter(
      (post) =>
        post.itemId !== listing.itemId &&
        (code === null || post.itemClientCode === null || post.itemClientCode === code) &&
        (listing.itemCreatedAt === null ||
          post.itemCreatedAt.getTime() <= listing.itemCreatedAt.getTime()) &&
        cameIn >= post.startedAt.getTime() &&
        cameIn <= post.lastAt.getTime() + AFTER_POST_MS &&
        !saidDifferent.has(post.itemId),
    )
    .sort(
      (a, b) =>
        Math.abs(cameIn - a.lastAt.getTime()) - Math.abs(cameIn - b.lastAt.getTime()) ||
        a.itemId.localeCompare(b.itemId),
    );
}

/** A post that gave way to the shop's own listing (`withdrawPostNotUp`), as it was. */
export interface WithdrawnPost extends WithdrawnOperation {
  /** The item's draft record on the shop, which was closed. */
  listingId: string;
  /** The tasks that waited for her to post it by hand, which were dismissed. */
  taskIds: string[];
}

/**
 * The seller says a listing of the shop is this item: the record its post that did not go up
 * left there gives way. The post is withdrawn, so it can never be retried and no task waits
 * for it, and the record is closed; the shop's own listing takes its place (the caller's).
 * Only Listora's record changes: nothing is ended, edited, or posted on the shop. Returns what
 * it was, so that undoing her answer puts it back (`restorePostNotUp`), or `null` when the item
 * had no such record. Throws the operation's own refusal while a step of the post is running.
 */
export async function withdrawPostNotUp(
  trx: DbTransaction,
  accountId: string,
  marketplace: Marketplace,
  itemId: string,
): Promise<WithdrawnPost | null> {
  const post = (await postsNotUp(trx, accountId, marketplace)).find(
    (found) => found.itemId === itemId,
  );
  if (post === undefined) return null;
  const operation = await trx
    .selectFrom('marketplace_operation')
    .select(['status', 'attempts', 'error_code', 'error_message'])
    .where('account_id', '=', accountId)
    .where('id', '=', post.operationId)
    .executeTakeFirstOrThrow();
  const tasks = await trx
    .selectFrom('user_task')
    .select('id')
    .where('account_id', '=', accountId)
    .where('operation_id', '=', post.operationId)
    .where('status', '=', 'open')
    .orderBy('id')
    .execute();
  await withdrawOperation(trx, {
    accountId,
    operationId: post.operationId,
    reason: 'posted_by_seller',
  });
  await trx
    .updateTable('marketplace_listing')
    .set({ status: 'ended', ended_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('id', '=', post.listingId)
    .where('status', '=', 'draft')
    .execute();
  return {
    listingId: post.listingId,
    operationId: post.operationId,
    status: operation.status === 'needs_user_action' ? 'needs_user_action' : 'failed',
    attempts: operation.attempts,
    error:
      operation.error_code === null || operation.error_message === null
        ? null
        : { code: operation.error_code, message: operation.error_message },
    taskIds: tasks.map((task) => task.id),
  };
}

/**
 * Her answer is undone, so the post that gave way to the shop's listing is back as it was: its
 * draft record, the post with its reason and its Retry, and the task that waited for her. Not
 * when the item has another listing there since: that one stands.
 */
export async function restorePostNotUp(
  trx: DbTransaction,
  accountId: string,
  was: WithdrawnPost,
): Promise<void> {
  if (!(await reopenRecord(trx, accountId, was.listingId, 'draft'))) return;
  await reinstateWithdrawn(trx, accountId, was);
  if (was.taskIds.length > 0) {
    await trx
      .updateTable('user_task')
      .set({ status: 'open', completed_at: null })
      .where('account_id', '=', accountId)
      .where('id', 'in', was.taskIds)
      .where('status', '=', 'dismissed')
      .execute();
  }
}

/**
 * Opens a record an answer closed on a shop where it has no id. Not when its item has another
 * live listing there since (an item has one per shop), or the record is not as the answer left
 * it; returns whether it did.
 */
export async function reopenRecord(
  trx: DbTransaction,
  accountId: string,
  listingId: string,
  status: 'draft' | 'active' | 'unknown',
): Promise<boolean> {
  const opened = await trx
    .updateTable('marketplace_listing as record')
    .set({ status, ended_at: null })
    .where('record.account_id', '=', accountId)
    .where('record.id', '=', listingId)
    .where('record.status', '=', 'ended')
    .where('record.external_listing_id', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_listing as other')
            .select('other.id')
            .whereRef('other.account_id', '=', 'record.account_id')
            .whereRef('other.item_id', '=', 'record.item_id')
            .whereRef('other.marketplace', '=', 'record.marketplace')
            .where('other.status', 'not in', ['ended', 'sold']),
        ),
      ),
    )
    .returning('record.id')
    .executeTakeFirst();
  return opened !== undefined;
}
