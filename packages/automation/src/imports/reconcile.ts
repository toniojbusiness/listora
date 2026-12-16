/**
 * Listings that left the shop (docs/features/imports.md, "Listings that left the shop"). An
 * import settles only the listings its read shows, so a listing that stopped being for sale
 * without a sale Listora saw (the seller marked it as sold by hand because it sold elsewhere,
 * deleted it, or relisted it by hand) would stay `active` in Listora for good.
 *
 * When an import has read the seller's whole list of listings for sale (to its last page, with
 * no early stop and not at the page limit), every listing Listora holds as `active` on that
 * connection that the read did not show is a listing to check:
 *
 * - **A read decides, an absence never does.** Each one's own page is read where the connection
 *   runs (the marketplace's `read` script, the one every read-back uses), and what that read
 *   shows is recorded the way the drift resync records its own (`recordListingRead` in
 *   `@listora/operations`): sold, ended, or still active. A listing that was not found, without
 *   the marketplace saying it is gone, stays as it was.
 * - **A few per import, the longest unchecked first** (`MAX_LISTING_CHECKS`), in one visit: the
 *   run's first call takes its place in the seller's pacing and run limits, and the others
 *   continue that visit, as a read-back continues its send. A listing whose page decided
 *   nothing, or said it is still for sale, is looked at again a day later at the soonest
 *   (`RECHECK_AFTER_MS`): the listings are read every few minutes while the app stays open, and
 *   the same page is not opened each time.
 * - **Never a listing a sale is about to explain.** One named by a sale a check found that
 *   still waits to be recorded is not for sale because it sold, and the sale says so in a
 *   moment (`recordSale` sets its row). So a sale a sync finds costs no read here.
 * - **Reads only.** Nothing on the marketplace is changed, so a read-only connection
 *   (docs/features/read-only.md) is checked like any other.
 * - **Never a listing with a change under way** (an unfinished operation, or an id no read-back
 *   confirmed yet): that operation's own read-back records the truth.
 * - **A listing that reads sold while its item has no sale** is marked so
 *   (`sold_unrecorded_at`) and asks for a sale check at once, so a sale the marketplace has a
 *   record of is recorded as one. One it has no record of is the seller's to explain (Today's
 *   `sold_unrecorded` card, docs/features/today.md).
 *
 * The reads wait for the phone as `listing_check` work (phone/work.ts), which runs this
 * module's prepare, read, and record. A connection that runs in the cloud is not checked: no
 * marketplace with a listing import may run there today (`cloudAllowed`).
 */
import { sql, type Selectable } from 'kysely';

import { inTransaction, type DbExecutor, type MarketplaceListingTable } from '@listora/db';
import type {
  AdapterLookup,
  ConnectionRef,
  ListingRef,
  MarketplaceAdapter,
  RemoteListingState,
} from '@listora/marketplaces';
import {
  recordListingRead,
  UNFINISHED_STATUSES,
  type ListingReadOutcome,
} from '@listora/operations';
import { STANDING_SALE_STATUSES } from '@listora/sales';
import type { Logger } from '@listora/shared';

import { AutomationReadError } from '../adapter/automation-adapter.ts';
import { readFailure, recordReadFailed, recordReadSucceeded } from '../read-health/health.ts';
import { requestSaleCheck } from '../sale-checks/schedule.ts';
import type { ImportPageTarget } from './schedule.ts';

/** Listings one import's check reads at most: a few, so a sync stays short. */
export const MAX_LISTING_CHECKS = 5;

/** The checks go with the import's pages: after routine changes and sale checks on the phone. */
const PHONE_LISTING_CHECK_PRIORITY = 10;

/** How long the checks wait when Listora is pacing its sessions in the seller's account. */
const PACED_RETRY_MS = 60_000;

/**
 * How long after its page was read a listing that is still `active` in Listora is read again:
 * a day. Its page said it is for sale, or decided nothing, or could not be read, and none of
 * that changes by the minute, while every read is one of the seller's runs.
 */
export const RECHECK_AFTER_MS = 24 * 60 * 60_000;

