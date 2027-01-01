/**
 * Reading an import's pages (docs/features/imports.md): one page of the seller's listings for
 * sale per browser session, through the marketplace's automation adapter (`listListings`),
 * read-only, where the connection runs. Each page's listings are kept as the import's entries,
 * the worker is asked to settle them, and the next page is asked for, until the marketplace
 * says there are no more. A page that could not be read ends the reading with the reason: the
 * listings read before it still import, and importing again reads from the start (listings
 * Listora already has settle at once). A read that reached the end of the list also asks for a
 * check of the listings Listora holds that it did not show (reconcile.ts), and one that read
 * its last page for the photos the list did not show of items Listora has (photo-reads.ts).
 *
 * The browser runner runs `runImportPage`; the phone runs the same prepare and record around its
 * own run of the call (phone/work.ts).
 */
import { sql } from 'kysely';

import {
  inTransaction,
  jsonb,
  lockConnections,
  type DbExecutor,
  type JsonObject,
  type Marketplace,
} from '@listora/db';
import {
  MARKETPLACE_NAMES,
  type AdapterLookup,
  type ConnectionRef,
  type ListingsPage,
  type MarketplaceAdapter,
} from '@listora/marketplaces';
import type { Logger } from '@listora/shared';

import { AutomationReadError } from '../adapter/automation-adapter.ts';
import { readFailure, recordReadFailed, recordReadSucceeded } from '../read-health/health.ts';
import { queueListingPhotoReads } from './photo-reads.ts';
import { queueListingChecks } from './reconcile.ts';
import { queueImportApply, queueImportPage, type ListingImportJobPayload } from './schedule.ts';

export interface ImportReadDependencies {
  db: DbExecutor;
  adapters: AdapterLookup;
  logger: Logger;
  /** The deadline of one page's read (default 5 minutes). */
  timeoutMs?: number;
  /**
   * How long the marketplace's next page waits after this one, where a read of the listings is
   * one visit (`ListReadSettings.pageGapMs`); absent: the next page is asked for at once, and
   * the pause between sessions is its pause.
   */
  pageGapMs?: (marketplace: Marketplace) => number;
}

/** An import page ready to read. */
export interface PreparedImportPage {
  key: ListingImportJobPayload;
  marketplace: Marketplace;
  connection: ConnectionRef;
  adapter: MarketplaceAdapter & Required<Pick<MarketplaceAdapter, 'listListings'>>;
  connectionId: string;
  /** The page to read: `null` for the first. */
  cursor: string | null;
  runsOn: 'cloud' | 'phone';
  /**
   * The ids of the listings Listora already has on the marketplace, from linked shops (`held`):
   * the read skips their own pages, since they settle as already listed by their id.
   */
  held: string[];
}

/** How long a page waits when Listora is pacing its sessions in the seller's account. */
const PACED_RETRY_MS = 60_000;
/** Pages one import reads at most (some 2,400 to 4,800 listings), so a cursor loop ends. */
export const MAX_IMPORT_PAGES = 100;

/** The runner's job: reads the import's next page, unless its connection runs on the phone. */
export async function runImportPage(
  deps: ImportReadDependencies,
  payload: ListingImportJobPayload,
  signal: AbortSignal,
): Promise<void> {
  const prepared = await prepareImportPage(deps, payload);
  if (prepared === null) return;
  if (prepared.runsOn === 'phone') {
    // The connection's automated steps moved to the phone: its pages are read there now.
    await queueImportPage(deps.db, target(prepared));
    return;
  }
  let page: ListingsPage;
  try {
    page = await prepared.adapter.listListings(
      prepared.cursor,
      {
        signal: AbortSignal.any([signal, AbortSignal.timeout(deps.timeoutMs ?? 300_000)]),
        connection: prepared.connection,
      },
      prepared.held,
    );
  } catch (error) {
    await recordImportPageFailure(deps, prepared, error);
    return;
  }
  await recordImportPage(deps, prepared, page);
}

/**
 * The import's next page to read, or `null` when there is none now: the import is no longer
 * reading, or its connection can't be read (which ends the reading, with the reason).
 */
