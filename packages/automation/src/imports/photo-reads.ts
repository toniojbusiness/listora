/**
 * Photos the list does not show (docs/features/imports.md, "Photos the list does not show").
 * Poshmark's closet list shows only each listing's cover photo. An import now reads each new
 * listing's own page for the rest (poshmark/scripts.ts), but an item made from the list alone
 * has one photo where its listing has several: every item imported before that, every sold item
 * a sale check makes from the sold list, and one whose page could not be read at the time.
 *
 * Each such listing's own page is read once, where the connection runs, and the photos it shows
 * that the item lacks are added by the worker (`listing_photo_fill`, @listora/imports):
 *
 * - **Only an item an import made from that very listing, that still has only the photo the
 *   import gave it.** An item the seller had before the listing joined it, and one whose photos
 *   she changed, is never read for and never touched.
 * - **Once per listing.** A page that was read is never read for its photos again
 *   (`photos_read_at`), whether it showed more photos or not. One that could not be read is
 *   tried again a day later at the soonest (`photos_tried_at`), behind the ones never tried.
 * - **A few per visit, spread out** (`MAX_PHOTO_READS`, `PHOTO_READ_GAP_MS`), after the import
 *   of each sync, behind everything else that waits for the device. It is one of the seller's
 *   runs like an import's page (inside the run limits, behind the part kept for the delist after
 *   a sale), and it runs only where the hour and the day still have the room the open app's own
 *   reads may fill, with their sale checks' room left (`openAppReadsThatFit`): it never takes a
 *   sale check's place.
 * - **Reads only.** It is the `listings` script, which names the listings (`only`), so an app
 *   that knows its scripts by name runs it as a read, on a read-only connection too. Scripts
 *   older than the question answer a page of the list instead, which names no page read:
 *   nothing is marked, and the next import asks again.
 *
 * The reads wait for the phone as `listing_photos` work (phone/work.ts), which runs this
 * module's prepare, read, and record.
 */
import { sql } from 'kysely';

import { addJob, inTransaction, type DbExecutor, type Marketplace } from '@listora/db';
import type {
  AdapterLookup,
  ConnectionRef,
  ListingsPage,
  MarketplaceAdapter,
} from '@listora/marketplaces';
import type { Logger } from '@listora/shared';

import { AutomationReadError } from '../adapter/automation-adapter.ts';
import { openAppReadsThatFit, runUsage } from '../phone/open-app-reads.ts';
import type { RunLimits } from '../profiles.ts';
import { VINTED_LISTING_READS_PER_CALL } from '../vinted/site.ts';

/**
 * The marketplaces whose list of listings may show fewer photos than a listing has. Poshmark's
 * closet list shows the cover alone. On Vinted an import reads each new listing's own record,
 * which shows every photo, but a sold item is made from its order's record, and no real order
 * has been read yet to say whether that shows every photo (docs/features/vinted.md): one made
 * with a single photo has its listing's own record read once, like Poshmark's.
 */
export const LIST_SHOWS_COVER_ONLY: readonly Marketplace[] = ['poshmark', 'vinted'];

/** The worker's task: add the photos a listing's own page showed to its item. */
export const LISTING_PHOTO_FILL_TASK = 'listing_photo_fill';

export interface ListingPhotoFillJobPayload {
  accountId: string;
  /** The listing whose own page was read (`marketplace_listing.id`). */
  listingId: string;
  /** Its photos as its page shows them, cover first: a JSON array of their URLs. */
  photoUrls: string;
}

export function isListingPhotoFillJobPayload(value: unknown): value is ListingPhotoFillJobPayload {
  if (typeof value !== 'object' || value === null) return false;
  const { accountId, listingId, photoUrls } = value as Record<string, unknown>;
  return (
    typeof accountId === 'string' && typeof listingId === 'string' && typeof photoUrls === 'string'
  );
}

/** The photo URLs a fill job carries; none when its payload holds anything else. */
export function listingPhotoFillUrls(payload: ListingPhotoFillJobPayload): string[] {
  let urls: unknown;
  try {
    urls = JSON.parse(payload.photoUrls);
  } catch {
    return [];
  }
  return Array.isArray(urls) && urls.every((url) => typeof url === 'string') ? urls : [];
}

/** Listings one visit reads at most: a few, so the device is free again within half a minute. */
export const MAX_PHOTO_READS = 6;