/**
 * How long a sale that waits to be recorded keeps its listing out of the checks: the worker
 * records it within moments, and one that waits longer is not a reason to never look.
 */
const SALE_INTAKE_WAIT_MS = 60 * 60_000;

type ListingRow = Selectable<MarketplaceListingTable>;

/** A listing to check, as the read needs it. */
export interface ListingCheckTarget extends ListingRef {
  externalListingId: string;
}

/** What one listing's read gave: its state, or why it could not be read. */
export type ListingCheckRead =
  { listingId: string; state: RemoteListingState } | { listingId: string; error: unknown };

/** The checks of one import's absent listings, ready to read. */
export interface PreparedListingChecks {
  connection: ConnectionRef;
  adapter: MarketplaceAdapter;
  /** At most `MAX_LISTING_CHECKS`, the longest unchecked first. */
  listings: ListingCheckTarget[];
}

/**
 * Asks for the checks of the listings the import's read did not show, where its connection
 * runs, `delayMs` from now; returns whether it asked. Called once the import's last page is
 * recorded and only for a read that reached the end of the seller's list. Nothing is asked for
 * when every listing Listora holds was shown, or for a connection that runs in the cloud.
 * Checks already waiting on the connection now read this newer import's absent listings.
 */
export async function queueListingChecks(
  executor: DbExecutor,
  target: ImportPageTarget,
  delayMs = 0,
): Promise<boolean> {
  const connection = await executor
    .selectFrom('marketplace_connection')
    .select('runs_on')
    .where('account_id', '=', target.accountId)
    .where('id', '=', target.connectionId)
    .executeTakeFirst();
  if (connection?.runs_on !== 'phone') return false;
  const absent = await absentListings(executor, target, 1);
  if (absent.length === 0) return false;
  await executor
    .insertInto('phone_work')
    .values({
      account_id: target.accountId,
      connection_id: target.connectionId,
      marketplace: target.marketplace,
      purpose: 'listing_check',
      import_id: target.importId,
      priority: PHONE_LISTING_CHECK_PRIORITY,
      due_at: sql<Date>`now() + make_interval(secs => ${delayMs / 1000})`,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['account_id', 'connection_id'])
        .where('purpose', '=', 'listing_check')
        // A run under way keeps the listings it chose (its step names its import).
        .doUpdateSet({ import_id: target.importId }),
    )
    .execute();
  return true;
}

/**
 * The listings to check now for the import, or `null` when there is none: the import did not
 * read the whole list, every listing it did not show has settled since, or its connection
 * can't be read (not linked by signing in, its session not working, or a marketplace whose
 * reads carry no revision, which one read cannot be recorded from).
 */
export async function prepareListingChecks(
  deps: { db: DbExecutor; adapters: AdapterLookup },
  key: { accountId: string; importId: string },
): Promise<PreparedListingChecks | null> {
  const found = await deps.db
    .selectFrom('listing_import as import')
    .innerJoin('marketplace_connection as connection', (join) =>
      join
        .onRef('connection.account_id', '=', 'import.account_id')
        .onRef('connection.id', '=', 'import.connection_id'),
    )
    .select([
      'import.marketplace',
      'connection.id',
      'connection.mode',
      'connection.status',
      'connection.external_user_id',
    ])
    .where('import.account_id', '=', key.accountId)
    .where('import.id', '=', key.importId)
    .executeTakeFirst();
  if (found === undefined) return null;
  if (found.mode !== 'automation') return null;
  if (found.status !== 'connected' && found.status !== 'degraded') return null;
  const connection: ConnectionRef = {
    id: found.id,
    mode: found.mode,
    status: found.status,
    sellerId: found.external_user_id,
  };
  const adapter = deps.adapters(found.marketplace);
  if (adapter === undefined) return null;
  const capabilities = adapter.capabilities(connection);
  if (capabilities.verifyRead !== 'automation' || capabilities.readFreshness !== 'revision') {
    return null;
  }
  const listings = await absentListings(
    deps.db,
    { accountId: key.accountId, importId: key.importId, connectionId: found.id },
    MAX_LISTING_CHECKS,
  );
  if (listings.length === 0) return null;
  return {
    connection,
    adapter,
    listings: listings.flatMap((listing) =>
      listing.external_listing_id === null
        ? []
        : [
            {
              listingId: listing.id,
              externalListingId: listing.external_listing_id,
              externalSku: listing.external_sku,
              externalUrl: listing.external_url,
            },
          ],
    ),
  };
}

