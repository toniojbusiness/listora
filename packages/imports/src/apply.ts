/**
 * Settling an import's entries (docs/features/imports.md): the worker's `listing_import_apply`
 * job, run after every page the import reads. Each listing it read becomes one of:
 *
 * - `already_listed`: Listora already has that listing (by its id on the marketplace); one from
 *   an unlinked shop (`shop_unlinked_at`) joins the import's connection, since the linked shop
 *   showed it; one whose item may be a second copy of an item the seller had first is a
 *   question instead, until she has answered (doubles.ts);
 * - `merged`: a listing of the item it is the same as (match.ts: its SKU line, the client code
 *   it carries, else its title and photos), whose details, owner, and code stay as they are;
 * - `imported`: a new item with the listing's details and photos, listed there: the client's
 *   whose code the listing carries, with that code, else the seller's own (owner.ts);
 * - `needs_you`: it may be an item Listora has, so the seller decides (resolve.ts);
 * - `failed`: its photos could not be fetched, or the read stopped before it could tell whether
 *   the listing is one the seller relisted, and it is not imported (importing again tries
 *   again).
 *
 * One garment stays one item ("One garment, one item" in the doc). The items a listing may be
 * are every item the seller has for sale, and where each stands on the listing's marketplace
 * decides what a match does (`CandidateStanding`): it joins an item with no listing there, waits
 * while the item's listing there may have left the shop (relisted by hand: it joins once that
 * listing's own page was read as gone, never on an absence alone), and asks the seller when
 * its code names an item that sold or one whose listing there is still up. It never makes a
 * second item of a garment whose code Listora knows without asking.
 *
 * A listing that is imported or merged is `active` on its marketplace as the import's read showed
 * it: the read through the seller's session is its read-back (`last_verified_at`,
 * `remote_snapshot`), so it shows as "Active (confirmed by Depop)", and its item is listed.
 * Nothing on the marketplace changes.
 *
 * Every entry is settled in a transaction that holds the account's import lock, so two imports
 * (Depop's and Poshmark's at once) never make two items of one: the second sees the first's item
 * and merges into it. Photos are fetched before the transaction; the upload objects of a
 * transaction that rolls back are left unreferenced, never pointed at by a row.
 */
import { randomUUID } from 'node:crypto';

import { sql, type Selectable } from 'kysely';

import { listingsTheReadDidNotShow } from '@listora/automation';
import {
  closeCodeLineTasks,
  createInventoryItem,
  inTransaction,
  jsonb,
  lockConnections,
  REFERENCE_IN_TEXT,
  type Db,
  type DbTransaction,
  type ItemStatus,
  type JsonArray,
  type JsonObject,
  type ListingImportEntryTable,
  type ListingImportMatch,
  type ListingImportOutcome,
  listingClientCode,
  type ListingClientCode,
  type ListingText,
} from '@listora/db';
import { MARKETPLACE_NAMES, type ListedListing } from '@listora/marketplaces';
import { remoteSnapshot, syncItemListedStatus, UNFINISHED_STATUSES } from '@listora/operations';
import { graphilePhotoJobs, storageKeys, type PhotoJobQueue } from '@listora/photos';
import type { Logger } from '@listora/shared';
import type { ObjectStorage } from '@listora/storage';

import {
  importedItem,
  importedListingColumns,
  lastShownText,
  type ImportedItem,
  type ImportedListingColumns,
} from './details.ts';
import { openDoubleCandidates, openJoinReview, pairWithHeldListing } from './double-pairs.ts';
import { codeHolders, matchListing, MAX_CANDIDATES, type MatchCandidate } from './match.ts';
import { postsItMayBe, postsNotUp } from './posts-not-up.ts';
import { nearlySameWords, sameWords } from './words.ts';
import { ownerAudit, ownerByCode } from './owner.ts';
import { importedPhoto, type ImportedPhoto, type ImportPhotoFetcher } from './photos.ts';
import { listedListing } from './read-entry.ts';
import { openAnswerReview, REVIEWED_REASON } from './same-item.ts';

export interface ImportApplyDependencies {
  db: Db;
  storage: ObjectStorage;
  photos: ImportPhotoFetcher;
  /** The photo pipeline's queue (tests record jobs instead). */
  photoJobs?: PhotoJobQueue;
  logger: Logger;
  /** The clock a client the import makes is added by (tests set it). */
  now?: () => Date;
}

export interface ImportApplyPayload {
  accountId: string;
  importId: string;
}

type EntryRow = Selectable<ListingImportEntryTable>;

/** Entries settled per round; each in its own transaction. */
const BATCH = 25;
/** How long all of one listing's photos may take to fetch. */
const PHOTOS_TIMEOUT_MS = 90_000;

/** The worker's job: settles every pending entry, then finishes the import once it can. */
export async function applyListingImport(
  deps: ImportApplyDependencies,
  payload: ImportApplyPayload,
): Promise<void> {
  const log = deps.logger.child({ task: 'listing_import_apply', importId: payload.importId });
  let after: string | null = null;
  for (;;) {
    const entries = await deps.db
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('account_id', '=', payload.accountId)
      .where('import_id', '=', payload.importId)
      .where('outcome', '=', 'pending')
      // A sold listing the seller is asked about is the sale's to settle (sold.ts).
      .where('sale_event_id', 'is', null)
      .$if(after !== null, (query) => query.where('id', '>', after ?? ''))
      .orderBy('id')
      .limit(BATCH)
      .execute();
    if (entries.length === 0) break;
    for (const entry of entries) {
      await settleEntry(deps, entry, log);
      after = entry.id;
    }
  }
  await finishIfSettled(deps.db, payload);
}

/** One entry: decided without photos where it can be, else with them. */
async function settleEntry(
  deps: ImportApplyDependencies,
  entry: EntryRow,
  log: Logger,
): Promise<void> {
  const listing = listedListing(entry.listing);
  if (listing === null) {
    await inTransaction(deps.db, (trx) =>
      settle(trx, entry, 'failed', {
        error: "Listora couldn't read this listing's details.",
      }),
    );
    return;
  }
  let photos: ImportedPhoto[] | null = null;
  for (;;) {
    const decided = await inTransaction(deps.db, (trx) =>
      decide(deps, trx, entry, listing, photos),
    );
    if (decided !== 'needs_photos') return;
    photos = await fetchPhotos(deps, listing, log);
  }
}

