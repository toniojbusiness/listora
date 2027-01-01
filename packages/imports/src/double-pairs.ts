/**
 * The open pairs of a second copy (docs/features/imports.md, "Second copies"): the items the
 * seller is asked whether it is, as the import's question lists them.
 */
import type { DbExecutor, DbTransaction, ImportDoubleReason, Marketplace } from '@listora/db';

import { lastShownText } from './details.ts';
import { MAX_CANDIDATES } from './match.ts';
import { postsItMayBe, postsNotUp, type PostNotUp } from './posts-not-up.ts';
import { halfTheWords, nearlySameWords, sameWords } from './words.ts';

export interface DoubleCandidate {
  itemId: string;
  reason: ImportDoubleReason;
}

/**
 * The items `itemId` may be, the closest first: its pairs the seller has not answered, whose
 * first item is still in Listora. None when it is no second copy, or every pair is answered.
 */
export async function openDoubleCandidates(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
  /** The pairs of two sold items that look alike instead (look-alikes.ts). */
  lookAlike = false,
): Promise<DoubleCandidate[]> {
  const rows = await executor
    .selectFrom('import_double as pair')
    .innerJoin('inventory_item as first', (join) =>
      join
        .onRef('first.account_id', '=', 'pair.account_id')
        .onRef('first.id', '=', 'pair.candidate_item_id'),
    )
    .select(['pair.candidate_item_id', 'pair.reason'])
    .where('pair.account_id', '=', accountId)
    .where('pair.item_id', '=', itemId)
    .where('pair.answer', 'is', null)
    .where('pair.look_alike', '=', lookAlike)
    .where('first.status', '<>', 'archived')
    .orderBy('pair.position')
    .orderBy('pair.candidate_item_id')
    .limit(MAX_CANDIDATES)
    .execute();
  return rows.map((row) => ({ itemId: row.candidate_item_id, reason: row.reason }));
}

/**
 * The join she is asked about once more, for a listing an import reads: the second copy it
 * came from and the item it is on now; `undefined` for every other listing.
 */
export async function openJoinReview(
  executor: DbExecutor,
  accountId: string,
  listingId: string,
): Promise<{ secondId: string; candidate: DoubleCandidate } | undefined> {
  const row = await executor
    .selectFrom('marketplace_listing as listing')
    .innerJoin('import_double as pair', (join) =>
      join
        .onRef('pair.account_id', '=', 'listing.account_id')
        .onRef('pair.item_id', '=', 'listing.joined_from_item_id')
        .onRef('pair.candidate_item_id', '=', 'listing.item_id'),
    )
    .select(['pair.item_id', 'pair.candidate_item_id', 'pair.reason'])
    .where('listing.account_id', '=', accountId)
    .where('listing.id', '=', listingId)
    .where('pair.answer', '=', 'same')
    .where('pair.review_owed_at', 'is not', null)
    .where('pair.reviewed_at', 'is', null)
    .executeTakeFirst();
  return row === undefined
    ? undefined
    : {
        secondId: row.item_id,
        candidate: { itemId: row.candidate_item_id, reason: row.reason },
      };
}

/**
 * A second copy made of a listing Listora already held without its id on the shop
 * (docs/features/imports.md, "A listing Listora holds without its id"). Before a read listing
 * was set against the held listings' own stored codes however the shop wrote the code, a shop
 * listing that showed the code its held listing went up under came in as a new item with that
 * code, while the item it is of, which has another code now, kept its held listing with no id.
 *
 * `listing` is a listing with its id on the shop that an import just read, and `text` its
 * text as the shop shows it. When its item was made by an import, and a held listing with no
 * shop id of another item on the same shop stores that item's code (for the same client), or
 * holds the words of this listing (the very words, or nearly), the two items may be one
 * garment: they become an open pair (`import_double`),
 * so the import asks the seller with its existing question, and only her answer joins them. A
 * pair she already answered is never opened again. Nothing else is written. When none of
 * those ties it to a held listing, it is asked about the one held listing that is left over,
 * if there is exactly one and no other copy came in nearer her confirming it (`leftOver`).
 */
