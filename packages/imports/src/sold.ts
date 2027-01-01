/**
 * Sold items for the seller's sales history (docs/features/sales.md, "Sales history"): a sale
 * check found an order whose listing no item of the account has (a sale from before Listora was
 * connected, or of a listing the seller made on the marketplace itself), so the sale gets an item
 * of its own. The item is made from the sold listing as the marketplace's sold pages showed it,
 * the way an import makes one (its title, text, details, and up to `SOLD_ITEM_PHOTOS` photos),
 * with that listing on its marketplace, sold. Without the listing, the order line's title alone
 * makes it. The sale check then records the sale on it (`recordSaleOrder` in
 * @listora/automation), which marks it sold.
 *
 * It never joins an item Listora has by itself, even one that looks the same: a wrong match
 * would delist that item everywhere else. Nothing on the marketplace changes.
 *
 * **Never a second copy without asking.** A sold listing that looks like an item the seller has
 * from another shop (`alikeItems`: the match's own rules for a title and photos, match.ts, the
 * near ones included) is most likely that garment: it sold here, and she has it from the shop
 * she listed it on first. Listora makes no second item of it and joins nothing by itself: the
 * order waits and she is asked, in the same question. "It is that item" records the sale on it;
 * "A different item" makes the sold item of its own; "Don't import" leaves the sale out. A sold
 * listing that is like nothing she has is a sold item of its own at once, as before.
 *
 * A sold listing that carries the client code of an item the seller still has for sale (the
 * one the code is set on, else the one whose own listings carry it) is most likely that item:
 * it sold on this marketplace while its listing elsewhere is still up. With a code the match is
 * exact, so no second, sold item is made of it, and nothing is ended by itself either: the
 * seller is asked, in the questions of the connection's newest import (`saleWaitsForSeller`),
 * and the order waits. "It is that item": the sale is recorded on it (its price, fees, and day
 * are the sale's), and its other listings are delisted as after any sale, which a read-only
 * connection never carries out. "A different item": a sold item of its own, as below. "Don't
 * import": the sale is left out. A sold listing with no code joins nothing by itself either: by
 * its looks it is only ever a question (above).
 *
 * **A listing sold with no order** (`SoldItemSource.soldElsewhere`, docs/features/sales.md,
 * "Sold outside the marketplace"): the seller marked it as sold on the marketplace by hand,
 * because the garment sold somewhere else. `settleSoldElsewhere` makes of it what it is, and
 * never a sale: there was no buyer there, so no sale price, fee, or sold day is recorded.
 *
 * - No code, or a code no item of hers has: a sold item of its own, made like the one above,
 *   with the price its listing shows as the price it was listed for. It is sold from the
 *   start, with no sale, and its listing says that she marked it and when (`marked_sold_at`,
 *   `ended_at`) and that no sale explains it (`sold_unrecorded_at`).
 * - Its code names an item that sold (another marketplace's sale of the same garment, or a
 *   sold item made here): the listing joins that item, and nothing else of the item changes.
 *   The sale Listora has of it says where and for how much it sold.
 * - Its code names an item she still has for sale: only she knows whether the garment is gone,
 *   so she is asked, in the same question. "It is that item": the listing joins it, marked as
 *   sold with no sale, so Today asks where it sold and the item goes on no other marketplace
 *   until she says (docs/features/imports.md, "Listings that left the shop").
 * - Its code names an item that already has a listing there: Listora has that garment, with
 *   its listing on that marketplace (she listed it again), so nothing is made of this one.
 *
 * The other way round, a sale whose listing carries the code of a sold item with no sale (one
 * made here) is recorded on that item rather than on a second one (`soldAwaitingSale`): the
 * garment was marked as sold on one marketplace because it sold on this one. With a code the
 * match is exact, and nothing can be delisted by it: the item's listings are sold already.
 *
 * Like any imported item it is the client's whose code its listing carries, with that code, or
 * the seller's own (owner.ts). Whether its sale then counts for that client is the statements'
 * rule, not this one's: only a sale at or after the moment the client was added does
 * (docs/features/consignment.md).
 *
 * A sold item made without photos (its order line came without the listing) gets them when a
 * later check reads the sold listing with its photos (`soldItemPhotoMaker`).
 */
import { sql } from 'kysely';

