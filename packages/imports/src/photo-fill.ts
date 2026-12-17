/**
 * The photos a marketplace's list of listings did not show (docs/features/imports.md, "Photos
 * the list does not show"): the worker's `listing_photo_fill` job. A listing's own page was
 * read on the seller's device (@listora/automation, imports/photo-reads.ts) and showed more
 * photos than the one the item an import made from it has. The job fetches them from the
 * marketplace's image CDN like an import's and adds the ones the item lacks, after the photo
 * it has, in the listing's order, each processed like any photo.
 *
 * It only ever adds, and only to an item that is still as the import left it:
 *
 * - the item was made by an import from this very listing (`item.imported` in its history,
 *   with the listing's marketplace and id). An item the seller had before the listing joined it
 *   keeps its own photos;
 * - the item has exactly one photo, and that photo is the listing's cover (the same file, or
 *   the same picture by its perceptual hash). An item whose photos the seller changed, added
 *   to, or took one from since is left as it is;
 * - no photo is replaced, moved, or removed: the item's one photo stays first, and the
 *   listing's others follow it.
 *
 * A sold listing's item keeps as many as a sold item is made with (`SOLD_ITEM_PHOTOS`), a
 * listing for sale's as many as an import takes (`MAX_IMPORTED_PHOTOS`). The job is safe to run
 * twice: the second finds an item with more than one photo and adds nothing.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';

import {
  LIST_SHOWS_COVER_ONLY,
  listingPhotoFillUrls,
  MAX_IMPORTED_PHOTOS,
  type ListingPhotoFillJobPayload,
} from '@listora/automation';
import { inTransaction, type DbTransaction } from '@listora/db';
import { graphilePhotoJobs, storageKeys } from '@listora/photos';

import { lockAccount, type ImportApplyDependencies } from './apply.ts';
import { importedPhoto, type ImportedPhoto } from './photos.ts';
import { SOLD_ITEM_PHOTOS } from './sold.ts';

export type ListingPhotoFillDependencies = Pick<
  ImportApplyDependencies,
  'db' | 'storage' | 'photos' | 'photoJobs' | 'logger'
>;

/** What the job did with the listing's item: how many photos it added, or why none. */
export type ListingPhotoFill =
  | { added: number }
  | {
      added: 0;
      /**
       * `gone`: the listing or its item is no longer there. `not_imported`: the item was not
       * made from this listing. `changed`: the item no longer has exactly the one photo the
       * import gave it. `not_fetched`: the marketplace's image host did not give the cover.
       */
      skipped: 'gone' | 'not_imported' | 'changed' | 'not_fetched';
    };

/** Adds the photos the listing's page showed to the item an import made from it. */
export async function fillListingPhotos(
  deps: ListingPhotoFillDependencies,
  payload: ListingPhotoFillJobPayload,
): Promise<ListingPhotoFill> {
  const log = deps.logger.child({ task: 'listing_photo_fill', listingId: payload.listingId });
  const target = await inTransaction(deps.db, (trx) => fillTarget(trx, payload));
  if ('skipped' in target) return done(log, target);
  // Fetched outside any transaction, then added while the item is still as it was (its row
  // locked first, so two jobs never both add them).
  const urls = listingPhotoFillUrls(payload).slice(0, target.limit);
  const fetched = await fetchInOrder(deps, urls, log);
  const [first] = fetched;
  if (first === undefined || first === null) {
    // The cover tells whether the item's one photo is the import's: without it nothing is
    // added, and the listing's page is read again later for another try.
    await deps.db
      .updateTable('marketplace_listing')
      .set({ photos_read_at: null, photos_tried_at: sql<Date>`now()` })
      .where('account_id', '=', payload.accountId)
      .where('id', '=', payload.listingId)
      .execute();
    return done(log, { added: 0, skipped: 'not_fetched' });
  }
  const photos = fetched.flatMap((photo) => (photo === null ? [] : [photo]));
  const result = await inTransaction(deps.db, async (trx): Promise<ListingPhotoFill> => {
    await lockAccount(trx, payload.accountId);
    const again = await fillTarget(trx, payload, 'lock');
    if ('skipped' in again) return again;
    if (again.photo.sha256 !== first.sha256 && again.photo.phash !== first.phash) {
      return { added: 0, skipped: 'changed' };
    }
    // The cover is the photo the item has; the others follow it, each once.
    const others = distinct(photos).filter(
      (photo) => photo.sha256 !== first.sha256 && photo.sha256 !== again.photo.sha256,
    );
    const added = await appendPhotos(
      deps,
      trx,
      payload.accountId,
      again.itemId,
      again.photo.position,
      others.slice(0, Math.max(0, again.limit - 1)),
    );
    return { added };
  });
  return done(log, result);
}