export async function pairWithHeldListing(
  trx: DbTransaction,
  accountId: string,
  marketplace: Marketplace,
  listing: { id: string; item_id: string },
  text: string | null = null,
): Promise<void> {
  const second = await importMadeItem(trx, accountId, listing.item_id);
  if (second === undefined) return;
  const held = await heldListingsBefore(trx, accountId, marketplace, second);
  // A held listing its code or its words name. Else the one held listing that is left over,
  // when it is the only one (`leftOver`), and the items whose own post to the shop did not go
  // up shortly before it came in (`postsFor`).
  const tied = heldByCodeOrWords(held, second, text);
  const candidates: { itemId: string; reason: ImportDoubleReason }[] =
    tied !== null
      ? tied.rows.map((row) => ({ itemId: row.id, reason: tied.reason }))
      : [
          ...(await leftOver(trx, accountId, marketplace, listing, text, held)).map((row) => ({
            itemId: row.id,
            reason: 'near' as const,
          })),
          ...(await postsFor(trx, accountId, marketplace, listing, second)).map((post) => ({
            itemId: post.itemId,
            reason: 'post' as const,
          })),
        ];
  const firsts = candidates
    .filter(
      (candidate, index) =>
        candidates.findIndex((other) => other.itemId === candidate.itemId) === index,
    )
    .slice(0, MAX_CANDIDATES);
  for (const [position, first] of firsts.entries()) {
    await trx
      .insertInto('import_double')
      .values({
        account_id: accountId,
        item_id: second.id,
        candidate_item_id: first.itemId,
        reason: first.reason,
        position,
      })
      .onConflict((conflict) =>
        conflict.columns(['account_id', 'item_id', 'candidate_item_id']).doNothing(),
      )
      .execute();
  }
}

/**
 * The item when it can be a second copy: still in Listora, and made by an import. One the
 * seller made herself is a garment of its own, whatever code she gave it: a code she typed may
 * be one a held listing of another item still stores, and that says nothing of the two
 * garments. Nor is one she was asked about when it came in and said is an item of its own.
 */
async function importMadeItem(executor: DbExecutor, accountId: string, itemId: string) {
  const second = await executor
    .selectFrom('inventory_item')
    .select(['id', 'client_id', 'client_code', 'status', 'created_at'])
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .executeTakeFirst();
  if (second === undefined || second.status === 'archived') return undefined;
  const made = await executor
    .selectFrom('audit_log')
    .select('action')
    .where('account_id', '=', accountId)
    .where('item_id', '=', second.id)
    .where('action', 'in', ['item.created', 'item.imported'])
    .execute();
  if (!made.some((line) => line.action === 'item.imported')) return undefined;
  if (made.some((line) => line.action === 'item.created')) return undefined;
  // She was asked when it came in, and said it is an item of its own: never asked again.
  const own = await executor
    .selectFrom('listing_import_entry')
    .select('id')
    .where('account_id', '=', accountId)
    .where('item_id', '=', second.id)
    .where('new_item', '=', true)
    .limit(1)
    .executeTakeFirst();
  return own === undefined ? second : undefined;
}

/** A listing Listora holds on a shop without its id there; `id` is its item's. */
export interface HeldListing {
  id: string;
  client_id: string | null;
  external_sku: string | null;
  description: string | null;
  user_confirmed_at: Date | null;
}

/**
 * The listings Listora holds on the shop without their id, of other items than `second` that
 * were made before it and are still in Listora.
 */
export async function heldListingsBefore(
  executor: DbExecutor,
  accountId: string,
  marketplace: Marketplace,
  second: { id: string; created_at: Date },
): Promise<HeldListing[]> {
  return executor
    .selectFrom('marketplace_listing as held')
    .innerJoin('inventory_item as first', (join) =>
      join.onRef('first.account_id', '=', 'held.account_id').onRef('first.id', '=', 'held.item_id'),
    )
    .select([
      'first.id',
      'first.client_id',
      'held.external_sku',
      'held.description',
      'held.user_confirmed_at',
    ])
    .where('held.account_id', '=', accountId)
    .where('held.marketplace', '=', marketplace)
    .where('held.status', 'in', ['active', 'unknown'])
    .where('held.external_listing_id', 'is', null)
    .where('held.pending_external_listing_id', 'is', null)
    .where('held.shop_unlinked_at', 'is', null)
    .where('first.id', '<>', second.id)
    .where('first.status', '<>', 'archived')
    .where('first.created_at', '<=', second.created_at)
    .orderBy('first.id')
    .execute();
}

/**
 * The held listings a second copy is tied to by its code or its words, and how: one that
 * stores the second copy's code, for an item of the same client; else one that holds the very
 * words of the second copy's listing; else one that holds nearly those words. `null` when
 * neither a code nor words tie it to any.
 */
