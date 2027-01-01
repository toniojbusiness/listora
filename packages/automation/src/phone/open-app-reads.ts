/**
 * Reading again while the app stays open (docs/features/sync.md, "While the app stays open").
 *
 * A marketplace that runs on the seller's device is read when the app opens and when the seller
 * asks. An app that then just stays open (a seller packing orders with Listora beside them)
 * showed no sale made meanwhile until they asked again. So while a device waits for work, the
 * worker's dispatcher (dispatch.ts) asks, every `OPEN_APP_READ_INTERVAL_MS`, for a sale check
 * and a read of the listings of each marketplace that runs on it: the same read-only work a sync
 * asks for, handed to the device as phone work, which wakes the waiting app (signals.ts).
 *
 * - **Only for a device that waits.** The open app waits for its next work, one wait after
 *   another, and each wait notes its time on the device (`notePhoneWaiting`). A device whose
 *   last wait is older than `PHONE_WAITING_WINDOW_MS` is not open: nothing is queued for it.
 * - **Only reads that are live for the seller** (docs/features/verified-features.md): verified
 *   on the marketplace, or the account is in Test mode. Exactly a sync's rule.
 * - **Never twice at once.** A sale check that already waits for the device stays the one
 *   (`queueSaleCheckForPhone`), and an import under way is never started again.
 * - **Inside the run limits, and behind the seller.** Every read is a run counted against the
 *   seller's runs per hour and per day (`rateLimitWait`), which their own Sync now and listing
 *   changes need too, and a read over the limit fails where the seller sees it. So these reads
 *   only ever take what is spare (`openAppReadsThatFit`).
 * - **A large shop is not paged through all day.** Where a read of the listings is one visit
 *   (`ListReadSettings`), it is one run however many pages it has, so the runs no longer bound
 *   it: its pages do, per hour and per day.
 */
import { createHash } from 'node:crypto';

import { sql } from 'kysely';

import type { DbExecutor, Marketplace } from '@listora/db';
import {
  isFeatureOn,
  readsWaitForSeller,
  SELLER_FEATURES,
  type FeatureGate,
} from '@listora/marketplaces';

import { LIST_PAGE_SCRIPT } from '../adapter/listing-import.ts';
import {
  isAutomatedMarketplace,
  type AutomatedMarketplace,
  type ListReadSettings,
  type RunLimits,
} from '../profiles.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * How long after a marketplace was last read the open app's device is asked to read it again:
 * between 10 and 15 minutes.
 *
 * Why this long: a sale then shows, and its delists elsewhere start, within a quarter of an hour
 * of the buyer paying, with nobody asking. Why not shorter: every sale check is a visit to the
 * marketplace in the seller's own session, one of their runs an hour, and a person watching
 * their shop does not reload its sold page more often than this.
 *
 * Why a range: each wait is drawn anew between the two (`openAppReadDelayMs`), so shops whose
 * apps opened in the same minute drift apart instead of all being read in the same one.
 */
export const OPEN_APP_READ_INTERVAL_MS: readonly [number, number] = [
  10 * MINUTE_MS,
  15 * MINUTE_MS,
];

/**
 * How recent a device's last wait for work must be for its app to count as open. The app's waits
 * follow each other, each at most 20 seconds long (`PHONE_WAIT_MAX_SECONDS`), with a claim in
 * between when work arrived: 45 seconds covers a wait, its claims, and a slow connection, and a
 * closed app stops counting within it.
 */
export const PHONE_WAITING_WINDOW_MS = 45_000;

/**
 * The part of the seller's runs per hour and per day these reads may fill, counting every run
 * of the connection, the seller's own included: half. The other half is never theirs to take,
 * so a Sync now, a listing change, or a delist after a sale finds room however long the app
 * stayed open.
 */
export const OPEN_APP_RUN_SHARE = 0.5;

/** Notes that the open app waits for work on the device now (`app_device.waiting_at`). */
export async function notePhoneWaiting(
  executor: DbExecutor,
  device: { accountId: string; deviceId: string },
): Promise<void> {
  await executor
    .updateTable('app_device')
    .set({ waiting_at: sql<Date>`now()` })
    .where('account_id', '=', device.accountId)
    .where('id', '=', device.deviceId)
    .execute();
}

/**
 * How long after `since` (when the connection's read last started) it is read again: within
 * `OPEN_APP_READ_INTERVAL_MS`, spread evenly across it by the connection and the time, so each
 * wait of each connection differs and no two shops keep step.
 */
export function openAppReadDelayMs(connectionId: string, since: Date): number {
  const [min, max] = OPEN_APP_READ_INTERVAL_MS;
  const digest = createHash('sha256')
    .update(`${connectionId}:${String(since.getTime())}`)
    .digest();
  // The first four bytes, as a fraction in [0, 1).
  const fraction = digest.readUInt32BE(0) / 2 ** 32;
  return min + Math.floor((max - min) * fraction);
}

/** Whether a read that last started at `since` (`null`: never) is due again at `at`. */
export function openAppReadDue(connectionId: string, since: Date | null, at: Date): boolean {
  if (since === null) return true;
  return at.getTime() >= since.getTime() + openAppReadDelayMs(connectionId, since);
}