/**
 * Settles the entry under the account's import lock, or says it needs the listing's photos first
 * (for the photo match, or for a new item), or that it waits for the rest of the read
 * (`deferred`): it may be an item whose listing here the pages read so far have not shown, and
 * only the whole read tells whether that listing is still up or was relisted as this one. The
 * entry stays pending and is settled once the reading is over.
 */
async function decide(
  deps: ImportApplyDependencies,
  trx: DbTransaction,
  entry: EntryRow,
  listing: ListedListing,
  photos: ImportedPhoto[] | null,
): Promise<'settled' | 'needs_photos' | 'deferred'> {
  await lockAccount(trx, entry.account_id);
  await lockImportConnection(trx, entry.account_id, entry.import_id);
  const current = await trx
    .selectFrom('listing_import_entry')
    .select(['outcome', 'new_item'])
    .where('account_id', '=', entry.account_id)
    .where('id', '=', entry.id)
    .forUpdate()
    .executeTakeFirst();
  if (current?.outcome !== 'pending') return 'settled';
  let existing = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'item_id', 'shop_unlinked_at'])
    .where('account_id', '=', entry.account_id)
    .where('marketplace', '=', entry.marketplace)
    .where('external_listing_id', '=', entry.external_listing_id)
    .executeTakeFirst();
  // A listing Listora holds without its id on the shop (heldWithoutShopId): the read listing
  // that carries its code line, or the code of its item, is that listing. Exactly one such
  // listing takes the shop's id and is settled as the listing Listora already has; several are
  // the seller's to tell apart. Never a second item, and nothing of the item changes. Not
  // when she already said it is an item of its own: that answer stands.
  if (existing === undefined && listing.fromList !== true && !current.new_item) {
    const columns = importedListingColumns(entry.marketplace, listing);
    const held = await heldWithoutShopId(trx, entry, {
      line: listing.details.sku,
      code: listingClientCode(columns)?.code ?? null,
      text: columns.description,
    });
    const [only] = held;
    if (held.length === 1 && only !== undefined && only.by !== 'near') {
      await recogniseHeldListing(trx, entry, listing, only, { actor: 'marketplace' });
      existing = { id: only.id, item_id: only.item_id, shop_unlinked_at: null };
    } else if (held.length > 0) {
      // Several it could be, or one whose words are only nearly the shop's: she says which.
      const byCode = held.some((row) => row.by === 'code_line' || row.by === 'item_code');
      await settle(trx, entry, 'needs_you', {
        candidates: [...new Set(held.map((row) => row.item_id))]
          .slice(0, MAX_CANDIDATES)
          .map((itemId) => ({ itemId, reason: byCode ? 'sku' : 'title' })),
      });
      return 'settled';
    }
  }
  // Read from the list alone because Listora held it when the page was read, and no longer
  // does (its item was deleted meanwhile): the list's record has too little to import it from.
  if (existing === undefined && listing.fromList === true) {
    await settle(trx, entry, 'failed', {
      error: 'This listing left Listora while it was read. Import again to bring it back.',
    });
    return 'settled';
  }
  if (existing !== undefined) {
    // It was on a shop that was unlinked, and the linked shop shows it: it is this shop's.
    if (existing.shop_unlinked_at !== null) await rejoin(trx, entry, existing.id);
    await refreshHeldListing(trx, entry, listing, existing.id);
    // Its item may be a second copy of an item the seller had first (doubles.ts): until she
    // has said, the listing Listora already has is one of this import's questions.
    // A listing she joined to this item with a "same item" answer: she is asked about the pair
    // once more, with what yes and no do (doubles.ts).
    const review = await openJoinReview(trx, entry.account_id, existing.id);
    if (review !== undefined) {
      await settle(trx, entry, 'needs_you', {
        itemId: existing.item_id,
        listingId: existing.id,
        candidates: [review.candidate],
        doubleItemId: review.secondId,
      });
      return 'settled';
    }
    // Or an answer about this listing alone, which she can look at again and undo the same way
    // (same-item.ts).
    const answered = await openAnswerReview(trx, entry.account_id, existing.id);
    if (answered !== undefined) {
      await settle(trx, entry, 'needs_you', {
        itemId: existing.item_id,
        listingId: existing.id,
        candidates: [{ itemId: answered.itemId, reason: REVIEWED_REASON }],
        sameItemAnswerId: answered.answerId,
      });
      return 'settled';
    }
    // Its item may be a second copy made of a listing Listora held without its shop id.
    await pairWithHeldListing(
      trx,
      entry.account_id,
      entry.marketplace,
      existing,
      listing.description === null
        ? null
        : importedListingColumns(entry.marketplace, listing).description,
    );
    const firsts = await openDoubleCandidates(trx, entry.account_id, existing.item_id);
    if (firsts.length > 0) {
      await settle(trx, entry, 'needs_you', {
        itemId: existing.item_id,
        listingId: existing.id,
        candidates: firsts,
        doubleItemId: existing.item_id,
      });
      return 'settled';
    }
    await settle(trx, entry, 'already_listed', {
      itemId: existing.item_id,
      listingId: existing.id,
    });
    return 'settled';
  }
  const details = importedItem(entry.marketplace, listing);
  // The client code the listing carries, read from the same columns the listing is stored with.
  const code = listingClientCode(importedListingColumns(entry.marketplace, listing));
  const read = await importRead(trx, entry);
  // None when the seller said it is an item of its own.
  const candidates = current.new_item ? [] : await matchCandidates(trx, entry, read);
  const standing = new Map(candidates.map((candidate) => [candidate.itemId, candidate]));
  // The items it can become a listing of: for sale, and not listed here as far as anyone knows
  // (one whose listing here the read did not show is looked at below).
  const joinable = candidates.filter(
    (candidate) => candidate.standing !== 'sold' && candidate.standing !== 'listed_there',
  );
  let result = matchListing(
    { sku: listing.details.sku, clientCode: null, title: null, brand: null, photoHashes: [] },
    joinable,
  );
  // Its code is another item's, and that item is none the match may offer (it is archived): two
  // listings with one code are both kept, so it is an item of its own, never one that only
  // looks like it.
  let ownItem = false;
  if (result.type !== 'match' && code !== null && !current.new_item) {
    // Whatever the two look like: the code names the item, wherever that item stands.
    const holders = codeHolders(code.code, candidates);
    const [only] = holders;
    if (holders.length === 1 && only !== undefined && joinable.includes(only)) {
      result = { type: 'match', itemId: only.itemId, match: 'code' };
    } else if (holders.length > 0) {
      // The item sold, or its listing here is still up, or the code names several: never a new
      // item by itself, and never joined by itself. The seller says whether it is that garment.
      result = {
        type: 'unsure',
        candidates: holders
          .slice(0, MAX_CANDIDATES)
          .map((candidate) => ({ itemId: candidate.itemId, reason: 'sku' })),
      };
    } else {
      ownItem = await codeHeldElsewhere(trx, entry.account_id, code.code);
    }
  }
  if (result.type === 'new' && !ownItem && !current.new_item) {
    if (photos === null && listing.details.photoUrls.length > 0) return 'needs_photos';
    result = matchListing(
      {
        sku: null,
        clientCode: code?.code ?? null,
        title: details.title,
        brand: details.brand,
        photoHashes: (photos ?? []).map((photo) => photo.phash),
      },
      joinable,
    );
  }
  // An item whose listing here the read did not show: this may be that item, relisted by hand,
  // or a second listing of it. An absence decides neither. The pages still to read may show the
  // old listing; after them its own page is read (the listing check, reconcile.ts), and only a
  // read that shows it gone frees the item for this listing.
  const named =
    result.type === 'match'
      ? [result.itemId]
      : result.type === 'unsure'
        ? result.candidates.map((candidate) => candidate.itemId)
        : [];
  if (named.some((itemId) => standing.get(itemId)?.standing === 'unseen')) {
    if (read.status === 'reading') return 'deferred';
    // Not added (it may be a second item of a garment the seller has) and not asked about (the
    // answer would rest on an absence): it waits, and the next import decides.
    const name = MARKETPLACE_NAMES[entry.marketplace];
    await settle(trx, entry, 'failed', {
      error: read.whole
        ? `This may be a listing you relisted. Listora is checking whether the old ${name} listing is gone, and brings this one in with the next import.`
        : `Listora couldn't read all of your ${name} listings this time, so it can't tell yet whether this is a listing you relisted. Import again to bring it in.`,
    });
    return 'settled';
  }
  switch (result.type) {
    case 'match': {
      // The item is one Listora already has: it keeps its owner and its code, whatever code
      // this listing carries. Only a new item is sorted by its listing's code.
      const listingId = await insertListing(trx, entry, listing, result.itemId, result.match);
      if (listingId === null) {
        // The item has a listing there after all (a change began on it meanwhile): the seller
        // decides.
        await settle(trx, entry, 'needs_you', {
          candidates: [
            {
              itemId: result.itemId,
              reason: result.match === 'title_photos' ? 'photo_and_title' : 'sku',
            },
          ],
        });
        return 'settled';
      }
      await syncItemListedStatus(trx, entry.account_id, result.itemId);
      await audit(trx, entry, result.itemId, 'listing.imported', { match: result.match });
      await settle(trx, entry, 'merged', {
        itemId: result.itemId,
        listingId,
        match: result.match,
      });
      return 'settled';
    }
    case 'unsure':
      await settle(trx, entry, 'needs_you', { candidates: result.candidates });
      return 'settled';
    case 'new': {
      // Listora's own post of an item to this shop did not go up shortly before this listing
      // came in: it may be that garment, posted by her since (posts-not-up.ts). Never a new
      // item by itself then, which would be the garment a second time: she says. Not when she
      // already said it is an item of its own, or its code is another item's.
      if (!current.new_item && !ownItem) {
        const posts = postsItMayBe(await postsNotUp(trx, entry.account_id, entry.marketplace), {
          itemId: null,
          itemCreatedAt: null,
          clientCode: code?.code ?? null,
          cameIn: entry.created_at,
        });
        if (posts.length > 0) {
          await settle(trx, entry, 'needs_you', {
            candidates: posts
              .slice(0, MAX_CANDIDATES)
              .map((post) => ({ itemId: post.itemId, reason: 'post' })),
          });
          return 'settled';
        }
      }
      if (photos === null && listing.details.photoUrls.length > 0) return 'needs_photos';
      if (listing.details.photoUrls.length > 0 && (photos ?? []).length === 0) {
        await settle(trx, entry, 'failed', {
          error: `Listora couldn't get this listing's photos from ${MARKETPLACE_NAMES[entry.marketplace]}. Import again to try again.`,
        });
        return 'settled';
      }
      await createItem(deps, trx, entry, listing, details, photos ?? [], code);
      return 'settled';
    }
  }
}