export function heldByCodeOrWords<Held extends HeldListing>(
  held: readonly Held[],
  second: { client_id: string | null; client_code: string | null },
  text: string | null,
): { rows: Held[]; reason: 'sku' | 'title' | 'near' } | null {
  const byCode = held.filter(
    (row) =>
      second.client_code !== null &&
      row.external_sku === second.client_code &&
      row.client_id === second.client_id,
  );
  if (byCode.length > 0) return { rows: byCode, reason: 'sku' };
  const bySame = held.filter((row) => sameWords(row.description, text));
  if (bySame.length > 0) return { rows: bySame, reason: 'title' };
  const byNear = held.filter((row) => nearlySameWords(row.description, text));
  return byNear.length > 0 ? { rows: byNear, reason: 'near' } : null;
}

/**
 * How long before she confirmed posting a listing by hand an import may have read it, and how
 * long after: a listing that came into Listora outside of that is not the one she posted then.
 */
const BEFORE_CONFIRMING_MS = 24 * 60 * 60 * 1000;
const AFTER_CONFIRMING_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The held listing a second copy is asked about when no code and no words tie it to one
 * (measured on a seller's shop, 2026-12-18: of 16 second copies, 15 had nearly the words of
 * exactly one held listing, and one had been reworded and repriced on the shop). It is the one
 * held listing of the shop that is left over: no listing with its id on the shop has its
 * words (the very words, or nearly), so the shop's listing of it is still to be found. Only
 * when it is the only such one, this listing came into Listora between a day before she
 * confirmed posting it by hand and a week after (a listing Listora had long before, or one
 * that comes weeks later, is not it), and the two texts share at least half their words. With
 * two left over, or none, nobody is asked: half the words ties nothing by itself.
 *
 * A held listing is one listing on the shop, so it is asked about for one copy only: the one
 * that came in nearest her confirming (`cameInNearer`). On the same shop, 2026-12-21: a
 * garment listed on the shop two and a half days later shared half the words, as a seller's
 * listings do, and was asked about the same held listing as the copy that came in within
 * the hour.
 */
async function leftOver<Held extends HeldListing>(
  trx: DbTransaction,
  accountId: string,
  marketplace: Marketplace,
  listing: { id: string },
  text: string | null,
  held: readonly Held[],
): Promise<Held[]> {
  if (held.length === 0 || text === null) return [];
  const onShop = (
    await trx
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id', 'description', 'remote_snapshot', 'listed_at', 'created_at'])
      .where('account_id', '=', accountId)
      .where('marketplace', '=', marketplace)
      .where('external_listing_id', 'is not', null)
      .execute()
  ).map((row) => ({
    id: row.id,
    itemId: row.item_id,
    text: lastShownText(marketplace, row.remote_snapshot)?.description ?? row.description,
    cameIn: row.listed_at ?? row.created_at,
  }));
  const unnamed = held.filter(
    (row) =>
      !onShop.some(
        (other) =>
          other.itemId !== row.id &&
          (sameWords(row.description, other.text) || nearlySameWords(row.description, other.text)),
      ),
  );
  const [only] = unnamed;
  if (only === undefined || new Set(unnamed.map((row) => row.id)).size > 1) return [];
  const confirmedAt = only.user_confirmed_at?.getTime();
  if (confirmedAt === undefined) return [];
  /** How far from her confirming a listing came into Listora; `null` outside of the window. */
  const apart = (cameIn: Date): number | null => {
    const sinceConfirmed = cameIn.getTime() - confirmedAt;
    return sinceConfirmed < -BEFORE_CONFIRMING_MS || sinceConfirmed > AFTER_CONFIRMING_MS
      ? null
      : Math.abs(sinceConfirmed);
  };
  const read = onShop.find((row) => row.id === listing.id);
  const mine = read === undefined ? null : apart(read.cameIn);
  if (mine === null || !halfTheWords(only.description, text)) return [];
  // The shop's other listings that the same would be asked of, and that came in as near her
  // confirming or nearer: no words tie them to a held listing either.
  const asNear = onShop.filter((row) => {
    if (row.id === listing.id || row.itemId === only.id) return false;
    const theirs = apart(row.cameIn);
    return (
      theirs !== null &&
      theirs <= mine &&
      halfTheWords(only.description, row.text) &&
      !held.some(
        (other) =>
          sameWords(other.description, row.text) || nearlySameWords(other.description, row.text),
      )
    );
  });
  return (await cameInNearer(trx, accountId, only.id, held, asNear)) ? [] : [only];
}