/** The connection's runs that count against its limits, in the last hour and day. */
export interface RunUsage {
  hour: WindowUsage;
  day: WindowUsage;
}

export interface WindowUsage {
  /** Every run of the connection in the window, whoever asked for it. */
  runs: number;
  /** Those that were sale checks. */
  saleChecks: number;
  /**
   * The pages of the seller's list of listings loaded in the window, whoever asked for their
   * read, counted or not (a later page of a read that is one visit is no run, and is a page).
   */
  listPages: number;
}

/** What the open app's device would be asked to read now. */
export interface OpenAppReadCost {
  /** A sale check is due: one run. */
  sales: boolean;
  /**
   * A read of the listings is due, and the pages of the shop it loads, as its last read took.
   * `null` when none is due.
   */
  listingPages: number | null;
}

/**
 * Which of the due reads fit in what is spare of the seller's runs, in the hour and in the day
 * alike. These reads may fill a window only to `OPEN_APP_RUN_SHARE` of its limit, every run
 * counted, so the rest is the seller's.
 *
 * Inside that share the sale check comes first: it is one run, and it is what shows a sale. A
 * read of the listings is asked for only when it fits and still leaves the window's sale checks
 * their room: the hour's (one every `OPEN_APP_READ_INTERVAL_MS` at most), and at least half of
 * the day's share. What it takes depends on the marketplace:
 *
 * - **Where the read is one visit** (`listRead`, Depop and Poshmark): one run, however many
 *   pages. Its pages are held to their own bounds instead (`pagesPerHour`, `pagesPerDay`),
 *   every page loaded in the window counted: the read is asked for when all its pages fit in
 *   what is left of them. A shop with more pages than a window's bound is read once that window
 *   held none, so it is still read whole, about once per window.
 * - **Where each page is a run** (`listRead` `null`): a run per page (48 listings a page on
 *   Mercari). A shop with more pages than the share leaves has its listings read when the app
 *   opens and when the seller asks.
 */
export function openAppReadsThatFit(
  usage: RunUsage,
  cost: OpenAppReadCost,
  limits: RunLimits,
  listRead: ListReadSettings | null = null,
): { sales: boolean; listings: boolean } {
  const windows = [
    {
      ms: HOUR_MS,
      limit: limits.runsPerHour,
      used: usage.hour,
      pages: listRead?.pagesPerHour ?? null,
    },
    { ms: DAY_MS, limit: limits.runsPerDay, used: usage.day, pages: listRead?.pagesPerDay ?? null },
  ].map((window) => {
    const share = Math.floor(window.limit * OPEN_APP_RUN_SHARE);
    return {
      share,
      used: window.used,
      pages: window.pages,
      // The room kept for the window's sale checks.
      saleChecks: Math.min(
        Math.ceil(window.ms / OPEN_APP_READ_INTERVAL_MS[0]),
        Math.floor(share / 2),
      ),
    };
  });
  const sales = cost.sales && windows.every((window) => window.used.runs + 1 <= window.share);
  const checking = sales ? 1 : 0;
  const pages = cost.listingPages;
  const listings =
    pages !== null &&
    windows.every((window) => {
      const saleChecksToCome = Math.max(0, window.saleChecks - window.used.saleChecks - checking);
      // One visit where the read is one, else a run per page.
      const runs = window.pages === null ? pages : 1;
      const pagesFit =
        window.pages === null ||
        window.used.listPages === 0 ||
        window.used.listPages + pages <= window.pages;
      return pagesFit && window.used.runs + checking + runs + saleChecksToCome <= window.share;
    });
  return { sales, listings };
}

/** The reads to ask an open app's device for now. */
export interface OpenAppRead {
  accountId: string;
  connectionId: string;
  marketplace: Marketplace;
  /** Ask for a sale check. */
  sales: boolean;
  /** Start a read of the listings (an import). */
  listings: boolean;
}

export interface OpenAppReadOptions {
  /**
   * Now, on the dispatcher's clock: what each read's time and the run limits are measured
   * against. Whether an app is open is not: a wait is noted on the database's clock, and is
   * read against it.
   */
  at: Date;
  /** Each automated marketplace's run limits (its profile's). */
  limits: Readonly<Record<AutomatedMarketplace, RunLimits>>;
  /** How each reads a list as one visit (its profile's `listRead`); absent: none does. */
  listReads?: Readonly<Partial<Record<AutomatedMarketplace, ListReadSettings | null>>>;
}

/**
 * The reads due on devices whose app is open now, each with at least one of its two reads: per
 * connection that runs on a waiting device and works, a sale check once
 * `OPEN_APP_READ_INTERVAL_MS` passed since its last one started, and a read of its listings once
 * that long passed since its last import started and none is under way. Only reads that are live
 * for the seller, and only what fits the run limits (`openAppReadsThatFit`).
 *
 * A connection whose listings were never read has no read of them here: its first import is
 * linking's or a sync's (what a read costs is known only once one ran). One whose reads still
 * wait for the seller to ask for them has none at all (`readsWaitForSeller`).
 */
