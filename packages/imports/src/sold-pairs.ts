/**
 * Two sold items, one garment (docs/features/imports.md, "Two sold items, one garment"). A
 * garment that sold on one shop and that the seller marked as sold by hand on the other is one
 * item where both listings carry its code (sold.ts). Where the codes differ, or one is missing,
 * it came in as two sold items: one garment, sold once, counted twice as sold, and as two sales
 * when she had also entered the sale by hand.
 *
 * Nothing says for sure that two such items are one garment, so nothing is joined by its looks:
 * when an import of the shop starts, two sold items that look like one by the match's own rules
 * (match.ts, whatever their codes say) become an open pair (`import_double`), and the import
 * asks her with its existing question (`askSoldDoubles`, doubles.ts). Only her answer joins
 * them, and it can be undone. The look changes no item, listing, or sale.
 *
 * **Which of the two she keeps** (`keptFirst`): the one whose sale she entered herself, which no
 * answer changes; else the one she has touched (its client, its code, its words are hers); else
 * the one with the sale; else the older.
 *
 * **Never asked about**: two items with a sale each, unless one is the sale she entered by hand
 * and the other the shop's own order, long settled (`sameSaleTwice`): two buyers are two sales.
 * An item she said is an item of its own, against one that was there then. A pair she answered.
 * An item with a listing still for sale, or with a listing on the other's shop: a garment has
 * one listing per shop.
 */
import { sql } from 'kysely';

import {
  type DbTransaction,
  type ListingStatus,
  type Marketplace,
  type SaleDetectionSource,
  type SaleStatus,
} from '@listora/db';

import type { DoubleCandidate } from './double-pairs.ts';
import { matchListing, MAX_CANDIDATES } from './match.ts';
import { SOLD } from './take-apart.ts';

/** Second copies among sold items asked about at a time: the rest follow as she answers. */
export const MAX_SOLD_QUESTIONS = 10;

/** A listing in these states is not up on its shop any more. */
const OFF_ITS_SHOP: readonly ListingStatus[] = ['ended', 'sold'];

/** A sale of an item that stands. */
export interface StandingSale {
  lineId: string;
  saleId: string;
  listingId: string | null;
  source: SaleDetectionSource;
  status: SaleStatus;
  /** The items the order sold: more than one for a bundle. */
  items: number;
  /** It is on a statement she paid. */
  paid: boolean;
}

/** The item's sales that stand, newest first. */
export async function standingSales(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
): Promise<StandingSale[]> {
  return (await standingSalesOf(trx, accountId, [itemId])).get(itemId) ?? [];
}

async function standingSalesOf(
  trx: DbTransaction,
  accountId: string,
  itemIds: readonly string[],
): Promise<Map<string, StandingSale[]>> {
  if (itemIds.length === 0) return new Map();
  const rows = await trx
    .selectFrom('sale_item as line')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'line.account_id').onRef('sale.id', '=', 'line.sale_id'),
    )
    .select((eb) => [
      'line.id',
      'line.item_id',
      'line.sale_id',
      'line.listing_id',
      'sale.detection_source',
      'sale.status',
      eb
        .selectFrom('sale_item as each')
        .select(sql<number>`count(*)::int`.as('items'))
        .whereRef('each.account_id', '=', 'line.account_id')
        .whereRef('each.sale_id', '=', 'line.sale_id')
        .as('items'),
      eb
        .exists(
          eb
            .selectFrom('consignment_statement_line as paid')
            .select('paid.id')
            .whereRef('paid.account_id', '=', 'line.account_id')
            .whereRef('paid.sale_item_id', '=', 'line.id'),
        )
        .as('paid'),
    ])
    .where('line.account_id', '=', accountId)
    .where('line.item_id', 'in', [...itemIds])
    .where('sale.status', 'not in', ['canceled', 'returned'])
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale.id', 'desc')
    .execute();
  return new Map(
    [...Map.groupBy(rows, (row) => row.item_id)].map(([itemId, lines]) => [
      itemId,
      lines.map((line) => ({
        lineId: line.id,
        saleId: line.sale_id,
        listingId: line.listing_id,
        source: line.detection_source,
        status: line.status,
        items: line.items ?? 1,
        paid: line.paid === true,
      })),
    ]),
  );
}