export async function prepareImportPage(
  deps: Pick<ImportReadDependencies, 'db' | 'adapters' | 'logger'>,
  payload: ListingImportJobPayload,
): Promise<PreparedImportPage | null> {
  const found = await deps.db
    .selectFrom('listing_import as import')
    .innerJoin('marketplace_connection as connection', (join) =>
      join
        .onRef('connection.account_id', '=', 'import.account_id')
        .onRef('connection.id', '=', 'import.connection_id'),
    )
    .select([
      'import.status',
      'import.cursor',
      'import.marketplace',
      'connection.id',
      'connection.mode',
      'connection.status as connectionStatus',
      'connection.runs_on',
    ])
    .where('import.account_id', '=', payload.accountId)
    .where('import.id', '=', payload.importId)
    .executeTakeFirst();
  if (found?.status !== 'reading') return null;
  const connection: ConnectionRef = {
    id: found.id,
    mode: found.mode,
    status: found.connectionStatus,
  };
  const adapter = deps.adapters(found.marketplace);
  const usable =
    found.mode === 'automation' &&
    (found.connectionStatus === 'connected' || found.connectionStatus === 'degraded');
  if (!usable || adapter?.listListings === undefined) {
    await stopReading(deps.db, payload, {
      code: usable ? 'unsupported' : 'no_session',
      message: usable
        ? `Listora can't read your ${MARKETPLACE_NAMES[found.marketplace]} listings yet.`
        : `Listora is signed out of ${MARKETPLACE_NAMES[found.marketplace]}. Link it again in Link accounts, then tap Import again.`,
    });
    return null;
  }
  // A listing of a shop that was unlinked is read in full: settling it joins it to this shop.
  const held = await deps.db
    .selectFrom('marketplace_listing')
    .select('external_listing_id')
    .where('account_id', '=', payload.accountId)
    .where('marketplace', '=', found.marketplace)
    .where('external_listing_id', 'is not', null)
    .where('shop_unlinked_at', 'is', null)
    .orderBy('external_listing_id')
    .execute();
  return {
    key: payload,
    marketplace: found.marketplace,
    connection,
    adapter: adapter as PreparedImportPage['adapter'],
    connectionId: found.id,
    cursor: found.cursor,
    runsOn: found.runs_on,
    held: held.flatMap((row) =>
      row.external_listing_id === null ? [] : [row.external_listing_id],
    ),
  };
}

/**
 * Keeps the page's listings as the import's entries (a listing read twice, on two pages, once),
 * asks the worker to settle them, and asks for the next page, or ends the reading after the last.
 */
export async function recordImportPage(
  deps: Pick<ImportReadDependencies, 'db' | 'logger' | 'pageGapMs'>,
  prepared: PreparedImportPage,
  page: ListingsPage,
): Promise<void> {
  await inTransaction(deps.db, async (trx) => {
    // The connection before its import's rows (`lockConnections`).
    await lockConnections(trx, prepared.key.accountId, [prepared.connection.id]);
    const current = await trx
      .selectFrom('listing_import')
      .select(['status', 'cursor', 'pages_read'])
      .where('account_id', '=', prepared.key.accountId)
      .where('id', '=', prepared.key.importId)
      .forUpdate()
      .executeTakeFirst();
    // Another read recorded this page meanwhile (a lapsed claim run again): nothing to add.
    if (current?.status !== 'reading' || current.cursor !== prepared.cursor) return;
    const listings = page.listings.filter((listing) => listing.status === 'active');
    // A listing read on its own page shows everything it has: its entry says so (`ownPage`),
    // and its item is never read for more photos (photo-reads.ts).
    const ownPages = new Set(page.ownPages ?? []);
    let added = 0;
    if (listings.length > 0) {
      const inserted = await trx
        .insertInto('listing_import_entry')
        .values(
          listings.map((listing) => ({
            account_id: prepared.key.accountId,
            import_id: prepared.key.importId,
            marketplace: prepared.marketplace,
            external_listing_id: listing.externalListingId,
            listing: jsonb(
              JSON.parse(
                JSON.stringify(
                  ownPages.has(listing.externalListingId) ? { ...listing, ownPage: true } : listing,
                ),
              ) as JsonObject,
            ),
          })),
        )
        .onConflict((conflict) =>
          conflict.columns(['account_id', 'import_id', 'external_listing_id']).doNothing(),
        )
        .returning('id')
        .execute();
      added = inserted.length;
    }
    const atLimit = page.next !== null && current.pages_read + 1 >= MAX_IMPORT_PAGES;
    const last = page.next === null || page.next === prepared.cursor || atLimit;
    await trx
      .updateTable('listing_import')
      .set({
        pages_read: sql<number>`pages_read + 1`,
        listings_read: sql<number>`listings_read + ${added}`,
        cursor: last ? prepared.cursor : page.next,
        ...(last ? { status: 'importing', read_at: sql<Date>`now()` } : {}),
        ...(atLimit
          ? {
              error_code: 'page_limit',
              error_message: `Listora read the newest ${String(MAX_IMPORT_PAGES)} pages of your ${MARKETPLACE_NAMES[prepared.marketplace]} listings, which is as many as one import reads. Older listings were left out.`,
            }
          : {}),
      })
      .where('account_id', '=', prepared.key.accountId)
      .where('id', '=', prepared.key.importId)
      .execute();
    await queueImportApply(trx, prepared.key);
    // The next page waits its pause in the queue, where other work of the connection (a sale
    // check, a delist after a sale, the seller's own change) goes ahead of it.
    if (!last) {
      await queueImportPage(trx, target(prepared), deps.pageGapMs?.(prepared.marketplace) ?? 0);
    }
    // The read reached the end of the seller's list: a listing Listora holds that it did not
    // show left the shop, or will say so when its own page is read (reconcile.ts).
    if (page.next === null) await queueListingChecks(trx, target(prepared));
    // After the list, the own pages of a few listings whose items lack the photos the list
    // did not show (photo-reads.ts). An item this import's settling still makes from the list
    // alone is asked for after the next import.
    if (last) await queueListingPhotoReads(trx, target(prepared));
    await recordReadSucceeded(trx, readTarget(prepared));
    deps.logger.info(
      {
        event: 'listing_import_page',
        importId: prepared.key.importId,
        marketplace: prepared.marketplace,
        listings: listings.length,
        added,
        last,
      },
      'import page read',
    );
  });
}