/**
 * The ids of every listing the import's read of the whole list did not show (`absentListings`),
 * whether or not its own page is due to be read now. A new listing that matches the item of
 * one of these may be that item, relisted by hand: the import's match (@listora/imports) lets
 * it wait until a check has read the old listing's page as gone, since an absence decides
 * nothing. So one whose page was read within the day and decided nothing, and one a sale that
 * waits to be recorded names, still count here: neither is known to be for sale.
 */
export async function listingsTheReadDidNotShow(
  executor: DbExecutor,
  key: { accountId: string; importId: string; connectionId: string },
): Promise<Set<string>> {
  const absent = await absentListings(executor, key, null, 'all');
  return new Set(absent.map((listing) => listing.id));
}

/**
 * The listings Listora holds as `active` on the import's connection that its read did not show,
 * the longest unchecked first (the first `limit`; all of them for `null`). None unless the
 * import read the whole list (reading over, with no reason it stopped early: a failed page and
 * the page limit both leave one). Only a listing
 *
 * - Listora held before the read began, and that no newer read confirmed since (one posted or
 *   relisted meanwhile was not on the pages yet);
 * - with no change under way: no unfinished operation, and no id waiting for its read-back;
 * - whose own page was not read in the last day (`RECHECK_AFTER_MS`);
 * - that no sale waiting to be recorded names: a sale check hands each order it found to the
 *   sale intake as an `inbound_event` whose payload lists the listings it sold
 *   (`orderEventPayload`, sale-checks/orders.ts), and the worker records it moments later.
 */
async function absentListings(
  executor: DbExecutor,
  key: { accountId: string; importId: string; connectionId: string },
  limit: number | null,
  /** `due`: the ones to read now (the last two rules above apply). `all`: every one. */
  which: 'due' | 'all' = 'due',
): Promise<ListingRow[]> {
  const read = await executor
    .selectFrom('listing_import')
    .select(['created_at'])
    .where('account_id', '=', key.accountId)
    .where('id', '=', key.importId)
    .where('connection_id', '=', key.connectionId)
    .where('status', 'in', ['importing', 'finished'])
    .where('error_code', 'is', null)
    .executeTakeFirst();
  if (read === undefined) return [];
  return executor
    .selectFrom('marketplace_listing as listing')
    .selectAll('listing')
    .where('listing.account_id', '=', key.accountId)
    .where('listing.connection_id', '=', key.connectionId)
    .where('listing.status', '=', 'active')
    .where('listing.external_listing_id', 'is not', null)
    .where('listing.pending_external_listing_id', 'is', null)
    .where('listing.created_at', '<', read.created_at)
    .where((eb) =>
      eb.or([
        eb('listing.last_verified_at', 'is', null),
        eb('listing.last_verified_at', '<', read.created_at),
      ]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('listing_import_entry as entry')
            .select('entry.id')
            .whereRef('entry.account_id', '=', 'listing.account_id')
            .where('entry.import_id', '=', key.importId)
            .whereRef('entry.external_listing_id', '=', 'listing.external_listing_id'),
        ),
      ),
    )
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
    .$if(which === 'due', (due) =>
      due
        .where((eb) =>
          eb.or([
            eb('listing.absent_checked_at', 'is', null),
            eb(
              'listing.absent_checked_at',
              '<',
              sql<Date>`now() - make_interval(secs => ${RECHECK_AFTER_MS / 1000})`,
            ),
          ]),
        )
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('inbound_event as event')
                .select('event.id')
                .whereRef('event.account_id', '=', 'listing.account_id')
                .whereRef('event.marketplace', '=', 'listing.marketplace')
                .where('event.source', '=', 'poll')
                .where('event.processed_at', 'is', null)
                .where(
                  'event.created_at',
                  '>',
                  sql<Date>`now() - make_interval(secs => ${SALE_INTAKE_WAIT_MS / 1000})`,
                )
                .where(
                  sql<boolean>`exists (
                    select 1
                    from jsonb_array_elements(
                      case when jsonb_typeof(event.payload->'items') = 'array'
                        then event.payload->'items' else '[]'::jsonb end
                    ) as sold
                    where sold->>'externalListingId' = listing.external_listing_id
                  )`,
                ),
            ),
          ),
        ),
    )
    .orderBy(sql`listing.absent_checked_at asc nulls first`)
    .orderBy(sql`listing.last_verified_at asc nulls first`)
    .orderBy('listing.id')
    .$if(limit !== null, (query) => query.limit(limit ?? 0))
    .execute();
}