/**
 * Listings one visit reads at the most on a marketplace: fewer on Vinted, whose page reads are
 * half a minute apart, so a visit asks for no more than one call there reads.
 */
export function maxPhotoReads(marketplace: Marketplace): number {
  return marketplace === 'vinted'
    ? Math.min(MAX_PHOTO_READS, VINTED_LISTING_READS_PER_CALL)
    : MAX_PHOTO_READS;
}

/** How long after one visit the next may start: the catch-up of a closet takes its time. */
export const PHOTO_READ_GAP_MS = 5 * 60_000;

/** How long after a page could not be read it is tried again. */
export const PHOTO_RETRY_AFTER_MS = 24 * 60 * 60_000;

/** Behind everything else that waits for the device (an import's pages and checks are 10). */
const PHONE_PHOTO_READ_PRIORITY = 20;

/** How long the reads wait when Listora is pacing its sessions in the seller's account. */
const PACED_RETRY_MS = 60_000;

export interface PhotoReadTarget {
  accountId: string;
  connectionId: string;
  marketplace: Marketplace;
}

/** A listing to read, as the read and its record need it. */
export interface PhotoReadListing {
  listingId: string;
  externalListingId: string;
}

/** The reads of one visit, ready to run. */
export interface PreparedPhotoReads {
  connection: ConnectionRef;
  adapter: MarketplaceAdapter & Required<Pick<MarketplaceAdapter, 'readListingPages'>>;
  /** At most `MAX_PHOTO_READS`: the ones never tried first. */
  listings: PhotoReadListing[];
}

/**
 * Asks for a visit that reads the own pages of listings whose items lack their photos, where
 * the connection runs, `delayMs` from now; returns whether it asked. Nothing is asked for on a
 * marketplace whose list shows every photo, for a connection that runs in the cloud, or when no
 * listing is due. A visit already waiting keeps its time.
 */
export async function queueListingPhotoReads(
  executor: DbExecutor,
  target: PhotoReadTarget,
  delayMs = 0,
): Promise<boolean> {
  if (!LIST_SHOWS_COVER_ONLY.includes(target.marketplace)) return false;
  const connection = await executor
    .selectFrom('marketplace_connection')
    .select('runs_on')
    .where('account_id', '=', target.accountId)
    .where('id', '=', target.connectionId)
    .executeTakeFirst();
  if (connection?.runs_on !== 'phone') return false;
  const due = await listingsWithoutTheirPhotos(executor, target, 1);
  if (due.length === 0) return false;
  await executor
    .insertInto('phone_work')
    .values({
      account_id: target.accountId,
      connection_id: target.connectionId,
      marketplace: target.marketplace,
      purpose: 'listing_photos',
      priority: PHONE_PHOTO_READ_PRIORITY,
      due_at: sql<Date>`now() + make_interval(secs => ${delayMs / 1000})`,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['account_id', 'connection_id'])
        .where('purpose', '=', 'listing_photos')
        .doNothing(),
    )
    .execute();
  return true;
}

/**
 * The visit to run now: its listings (`reads`), how long it waits because the seller's runs
 * leave it no room yet (`waitMs`), or `null` when there is nothing to read: no listing is due,
 * or the connection can't be read (not linked by signing in, its session not working, scripts
 * that read no listing's own page).
 */
export async function prepareListingPhotoReads(
  deps: { db: DbExecutor; adapters: AdapterLookup; limits: RunLimits },
  key: { accountId: string; connectionId: string },
): Promise<{ reads: PreparedPhotoReads } | { waitMs: number } | null> {
  const found = await deps.db
    .selectFrom('marketplace_connection')
    .select(['id', 'marketplace', 'mode', 'status', 'external_user_id'])
    .where('account_id', '=', key.accountId)
    .where('id', '=', key.connectionId)
    .executeTakeFirst();
  if (found?.mode !== 'automation') return null;
  if (found.status !== 'connected' && found.status !== 'degraded') return null;
  if (!LIST_SHOWS_COVER_ONLY.includes(found.marketplace)) return null;
  const adapter = deps.adapters(found.marketplace);
  if (adapter?.readListingPages === undefined) return null;
  const listings = await listingsWithoutTheirPhotos(deps.db, key, maxPhotoReads(found.marketplace));
  if (listings.length === 0) return null;
  // One run, where the open app's own reads may still take one and leave their sale checks
  // their room: the same rule as a read of the listings on the timer.
  const usage = await runUsage(deps.db, key, new Date());
  const fits = openAppReadsThatFit(usage, { sales: false, listingPages: 1 }, deps.limits);
  if (!fits.listings) return { waitMs: PHOTO_READ_GAP_MS };
  return {
    reads: {
      connection: {
        id: found.id,
        mode: found.mode,
        status: found.status,
        sellerId: found.external_user_id,
      },
      adapter: adapter as PreparedPhotoReads['adapter'],
      listings,
    },
  };
}