/**
 * A new item from the listing, with its photos, listed there: the client's whose code the
 * listing carries, with that code, else the seller's own.
 */
export async function createItem(
  deps: Pick<ImportApplyDependencies, 'storage' | 'photoJobs' | 'now'>,
  trx: DbTransaction,
  entry: EntryRow,
  listing: ListedListing,
  details: ImportedItem,
  photos: readonly ImportedPhoto[],
  code: ListingClientCode | null,
): Promise<string> {
  const owner = await ownerByCode(trx, entry.account_id, code, deps.now?.());
  const item = await createInventoryItem(trx, entry.account_id, {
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
  await insertItemPhotos(deps, trx, entry.account_id, item.id, photos);
  const listingId = await insertListing(trx, entry, listing, item.id, null);
  if (listingId === null) throw new Error('a new item already has a listing there');
  await syncItemListedStatus(trx, entry.account_id, item.id);
  await audit(trx, entry, item.id, 'item.imported', {
    photos: photos.length,
    owner: ownerAudit(owner),
  });
  await settle(trx, entry, 'imported', { itemId: item.id, listingId });
  return item.id;
}

/**
 * A new item's photos, cover first: each stored as an upload and processed by the photo pipeline
 * like any other.
 */
export async function insertItemPhotos(
  deps: Pick<ImportApplyDependencies, 'storage' | 'photoJobs'>,
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  photos: readonly ImportedPhoto[],
): Promise<void> {
  const jobs = deps.photoJobs ?? graphilePhotoJobs;
  for (const [position, photo] of photos.entries()) {
    const key = storageKeys.upload(accountId, randomUUID());
    await deps.storage.put(key, photo.jpeg, { contentType: 'image/jpeg' });
    const row = await trx
      .insertInto('photo')
      .values({
        account_id: accountId,
        item_id: itemId,
        position,
        role: position === 0 ? 'front' : 'detail',
        storage_key: key,
        sha256: photo.sha256,
        width: photo.width,
        height: photo.height,
        phash: photo.phash,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await jobs.enqueue(trx, { accountId, photoId: row.id });
  }
}

/**
 * A listing Listora already has, as the import read it for sale on its marketplace: the read
 * through the seller's session is its read-back, so a price the seller changed there is the
 * listing's price now (`last_verified_at`, `remote_snapshot`). Only an active listing with no
 * operation under way and no newer read: an operation's own read-back records what it changed,
 * and a listing
 * Listora has as ended or sold is left to the operations and sale checks that know why.
 *
 * **Its words follow the shop too** (docs/features/imports.md, "A listing she changed on the
 * shop"). When the seller changed the listing's title, its text, or the code line at the end
 * of its text in the shop's own app, what Listora stores for the listing is what the shop
 * shows now (`changedOnTheShop`), so a code line she corrected or took out no longer holds
 * the old code. Only the listing's own row changes: nothing of its item, its owner, or its
 * code.
 */
async function refreshHeldListing(
  trx: DbTransaction,
  entry: EntryRow,
  listing: ListedListing,
  listingId: string,
): Promise<void> {
  const row = await trx
    .selectFrom('marketplace_listing')
    .select([
      'status',
      'pending_external_listing_id',
      'last_verified_at',
      'title',
      'description',
      'external_sku',
      'remote_snapshot',
      'desired_version',
      'applied_version',
    ])
    .where('account_id', '=', entry.account_id)
    .where('id', '=', listingId)
    .forUpdate()
    .executeTakeFirst();
  if (row?.status !== 'active' || row.pending_external_listing_id !== null) return;
  // Verified since this page was read (an operation's read-back): that read is newer.
  if (row.last_verified_at !== null && row.last_verified_at > entry.created_at) return;
  const busy = await trx
    .selectFrom('marketplace_operation')
    .select('id')
    .where('account_id', '=', entry.account_id)
    .where('listing_id', '=', listingId)
    .where('status', 'in', [...UNFINISHED_STATUSES])
    .executeTakeFirst();
  if (busy !== undefined) return;
  // A change she made in Listora that has not reached the shop yet is hers to send: the shop's
  // words do not replace it.
  const words =
    row.desired_version === row.applied_version
      ? changedOnTheShop(
          row,
          lastShownText(entry.marketplace, row.remote_snapshot),
          shownWords(entry.marketplace, listing),
          REFERENCE_IN_TEXT.has(entry.marketplace),
        )
      : {};
  await trx
    .updateTable('marketplace_listing')
    .set({
      ...words,
      price_cents: listing.priceCents,
      external_url: listing.externalUrl,
      last_verified_at: entry.created_at,
      remote_snapshot: jsonb(remoteSnapshot(listing)),
      remote_revision: sql<number | null>`greatest(remote_revision, ${listing.revision}::bigint)`,
    })
    .where('account_id', '=', entry.account_id)
    .where('id', '=', listingId)
    .execute();
  // The shop no longer shows the code a task asked her to correct there: the task is done.
  if ('external_sku' in words) {
    await closeCodeLineTasks(trx, entry.account_id, listingId, words.external_sku ?? null);
  }
  if (Object.keys(words).length > 0) {
    await audit(
      trx,
      entry,
      (await listingItem(trx, entry, listingId)).item_id,
      'listing.changed_on_shop',
      {
        changed: Object.keys(words).map((column) =>
          column === 'external_sku' ? 'codeLine' : column,
        ),
      },
    );
  }
}

/**
 * The words the read shows of a listing, as they would be stored. A read that shows no title,
 * or no text (a list of listings that leaves the text out), says nothing of that word, and it
 * is left out: only a word the read shows can have changed.
 */
function shownWords(
  marketplace: EntryRow['marketplace'],
  listing: ListedListing,
): Partial<Pick<ImportedListingColumns, 'title' | 'description' | 'sku'>> {
  const columns = importedListingColumns(marketplace, listing);
  return {
    ...(listing.title === null ? {} : { title: columns.title }),
    ...(listing.description === null ? {} : { description: columns.description, sku: columns.sku }),
  };
}

/** The words of a listing as Listora stores them. */
interface StoredWords {
  title: string | null;
  description: string | null;
  external_sku: string | null;
}

/**
 * The stored words of a held listing that the seller changed on the shop, with what the shop
 * shows now. Each of the title, the text, and the code line is taken only when what Listora
 * stores is what the shop showed at the last read (`was`) and the shop shows something else
 * now (`now`): then the stored word is the shop's own, and it follows the shop. A word Listora
 * stores differently from what the shop showed is Listora's own (the words it posts a listing
 * with, a code it keeps in the shop's SKU field and not in the text) and stays as it is. A
 * listing never read before (`was` is `null`) has nothing to compare, and its title and text
 * stay as they are; so does a word the read does not show (left out of `now`).
 *
 * The code line has two more cases, since it is the line the scripts find a listing by and
 * the one that holds a code in use. A line the text shows now is the listing's line, whatever
 * Listora stored. And where the reference lives in the text (`referenceInText`), a text
 * without a line has none: she took it out. Pure.
 */
export function changedOnTheShop(
  stored: StoredWords,
  was: Pick<ImportedListingColumns, 'title' | 'description' | 'sku'> | null,
  now: Partial<Pick<ImportedListingColumns, 'title' | 'description' | 'sku'>>,
  referenceInText = false,
): Partial<StoredWords> {
  const blank = (text: string | null): string | null => (text === '' ? null : text);
  const follows = (
    kept: string | null,
    before: string | null | undefined,
    shown: string | null | undefined,
  ): shown is string | null =>
    shown !== undefined &&
    before !== undefined &&
    blank(kept) === blank(before) &&
    blank(shown) !== blank(before);
  const line = now.sku === undefined ? undefined : blank(now.sku);
  const lineChanged =
    line !== undefined &&
    line !== blank(stored.external_sku) &&
    (line !== null || referenceInText || follows(stored.external_sku, was?.sku, line));
  return {
    ...(follows(stored.title, was?.title, now.title) ? { title: blank(now.title) } : {}),
    ...(follows(stored.description, was?.description, now.description)
      ? { description: blank(now.description) }
      : {}),
    ...(lineChanged ? { external_sku: line } : {}),
  };
}

function listingItem(trx: DbTransaction, entry: EntryRow, listingId: string) {
  return trx
    .selectFrom('marketplace_listing')
    .select('item_id')
    .where('account_id', '=', entry.account_id)
    .where('id', '=', listingId)
    .executeTakeFirstOrThrow();
}

/** A listing Listora holds without its id on the shop, and the item it is of. */
export interface HeldWithoutShopId {
  id: string;
  item_id: string;
  /**
   * How the read listing names it: by the listing's own code line, by its item's code, by
   * having the very words Listora holds for it (`words`), or by having nearly those words
   * (`near`), which is never enough to settle it without the seller.
   */
  by: 'code_line' | 'item_code' | 'words' | 'near';
}

/**
 * The listings Listora holds on the import's marketplace without their id there, which a read
 * listing with this code line or this client code may be (docs/features/imports.md, "A listing
 * Listora holds without its id"). Such a row says its item is for sale on the shop, but names
 * no listing there: she posted it by hand and confirmed it, so Listora never had its id. It is
 * one of these when its own stored code is the code the read listing shows, however the shop
 * writes it (a `SKU:` line, a code on a line of its own, a code set apart in the title); or,
 * when no held listing stores that code, when its item has the code the read listing shows.
 *
 * Only a row that could be that listing: `active` or `unknown`, of an item she still has for
 * sale (one that sold is hers to answer about, as ever), of no shop (a copied row) or of the
 * import's own, never one from a shop that was
 * unlinked, with no id waiting for a read-back and no change under way. `itemId` narrows it to
 * one item's (the seller's answer).
 */
export async function heldWithoutShopId(
  trx: DbTransaction,
  entry: Pick<EntryRow, 'account_id' | 'marketplace' | 'import_id'>,
  named: { line: string | null; code: string | null; text?: string | null; itemId?: string },
): Promise<HeldWithoutShopId[]> {
  const { connection_id: connectionId } = await importConnection(trx, entry);
  const rows = await trx
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .select([
      'listing.id',
      'listing.item_id',
      'listing.external_sku',
      'listing.description',
      'item.client_code',
    ])
    .where('listing.account_id', '=', entry.account_id)
    .where('listing.marketplace', '=', entry.marketplace)
    .where('listing.status', 'in', ['active', 'unknown'])
    .where('listing.external_listing_id', 'is', null)
    .where('listing.pending_external_listing_id', 'is', null)
    .where('listing.shop_unlinked_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('listing.connection_id', 'is', null),
        eb('listing.connection_id', '=', connectionId),
      ]),
    )
    .where('item.status', 'in', [...FOR_SALE])
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_operation as operation')
            .select('operation.id')
            .whereRef('operation.account_id', '=', 'listing.account_id')
            .whereRef('operation.listing_id', '=', 'listing.id')
            .where('operation.status', 'in', [...UNFINISHED_STATUSES]),
        ),
      ),
    )
    .$if(named.itemId !== undefined, (query) =>
      query.where('listing.item_id', '=', named.itemId ?? ''),
    )
    .orderBy('listing.id')
    .forUpdate('listing')
    .execute();
  if (named.itemId !== undefined) {
    return rows.map((row) => ({ id: row.id, item_id: row.item_id, by: 'item_code' }));
  }
  // The code the shop shows, however it writes it: as the `SKU:` line that ends its text, or as
  // a code on a line of its own or set apart in its title (listing-client-code.ts in @listora/db).
  const shown = new Set([named.line, named.code].filter((code) => code !== null));
  // A held listing that stores that very code is the listing: it went up under it. Only when
  // none does is it the held listing of the item that has the code now.
  const byLine = rows.filter((row) => row.external_sku !== null && shown.has(row.external_sku));
  // Several held listings can store one code: one went up under it, and its item was given
  // another code since, while another item took that code and went up under it too. The code
  // alone does not say which of them a shop listing is. The text does, when the shop's text is
  // the text exactly one of them holds (she posted it by hand from Listora's own words);
  // otherwise they are all named, and the seller says which it is.
  const sameText =
    byLine.length > 1 ? byLine.filter((row) => sameWords(row.description, named.text)) : [];
  const stored = sameText.length === 1 ? sameText : byLine;
  if (stored.length > 0) {
    return stored.map((row) => ({ id: row.id, item_id: row.item_id, by: 'code_line' }));
  }
  const byItem = rows.filter((row) => named.code !== null && row.client_code === named.code);
  if (byItem.length > 0) {
    return byItem.map((row) => ({ id: row.id, item_id: row.item_id, by: 'item_code' }));
  }
  // The shop's text shows no code that names one. A listing she posted by hand from Listora's
  // own words has those words: the held listing with the very same words is it. One whose
  // words are only nearly the same may be it, and is hers to say.
  const sameAs = rows.filter((row) => sameWords(row.description, named.text));
  if (sameAs.length > 0) {
    return sameAs.map((row) => ({ id: row.id, item_id: row.item_id, by: 'words' }));
  }
  return rows
    .filter((row) => nearlySameWords(row.description, named.text))
    .slice(0, MAX_CANDIDATES)
    .map((row) => ({ id: row.id, item_id: row.item_id, by: 'near' }));
}

