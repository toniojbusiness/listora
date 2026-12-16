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
 * A sold listing that carries the client code of an item the seller still has for sale (the
 * one the code is set on, else the one whose own listings carry it) is most likely that item:
 * it sold on this marketplace while its listing elsewhere is still up. With a code the match is
 * exact, so no second, sold item is made of it, and nothing is ended by itself either: the
 * seller is asked, in the questions of the connection's newest import (`saleWaitsForSeller`),
 * and the order waits. "It is that item": the sale is recorded on it (its price, fees, and day
 * are the sale's), and its other listings are delisted as after any sale, which a read-only
 * connection never carries out. "A different item": a sold item of its own, as below. "Don't
 * import": the sale is left out. A sold listing with no code never joins anything.
 *
 * A later source of sold listings (ones the seller marked as sold by hand, which have no
 * order) goes the same way: a `SoldItemSource` with the event its question names.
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
  type SoldItemMaker,
  type SoldItemPhotoMaker,
  type SoldItemSource,
} from '@listora/automation';
import {
  createInventoryItem,
  jsonb,
  type DbTransaction,
  type JsonArray,
  type JsonObject,
} from '@listora/db';
import type { ListedListing } from '@listora/marketplaces';
import { remoteSnapshot } from '@listora/operations';
import type { Logger } from '@listora/shared';

import {
  fetchPhotos,
  fetchPhotoUrls,
  forSaleCodeHolders,
  insertItemPhotos,
  lockAccount,
  recount,
  type ImportApplyDependencies,
} from './apply.ts';
import { listingClientCode, type ListingClientCode } from './client-code.ts';
import {
  IMPORTED_TITLE_LIMIT,
  importedItem,
  importedListingColumns,
  type ImportedItem,
} from './details.ts';
import { MAX_CANDIDATES } from './match.ts';
import { ownerAudit, ownerByCode } from './owner.ts';
import type { ImportedPhoto } from './photos.ts';
import { listedListing } from './read-entry.ts';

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
        const listingId = await joinSoldListing(trx, prepared, answered.item_id);
        await answeredWith(trx, answered, answered.item_id, listingId);
        return { itemId: answered.item_id, listingId, joined: true };
      }
      // No question, "a different item", or the item she named is gone: an item of its own.
      const made = await createSoldItem(deps, trx, prepared);
      if (answered !== undefined) await answeredWith(trx, answered, made.itemId, made.listingId);
      return made;
    },
  };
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
  if (code === null) return false;
  const holders = await forSaleCodeHolders(trx, source.accountId, code.code);
  if (holders.length === 0) return false;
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
        holders
          .slice(0, MAX_CANDIDATES)
          .map((itemId) => ({ itemId, reason: 'sku' })) as unknown as JsonArray,
      ),
      sale_event_id: source.inboundEventId,
    })
    // The import read a listing for sale under the same id: that entry stands, and the sale
    // gets its own sold item, as before.
    .onConflict((conflict) =>
      conflict.columns(['account_id', 'import_id', 'external_listing_id']).doNothing(),
    )
    .returning('id')
    .executeTakeFirst();
  if (question === undefined) return false;
  await recount(trx, { account_id: source.accountId, import_id: home.id });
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
    status: 'ready',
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
  const listingId = await insertSoldListing(trx, prepared, item.id);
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
  return { itemId: item.id, listingId };
}

/**
 * The sold listing on its marketplace, as the sale check's sold pages showed it, a listing of
 * `itemId`; `null` when the order line shows no listing id.
 */
async function insertSoldListing(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  itemId: string,
): Promise<string | null> {
  const { source, listing } = prepared;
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
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return inserted.id;
}

/**
 * The sold listing becomes a listing of the item the seller said it is. Nothing else of the
 * item changes here: the sale, recorded on it next, marks it sold.
 */
async function joinSoldListing(
  trx: DbTransaction,
  prepared: PreparedSoldItem,
  itemId: string,
): Promise<string | null> {
  const { source } = prepared;
  const listingId = await insertSoldListing(trx, prepared, itemId);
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
        match: 'seller',
      }),
    })
    .execute();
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