/**
 * Whether two items' sales may be one sale recorded twice: every sale of the item she keeps is
 * one she entered by hand, and the other item has one sale, that a shop reported, of that item
 * alone, that is not waiting to ship and not on a statement she paid. A shop's order is a real
 * buyer's, so two of them are two sales, and two she entered are both hers to keep.
 */
export function sameSaleTwice(
  kept: readonly StandingSale[],
  other: readonly StandingSale[],
): boolean {
  const [order, ...more] = other;
  return (
    kept.length > 0 &&
    kept.every((sale) => sale.source === 'manual') &&
    order !== undefined &&
    more.length === 0 &&
    order.source !== 'manual' &&
    order.items === 1 &&
    !order.paid &&
    (order.status === 'shipped' || order.source === 'history')
  );
}

/**
 * Sets the shop's sale aside for the one she entered by hand (`countedSaleId`), which counts:
 * it is canceled as far as every figure goes, names the sale it is the same as and the status
 * it goes back to, and lets go of its listing, which joins the item she keeps. Hers is not
 * touched. Returns what `countAgain` needs.
 */
export async function setAsideSale(
  trx: DbTransaction,
  accountId: string,
  aside: StandingSale,
  countedSaleId: string,
): Promise<{ lineId: string; listingId: string | null }> {
  await trx
    .updateTable('sale')
    .set((eb) => ({
      status: 'canceled',
      canceled_at: sql<Date>`now()`,
      set_aside_status: eb.ref('status').$castTo<'detected' | 'confirmed' | 'shipped'>(),
      same_as_sale_id: countedSaleId,
    }))
    .where('account_id', '=', accountId)
    .where('id', '=', aside.saleId)
    .execute();
  await trx
    .updateTable('sale_item')
    .set({ listing_id: null })
    .where('account_id', '=', accountId)
    .where('id', '=', aside.lineId)
    .execute();
  return { lineId: aside.lineId, listingId: aside.listingId };
}

/** The sale set aside counts again, as it did, of the listing it sold (back on its item). */
export async function countAgain(
  trx: DbTransaction,
  accountId: string,
  aside: { lineId: string; listingId: string | null },
): Promise<void> {
  await trx
    .updateTable('sale')
    .set((eb) => ({
      status: eb.ref('set_aside_status').$castTo<SaleStatus>(),
      set_aside_status: null,
      same_as_sale_id: null,
      canceled_at: null,
    }))
    .where('account_id', '=', accountId)
    .where('set_aside_status', 'is not', null)
    .where('id', '=', (eb) =>
      eb
        .selectFrom('sale_item')
        .select('sale_item.sale_id')
        .where('sale_item.account_id', '=', accountId)
        .where('sale_item.id', '=', aside.lineId),
    )
    .execute();
  await trx
    .updateTable('sale_item')
    .set({ listing_id: aside.listingId })
    .where('account_id', '=', accountId)
    .where('id', '=', aside.lineId)
    .execute();
}

/** A sold item as the look reads it. */
export interface SoldItem {
  itemId: string;
  createdAt: Date;
  title: string | null;
  brand: string | null;
  photoHashes: readonly string[];
  listings: readonly {
    marketplace: Marketplace;
    status: ListingStatus;
    /** It has an id on the shop, so an import can ask about it. */
    onShop: boolean;
  }[];
  sales: readonly StandingSale[];
  /** Something of hers is in its history: she sorted, coded, priced, renamed, or sold it. */
  touched: boolean;
  /** When she said it is an item of its own, if she did. */
  ownSince: Date | null;
}