import {
  requeueSaleOrder,
  SOLD_ELSEWHERE_EVENT_LIKE,
  type SoldElsewhereSettled,
  type SoldItemMaker,
  type SoldItemPhotoMaker,
  type SoldItemSource,
} from '@listora/automation';
import {
  createInventoryItem,
  ITEM_STATUSES,
  jsonb,
  type DbTransaction,
  type ItemStatus,
  type JsonArray,
  type JsonObject,
  type ListingStatus,
  type SaleStatus,
  listingClientCode,
  type ListingClientCode,
  type ListingText,
} from '@listora/db';
import type { ListedListing } from '@listora/marketplaces';
import { remoteSnapshot } from '@listora/operations';
import type { Logger } from '@listora/shared';

import {
  codeHoldersOf,
  codesOf,
  fetchPhotos,
  fetchPhotoUrls,
  forSaleCodeHolders,
  insertItemPhotos,
  lockAccount,
  recount,
  type ImportApplyDependencies,
} from './apply.ts';
import {
  IMPORTED_TITLE_LIMIT,
  importedItem,
  importedListingColumns,
  type ImportedItem,
} from './details.ts';
import { withdrawLookAlikes } from './look-alikes.ts';
import {
  codeHolders,
  matchListing,
  MAX_CANDIDATES,
  type MatchCandidate,
  type MatchReason,
} from './match.ts';
import { ownerAudit, ownerByCode } from './owner.ts';
import type { ImportedPhoto } from './photos.ts';
import { listedListing } from './read-entry.ts';
import { rememberAnswer } from './same-item.ts';

/** The photos a sold item keeps at most, cover first: enough to recognize it by. */
export const SOLD_ITEM_PHOTOS = 4;

/** A sold item ready to make: the order line, its listing, and the photos fetched for it. */
export interface PreparedSoldItem {
  source: SoldItemSource;
  listing: ListedListing | null;
  photos: ImportedPhoto[];
}

export type SoldItemDependencies = Pick<
  ImportApplyDependencies,
  'storage' | 'photos' | 'photoJobs' | 'now'
> & {
  logger: Logger;
};

/** The maker the worker's sale checks make sold items with. */
export function soldItemMaker(deps: SoldItemDependencies): SoldItemMaker<PreparedSoldItem> {
  const log = deps.logger.child({ task: 'sold_item' });
  return {
    prepare: async (source) => {
      const listing = source.listing === null ? null : listedListing(source.listing);
      if (listing === null && (source.title ?? '').trim() === '') return null;
      const photos =
        listing === null ? [] : await fetchPhotos(deps, listing, log, SOLD_ITEM_PHOTOS);
      return { source, listing, photos };
    },
    waits: (trx, prepared) => saleWaitsForSeller(trx, prepared),
    create: async (trx, prepared) => {
      const answered = await saleQuestion(trx, prepared);
      // "Don't import": the sale is left out.
      if (answered?.outcome === 'skipped') return null;
      if (answered?.outcome === 'merged' && answered.item_id !== null) {
        const listingId = await joinAnswered(trx, prepared, answered.item_id);
        await answeredWith(trx, answered, answered.item_id, listingId);
        return { itemId: answered.item_id, listingId, joined: true };
      }
      // Never asked about: the garment may be a sold item that still has no sale.
      const awaiting = answered === undefined ? await soldAwaitingSale(trx, prepared) : null;
      if (awaiting !== null) {
        const listingId = await joinSoldListing(trx, prepared, awaiting, 'code');
        // Not `joined`: nothing of it is still for sale, so the sale delists nothing.
        return { itemId: awaiting, listingId };
      }
      // No question, "a different item", or the item she named is gone: an item of its own.
      const made = await createSoldItem(deps, trx, prepared);
      if (answered !== undefined) await answeredWith(trx, answered, made.itemId, made.listingId);
      return made;
    },
    settleSoldElsewhere: (trx, prepared) => settleSoldElsewhere(deps, trx, prepared),
  };
}

/** The statuses of an item that sold. */
const SOLD: readonly ItemStatus[] = ['sold_pending_delist', 'sold', 'shipped'];
/** A sale that was undone is no sale of its items any more. */
const UNDONE_SALE_STATUSES = ['canceled', 'returned'] as const satisfies readonly SaleStatus[];
/** A listing in these states is not up on its marketplace: ended, or never posted. */
const NEVER_UP: readonly ListingStatus[] = ['ended', 'draft'];
/** Every item that is not archived: the ones a code can name. */
const KEPT = ITEM_STATUSES.filter((status) => status !== 'archived');