/**
 * The connection's listings whose own page is due to be read for their item's photos, the ones
 * never tried first (the first `limit`). Only a listing
 *
 * - of a shop that is linked, whose page was never read for its photos, and not tried within
 *   the last day (`PHOTO_RETRY_AFTER_MS`);
 * - whose item an import made from this very listing: its history says so (`item.imported`
 *   with the listing's marketplace and id, from the list of listings for sale or from a sale).
 *   An item the seller had before the listing joined it has no such line. Not one the import
 *   read on its own page, whose entry says so (`ownPage`): it has every photo its listing has;
 * - whose item has exactly one photo and is not archived. The worker then adds photos only
 *   when that one photo is the listing's cover (@listora/imports, photo-fill.ts).
 */
async function listingsWithoutTheirPhotos(
  executor: DbExecutor,
  key: { accountId: string; connectionId: string },
  limit: number,
): Promise<PhotoReadListing[]> {
  const rows = await executor
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .select(['listing.id', 'listing.external_listing_id'])
    .where('listing.account_id', '=', key.accountId)
    .where('listing.connection_id', '=', key.connectionId)
    .where('listing.external_listing_id', 'is not', null)
    .where('listing.shop_unlinked_at', 'is', null)
    .where('listing.photos_read_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('listing.photos_tried_at', 'is', null),
        eb(
          'listing.photos_tried_at',
          '<',
          sql<Date>`now() - make_interval(secs => ${PHOTO_RETRY_AFTER_MS / 1000})`,
        ),
      ]),
    )
    .where('item.status', '<>', 'archived')
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('audit_log as made')
          .select('made.id')
          .whereRef('made.account_id', '=', 'listing.account_id')
          .whereRef('made.item_id', '=', 'listing.item_id')
          .where('made.action', '=', 'item.imported')
          .where(sql<boolean>`made.changes->>'marketplace' = listing.marketplace::text`)
          .where(sql<boolean>`made.changes->>'externalListingId' = listing.external_listing_id`)
          // Not one the import read on its own page: that read showed every photo it has.
          .where((made) =>
            made.not(
              made.exists(
                made
                  .selectFrom('listing_import_entry as entry')
                  .select('entry.id')
                  .whereRef('entry.account_id', '=', 'made.account_id')
                  .where(sql<boolean>`entry.import_id = (made.changes->>'importId')::uuid`)
                  .whereRef('entry.external_listing_id', '=', 'listing.external_listing_id')
                  .where(sql<boolean>`entry.listing->>'ownPage' = 'true'`),
              ),
            ),
          ),
      ),
    )
    .where(
      (eb) =>
        eb
          .selectFrom('photo')
          .select((photo) => photo.fn.countAll<string>().as('count'))
          .whereRef('photo.account_id', '=', 'listing.account_id')
          .whereRef('photo.item_id', '=', 'listing.item_id'),
      '=',
      '1',
    )
    .orderBy(sql`listing.photos_tried_at asc nulls first`)
    .orderBy('listing.created_at')
    .orderBy('listing.id')
    .limit(limit)
    .execute();
  return rows.flatMap((row) =>
    row.external_listing_id === null
      ? []
      : [{ listingId: row.id, externalListingId: row.external_listing_id }],
  );
}

/** What the visit's one call gave: the pages it read, or why it could not read. */
export type PhotoReadResult = { page: ListingsPage } | { error: unknown };

/** Reads the listings' own pages in one visit, read only. */
export async function readListingPhotos(
  prepared: PreparedPhotoReads,
  signal: AbortSignal,
): Promise<PhotoReadResult> {
  try {
    return {
      page: await prepared.adapter.readListingPages(
        prepared.listings.map((listing) => listing.externalListingId),
        { connection: prepared.connection, signal },
      ),
    };
  } catch (error) {
    return { error };
  }
}