/**
 * Whether one of `listings` is a second copy that the left-over held listing of `firstId` is
 * asked about before this one: its item is in Listora, an import made it, no held listing
 * stores its code, and she has not said it is a different item than `firstId`. Each of them
 * came in as near her confirming as the listing in hand, or nearer; with two equally near
 * neither is asked, as with two held listings left over.
 */
async function cameInNearer(
  trx: DbTransaction,
  accountId: string,
  firstId: string,
  held: readonly { client_id: string | null; external_sku: string | null }[],
  listings: readonly { itemId: string }[],
): Promise<boolean> {
  const itemIds = [...new Set(listings.map((row) => row.itemId))];
  if (itemIds.length === 0) return false;
  const items = await trx
    .selectFrom('inventory_item')
    .select(['id', 'client_id', 'client_code'])
    .where('account_id', '=', accountId)
    .where('id', 'in', itemIds)
    .where('status', '<>', 'archived')
    .execute();
  const made = await trx
    .selectFrom('audit_log')
    .select(['item_id', 'action'])
    .where('account_id', '=', accountId)
    .where('item_id', 'in', itemIds)
    .where('action', 'in', ['item.created', 'item.imported'])
    .execute();
  const saidDifferent = await trx
    .selectFrom('import_double')
    .select('item_id')
    .where('account_id', '=', accountId)
    .where('item_id', 'in', itemIds)
    .where('candidate_item_id', '=', firstId)
    .where('answer', '=', 'different')
    .execute();
  return items.some(
    (item) =>
      made.some((line) => line.item_id === item.id && line.action === 'item.imported') &&
      !made.some((line) => line.item_id === item.id && line.action === 'item.created') &&
      !saidDifferent.some((pair) => pair.item_id === item.id) &&
      !held.some(
        (row) =>
          item.client_code !== null &&
          row.external_sku === item.client_code &&
          row.client_id === item.client_id,
      ),
  );
}

/**
 * What a listing with its id on the shop is to the posts that did not go up
 * (posts-not-up.ts): no second copy at all; one that a code or words tie to a held listing,
 * which is asked about by that; or one that may be the garment of those posts, the nearest in
 * time first and none when no post fits.
 */
export type AfterPostNotUp =
  { is: 'no_second_copy' } | { is: 'tied_to_held' } | { is: 'posts'; mayBe: PostNotUp[] };

/**
 * The posts that did not go up whose garment a second copy may be: its listing came into
 * Listora after she asked for the post and within a week of its last try, and she has not said
 * it is a different item. `text` is the listing's text as the shop shows it; `posts` the
 * shop's posts that did not go up when the caller has them.
 */
export async function afterPostNotUp(
  executor: DbExecutor,
  accountId: string,
  marketplace: Marketplace,
  listing: { id: string; item_id: string },
  text: string | null,
  posts?: readonly PostNotUp[],
): Promise<AfterPostNotUp> {
  const second = await importMadeItem(executor, accountId, listing.item_id);
  if (second === undefined) return { is: 'no_second_copy' };
  const held = await heldListingsBefore(executor, accountId, marketplace, second);
  if (heldByCodeOrWords(held, second, text) !== null) return { is: 'tied_to_held' };
  return {
    is: 'posts',
    mayBe: await postsFor(executor, accountId, marketplace, listing, second, posts),
  };
}

/**
 * The posts that did not go up whose garment the second copy `second` may be, the nearest in
 * time first (`postsItMayBe`): by when its listing came into Listora, its code, and what she
 * answered about it before.
 */
async function postsFor(
  executor: DbExecutor,
  accountId: string,
  marketplace: Marketplace,
  listing: { id: string },
  second: { id: string; client_code: string | null; created_at: Date },
  known?: readonly PostNotUp[],
): Promise<PostNotUp[]> {
  const posts = known ?? (await postsNotUp(executor, accountId, marketplace));
  if (posts.length === 0) return [];
  const read = await executor
    .selectFrom('marketplace_listing')
    .select(['listed_at', 'created_at'])
    .where('account_id', '=', accountId)
    .where('id', '=', listing.id)
    .executeTakeFirst();
  if (read === undefined) return [];
  const saidDifferent = await executor
    .selectFrom('import_double')
    .select('candidate_item_id')
    .where('account_id', '=', accountId)
    .where('item_id', '=', second.id)
    .where('answer', '=', 'different')
    .execute();
  return postsItMayBe(
    posts,
    {
      itemId: second.id,
      itemCreatedAt: second.created_at,
      clientCode: second.client_code,
      cameIn: read.listed_at ?? read.created_at,
    },
    new Set(saidDifferent.map((pair) => pair.candidate_item_id)),
  );
}