/** An item the sold listing's code names, and where it stands for that listing. */
interface CodeHolder {
  itemId: string;
  sold: boolean;
  /**
   * It has a listing on the sold listing's marketplace: any at all for an item that sold; for
   * an item still for sale, one that is or was up there and has not ended (a draft never
   * posted is no listing of the garment yet).
   */
  listedThere: boolean;
  /** A sale of it stands. */
  hasSale: boolean;
}

/** The items the code names among those of `statuses`, each with where it stands. */
async function codeHolderStandings(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  code: string,
  statuses: readonly ItemStatus[],
): Promise<CodeHolder[]> {
  const holders = await codeHoldersOf(trx, prepared.source.accountId, code, statuses);
  return standingsOf(
    trx,
    prepared,
    holders.map((holder) => ({ id: holder.itemId, status: holder.status })),
  );
}

/**
 * The sold item with no sale that an order's sold listing is, by its code: one made of a listing
 * marked as sold by hand (see the module comment), which has no listing on the order's
 * marketplace yet. `null` when the code names none, or more than one.
 */
async function soldAwaitingSale(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
): Promise<string | null> {
  if (prepared.source.soldElsewhere !== undefined) return null;
  const code = soldListingCode(prepared);
  if (code === null) return null;
  await lockAccount(trx, prepared.source.accountId);
  const holders = await codeHolderStandings(trx, prepared, code.code, KEPT);
  const [only, ...others] = holders;
  if (only === undefined || others.length > 0) return null;
  return only.sold && !only.hasSale && !only.listedThere ? only.itemId : null;
}

/** Makes of a listing sold with no order what it is (see the module comment). */
async function settleSoldElsewhere(
  deps: SoldItemDependencies,
  trx: DbTransaction,
  prepared: PreparedSoldItem,
): Promise<SoldElsewhereSettled> {
  const { source } = prepared;
  // One decision at a time for the account, with its imports' (apply.ts).
  await lockAccount(trx, source.accountId);
  const answered = await saleQuestion(trx, prepared);
  if (answered?.outcome === 'needs_you') return { type: 'waits' };
  if (answered?.outcome === 'skipped') return { type: 'left_out', reason: 'answered' };
  const make = async (): Promise<SoldElsewhereSettled> => {
    const made = await createSoldItem(deps, trx, prepared);
    if (answered !== undefined) await answeredWith(trx, answered, made.itemId, made.listingId);
    return { type: 'made', itemId: made.itemId };
  };
  const join = async (
    holder: CodeHolder,
    match: 'seller' | 'code',
  ): Promise<SoldElsewhereSettled> => {
    // A sale of the item explains the listing; without one, Today asks where it sold.
    const listingId =
      match === 'seller'
        ? await joinAnswered(trx, prepared, holder.itemId, !holder.hasSale)
        : await joinSoldListing(trx, prepared, holder.itemId, match, !holder.hasSale);
    if (answered !== undefined) await answeredWith(trx, answered, holder.itemId, listingId);
    return { type: 'joined', itemId: holder.itemId };
  };
  if (answered?.outcome === 'merged' && answered.item_id !== null) {
    const item = await trx
      .selectFrom('inventory_item')
      .select(['id', 'status'])
      .where('account_id', '=', source.accountId)
      .where('id', '=', answered.item_id)
      .executeTakeFirst();
    // The item she named is gone: an item of its own, as for an order's sold listing.
    if (item === undefined || item.status === 'archived') return make();
    const [holder] = await standingsOf(trx, prepared, [item]);
    if (holder === undefined) return make();
    // It got a listing there since she was asked: Listora has the garment with that one.
    return holder.listedThere
      ? { type: 'left_out', reason: 'garment_held' }
      : join(holder, 'seller');
  }
  // "It's a different item", or a question no longer open in any other way.
  if (answered !== undefined) return make();
  const code = soldListingCode(prepared);
  if (code === null) return make();
  const holders = await codeHolderStandings(trx, prepared, code.code, KEPT);
  if (holders.length === 0) return make();
  if (holders.some((holder) => holder.listedThere))
    return { type: 'left_out', reason: 'garment_held' };
  const [only, ...others] = holders;
  if (only !== undefined && others.length === 0 && only.sold) return join(only, 'code');
  // An item still for sale, or more than one item: only the seller knows.
  const asked = await askSeller(trx, prepared, named(holders.map((holder) => holder.itemId)));
  return asked ? { type: 'waits' } : make();
}