/**
 * Reads each listing's own page, one after another, read only. A listing that could not be
 * read ends the reading: what stopped it (a check, a session the marketplace signed out, a page
 * Listora no longer understands) would stop the next one too.
 */
export async function readAbsentListings(
  prepared: Pick<PreparedListingChecks, 'adapter' | 'connection'>,
  listings: readonly ListingCheckTarget[],
  signal: AbortSignal,
): Promise<ListingCheckRead[]> {
  const reads: ListingCheckRead[] = [];
  for (const listing of listings) {
    try {
      const state = await prepared.adapter.readListing(
        {
          listingId: listing.listingId,
          externalListingId: listing.externalListingId,
          externalSku: listing.externalSku,
          externalUrl: listing.externalUrl,
        },
        { connection: prepared.connection, signal },
      );
      reads.push({ listingId: listing.listingId, state });
    } catch (error) {
      reads.push({ listingId: listing.listingId, error });
      break;
    }
  }
  return reads;
}

/** What the checks of one visit found, for the log. */
export interface ListingCheckSummary {
  /** Listings whose page was read. */
  read: number;
  sold: number;
  ended: number;
  /** Still for sale, though the list did not show them. */
  active: number;
  /** Not found, without the marketplace saying they are gone: left as they were. */
  inconclusive: number;
  /** Sold, while the item had no sale that stands: a sale check was asked for. */
  soldWithoutSale: number;
}

/**
 * Records what each read showed (`recordListingRead`), and that the listing was checked, so the
 * next check starts with the ones not read for longest. A read Listora's own pacing held back
 * checks nothing and waits a minute; any other failure counts for the owner's alerts
 * (docs/features/read-health.md) and moves its listing to the back, so one page that cannot be
 * read never holds up the rest.
 */
export async function recordListingChecks(
  deps: { db: DbExecutor; logger: Logger },
  target: ImportPageTarget,
  listings: readonly ListingCheckTarget[],
  reads: readonly ListingCheckRead[],
): Promise<ListingCheckSummary> {
  return inTransaction(deps.db, async (trx) => {
    const summary: ListingCheckSummary = {
      read: 0,
      sold: 0,
      ended: 0,
      active: 0,
      inconclusive: 0,
      soldWithoutSale: 0,
    };
    const health = {
      accountId: target.accountId,
      connectionId: target.connectionId,
      marketplace: target.marketplace,
      read: 'listing_check',
    } as const;
    for (const read of reads) {
      const checked = listings.find((listing) => listing.listingId === read.listingId);
      if (checked === undefined) continue;
      if ('error' in read) {
        const failure = readFailure(read.error);
        const code = read.error instanceof AutomationReadError ? read.error.code : 'error';
        deps.logger.warn(
          {
            event: 'listing_check_failed',
            importId: target.importId,
            marketplace: target.marketplace,
            listingId: read.listingId,
            code,
            step: failure.step,
          },
          'listing check not read',
        );
        if (code === 'automation_paced' || code === 'automation_busy') {
          await queueListingChecks(trx, target, PACED_RETRY_MS);
        } else {
          await markChecked(trx, target.accountId, read.listingId);
          await recordReadFailed(trx, health, failure);
        }
        continue;
      }
      const { outcome, verifiedBefore } = await recordRead(
        trx,
        target.accountId,
        checked,
        read.state,
      );
      await markChecked(trx, target.accountId, read.listingId);
      summary.read += 1;
      if (outcome === 'inconclusive') summary.inconclusive += 1;
      else if (!read.state.found || read.state.status === 'ended') summary.ended += 1;
      else if (read.state.status === 'sold') summary.sold += 1;
      else summary.active += 1;
      if (
        outcome === 'updated' &&
        read.state.found &&
        read.state.status === 'sold' &&
        (await markSoldUnrecorded(trx, target.accountId, read.listingId, verifiedBefore))
      ) {
        summary.soldWithoutSale += 1;
      }
    }
    if (summary.read > 0 && !reads.some((read) => 'error' in read)) {
      await recordReadSucceeded(trx, health);
    }
    if (summary.soldWithoutSale > 0) {
      // A sale the marketplace has a record of is recorded as one, before the seller is asked.
      await requestSaleCheck(trx, {
        accountId: target.accountId,
        marketplace: target.marketplace,
        reason: 'sync',
      });
    }
    deps.logger.info(
      {
        event: 'listing_check',
        importId: target.importId,
        marketplace: target.marketplace,
        ...summary,
      },
      'listings that left the shop checked',
    );
    return summary;
  });
}