function done(
  log: ListingPhotoFillDependencies['logger'],
  result: ListingPhotoFill,
): ListingPhotoFill {
  log.info(
    { event: 'listing_photo_fill', ...result },
    "a listing's photos added to the item an import made from it",
  );
  return result;
}

/** The item to add to, as it is now: its one photo, and how many it may have. */
interface FillTarget {
  itemId: string;
  photo: { sha256: string | null; phash: string | null; position: number };
  limit: number;
}

/**
 * The listing's item when it is still one to add photos to; else why not. `lock` takes the
 * item's row first, so its photos stay as read until the transaction ends.
 */
async function fillTarget(
  trx: DbTransaction,
  payload: ListingPhotoFillJobPayload,
  lock?: 'lock',
): Promise<FillTarget | { added: 0; skipped: 'gone' | 'not_imported' | 'changed' }> {
  const listing = await trx
    .selectFrom('marketplace_listing')
    .select(['item_id', 'marketplace', 'external_listing_id', 'status'])
    .where('account_id', '=', payload.accountId)
    .where('id', '=', payload.listingId)
    .executeTakeFirst();
  if (listing === undefined || !LIST_SHOWS_COVER_ONLY.includes(listing.marketplace)) {
    return { added: 0, skipped: 'gone' };
  }
  const item = await trx
    .selectFrom('inventory_item')
    .select(['id', 'status'])
    .where('account_id', '=', payload.accountId)
    .where('id', '=', listing.item_id)
    .$if(lock === 'lock', (query) => query.forUpdate())
    .executeTakeFirst();
  if (item === undefined || item.status === 'archived') return { added: 0, skipped: 'gone' };
  const made = await trx
    .selectFrom('audit_log')
    .select('changes')
    .where('account_id', '=', payload.accountId)
    .where('item_id', '=', item.id)
    .where('action', '=', 'item.imported')
    .execute();
  const fromThisListing = made.some((line) => {
    const changes = line.changes as Record<string, unknown> | null;
    return (
      changes?.['marketplace'] === listing.marketplace &&
      changes['externalListingId'] === listing.external_listing_id
    );
  });
  if (!fromThisListing) return { added: 0, skipped: 'not_imported' };
  const photos = await trx
    .selectFrom('photo')
    .select(['sha256', 'phash', 'position'])
    .where('account_id', '=', payload.accountId)
    .where('item_id', '=', item.id)
    .orderBy('position')
    .execute();
  const [only] = photos;
  if (only === undefined || photos.length !== 1) return { added: 0, skipped: 'changed' };
  return {
    itemId: item.id,
    photo: only,
    limit: listing.status === 'sold' ? SOLD_ITEM_PHOTOS : MAX_IMPORTED_PHOTOS,
  };
}

/** How long all of one listing's photos may take to fetch. */
const PHOTOS_TIMEOUT_MS = 90_000;

/** Each URL's photo, in order; `null` for one that can't be fetched or read. */
async function fetchInOrder(
  deps: Pick<ListingPhotoFillDependencies, 'photos'>,
  urls: readonly string[],
  log: ListingPhotoFillDependencies['logger'],
): Promise<(ImportedPhoto | null)[]> {
  const signal = AbortSignal.timeout(PHOTOS_TIMEOUT_MS);
  const photos: (ImportedPhoto | null)[] = [];
  for (const url of urls) {
    try {
      photos.push(await importedPhoto(await deps.photos.fetch(url, signal)));
    } catch (error) {
      log.warn(
        {
          event: 'listing_photo_fill_photo_failed',
          err: error instanceof Error ? error.message : String(error),
        },
        'listing photo not fetched',
      );
      photos.push(null);
    }
  }
  return photos;
}

/** Each picture once, in order: a listing that shows one photo twice adds it once. */
function distinct(photos: readonly ImportedPhoto[]): ImportedPhoto[] {
  const seen = new Set<string>();
  return photos.filter((photo) => {
    if (seen.has(photo.sha256)) return false;
    seen.add(photo.sha256);
    return true;
  });
}

/**
 * The photos after the item's own, in order: each stored as an upload and processed by the
 * photo pipeline like any other (`insertItemPhotos` does the same for a new item, from 0).
 */
async function appendPhotos(
  deps: Pick<ListingPhotoFillDependencies, 'storage' | 'photoJobs'>,
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  after: number,
  photos: readonly ImportedPhoto[],
): Promise<number> {
  const jobs = deps.photoJobs ?? graphilePhotoJobs;
  for (const [index, photo] of photos.entries()) {
    const key = storageKeys.upload(accountId, randomUUID());
    await deps.storage.put(key, photo.jpeg, { contentType: 'image/jpeg' });
    const row = await trx
      .insertInto('photo')
      .values({
        account_id: accountId,
        item_id: itemId,
        position: after + 1 + index,
        role: 'detail',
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
  return photos.length;
}