/** Where items stand for the sold listing (`CodeHolder`), whatever names them. */
async function standingsOf(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  items: readonly { id: string; status: ItemStatus }[],
): Promise<CodeHolder[]> {
  const { source } = prepared;
  const ids = items.map((item) => item.id);
  if (ids.length === 0) return [];
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select(['item_id', 'status'])
    .where('account_id', '=', source.accountId)
    .where('item_id', 'in', ids)
    .where('marketplace', '=', source.marketplace)
    .execute();
  const sales = await trx
    .selectFrom('sale_item')
    .innerJoin('sale', (on) =>
      on
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .select('sale_item.item_id')
    .distinct()
    .where('sale_item.account_id', '=', source.accountId)
    .where('sale_item.item_id', 'in', ids)
    .where('sale.status', 'not in', UNDONE_SALE_STATUSES)
    .execute();
  const withSale = new Set(sales.map((sale) => sale.item_id));
  return items.map((item) => {
    const sold = SOLD.includes(item.status);
    return {
      itemId: item.id,
      sold,
      listedThere: listings.some(
        (listing) => listing.item_id === item.id && (sold || !NEVER_UP.includes(listing.status)),
      ),
      hasSale: withSale.has(item.id),
    };
  });
}

/** The client code the sold listing carries: in its text, or the order line's title alone. */
function soldListingCode(prepared: PreparedSoldItem): ListingClientCode | null {
  const { source, listing } = prepared;
  return listingClientCode(
    listing === null
      ? { title: source.title, description: null, sku: null }
      : importedListingColumns(source.marketplace, listing),
  );
}

/** The sold listing's id on its marketplace, when the order line or its listing shows one. */
function soldListingId(prepared: PreparedSoldItem): string | null {
  return prepared.listing?.externalListingId ?? prepared.source.externalListingId;
}

/** The question the seller was asked about this sold listing, as it stands now. */
async function saleQuestion(trx: DbTransaction, prepared: PreparedSoldItem) {
  const { source } = prepared;
  const externalListingId = soldListingId(prepared);
  if (source.inboundEventId === undefined || externalListingId === null) return undefined;
  return trx
    .selectFrom('listing_import_entry')
    .select(['id', 'account_id', 'import_id', 'outcome', 'item_id'])
    .where('account_id', '=', source.accountId)
    .where('sale_event_id', '=', source.inboundEventId)
    .where('external_listing_id', '=', externalListingId)
    .executeTakeFirst();
}

/**
 * Whether the sold listing waits for the seller (see the module comment): it carries the code
 * of an item she still has for sale, and she has not said yet whether it is that item. The
 * first time, the question is put with the connection's newest import, the one whose questions
 * the app shows. A connection with no import yet has nowhere to ask: the sale waits all the
 * same, and is asked about when an import starts (`adoptSaleQuestions`).
 */
export async function saleWaitsForSeller(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
): Promise<boolean> {
  const { source } = prepared;
  const externalListingId = soldListingId(prepared);
  if (source.inboundEventId === undefined || externalListingId === null) return false;
  // One decision at a time for the account, with its imports' (apply.ts).
  await lockAccount(trx, source.accountId);
  const asked = await saleQuestion(trx, prepared);
  if (asked !== undefined) return asked.outcome === 'needs_you';
  const code = soldListingCode(prepared);
  if (code !== null) {
    const holders = await forSaleCodeHolders(trx, source.accountId, code.code);
    if (holders.length > 0) return askSeller(trx, prepared, named(holders));
    // Its code names the one sold item that still has no sale: that item, with no question.
    if ((await soldAwaitingSale(trx, prepared)) !== null) return false;
  }
  // No code says which item it is. By its looks it may be one she has from another shop: then
  // she is asked, and no second item is made of the garment meanwhile.
  const alike = await alikeItems(trx, prepared, code?.code ?? null);
  return alike.length === 0 ? false : askSeller(trx, prepared, alike);
}

/** An item a question offers, and what points to it. */
interface AskedItem {
  itemId: string;
  reason: MatchReason;
}

/** Items a code names: the question says so (`sku`, "Its code line names this item"). */
function named(itemIds: readonly string[]): AskedItem[] {
  return itemIds.map((itemId) => ({ itemId, reason: 'sku' }));
}

/**
 * The items the sold listing may be by its looks, the closest first: what the match would join
 * or ask about for a listing for sale (match.ts: the same photo under a close title, a nearly
 * identical title, or a title and a photo that are near), which for a sold listing is only ever
 * a question.
 *
 * Only an item the sale can be of: one she still has for sale, or a sold one with no sale yet
 * (a listing she marked as sold by hand elsewhere), with no listing of its own on the sold
 * listing's marketplace, since a garment has one listing per shop. An item that holds a sale is
 * another garment: one garment sells once. Her codes decide before any look does: an item the
 * listing's code names was settled by that code, and one she set another code on is another
 * item, however alike the two look.
 */
async function alikeItems(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  code: string | null,
): Promise<AskedItem[]> {
  const { source, listing } = prepared;
  const shown = listing === null ? null : importedItem(source.marketplace, listing);
  const title = shown === null ? (source.title ?? null) : shown.title;
  const photoHashes = prepared.photos.map((photo) => photo.phash);
  // Nothing to tell a garment by.
  if ((title ?? '').trim() === '' && photoHashes.length === 0) return [];
  const rows = await trx
    .selectFrom('inventory_item as item')
    .select((eb) => [
      'item.id',
      'item.sku',
      'item.status',
      'item.client_code',
      'item.title',
      'item.brand',
      eb
        .selectFrom('marketplace_listing as written')
        .select(
          sql<ListingText[]>`coalesce(jsonb_agg(jsonb_build_object(
            'title', written.title, 'description', written.description, 'sku', written.external_sku
          )), '[]')`.as('texts'),
        )
        .whereRef('written.account_id', '=', 'item.account_id')
        .whereRef('written.item_id', '=', 'item.id')
        .as('listingTexts'),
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
    ])
    .where('item.account_id', '=', source.accountId)
    .where('item.status', 'in', [...KEPT])
    .execute();
  const standings = new Map(
    (
      await standingsOf(
        trx,
        prepared,
        rows.map((row) => ({ id: row.id, status: row.status })),
      )
    ).map((standing) => [standing.itemId, standing]),
  );
  const candidates: MatchCandidate[] = rows.flatMap((row) => {
    const standing = standings.get(row.id);
    if (standing === undefined || standing.listedThere || (standing.sold && standing.hasSale)) {
      return [];
    }
    return [
      {
        itemId: row.id,
        sku: row.sku,
        clientCode: row.client_code,
        listingCodes: codesOf(row.listingTexts ?? []),
        title: row.title,
        brand: row.brand,
        listingSkus: [],
        photoHashes: row.photoHashes ?? [],
      },
    ];
  });
  // What her code names was the code's to decide, above and in `create`.
  const byCode = new Set(
    code === null ? [] : codeHolders(code, candidates).map((candidate) => candidate.itemId),
  );
  const match = matchListing(
    { sku: null, clientCode: code, title, brand: shown?.brand ?? null, photoHashes },
    candidates.filter((candidate) => !byCode.has(candidate.itemId)),
  );
  switch (match.type) {
    case 'new':
      return [];
    // Sure by the match's rules, which joins a listing for sale: a sold one still asks.
    case 'match':
      return [{ itemId: match.itemId, reason: 'photo_and_title' }];
    case 'unsure':
      return match.candidates;
  }
}

/**
 * Asks the seller which of `itemIds` the sold listing is, as a question of the connection's
 * newest import. True when the listing waits for her: the question is put, or no import can
 * carry it yet (`adoptSaleQuestions` asks when one starts). False when an import's own entry
 * stands under the listing's id, so nothing can be asked.
 */
async function askSeller(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  items: readonly AskedItem[],
): Promise<boolean> {
  const { source } = prepared;
  const externalListingId = soldListingId(prepared);
  if (source.inboundEventId === undefined || externalListingId === null) return false;
  const home = await trx
    .selectFrom('listing_import')
    .select(['id', 'account_id'])
    .where('account_id', '=', source.accountId)
    .where('marketplace', '=', source.marketplace)
    .$if(source.connectionId !== null, (query) =>
      query.where('connection_id', '=', source.connectionId ?? ''),
    )
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (home === undefined) return true;
  const question = await trx
    .insertInto('listing_import_entry')
    .values({
      account_id: source.accountId,
      import_id: home.id,
      marketplace: source.marketplace,
      external_listing_id: externalListingId,
      listing: jsonb(askedListing(prepared, externalListingId)),
      outcome: 'needs_you',
      settled_at: sql<Date>`now()`,
      candidates: jsonb(
        items
          .slice(0, MAX_CANDIDATES)
          .map(({ itemId, reason }) => ({ itemId, reason })) as unknown as JsonArray,
      ),
      sale_event_id: source.inboundEventId,
    })
    // The import read a listing for sale under the same id: that entry stands, and the sold
    // listing gets its own sold item, as before.
    .onConflict((conflict) =>
      conflict.columns(['account_id', 'import_id', 'external_listing_id']).doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  if (question === undefined) return false;
  await recount(trx, { account_id: source.accountId, import_id: home.id });
  await withdrawLookAlikes(trx, source.accountId);
  return true;
}

/** The sold listing as the question shows it: as the sold pages read it, else the order line. */
function askedListing(prepared: PreparedSoldItem, externalListingId: string): JsonObject {
  const { source, listing } = prepared;
  if (listing !== null) return JSON.parse(JSON.stringify(listing)) as JsonObject;
  return {
    externalListingId,
    status: 'sold',
    title: source.title,
    priceCents: source.priceCents,
    currency: 'USD',
  };
}

/** Records what the answer made of the sold listing on its question. */
async function answeredWith(
  trx: DbTransaction,
  question: { id: string; account_id: string },
  itemId: string,
  listingId: string | null,
): Promise<void> {
  await trx
    .updateTable('listing_import_entry')
    .set({ item_id: itemId, listing_id: listingId })
    .where('account_id', '=', question.account_id)
    .where('id', '=', question.id)
    .execute();
}

/**
 * Open questions about sold listings follow the connection's newest import, since the app
 * shows the questions of each marketplace's newest import only; and a sale that waits with no
 * question (no import could carry it when it was read) is asked for again, so its question is
 * put with this import. Called when an import starts, in its transaction.
 */
export async function adoptSaleQuestions(
  trx: DbTransaction,
  started: { accountId: string; connectionId: string; importId: string },
): Promise<void> {
  const moved = await sql<{ from: string }>`
    update listing_import_entry as entry
    set import_id = ${started.importId}
    from listing_import as held
    where entry.account_id = ${started.accountId}
      and entry.sale_event_id is not null
      and entry.outcome = 'needs_you'
      and held.account_id = entry.account_id
      and held.id = entry.import_id
      and held.connection_id = ${started.connectionId}
      and held.id <> ${started.importId}
    returning held.id as "from"
  `.execute(trx);
  if (moved.rows.length > 0) {
    for (const importId of new Set([...moved.rows.map((row) => row.from), started.importId])) {
      await recount(trx, { account_id: started.accountId, import_id: importId });
    }
  }
  const waiting = await trx
    .selectFrom('inbound_event as event')
    .select('event.id')
    .where('event.account_id', '=', started.accountId)
    .where('event.source', '=', 'poll')
    .where('event.processed_at', 'is', null)
    // An order a sale check handed over to be recorded, and no other event of a check (one for
    // a sold item's photos shares the job key and is its own job's).
    .where((eb) =>
      eb.or([
        eb('event.provider_event_id', 'like', 'order:%'),
        eb('event.provider_event_id', 'like', 'history:order:%'),
        // A listing sold with no order waits for her answer the same way.
        eb('event.provider_event_id', 'like', SOLD_ELSEWHERE_EVENT_LIKE),
      ]),
    )
    .where(sql<string | null>`event.payload->>'connectionId'`, '=', started.connectionId)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('listing_import_entry as entry')
            .select('entry.id')
            .whereRef('entry.account_id', '=', 'event.account_id')
            .whereRef('entry.sale_event_id', '=', 'event.id'),
        ),
      ),
    )
    .orderBy('event.id')
    .limit(MAX_WAITING_SALES)
    .execute();
  for (const event of waiting) {
    await requeueSaleOrder(trx, { accountId: started.accountId, inboundEventId: event.id });
  }
}

