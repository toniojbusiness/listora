/**
 * Syncing the linked marketplaces (docs/features/sync.md): the seller's Sync now, a pull to
 * refresh, and opening the app ask for read-only checks of every marketplace linked by signing
 * in: its sales (a sale check, which also brings what changed of sales recorded before), the
 * buyers' offers, and its listings (an import, which brings in what was listed there since and
 * the price each listing Listora has shows now). Every one only reads, so a
 * read-only connection is synced like any other; the reads of a marketplace that runs on the
 * seller's iPhone wait there for the app to claim them. Only the reads that passed live on the
 * marketplace are asked for and shown (docs/features/verified-features.md); a marketplace with
 * none is not part of a sync.
 *
 * What a sync could not read is said in the seller's words when the seller can fix it: a shop
 * that has to be linked again, a sign-in that ran out, a check the marketplace wants them to
 * complete. A fault of Listora's own is not named: the line says only that the read didn't get
 * through, and the owner hears the rest (docs/features/read-health.md).
 */
import { sql } from 'kysely';

import type { SyncMarketplace } from '@listora/api-contract';
import {
  checksSales,
  enqueueSaleCheck,
  readsOffers,
  requestOfferChecks,
  saleCheckJobKey,
  scheduleSaleCheck,
} from '@listora/automation';
import { inTransaction, lockConnections, type DbExecutor, type Marketplace } from '@listora/db';
import {
  loadFeatureGate,
  MARKETPLACE_NAMES,
  readsWaitForSeller,
  type FeatureGate,
} from '@listora/marketplaces';
import {
  ImportRefusedError,
  importFindings,
  importsFrom,
  startListingImport,
} from '@listora/imports';

/**
 * A marketplace synced this recently is not read again (its sales, its offers, its listings). A
 * read of the listings Listora has takes the marketplace's list pages only (imports.md), so
 * every sync reads them too.
 */
export const SYNC_MIN_GAP_MS = 2 * 60_000;

interface SyncConnection {
  id: string;
  marketplace: Marketplace;
  readOnly: boolean;
  /** The reads shown on its marketplace (`syncReads`). */
  reads: ReturnType<typeof syncReads>;
  /**
   * Set for a connection only the seller can fix (`reauth_required`, `revoked`): nothing reads
   * it until they link it again. `signedOut` when the marketplace ended Listora's sign-in.
   */
  relink: { signedOut: boolean } | null;
  /** Nothing reads it until the seller asks for it (`readsWaitForSeller`). */
  waitsForSeller: boolean;
}

/** A sync reads these; the others wait for the seller to link them again. */
const WORKING = ['connected', 'degraded'] as const;

/**
 * What a sync reads of a marketplace: only the reads shown there (verified-features.md), every
 * built one in the account's Test mode (test-mode.md).
 */
function syncReads(marketplace: Marketplace, gate: FeatureGate) {
  return {
    sales: checksSales(marketplace, gate),
    offers: readsOffers(marketplace, gate),
    listings: importsFrom(marketplace, gate),
  };
}

/**
 * The connections linked by signing in whose marketplace has a read shown: the working ones,
 * which a sync reads, and with `relink` the ones that wait for the seller to link them again,
 * which a sync only tells them about.
 */
async function syncConnections(
  db: DbExecutor,
  accountId: string,
  include: { relink: boolean } = { relink: false },
): Promise<SyncConnection[]> {
  const gate = await loadFeatureGate(db, accountId);
  const rows = await db
    .selectFrom('marketplace_connection')
    .select(['id', 'marketplace', 'read_only', 'status', 'last_error_code', 'reads_asked_at'])
    .where('account_id', '=', accountId)
    .where('mode', '=', 'automation')
    .$if(!include.relink, (query) => query.where('status', 'in', WORKING))
    .orderBy('marketplace')
    .execute();
  return rows
    .map((row) => ({
      id: row.id,
      marketplace: row.marketplace,
      readOnly: row.read_only,
      reads: syncReads(row.marketplace, gate),
      relink: (WORKING as readonly string[]).includes(row.status)
        ? null
        : { signedOut: row.last_error_code === 'session_rejected' },
      waitsForSeller: readsWaitForSeller(row),
    }))
    .filter((connection) => Object.values(connection.reads).some(Boolean));
}

/** Asks for the read-only checks of every linked marketplace not synced in the last minutes. */
export async function requestSync(
  db: DbExecutor,
  request: { accountId: string; minGapMs?: number },
): Promise<void> {
  const gapMs = request.minGapMs ?? SYNC_MIN_GAP_MS;
  for (const connection of await syncConnections(db, request.accountId)) {
    if (connection.waitsForSeller) continue;
    const check = {
      accountId: request.accountId,
      connectionId: connection.id,
      marketplace: connection.marketplace,
    };
    if (connection.reads.sales) await syncSales(db, check, gapMs);
    if (connection.reads.listings) await syncListings(db, check, gapMs);
  }
  await requestOfferChecks(db, { accountId: request.accountId, minGapMs: gapMs });
}