/**
 * The read listing is the listing Listora holds without its id (`heldWithoutShopId`): the row
 * takes the shop's id and the import's connection, and is read as any listing Listora holds
 * (`refreshHeldListing`: its price, its address, and the code line its text shows now). Its
 * item is not touched: no title, text, owner, or code of it changes, and no second listing or
 * item is made. The item's history says how the listing was recognised.
 */
export async function recogniseHeldListing(
  trx: DbTransaction,
  entry: EntryRow,
  listing: ListedListing,
  held: HeldWithoutShopId,
  by: { actor: 'marketplace' } | { actor: 'user'; userId: string },
): Promise<void> {
  const { connection_id: connectionId } = await importConnection(trx, entry);
  await trx
    .updateTable('marketplace_listing')
    .set({
      external_listing_id: listing.externalListingId,
      connection_id: connectionId,
      status: 'active',
    })
    .where('account_id', '=', entry.account_id)
    .where('id', '=', held.id)
    .execute();
  await refreshHeldListing(trx, entry, listing, held.id);
  await syncItemListedStatus(trx, entry.account_id, held.item_id);
  await trx
    .insertInto('audit_log')
    .values({
      account_id: entry.account_id,
      item_id: held.item_id,
      actor_kind: by.actor,
      ...(by.actor === 'user' ? { actor_user_id: by.userId } : {}),
      action: 'listing.recognised',
      changes: jsonb({
        ...listingAudit(entry),
        by: by.actor === 'user' ? 'seller' : held.by,
      }),
    })
    .execute();
}

