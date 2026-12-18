/**
 * The open pairs of a second copy (docs/features/imports.md, "Second copies"): the items the
 * seller is asked whether it is, as the import's question lists them.
 */
import type { DbExecutor, DbTransaction, ImportDoubleReason, Marketplace } from '@listora/db';

import { lastShownText } from './details.ts';
import { MAX_CANDIDATES } from './match.ts';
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
 * if there is exactly one (`leftOver`).
 */
export async function pairWithHeldListing(
  trx: DbTransaction,
  accountId: string,
  marketplace: Marketplace,
  listing: { id: string; item_id: string },
  text: string | null = null,
): Promise<void> {
  const second = await trx
    .selectFrom('inventory_item')
    .select(['id', 'client_id', 'client_code', 'status', 'created_at'])
    .where('account_id', '=', accountId)
    .where('id', '=', listing.item_id)
    .executeTakeFirst();
  if (second === undefined || second.status === 'archived') return;
  // Only an item an import made can be a second copy. One the seller made herself is a
  // garment of its own, whatever code she gave it: a code she typed may be one a held listing
  // of another item still stores, and that says nothing of the two garments.
  const made = await trx
    .selectFrom('audit_log')
    .select('action')
    .where('account_id', '=', accountId)
    .where('item_id', '=', second.id)
    .where('action', 'in', ['item.created', 'item.imported'])
    .execute();
  if (!made.some((line) => line.action === 'item.imported')) return;
  if (made.some((line) => line.action === 'item.created')) return;
  // The listings Listora holds on this shop without their id, of other items made before it.
  const held = await trx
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
  // One that stores the second copy's code, for an item of the same client; else one that
  // holds the very words of the second copy's listing; else one that holds nearly those words.
  const byCode = held.filter(
    (row) =>
      second.client_code !== null &&
      row.external_sku === second.client_code &&
      row.client_id === second.client_id,
  );
  const bySame = held.filter((row) => sameWords(row.description, text));
  const byNear = held.filter((row) => nearlySameWords(row.description, text));
  // Else the one held listing that is left over, when it is the only one (`leftOver`).
  const [rows, reason] =
    byCode.length > 0
      ? ([byCode, 'sku'] as const)
      : bySame.length > 0
        ? ([bySame, 'title'] as const)
        : byNear.length > 0
          ? ([byNear, 'near'] as const)
          : ([await leftOver(trx, accountId, marketplace, listing, text, held), 'near'] as const);
  const firsts = [...new Set(rows.map((row) => row.id))].slice(0, MAX_CANDIDATES);
  for (const [position, firstId] of firsts.entries()) {
    await trx
      .insertInto('import_double')
      .values({
        account_id: accountId,
        item_id: second.id,
        candidate_item_id: firstId,
        reason,
        position,
      })
      .onConflict((conflict) =>
        conflict.columns(['account_id', 'item_id', 'candidate_item_id']).doNothing(),
      )
      .execute();
  }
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
 * that comes weeks later, is not it), and the two texts share at least half their words. With two left over, or none, nobody is asked: half
 * the words ties nothing by itself.
 */
async function leftOver<
  Held extends { id: string; description: string | null; user_confirmed_at: Date | null },
>(
  trx: DbTransaction,
  accountId: string,
  marketplace: Marketplace,
  listing: { id: string },
  text: string | null,
  held: readonly Held[],
): Promise<Held[]> {
  if (held.length === 0 || text === null) return [];
  const onShop = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'item_id', 'description', 'remote_snapshot', 'listed_at', 'created_at'])
    .where('account_id', '=', accountId)
    .where('marketplace', '=', marketplace)
    .where('external_listing_id', 'is not', null)
    .execute();
  const texts = onShop.map((row) => ({
    itemId: row.item_id,
    text: lastShownText(marketplace, row.remote_snapshot)?.description ?? row.description,
  }));
  const unnamed = held.filter(
    (row) =>
      !texts.some(
        (other) =>
          other.itemId !== row.id &&
          (sameWords(row.description, other.text) || nearlySameWords(row.description, other.text)),
      ),
  );
  const [only] = unnamed;
  if (only === undefined || new Set(unnamed.map((row) => row.id)).size > 1) return [];
  const read = onShop.find((row) => row.id === listing.id);
  const cameIn = read === undefined ? null : (read.listed_at ?? read.created_at);
  if (cameIn === null || only.user_confirmed_at === null) return [];
  const sinceConfirmed = cameIn.getTime() - only.user_confirmed_at.getTime();
  if (sinceConfirmed < -BEFORE_CONFIRMING_MS || sinceConfirmed > AFTER_CONFIRMING_MS) return [];
  return halfTheWords(only.description, text) ? [only] : [];
}