/** What one visit did, for the log: counts only. */
export interface PhotoReadSummary {
  /** Listings the visit asked for. */
  asked: number;
  /** Listings whose own page was read. */
  read: number;
  /** Of those, the ones whose page showed more photos than the cover: the worker adds them. */
  withMore: number;
  /** Listings whose page could not be read: tried again a day later. */
  notRead: number;
}

/**
 * Records the visit. A listing whose page was read is never read for its photos again, and the
 * worker is asked to add the photos the page showed when it showed more than the cover. One
 * whose page was not among the pages read is tried again later. An answer that names no page
 * read came from scripts older than the question (they read a page of the list instead): then
 * nothing is marked, and the next import asks again. A read Listora's own pacing held back
 * waits a minute. While listings are still due, the next visit is asked for
 * `PHOTO_READ_GAP_MS` from now.
 */
export async function recordListingPhotoReads(
  deps: { db: DbExecutor; logger: Logger },
  target: PhotoReadTarget,
  listings: readonly PhotoReadListing[],
  result: PhotoReadResult,
): Promise<PhotoReadSummary> {
  return inTransaction(deps.db, async (trx) => {
    const summary: PhotoReadSummary = { asked: listings.length, read: 0, withMore: 0, notRead: 0 };
    if ('error' in result) {
      const code = result.error instanceof AutomationReadError ? result.error.code : 'error';
      deps.logger.warn(
        {
          event: 'listing_photo_reads_failed',
          marketplace: target.marketplace,
          code,
          step: result.error instanceof AutomationReadError ? result.error.step : null,
        },
        'listing photos not read',
      );
      if (code === 'automation_paced' || code === 'automation_busy') {
        await queueListingPhotoReads(trx, target, PACED_RETRY_MS);
        return summary;
      }
      // What stopped the visit (a check, a session the marketplace ended) would stop the next
      // one too: these listings go to the back, and the next import asks again.
      await markTried(
        trx,
        target.accountId,
        listings.map((listing) => listing.listingId),
      );
      summary.notRead = listings.length;
      return summary;
    }
    const { page } = result;
    if (page.ownPages === undefined) {
      deps.logger.info(
        { event: 'listing_photo_reads_unanswered', marketplace: target.marketplace },
        "the device's scripts read no listing's own page yet",
      );
      return summary;
    }
    const pagesRead = new Set(page.ownPages);
    const notRead: string[] = [];
    for (const listing of listings) {
      if (!pagesRead.has(listing.externalListingId)) {
        notRead.push(listing.listingId);
        continue;
      }
      summary.read += 1;
      await trx
        .updateTable('marketplace_listing')
        .set({ photos_read_at: sql<Date>`now()` })
        .where('account_id', '=', target.accountId)
        .where('id', '=', listing.listingId)
        .execute();
      const shown = page.listings.find(
        (read) => read.externalListingId === listing.externalListingId,
      );
      // Its page shows no listing any more, or no photo besides the cover: nothing to add.
      if (shown === undefined || shown.details.photoUrls.length <= 1) continue;
      summary.withMore += 1;
      const payload: ListingPhotoFillJobPayload = {
        accountId: target.accountId,
        listingId: listing.listingId,
        photoUrls: JSON.stringify(shown.details.photoUrls),
      };
      await addJob(trx, {
        task: LISTING_PHOTO_FILL_TASK,
        payload: { ...payload },
        jobKey: `listing-photo-fill:${listing.listingId}`,
      });
    }
    await markTried(trx, target.accountId, notRead);
    summary.notRead = notRead.length;
    await queueListingPhotoReads(trx, target, PHOTO_READ_GAP_MS);
    deps.logger.info(
      { event: 'listing_photo_reads', marketplace: target.marketplace, ...summary },
      "listings' own pages read for their photos",
    );
    return summary;
  });
}

async function markTried(
  trx: DbExecutor,
  accountId: string,
  listingIds: readonly string[],
): Promise<void> {
  if (listingIds.length === 0) return;
  await trx
    .updateTable('marketplace_listing')
    .set({ photos_tried_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('id', 'in', [...listingIds])
    .execute();
}