/** A sale check now, unless one started in the last `gapMs`. */
async function syncSales(
  db: DbExecutor,
  check: { accountId: string; connectionId: string; marketplace: Marketplace },
  gapMs: number,
): Promise<void> {
  await inTransaction(db, async (trx) => {
    // The connection before its schedule and work; gone (unlinked) means nothing to check.
    if ((await lockConnections(trx, check.accountId, [check.connectionId])).size === 0) return;
    const recent = await trx
      .selectFrom('sale_check_schedule')
      .select('connection_id')
      .where('account_id', '=', check.accountId)
      .where('connection_id', '=', check.connectionId)
      .where('last_started_at', '>', sql<Date>`now() - make_interval(secs => ${gapMs / 1000})`)
      .executeTakeFirst();
    if (recent !== undefined) return;
    await scheduleSaleCheck(trx, { ...check, at: 'now', reason: 'sync' });
    await enqueueSaleCheck(trx, check);
  });
}

/**
 * Reads the marketplace's listings: an import, which brings in what was listed there since and
 * the price each listing Listora has shows now. The first when none ran yet (a connection linked
 * before linking imported), else when the last one finished `gapMs` ago.
 */
async function syncListings(
  db: DbExecutor,
  check: { accountId: string; connectionId: string; marketplace: Marketplace },
  gapMs: number,
): Promise<void> {
  const newest = await db
    .selectFrom('listing_import')
    .select(['status', 'created_at'])
    .where('account_id', '=', check.accountId)
    .where('connection_id', '=', check.connectionId)
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (newest !== undefined) {
    if (newest.status !== 'finished') return;
    if (Date.now() - newest.created_at.getTime() < gapMs) return;
  }
  try {
    await startListingImport(db, { accountId: check.accountId, marketplace: check.marketplace });
  } catch (error) {
    // Another import started meanwhile, or the connection went: nothing to sync.
    if (!(error instanceof ImportRefusedError)) throw error;
  }
}

/**
 * Each linked marketplace's sync: what it reads now, what its last sync found or could not
 * read, and when a read last got through. A marketplace that waits to be linked again is here
 * too, so the seller is told why nothing of it is read and since when.
 */