/**
 * A page that could not be read. Listora pacing its sessions in the account only puts the page
 * off; anything else ends the reading with its reason, in the seller's words.
 */
export async function recordImportPageFailure(
  deps: Pick<ImportReadDependencies, 'db' | 'logger'>,
  prepared: PreparedImportPage,
  error: unknown,
): Promise<void> {
  const code = error instanceof AutomationReadError ? error.code : 'error';
  deps.logger.warn(
    {
      event: 'listing_import_page_failed',
      importId: prepared.key.importId,
      marketplace: prepared.marketplace,
      code,
      step: error instanceof AutomationReadError ? error.step : null,
      err: error instanceof Error ? { name: error.name, message: error.message } : error,
    },
    'import page not read',
  );
  if (code === 'automation_paced' || code === 'automation_busy') {
    await queueImportPage(deps.db, target(prepared), PACED_RETRY_MS);
    return;
  }
  await recordReadFailed(deps.db, readTarget(prepared), readFailure(error));
  await stopReading(deps.db, prepared.key, {
    code: code.slice(0, 100),
    message: importErrorMessage(code, prepared.marketplace),
  });
}

/** The page's read, whose health the owner's alerts keep. */
function readTarget(prepared: PreparedImportPage) {
  return {
    accountId: prepared.key.accountId,
    connectionId: prepared.connection.id,
    marketplace: prepared.marketplace,
    read: 'listing_import',
  } as const;
}

/** Ends the reading early with its reason; the entries read so far still import. */
async function stopReading(
  db: DbExecutor,
  key: ListingImportJobPayload,
  error: { code: string; message: string },
): Promise<void> {
  await inTransaction(db, async (trx) => {
    const updated = await trx
      .updateTable('listing_import')
      .set({
        status: 'importing',
        read_at: sql<Date>`now()`,
        error_code: error.code,
        error_message: error.message.slice(0, 500),
      })
      .where('account_id', '=', key.accountId)
      .where('id', '=', key.importId)
      .where('status', '=', 'reading')
      .executeTakeFirst();
    if (updated.numUpdatedRows > 0n) await queueImportApply(trx, key);
  });
}

/** The seller's words for why an import stopped reading. */
export function importErrorMessage(code: string, marketplace: Marketplace): string {
  const name = MARKETPLACE_NAMES[marketplace];
  switch (code) {
    case 'captcha':
    case 'bot_check':
    case 'login_challenge':
      return `${name} asked to check it's you, so Listora stopped reading your listings. Link ${name} again in Link accounts, then tap Import again to read the rest.`;
    case 'session_rejected':
      return `${name} signed Listora out, so it stopped reading your listings. Link ${name} again in Link accounts, then tap Import again to read the rest.`;
    case 'stopped_for_check':
      return `${name} wants to check it's you. Keep the Listora app open and finish the check it shows, then tap Import again to read the rest.`;
    case 'element_missing':
      return `Listora couldn't read your ${name} listings page, so it stopped. Tap Import again to read the rest.`;
    case 'rate_limited':
      return `${name} asked Listora to slow down, so it stopped reading. Wait an hour, then tap Import again to read the rest.`;
    case 'step_timeout':
    case 'timeout':
      return `${name}'s pages took too long to load. Tap Import again to read the rest.`;
    case 'server_error':
      return `${name} had a problem showing your listings. Tap Import again to read the rest.`;
    case 'unreachable':
      return `Listora couldn't reach ${name}. Tap Import again to read the rest.`;
    case 'no_session':
      return `Listora is signed out of ${name}. Link ${name} again in Link accounts, then tap Import again.`;
    default:
      return `Listora couldn't read the rest of your ${name} listings. Tap Import again to read them.`;
  }
}

function target(prepared: PreparedImportPage) {
  return {
    accountId: prepared.key.accountId,
    importId: prepared.key.importId,
    connectionId: prepared.connectionId,
    marketplace: prepared.marketplace,
  };
}