/** Waiting sales one import start asks for again at most. */
const MAX_WAITING_SALES = 200;

/** The item and its sold listing, in the sale's transaction; the sale is recorded on them after. */
export async function createSoldItem(
  deps: Pick<ImportApplyDependencies, 'storage' | 'photoJobs' | 'now'>,
  trx: DbTransaction,
  prepared: PreparedSoldItem,
): Promise<{ itemId: string; listingId: string | null }> {
  const { source, listing, photos } = prepared;
  const details = listing === null ? titledItem(source) : importedItem(source.marketplace, listing);
  const columns = listing === null ? null : importedListingColumns(source.marketplace, listing);
  const owner = await ownerByCode(
    trx,
    source.accountId,
    listingClientCode(columns ?? { title: details.title, description: null, sku: null }),
    deps.now?.(),
  );
  const item = await createInventoryItem(trx, source.accountId, {
    ...owner.columns,
    title: details.title,
    description: details.description,
    brand: details.brand,
    category: details.category,
    department: details.department,
    size_label: details.sizeLabel,
    size_system: details.sizeSystem,
    condition: details.condition,
    colors: details.colors,
    list_price_cents: details.listPriceCents,
    // A sale, recorded next, marks its item sold. A listing sold with no order has none to
    // come: the marketplace says the garment is sold, so its item is sold from the start.
    status: source.soldElsewhere === undefined ? 'ready' : 'sold',
    field_provenance: jsonb(
      Object.fromEntries(
        details.fromListing.map((field) => [
          field === 'listPriceCents' ? 'listPrice' : field,
          'marketplace',
        ]),
      ) as JsonObject,
    ),
  });
  await insertItemPhotos(deps, trx, source.accountId, item.id, photos);
  const externalListingId = soldListingId(prepared);
  const listingId = await insertSoldListing(trx, prepared, item.id, true, null);
  await trx
    .insertInto('audit_log')
    .values({
      account_id: source.accountId,
      item_id: item.id,
      actor_kind: 'marketplace',
      action: 'item.imported',
      changes: jsonb({
        marketplace: source.marketplace,
        externalListingId,
        sold: true,
        photos: photos.length,
        owner: ownerAudit(owner),
      }),
    })
    .execute();
  if (source.soldElsewhere !== undefined) {
    await trx
      .insertInto('audit_log')
      .values({
        account_id: source.accountId,
        item_id: item.id,
        actor_kind: 'marketplace',
        action: 'item.sold_elsewhere',
        changes: jsonb({
          marketplace: source.marketplace,
          externalListingId,
          markedSoldAt: source.soldElsewhere.markedSoldAt?.toISOString() ?? null,
        }),
      })
      .execute();
  }
  return { itemId: item.id, listingId };
}