export async function syncStatus(db: DbExecutor, accountId: string): Promise<SyncMarketplace[]> {
  const connections = await syncConnections(db, accountId, { relink: true });
  if (connections.length === 0) return [];
  const ids = connections.map((connection) => connection.id);
  const [schedules, lastRuns, offers, imports, waiting, jobs] = await Promise.all([
    db
      .selectFrom('sale_check_schedule')
      .select(['connection_id', 'last_succeeded_at'])
      .where('account_id', '=', accountId)
      .where('connection_id', 'in', ids)
      .execute(),
    db
      .selectFrom('sale_check_run')
      .distinctOn('connection_id')
      .select([
        'connection_id',
        'outcome',
        'since',
        'orders_seen',
        'new_orders',
        'finished_at',
        'error_code',
      ])
      .where('account_id', '=', accountId)
      .where('connection_id', 'in', ids)
      .where('kind', '=', 'scheduled')
      .where('finished_at', 'is not', null)
      .orderBy('connection_id')
      .orderBy('started_at', 'desc')
      .execute(),
    db
      .selectFrom('offer_check')
      .select([
        'connection_id',
        'last_outcome',
        'last_succeeded_at',
        'offers_seen',
        'last_error_code',
      ])
      .where('account_id', '=', accountId)
      .where('connection_id', 'in', ids)
      .execute(),
    db
      .selectFrom('listing_import')
      .distinctOn('connection_id')
      .select([
        'connection_id',
        'status',
        'imported',
        'merged',
        'needs_you',
        'created_at',
        'error_code',
      ])
      .where('account_id', '=', accountId)
      .where('connection_id', 'in', ids)
      .orderBy('connection_id')
      .orderBy('created_at', 'desc')
      .execute(),
    db
      .selectFrom('phone_work')
      .select(['connection_id', 'purpose'])
      .where('account_id', '=', accountId)
      .where('connection_id', 'in', ids)
      .where('purpose', 'in', ['sale_check', 'offer_check', 'listing_import', 'listing_check'])
      .execute(),
    sql<{ key: string }>`
      select key from graphile_worker.jobs
      where key = any(${ids.map((id) => saleCheckJobKey(id))}::text[])
    `.execute(db),
  ]);
  const queuedJobs = new Set(jobs.rows.map((row) => row.key));
  return connections.map((connection) => {
    const id = connection.id;
    // Only the reads shown on this marketplace: a hidden one's records say nothing here.
    const shown = connection.reads;
    const run = shown.sales ? lastRuns.find((row) => row.connection_id === id) : undefined;
    const offer = shown.offers ? offers.find((row) => row.connection_id === id) : undefined;
    const listings = shown.listings ? imports.find((row) => row.connection_id === id) : undefined;
    const work = new Set(
      waiting.filter((row) => row.connection_id === id).map((row) => row.purpose),
    );
    const reading = {
      sales: shown.sales && (work.has('sale_check') || queuedJobs.has(saleCheckJobKey(id))),
      offers: shown.offers && work.has('offer_check'),
      // The check of the listings the import no longer showed is part of reading them.
      listings:
        (listings !== undefined && listings.status !== 'finished') ||
        (shown.listings && work.has('listing_check')),
    };
    const lastSyncedAt = latest(
      shown.sales
        ? (schedules.find((row) => row.connection_id === id)?.last_succeeded_at ?? null)
        : null,
      offer?.last_succeeded_at ?? null,
    );
    const base = {
      marketplace: connection.marketplace,
      readOnly: connection.readOnly,
      ...(lastSyncedAt === null ? {} : { lastSyncedAt: lastSyncedAt.toISOString() }),
    };
    if (connection.relink !== null) {
      // Nothing is read until the seller links it again, whatever still waits or last ran.
      return { ...base, state: 'failed', statusText: relinkWords(connection) };
    }
    if (connection.waitsForSeller) {
      const name = MARKETPLACE_NAMES[connection.marketplace];
      return {
        ...base,
        state: 'not_synced',
        statusText: `Not read yet. Open Import your listings and start the ${name} import when you want it in Listora.`,
      };
    }
    if (reading.sales || reading.offers || reading.listings) {
      const doing = reading.sales
        ? 'Checking sales...'
        : reading.offers
          ? 'Checking offers...'
          : 'Reading your listings...';
      return { ...base, state: 'syncing', statusText: doing };
    }
    if (run?.outcome === 'challenge') {
      return {
        ...base,
        state: 'failed',
        statusText:
          "Asked to check it's you. Keep Listora open and tap Try again to finish the check.",
      };
    }
    if (run?.outcome === 'failed' || offer?.last_outcome === 'failed') {
      const sales = run?.outcome === 'failed';
      const code = sales ? run.error_code : (offer?.last_error_code ?? null);
      return {
        ...base,
        state: 'failed',
        statusText: `Couldn't check your ${sales ? 'sales' : 'offers'}. ${
          sellerFix(code, connection.marketplace) ??
          `A new ${sales ? 'sale' : 'offer'} there isn't in Listora yet. Tap Try again.`
        }`,
      };
    }
    // A read of the listings that stopped at something the seller can fix; one that stopped at
    // a fault of Listora's own says what it brought, and the import's own screen the rest.
    const listingsFix =
      listings === undefined ? null : sellerFix(listings.error_code, connection.marketplace);
    if (listingsFix !== null) {
      return {
        ...base,
        state: 'failed',
        statusText: `Couldn't read all your listings. ${listingsFix}`,
      };
    }
    if (run === undefined && (offer?.last_outcome ?? null) === null) {
      return { ...base, state: 'not_synced', statusText: 'Not checked yet' };
    }
    const found: string[] = [];
    if (run !== undefined) found.push(salesFound(run));
    if (offer?.last_outcome === 'succeeded' && (offer.offers_seen ?? 0) > 0) {
      found.push(count(offer.offers_seen ?? 0, 'offer') + ' waiting');
    }
    // What the newest read of the listings brought, none of it unseen: new items, listings
    // joined to items the seller has, and the ones Listora asks about (imports.md).
    if (listings !== undefined) found.push(...importFindings(listings));
    return {
      ...base,
      state: 'synced',
      statusText: found.length > 0 ? found.join(', ') : 'Up to date',
    };
  });
}

/**
 * What the seller can do about a read that stopped with `code`, or null when they can do
 * nothing: a fault of Listora's own (a page it could not read, a timeout, its browser), which
 * the owner hears about (docs/features/read-health.md) and the seller's line does not name.
 */
function sellerFix(code: string | null, marketplace: Marketplace): string | null {
  if (code === null) return null;
  const name = MARKETPLACE_NAMES[marketplace];
  switch (code) {
    case 'stopped_for_check':
      return `${name} asked to check it's you. Keep Listora open and tap Try again to finish the check.`;
    case 'captcha':
    case 'bot_check':
    case 'login_challenge':
      return `${name} asked to check it's you. Link ${name} again in Link accounts.`;
    case 'session_rejected':
    case 'no_session':
      return `Listora is signed out of ${name}. Link ${name} again in Link accounts.`;
    default:
      return null;
  }
}

/** Why nothing is read of a marketplace that waits to be linked again, and what to do. */
function relinkWords(connection: SyncConnection): string {
  const name = MARKETPLACE_NAMES[connection.marketplace];
  const unread = connection.reads.sales
    ? "your sales there aren't being checked"
    : "your listings there aren't being read";
  return connection.relink?.signedOut === true
    ? `Listora is signed out, so ${unread}. Link ${name} again in Link accounts.`
    : `It has to be linked again, so ${unread}. Link ${name} again in Link accounts.`;
}

/** "52 sales found" on the first check (the sales history), then "2 new sales" or "No new sales". */
function salesFound(run: {
  since: Date | null;
  orders_seen: number | null;
  new_orders: number | null;
}) {
  if (run.since === null) return `${count(run.orders_seen ?? 0, 'sale')} found`;
  const fresh = run.new_orders ?? 0;
  return fresh === 0 ? 'No new sales' : count(fresh, 'new sale');
}

function count(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? '' : 's'}`;
}

function latest(a: Date | null, b: Date | null): Date | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}