/**
 * The sold items whose listing on `marketplace` may be of a garment another sold item is, each
 * with the items it may be, the closest first. `answered`: the pairs there are already, open or
 * not, as `<item>:<item>` in either order. Pure.
 */
export function soldPairs(
  items: readonly SoldItem[],
  marketplace: Marketplace,
  answered: ReadonlySet<string> = new Set(),
): { itemId: string; candidates: DoubleCandidate[] }[] {
  return items.flatMap((second) => {
    if (!mayBeSecond(second, marketplace)) return [];
    const firsts = items.filter(
      (first) =>
        first.itemId !== second.itemId &&
        keptFirst(first, second) &&
        !answered.has(`${first.itemId}:${second.itemId}`) &&
        !answered.has(`${second.itemId}:${first.itemId}`) &&
        !saidApart(first, second) &&
        otherShops(first, second) &&
        (second.sales.length === 0 ||
          (first.sales.length === 0
            ? second.sales.every((sale) => !sale.paid)
            : sameSaleTwice(first.sales, second.sales))),
    );
    // By their looks alone: their codes differ, or one has none, or they would be one item.
    const result = matchListing(
      {
        sku: null,
        clientCode: null,
        title: second.title,
        brand: second.brand,
        photoHashes: second.photoHashes,
      },
      firsts.map((first) => ({
        itemId: first.itemId,
        sku: '',
        clientCode: null,
        listingCodes: [],
        title: first.title,
        brand: first.brand,
        listingSkus: [],
        photoHashes: first.photoHashes,
      })),
    );
    const candidates: DoubleCandidate[] =
      result.type === 'match'
        ? [{ itemId: result.itemId, reason: 'photo_and_title' }]
        : result.type === 'unsure'
          ? result.candidates.slice(0, MAX_CANDIDATES)
          : [];
    return candidates.length === 0 ? [] : [{ itemId: second.itemId, candidates }];
  });
}

function mayBeSecond(item: SoldItem, marketplace: Marketplace): boolean {
  return (
    item.listings.some(
      (listing) =>
        listing.marketplace === marketplace && listing.status === 'sold' && listing.onShop,
    ) &&
    item.listings.every((listing) => OFF_ITS_SHOP.includes(listing.status)) &&
    // What she entered by hand stays on the item she entered it on.
    item.sales.every((sale) => sale.source !== 'manual')
  );
}

/** Whether `a` is the one she keeps of the two (see the module comment). */
function keptFirst(a: SoldItem, b: SoldItem): boolean {
  const entered = (item: SoldItem) => item.sales.some((sale) => sale.source === 'manual');
  const rank = (item: SoldItem) => [entered(item), item.touched, item.sales.length > 0];
  const [left, right] = [rank(a), rank(b)];
  for (const [index, value] of left.entries()) {
    if (value !== right[index]) return value;
  }
  const older = a.createdAt.getTime() - b.createdAt.getTime();
  return older < 0 || (older === 0 && a.itemId < b.itemId);
}

/** She said one of them is an item of its own when the other was already there to be it. */
function saidApart(a: SoldItem, b: SoldItem): boolean {
  return (
    (a.ownSince !== null && b.createdAt <= a.ownSince) ||
    (b.ownSince !== null && a.createdAt <= b.ownSince)
  );
}

/** No shop has, or sold, a listing of both. */
function otherShops(a: SoldItem, b: SoldItem): boolean {
  const shops = (item: SoldItem) =>
    item.listings.flatMap((listing) =>
      listing.status === 'ended' || listing.status === 'draft' ? [] : [listing.marketplace],
    );
  const those = new Set(shops(b));
  return !shops(a).some((shop) => those.has(shop));
}

/**
 * Opens the pairs an import of the shop then asks about (see the module comment), in the
 * transaction that starts it. Nothing but the pairs is written.
 */