/** Puts a listing from an unlinked shop back on the import's connection. */
async function rejoin(trx: DbTransaction, entry: EntryRow, listingId: string): Promise<void> {
  const { connection_id: connectionId } = await importConnection(trx, entry);
  await trx
    .updateTable('marketplace_listing')
    .set({ connection_id: connectionId, shop_unlinked_at: null })
    .where('account_id', '=', entry.account_id)
    .where('id', '=', listingId)
    .execute();
}

/**
 * Locks the import's connection (`lockConnections`) before its entries, which the import's
 * listings then reference it after.
 */
export async function lockImportConnection(
  trx: DbTransaction,
  accountId: string,
  importId: string,
): Promise<void> {
  const row = await trx
    .selectFrom('listing_import')
    .select('connection_id')
    .where('account_id', '=', accountId)
    .where('id', '=', importId)
    .executeTakeFirst();
  if (row !== undefined) await lockConnections(trx, accountId, [row.connection_id]);
}

function importConnection(trx: DbTransaction, entry: Pick<EntryRow, 'account_id' | 'import_id'>) {
  return trx
    .selectFrom('listing_import')
    .select('connection_id')
    .where('account_id', '=', entry.account_id)
    .where('id', '=', entry.import_id)
    .executeTakeFirstOrThrow();
}