/**
 * Records one read against the listing as it is now. A listing that changed since it was chosen
 * (another id, no longer `active`, a change under way) was settled by what changed it (a sale
 * recorded meanwhile, the engine): `busy`.
 */
async function recordRead(
  trx: DbExecutor,
  accountId: string,
  checked: ListingCheckTarget,
  state: RemoteListingState,
): Promise<{ outcome: ListingReadOutcome; verifiedBefore: Date | null }> {
  const listing = await trx
    .selectFrom('marketplace_listing')
    .selectAll()
    .where('account_id', '=', accountId)
    .where('id', '=', checked.listingId)
    .executeTakeFirst();
  // When a read last confirmed it for sale, before this one.
  const verifiedBefore = listing?.last_verified_at ?? null;
  if (listing?.external_listing_id !== checked.externalListingId || listing.status !== 'active') {
    return { outcome: 'busy', verifiedBefore };
  }
  return { outcome: await recordListingRead(trx, listing, state), verifiedBefore };
}

async function markChecked(trx: DbExecutor, accountId: string, listingId: string): Promise<void> {
  await trx
    .updateTable('marketplace_listing')
    .set({ absent_checked_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('id', '=', listingId)
    .execute();
}

/**
 * Marks a listing just recorded as sold as one with no sale to explain it; returns whether it
 * marked it. A sale explains it, and nothing is marked, when
 *
 * - a sale of its item stands (it sold on another marketplace, and this listing was taken down
 *   for that), or
 * - a sale was recorded of this very listing since a read last confirmed it for sale
 *   (`verifiedBefore`): an order canceled or returned since, whose listing the marketplace kept
 *   as sold. That sale's own "Relist it?" asks the seller.
 */
async function markSoldUnrecorded(
  trx: DbExecutor,
  accountId: string,
  listingId: string,
  verifiedBefore: Date | null,
): Promise<boolean> {
  const marked = await trx
    .updateTable('marketplace_listing as listing')
    .set({ sold_unrecorded_at: sql<Date>`now()` })
    .where('listing.account_id', '=', accountId)
    .where('listing.id', '=', listingId)
    .where('listing.status', '=', 'sold')
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('sale_item')
            .innerJoin('sale', (join) =>
              join
                .onRef('sale.account_id', '=', 'sale_item.account_id')
                .onRef('sale.id', '=', 'sale_item.sale_id'),
            )
            .select('sale_item.id')
            .whereRef('sale_item.account_id', '=', 'listing.account_id')
            .whereRef('sale_item.item_id', '=', 'listing.item_id')
            .where((sale) =>
              sale.or([
                sale('sale.status', 'in', STANDING_SALE_STATUSES),
                sale.and([
                  sale('sale_item.listing_id', '=', sale.ref('listing.id')),
                  ...(verifiedBefore === null
                    ? []
                    : [sale('sale.created_at', '>', verifiedBefore)]),
                ]),
              ]),
            ),
        ),
      ),
    )
    .executeTakeFirst();
  return marked.numUpdatedRows > 0n;
}