export async function pairSoldItems(
  trx: DbTransaction,
  started: { accountId: string; marketplace: Marketplace },
): Promise<number> {
  const { accountId, marketplace } = started;
  const pairs = await trx
    .selectFrom('import_double as pair')
    .innerJoin('inventory_item as second', (join) =>
      join
        .onRef('second.account_id', '=', 'pair.account_id')
        .onRef('second.id', '=', 'pair.item_id'),
    )
    .select(['pair.item_id', 'pair.candidate_item_id', 'pair.answer', 'second.status'])
    .where('pair.account_id', '=', accountId)
    .execute();
  const open = new Set(
    pairs.flatMap((pair) =>
      pair.answer === null && SOLD.includes(pair.status) ? [pair.item_id] : [],
    ),
  );
  if (open.size >= MAX_SOLD_QUESTIONS) return 0;
  const items = await loadSoldItems(trx, accountId);
  const found = soldPairs(
    items,
    marketplace,
    new Set(pairs.map((pair) => `${pair.item_id}:${pair.candidate_item_id}`)),
  ).filter((pair) => !open.has(pair.itemId));
  let asked = 0;
  for (const pair of found.slice(0, MAX_SOLD_QUESTIONS - open.size)) {
    for (const [position, candidate] of pair.candidates.entries()) {
      await trx
        .insertInto('import_double')
        .values({
          account_id: accountId,
          item_id: pair.itemId,
          candidate_item_id: candidate.itemId,
          reason: candidate.reason,
          position,
        })
        .onConflict((conflict) =>
          conflict.columns(['account_id', 'item_id', 'candidate_item_id']).doNothing(),
        )
        .execute();
    }
    asked += 1;
  }
  return asked;
}

async function loadSoldItems(trx: DbTransaction, accountId: string): Promise<SoldItem[]> {
  const rows = await trx
    .selectFrom('inventory_item as item')
    .select((eb) => [
      'item.id',
      'item.created_at',
      'item.title',
      'item.brand',
      eb
        .selectFrom('photo')
        .select(
          sql<string[]>`coalesce(array_agg(photo.phash order by photo.position), '{}')`.as(
            'hashes',
          ),
        )
        .whereRef('photo.account_id', '=', 'item.account_id')
        .whereRef('photo.item_id', '=', 'item.id')
        .where('photo.phash', 'is not', null)
        .as('photoHashes'),
      eb
        .exists(
          eb
            .selectFrom('audit_log')
            .select('audit_log.id')
            .whereRef('audit_log.account_id', '=', 'item.account_id')
            .whereRef('audit_log.item_id', '=', 'item.id')
            .where('audit_log.actor_kind', '=', 'user'),
        )
        .as('touched'),
      eb
        .selectFrom('listing_import_entry as own')
        .select((entry) => entry.fn.max('own.settled_at').as('at'))
        .whereRef('own.account_id', '=', 'item.account_id')
        .whereRef('own.item_id', '=', 'item.id')
        .where('own.new_item', '=', true)
        .as('ownSince'),
    ])
    .where('item.account_id', '=', accountId)
    .where('item.status', 'in', [...SOLD])
    .orderBy('item.id')
    .execute();
  if (rows.length < 2) return [];
  const ids = rows.map((row) => row.id);
  const listings = Map.groupBy(
    await trx
      .selectFrom('marketplace_listing')
      .select(['item_id', 'marketplace', 'status', 'external_listing_id'])
      .where('account_id', '=', accountId)
      .where('item_id', 'in', ids)
      .execute(),
    (listing) => listing.item_id,
  );
  const sales = await standingSalesOf(trx, accountId, ids);
  return rows.map((row) => ({
    itemId: row.id,
    createdAt: row.created_at,
    title: row.title,
    brand: row.brand,
    photoHashes: row.photoHashes ?? [],
    listings: (listings.get(row.id) ?? []).map((listing) => ({
      marketplace: listing.marketplace,
      status: listing.status,
      onShop: listing.external_listing_id !== null,
    })),
    sales: sales.get(row.id) ?? [],
    touched: row.touched === true,
    ownSince: row.ownSince,
  }));
}
