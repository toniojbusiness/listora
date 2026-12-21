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
import type { DbExecutor, ItemStatus, Marketplace } from '@listora/db';

/** How long after a post's last try the shop's own listing of the garment may come in. */
export const AFTER_POST_MS = 7 * 24 * 60 * 60 * 1000;

/** An item's post to a shop that did not go up: the item has a draft record there, no listing. */
export interface PostNotUp {
  itemId: string;
  itemStatus: ItemStatus;
  /** When the item came to be: a second copy is one made after it. */
  itemCreatedAt: Date;
  /** The draft record the post left on the shop. */
  listingId: string;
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
    listingId: row.listing_id,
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
 * was there before it, and she has not said the listing is a different item than it.
 */
export function postsItMayBe(
  posts: readonly PostNotUp[],
  listing: { itemId: string | null; itemCreatedAt: Date | null; cameIn: Date },
  saidDifferent: ReadonlySet<string> = new Set(),
): PostNotUp[] {
  const cameIn = listing.cameIn.getTime();
  return posts
    .filter(
      (post) =>
        post.itemId !== listing.itemId &&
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