export async function dueOpenAppReads(
  executor: DbExecutor,
  options: OpenAppReadOptions,
): Promise<OpenAppRead[]> {
  const { at } = options;
  const rows = await executor
    .selectFrom('marketplace_connection as connection')
    .innerJoin('app_device as device', (join) =>
      join
        .onRef('device.account_id', '=', 'connection.account_id')
        .onRef('device.id', '=', 'connection.phone_device_id'),
    )
    .innerJoin('account', 'account.id', 'connection.account_id')
    .leftJoin('sale_check_schedule as schedule', (join) =>
      join
        .onRef('schedule.account_id', '=', 'connection.account_id')
        .onRef('schedule.connection_id', '=', 'connection.id'),
    )
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('listing_import')
          .select([
            'listing_import.status',
            'listing_import.created_at',
            'listing_import.pages_read',
          ])
          .whereRef('listing_import.account_id', '=', 'connection.account_id')
          .whereRef('listing_import.connection_id', '=', 'connection.id')
          .orderBy('listing_import.created_at', 'desc')
          .limit(1)
          .as('newest'),
      (join) => join.onTrue(),
    )
    .select([
      'connection.account_id',
      'connection.id',
      'connection.marketplace',
      'connection.reads_asked_at',
      'account.test_mode',
      'schedule.connection_id as scheduled',
      'schedule.last_started_at',
      'newest.status as import_status',
      'newest.created_at as import_created_at',
      'newest.pages_read as import_pages',
    ])
    .where('connection.mode', '=', 'automation')
    .where('connection.status', 'in', ['connected', 'degraded'])
    .where('connection.runs_on', '=', 'phone')
    .where(
      'device.waiting_at',
      '>',
      sql<Date>`now() - make_interval(secs => ${PHONE_WAITING_WINDOW_MS / 1000})`,
    )
    .orderBy('connection.id')
    .execute();

  const due: OpenAppRead[] = [];
  for (const row of rows) {
    if (!isAutomatedMarketplace(row.marketplace) || readsWaitForSeller(row)) continue;
    const gate: FeatureGate = row.test_mode ? { testMode: true } : SELLER_FEATURES;
    const cost: OpenAppReadCost = {
      sales:
        row.scheduled !== null &&
        isFeatureOn(row.marketplace, 'sale_checks', gate) &&
        openAppReadDue(row.id, row.last_started_at, at),
      listingPages:
        row.import_status === 'finished' &&
        row.import_created_at !== null &&
        isFeatureOn(row.marketplace, 'listing_import', gate) &&
        openAppReadDue(row.id, row.import_created_at, at)
          ? Math.max(1, row.import_pages ?? 1)
          : null,
    };
    if (!cost.sales && cost.listingPages === null) continue;
    const key = { accountId: row.account_id, connectionId: row.id };
    const fit = openAppReadsThatFit(
      await runUsage(executor, key, at),
      cost,
      options.limits[row.marketplace],
      options.listReads?.[row.marketplace] ?? null,
    );
    if (fit.sales || fit.listings) due.push({ ...key, marketplace: row.marketplace, ...fit });
  }
  return due;
}

/** The connection's runs in the hour and the day before `at`, as the rate limit counts them. */
export async function runUsage(
  executor: DbExecutor,
  key: { accountId: string; connectionId: string },
  at: Date,
): Promise<RunUsage> {
  const hourAgo = new Date(at.getTime() - HOUR_MS);
  const row = await executor
    .selectFrom('automation_run')
    .select((eb) => [
      // A call that continues a visit is part of its run (`rateLimitWait`).
      eb.fn.countAll<string>().filterWhere('continues_session', '=', false).as('day_runs'),
      eb.fn
        .countAll<string>()
        .filterWhere('continues_session', '=', false)
        .filterWhere('purpose', '=', 'sale_check')
        .as('day_sale_checks'),
      eb.fn.countAll<string>().filterWhere('script', '=', LIST_PAGE_SCRIPT).as('day_list_pages'),
      eb.fn
        .countAll<string>()
        .filterWhere('continues_session', '=', false)
        .filterWhere('started_at', '>', hourAgo)
        .as('hour_runs'),
      eb.fn
        .countAll<string>()
        .filterWhere('continues_session', '=', false)
        .filterWhere('started_at', '>', hourAgo)
        .filterWhere('purpose', '=', 'sale_check')
        .as('hour_sale_checks'),
      eb.fn
        .countAll<string>()
        .filterWhere('script', '=', LIST_PAGE_SCRIPT)
        .filterWhere('started_at', '>', hourAgo)
        .as('hour_list_pages'),
    ])
    .where('account_id', '=', key.accountId)
    .where('connection_id', '=', key.connectionId)
    .where('started_at', '>', new Date(at.getTime() - DAY_MS))
    .executeTakeFirstOrThrow();
  return {
    hour: {
      runs: Number(row.hour_runs),
      saleChecks: Number(row.hour_sale_checks),
      listPages: Number(row.hour_list_pages),
    },
    day: {
      runs: Number(row.day_runs),
      saleChecks: Number(row.day_sale_checks),
      listPages: Number(row.day_list_pages),
    },
  };
}