/**
 * The sold listing on its marketplace, as the sale check's sold pages showed it, a listing of
 * `itemId`; `null` when the order line shows no listing id.
 *
 * One sold with no order says that the seller marked it as sold and when (`marked_sold_at`, as
 * far as the marketplace shows, never later than now), is sold since then (`ended_at`), and,
 * with `unexplained`, says that no sale of its item explains it (`sold_unrecorded_at`,
 * `listingSoldUnrecorded` in @listora/sales).
 */
async function insertSoldListing(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  itemId: string,
  unexplained: boolean,
  /** How it joins an item that existed before it; `null` for a sold item's own listing. */
  joinedBy: 'seller' | 'code' | null,
): Promise<string | null> {
  const { source, listing } = prepared;
  const marked = source.soldElsewhere;
  const externalListingId = soldListingId(prepared);
  if (externalListingId === null) return null;
  const columns = listing === null ? null : importedListingColumns(source.marketplace, listing);
  const inserted = await trx
    .insertInto('marketplace_listing')
    .values({
      account_id: source.accountId,
      item_id: itemId,
      marketplace: source.marketplace,
      connection_id: source.connectionId,
      status: 'sold',
      external_listing_id: externalListingId,
      external_sku: columns?.sku ?? null,
      external_url: listing?.externalUrl ?? null,
      title: columns?.title ?? source.title,
      description: columns?.description ?? null,
      price_cents: columns?.priceCents ?? source.priceCents,
      category_ref: columns?.categoryRef ?? null,
      condition: columns?.condition ?? null,
      // The sale check's read of the sold pages is the listing's read-back.
      last_verified_at: listing === null ? null : new Date(),
      remote_snapshot: listing === null ? null : jsonb(remoteSnapshot(listing)),
      remote_revision: listing?.revision ?? null,
      joined_by: joinedBy,
      ...(marked === undefined
        ? {}
        : {
            marked_sold_at: markedAt(marked.markedSoldAt),
            ended_at: markedAt(marked.markedSoldAt),
            sold_unrecorded_at: unexplained ? sql<Date>`now()` : null,
          }),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return inserted.id;
}

/** When the seller marked a listing as sold, as the marketplace shows it; never later than now. */
function markedAt(shown: Date | null) {
  return shown === null ? sql<Date>`now()` : sql<Date>`least(${shown}::timestamptz, now())`;
}

/**
 * The sold listing becomes a listing of the item it is: the one the seller said (`seller`), or
 * the one its code names (`code`). Nothing else of the item changes here: a sale, recorded on
 * it next, marks it sold. `unexplained`: for a listing sold with no order, whether no sale of
 * the item explains it (`insertSoldListing`).
 */
async function joinSoldListing(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  itemId: string,
  match: 'seller' | 'code' = 'seller',
  unexplained = false,
): Promise<string | null> {
  const { source } = prepared;
  const listingId = await insertSoldListing(trx, prepared, itemId, unexplained, match);
  await trx
    .insertInto('audit_log')
    .values({
      account_id: source.accountId,
      item_id: itemId,
      actor_kind: 'marketplace',
      action: 'listing.imported',
      changes: jsonb({
        marketplace: source.marketplace,
        externalListingId: soldListingId(prepared),
        sold: true,
        match,
        ...(source.soldElsewhere === undefined ? {} : { soldElsewhere: true }),
      }),
    })
    .execute();
  return listingId;
}

/**
 * The sold listing becomes a listing of the item she said it is, and her answer is kept with
 * what the item was, so that she can undo it (same-item.ts).
 */
async function joinAnswered(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  itemId: string,
  unexplained = false,
): Promise<string | null> {
  const { accountId } = prepared.source;
  const item = await trx
    .selectFrom('inventory_item')
    .select('status')
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .executeTakeFirstOrThrow();
  const listingId = await joinSoldListing(trx, prepared, itemId, 'seller', unexplained);
  const externalListingId = soldListingId(prepared);
  if (listingId !== null && externalListingId !== null) {
    await rememberAnswer(trx, {
      accountId,
      kind: 'sale',
      itemId,
      listingId,
      shown: askedListing(prepared, externalListingId),
      before: { itemStatus: item.status },
    });
  }
  return listingId;
}

/**
 * The photo maker of the worker's `automation_sold_item_photos` job (@listora/automation,
 * sold-photos.ts): a sold item made without photos gets its sold listing's, up to
 * `SOLD_ITEM_PHOTOS`, fetched like an import's (one that can't be fetched is left out) and
 * processed like any photo (its thumbnail and listing size).
 */
export function soldItemPhotoMaker(
  deps: SoldItemDependencies,
): SoldItemPhotoMaker<ImportedPhoto[]> {
  const log = deps.logger.child({ task: 'sold_item_photos' });
  return {
    fetch: async (photoUrls) => {
      const photos = await fetchPhotoUrls(deps, photoUrls.slice(0, SOLD_ITEM_PHOTOS), log);
      return photos.length === 0 ? null : photos;
    },
    add: async (trx, accountId, itemId, photos) => {
      await insertItemPhotos(deps, trx, accountId, itemId, photos);
      return photos.length;
    },
  };
}

/** An item from the order line alone: its title and price. */
function titledItem(source: SoldItemSource): ImportedItem {
  const title = (source.title ?? '').replace(/\s+/g, ' ').trim().slice(0, IMPORTED_TITLE_LIMIT);
  return {
    title: title === '' ? null : title,
    description: null,
    brand: null,
    category: null,
    department: null,
    sizeLabel: null,
    sizeSystem: null,
    condition: null,
    colors: [],
    listPriceCents: source.priceCents,
    fromListing: title === '' ? ['listPriceCents'] : ['title', 'listPriceCents'],
  };
}