/**
 * The listing on its marketplace, as the import read it: active, confirmed by that read. `null`
 * when the item already has a live listing there (one per item and marketplace).
 */
export async function insertListing(
  trx: DbTransaction,
  entry: EntryRow,
  listing: ListedListing,
  itemId: string,
  /**
   * How the listing joins an item that existed before it; `null` for the listing a new item
   * is made from (docs/features/shop-removal.md).
   */
  joinedBy: ListingImportMatch | null,
): Promise<string | null> {
  const live = await trx
    .selectFrom('marketplace_listing')
    .select('id')
    .where('account_id', '=', entry.account_id)
    .where('item_id', '=', itemId)
    .where('marketplace', '=', entry.marketplace)
    .where('status', 'not in', ['ended', 'sold'])
    .executeTakeFirst();
  if (live !== undefined) return null;
  const connection = await importConnection(trx, entry);
  const columns = importedListingColumns(entry.marketplace, listing);
  const inserted = await trx
    .insertInto('marketplace_listing')
    .values({
      account_id: entry.account_id,
      item_id: itemId,
      marketplace: entry.marketplace,
      connection_id: connection.connection_id,
      status: 'active',
      external_listing_id: listing.externalListingId,
      external_sku: columns.sku,
      external_url: listing.externalUrl,
      title: columns.title,
      description: columns.description,
      price_cents: columns.priceCents,
      category_ref: columns.categoryRef,
      condition: columns.condition,
      listed_at: entry.created_at,
      last_verified_at: entry.created_at,
      remote_snapshot: jsonb(remoteSnapshot(listing)),
      remote_revision: listing.revision,
      joined_by: joinedBy,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return inserted.id;
}

/**
 * Where an item stands for a listing an import read on a marketplace, which decides what a
 * match with it does.
 */
export type CandidateStanding =
  /** For sale, with no live listing there: the listing can join it. */
  | 'free'
  /**
   * For sale, with a live listing there that the import's read did not show: on the pages read
   * so far, or at all. Still up or gone, nobody knows until that listing's own page is read
   * (the listing check, reconcile.ts): an absence alone decides nothing.
   */
  | 'unseen'
  /** For sale, with a live listing there that is still up: an item has one per marketplace. */
  | 'listed_there'
  /** Sold or shipped. */
  | 'sold';

/** An item a listing may be, and where it stands on the listing's marketplace. */
export interface ImportCandidate extends MatchCandidate {
  standing: CandidateStanding;
  /** Its live listing on the marketplace, when it has one. */
  liveListingId: string | null;
}

/** The import's read, as far as it has come. */
interface ImportRead {
  importId: string;
  connectionId: string;
  status: 'reading' | 'importing' | 'finished';
  /** Whether the read reached the end of the seller's list (reconcile.ts: no early stop). */
  whole: boolean;
  startedAt: Date;
}

async function importRead(trx: DbTransaction, entry: EntryRow): Promise<ImportRead> {
  const row = await trx
    .selectFrom('listing_import')
    .select(['id', 'connection_id', 'status', 'error_code', 'created_at'])
    .where('account_id', '=', entry.account_id)
    .where('id', '=', entry.import_id)
    .executeTakeFirstOrThrow();
  return {
    importId: row.id,
    connectionId: row.connection_id,
    status: row.status,
    whole: row.status !== 'reading' && row.error_code === null,
    startedAt: row.created_at,
  };
}

/** The statuses of an item the seller still has for sale. */
const FOR_SALE = ['draft', 'ready', 'listed'] as const;

/**
 * The items a listing the import read may be: every item of the account that is not archived,
 * each with its SKU, client code, the codes its own listings carry in their stored text (the
 * same reader, listing-client-code.ts in @listora/db), its title, brand, its listings' SKU lines, its photos' hashes,
 * and where it stands on the import's marketplace (`CandidateStanding`).
 */
export async function matchCandidates(
  trx: DbTransaction,
  entry: Pick<EntryRow, 'account_id' | 'marketplace' | 'import_id'>,
  read: ImportRead,
): Promise<ImportCandidate[]> {
  const rows = await trx
    .selectFrom('inventory_item as item')
    .select((eb) => [
      'item.id',
      'item.sku',
      'item.client_code',
      'item.title',
      'item.brand',
      'item.status',
      eb
        .selectFrom('marketplace_listing as listing')
        .select(sql<string[]>`coalesce(array_agg(listing.external_sku), '{}')`.as('skus'))
        .whereRef('listing.account_id', '=', 'item.account_id')
        .whereRef('listing.item_id', '=', 'item.id')
        .where('listing.external_sku', 'is not', null)
        .as('listingSkus'),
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
    .where('item.account_id', '=', entry.account_id)
    .where('item.status', '<>', 'archived')
    .execute();
  // Each item's live listing on the marketplace (one at most, `marketplace_listing_one_live_idx`).
  const live = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'item_id', 'external_listing_id', 'connection_id', 'created_at'])
    .where('account_id', '=', entry.account_id)
    .where('marketplace', '=', entry.marketplace)
    .where('status', 'not in', ['ended', 'sold'])
    .execute();
  const liveOf = new Map(live.map((listing) => [listing.item_id, listing]));
  // After a whole read: the listings it did not show, which the listing check reads next.
  const absent =
    live.length > 0 && read.whole
      ? await listingsTheReadDidNotShow(trx, {
          accountId: entry.account_id,
          importId: read.importId,
          connectionId: read.connectionId,
        })
      : new Set<string>();
  const shown = read.whole ? new Set<string>() : await shownListings(trx, entry, live);
  return rows.map((row) => {
    const listing = liveOf.get(row.id);
    const forSale = (FOR_SALE as readonly string[]).includes(row.status);
    const standing: CandidateStanding = !forSale
      ? 'sold'
      : listing === undefined
        ? 'free'
        : absent.has(listing.id) ||
            (!read.whole &&
              listing.connection_id === read.connectionId &&
              listing.external_listing_id !== null &&
              listing.created_at < read.startedAt &&
              !shown.has(listing.external_listing_id))
          ? 'unseen'
          : 'listed_there';
    return {
      itemId: row.id,
      sku: row.sku,
      clientCode: row.client_code,
      listingCodes: codesOf(row.listingTexts ?? []),
      title: row.title,
      brand: row.brand,
      listingSkus: row.listingSkus ?? [],
      photoHashes: row.photoHashes ?? [],
      standing,
      liveListingId: listing?.id ?? null,
    };
  });
}

/**
 * The items the seller still has for sale that `code` names: the one it is set on, else every
 * one whose own listings carry it and no other (match.ts, `codeHolders`). For a sold listing a
 * sale check found, which is never matched by its looks (sold.ts).
 */
export async function forSaleCodeHolders(
  trx: DbTransaction,
  accountId: string,
  code: string,
): Promise<string[]> {
  return (await codeHoldersOf(trx, accountId, code)).map((holder) => holder.itemId);
}

/**
 * Among the account's items in `statuses`, the ones `code` names, with each one's status: the
 * one it is set on, else every one whose own listings carry it and no other.
 */
export async function codeHoldersOf(
  trx: DbTransaction,
  accountId: string,
  code: string,
  statuses: readonly ItemStatus[] = FOR_SALE,
): Promise<{ itemId: string; status: ItemStatus }[]> {
  const rows = await trx
    .selectFrom('inventory_item as item')
    .select((eb) => [
      'item.id',
      'item.sku',
      'item.status',
      'item.client_code',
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
    ])
    .where('item.account_id', '=', accountId)
    .where('item.status', 'in', [...statuses])
    .execute();
  const status = new Map(rows.map((row) => [row.id, row.status]));
  return codeHolders(
    code,
    rows.map((row) => ({
      itemId: row.id,
      sku: row.sku,
      clientCode: row.client_code,
      listingCodes: codesOf(row.listingTexts ?? []),
      title: null,
      brand: null,
      listingSkus: [],
      photoHashes: [],
    })),
  ).flatMap((holder) => {
    const stands = status.get(holder.itemId);
    return stands === undefined ? [] : [{ itemId: holder.itemId, status: stands }];
  });
}

/** The client codes an item's own listings carry, each once. */
export function codesOf(texts: readonly ListingText[]): string[] {
  const codes = texts.flatMap((text) => {
    const code = listingClientCode(text);
    return code === null ? [] : [code.code];
  });
  return [...new Set(codes)];
}

/** Which of these listings the import's pages have shown so far, by their marketplace id. */
async function shownListings(
  trx: DbTransaction,
  entry: Pick<EntryRow, 'account_id' | 'import_id'>,
  live: readonly { external_listing_id: string | null }[],
): Promise<Set<string>> {
  const ids = live.flatMap((listing) =>
    listing.external_listing_id === null ? [] : [listing.external_listing_id],
  );
  if (ids.length === 0) return new Set();
  const rows = await trx
    .selectFrom('listing_import_entry')
    .select('external_listing_id')
    .where('account_id', '=', entry.account_id)
    .where('import_id', '=', entry.import_id)
    .where('external_listing_id', 'in', ids)
    .execute();
  return new Set(rows.map((row) => row.external_listing_id));
}

/**
 * Whether the item's live listing on the import's marketplace may have left the shop: the
 * import read the seller's whole list and did not show it, and its own page has not been read
 * since. For the words of the seller's answer that a listing is that item (resolve.ts).
 */
export async function listingNotShown(
  trx: DbTransaction,
  entry: Pick<EntryRow, 'account_id' | 'import_id'>,
  listingId: string,
): Promise<boolean> {
  const read = await trx
    .selectFrom('listing_import')
    .select(['connection_id'])
    .where('account_id', '=', entry.account_id)
    .where('id', '=', entry.import_id)
    .executeTakeFirst();
  if (read === undefined) return false;
  const absent = await listingsTheReadDidNotShow(trx, {
    accountId: entry.account_id,
    importId: entry.import_id,
    connectionId: read.connection_id,
  });
  return absent.has(listingId);
}

/**
 * Whether an item the match is not offered has this client code set: an archived one. (An item
 * for sale, sold, or shipped that the code names is one of the candidates.)
 */
async function codeHeldElsewhere(
  trx: DbTransaction,
  accountId: string,
  code: string,
): Promise<boolean> {
  const holder = await trx
    .selectFrom('inventory_item')
    .select('id')
    .where('account_id', '=', accountId)
    .where('client_code', '=', code)
    .where('status', '=', 'archived')
    .executeTakeFirst();
  return holder !== undefined;
}

/**
 * The listing's photos, in order (the first `limit`); one that can't be fetched or read is left
 * out.
 */
export async function fetchPhotos(
  deps: Pick<ImportApplyDependencies, 'photos'>,
  listing: ListedListing,
  log: Logger,
  limit = listing.details.photoUrls.length,
): Promise<ImportedPhoto[]> {
  return fetchPhotoUrls(deps, listing.details.photoUrls.slice(0, limit), log);
}

/** Fetches photos from a marketplace's image URLs, in order, leaving out one that fails. */
export async function fetchPhotoUrls(
  deps: Pick<ImportApplyDependencies, 'photos'>,
  urls: readonly string[],
  log: Logger,
): Promise<ImportedPhoto[]> {
  const signal = AbortSignal.timeout(PHOTOS_TIMEOUT_MS);
  const photos: ImportedPhoto[] = [];
  for (const url of urls) {
    try {
      photos.push(await importedPhoto(await deps.photos.fetch(url, signal)));
    } catch (error) {
      log.warn(
        {
          event: 'listing_import_photo_failed',
          host: hostOf(url),
          err: error instanceof Error ? error.message : String(error),
        },
        'import photo not fetched',
      );
    }
  }
  return photos;
}

/** Serializes the account's import decisions, across imports and workers. */
export async function lockAccount(trx: DbTransaction, accountId: string): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`listing_import:${accountId}`}, 0))`.execute(
    trx,
  );
}

/** Settles the entry and counts it on its import. */
export async function settle(
  trx: DbTransaction,
  entry: Pick<EntryRow, 'account_id' | 'id' | 'import_id'>,
  outcome: Exclude<ListingImportOutcome, 'pending'>,
  details: {
    itemId?: string;
    listingId?: string;
    match?: 'sku' | 'code' | 'title_photos' | 'seller';
    candidates?: { itemId: string; reason: string }[];
    error?: string;
    /** The second copy a question is about (doubles.ts). */
    doubleItemId?: string;
    /** The answer a question looks at once more (same-item.ts). */
    sameItemAnswerId?: string;
  } = {},
): Promise<void> {
  await trx
    .updateTable('listing_import_entry')
    .set({
      outcome,
      settled_at: sql<Date>`now()`,
      item_id: details.itemId ?? null,
      listing_id: details.listingId ?? null,
      match: details.match ?? null,
      candidates: jsonb((details.candidates ?? []) as unknown as JsonArray),
      error_message: details.error?.slice(0, 500) ?? null,
      double_item_id: details.doubleItemId ?? null,
      same_item_answer_id: details.sameItemAnswerId ?? null,
    })
    .where('account_id', '=', entry.account_id)
    .where('id', '=', entry.id)
    .execute();
  await recount(trx, entry);
}

/** The import's counts, from its entries. */
export async function recount(
  trx: DbTransaction,
  entry: Pick<EntryRow, 'account_id' | 'import_id'>,
): Promise<void> {
  await sql`
    update listing_import set
      imported = counts.imported,
      merged = counts.merged,
      already_listed = counts.already_listed,
      needs_you = counts.needs_you,
      failed = counts.failed
    from (
      select
        count(*) filter (where outcome = 'imported')::int as imported,
        count(*) filter (where outcome = 'merged')::int as merged,
        count(*) filter (where outcome = 'already_listed')::int as already_listed,
        count(*) filter (where outcome = 'needs_you')::int as needs_you,
        count(*) filter (where outcome = 'failed')::int as failed
      from listing_import_entry
      where account_id = ${entry.account_id} and import_id = ${entry.import_id}
    ) as counts
    where listing_import.account_id = ${entry.account_id} and listing_import.id = ${entry.import_id}
  `.execute(trx);
}

/** An import whose reading is over and whose entries are all settled is finished. */
async function finishIfSettled(db: Db, payload: ImportApplyPayload): Promise<void> {
  await db
    .updateTable('listing_import')
    .set({ status: 'finished', finished_at: sql<Date>`now()` })
    .where('account_id', '=', payload.accountId)
    .where('id', '=', payload.importId)
    .where('status', '=', 'importing')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('listing_import_entry')
            .select('id')
            .where('account_id', '=', payload.accountId)
            .where('import_id', '=', payload.importId)
            .where('outcome', '=', 'pending'),
        ),
      ),
    )
    .execute();
}

async function audit(
  trx: DbTransaction,
  entry: EntryRow,
  itemId: string,
  action: 'item.imported' | 'listing.imported' | 'listing.changed_on_shop',
  changes: JsonObject,
): Promise<void> {
  await trx
    .insertInto('audit_log')
    .values({
      account_id: entry.account_id,
      item_id: itemId,
      actor_kind: 'marketplace',
      action,
      changes: jsonb({ ...listingAudit(entry), ...changes }),
    })
    .execute();
}

/** The listing an item's history line is about. */
function listingAudit(
  entry: Pick<EntryRow, 'marketplace' | 'external_listing_id' | 'import_id'>,
): JsonObject {
  return {
    marketplace: entry.marketplace,
    externalListingId: entry.external_listing_id,
    importId: entry.import_id,
  };
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}
