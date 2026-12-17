/**
 * Who may use which part of a seller's runs (docs/features/sync.md, "Room for the delist after
 * a sale").
 *
 * A connection gets at most its marketplace's runs per hour and per day (`RunLimits`), whoever
 * asks for them. Until 2026-12-16 every run could take the last one, so an hour filled by reads
 * nobody was waiting for (the timer's sale checks, the pages of a listing import) made the one
 * step that cannot wait, wait: the delist of an item that just sold on another marketplace,
 * while the item was still for sale here.
 *
 * So the last part of each window (`AFTER_SALE_RESERVE`) is closed to background work. Nothing
 * is added: the limits are what they were, and a window never holds more runs than before.
 *
 * | A run for                                             | may fill the window to |
 * | ----------------------------------------------------- | ---------------------- |
 * | the delist after a sale (`after_sale`)                | its limit              |
 * | what the seller asked for (`seller`)                  | its limit, as before   |
 * | what Listora does on its own (`background`)           | its limit less the reserve |
 *
 * A run that is a step of a change to the seller's shop (`isChangeRun`) also stays inside the
 * marketplace's changes per hour and per day (`changeLimits`), by the same table. Where the runs
 * were raised for reading (Depop and Poshmark, `READING_LIMITS`), that keeps the changes at
 * what they were: the added runs are reads.
 */
import { sql } from 'kysely';

import type { AutomationRunPurpose, DbExecutor } from '@listora/db';
import { assertNever } from '@listora/shared';

import { changeLimits, type RunLimits } from '../profiles.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Who a run is for:
 *
 * - `after_sale`: a step of the delist of an item that sold elsewhere (an operation whose
 *   origin is `auto_delist`).
 * - `seller`: what the seller asked for and waits for: their own listing changes, the sale
 *   check and offer read of a sync, a check a sale email or an accepted offer asked for, an
 *   answer to an offer, a label read, the check of a session they just linked.
 * - `background`: what Listora does on its own schedule or as part of a long read: a sale check
 *   on the timer (and one tried again after it failed), a read of the sold history, the pages
 *   of a listing import, a scheduled refresh, a price drop.
 */
export type RunUse = 'after_sale' | 'seller' | 'background';

/**
 * The part of each run limit that background work never uses: a tenth. 6 of the 60 runs an hour
 * and 40 of the 400 a day on Depop and Poshmark (`READING_LIMITS`), 3 of 30 and 20 of 200 on
 * Mercari and eBay, 2 of 15 and 10 of 100 on Vinted. It grows with the limit. The same tenth of
 * the changes is kept from Listora's own changes (3 of 30 an hour on Depop and Poshmark).
 *
 * Why a tenth. On the device a delist is one counted run when its read-back confirms it in the
 * same visit, and two when the read-back comes later or the step runs in the cloud
 * (`runsPerRefresh`, `runsPerDrop`: a change and its read-back). Three runs an hour end three
 * items that sold elsewhere in a full hour (a bundle), or end one and read it back twice more.
 * One run would cover a single delist whose first read-back confirms, and nothing else.
 *
 * What it costs. Nothing that had room before loses it: the timer's reads stop at half of each
 * limit (`OPEN_APP_RUN_SHARE`), refreshes at half of the changes, price drops at a quarter, all
 * under the nine tenths left. Only a read of the listings can meet it, in an hour that is
 * otherwise full: its first page then waits a minute and asks again, as it already does at the
 * limit itself (where each page is a run of its own, every page does).
 */
export const AFTER_SALE_RESERVE = 0.1;

/** The runs of a window of `limit` that are kept from background work; never the whole window. */
export function reservedRuns(limit: number): number {
  return Math.min(Math.max(limit - 1, 0), Math.ceil(limit * AFTER_SALE_RESERVE));
}

/** How far runs for `use` may fill a window of `limit`, every run of the connection counted. */
export function runCeiling(limit: number, use: RunUse): number {
  return use === 'background' ? limit - reservedRuns(limit) : limit;
}

/** The run a host is about to start, as far as its use depends on it. */
export interface RunRequest {
  purpose: AutomationRunPurpose;
  /** The operation an `operation` run is a step of. */
  operationId: string | null;
}

/**
 * Who the run is for (`RunUse`), from what Listora recorded of the work it belongs to: the
 * operation's origin, or why the connection's sale check under way runs. A run of work it
 * knows nothing of is the seller's, which is what every run was before.
 */
export async function runUseOf(
  db: DbExecutor,
  key: { accountId: string; connectionId: string },
  request: RunRequest,
): Promise<RunUse> {
  switch (request.purpose) {
    case 'operation': {
      if (request.operationId === null) return 'seller';
      const operation = await db
        .selectFrom('marketplace_operation')
        .select('origin')
        .where('account_id', '=', key.accountId)
        .where('id', '=', request.operationId)
        .executeTakeFirst();
      if (operation === undefined) return 'seller';
      switch (operation.origin) {
        case 'auto_delist':
          return 'after_sale';
        case 'auto_refresh':
        case 'reprice_rule':
          return 'background';
        case 'user':
          return 'seller';
        default:
          return assertNever(operation.origin, 'operation origin');
      }
    }
    case 'import':
      return 'background';
    case 'sale_check': {
      // The check that is reading now: each start ends an earlier one left unfinished
      // (`startSaleCheckRun`), so the newest unfinished one is it.
      const check = await db
        .selectFrom('sale_check_run')
        .select(['kind', 'reason'])
        .where('account_id', '=', key.accountId)
        .where('connection_id', '=', key.connectionId)
        .where('finished_at', 'is', null)
        .orderBy('started_at', 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (check === undefined) return 'seller';
      if (check.kind === 'history') return 'background';
      return check.reason === 'scheduled' || check.reason === 'retry' ? 'background' : 'seller';
    }
    case 'health':
    case 'label_read':
    case 'offer_check':
    case 'offer_response':
      return 'seller';
    default:
      return assertNever(request.purpose, 'automation run purpose');
  }
}

/**
 * Whether the run is a step of a change to the seller's shop: a step of an operation (a listing
 * posted, edited, repriced, ended, or refreshed, with its read-backs), or an answer to an
 * offer. A read of a listing's own page outside any operation (the check of a listing that left
 * the shop) is a read.
 */
export function isChangeRun(request: RunRequest): boolean {
  return (
    request.purpose === 'offer_response' ||
    (request.purpose === 'operation' && request.operationId !== null)
  );
}

/**
 * Milliseconds until the seller's connection may get another run for `use`, or `null` when it
 * may now: at most `limits` runs per hour and per day (`runCeiling` of them for background
 * work), counted in `automation_run` across every runner, restart, and phone, whoever each run
 * was for. A run that is a step of a change (`change`) also waits for room in the changes per
 * hour and per day, counted the same way among the change runs alone. A phone call that
 * continues a visit (`continues_session`: a send's read-back, a later page of a list read that
 * is one visit) is part of its run and doesn't count.
 */
export async function rateLimitWait(
  db: DbExecutor,
  key: { accountId: string; connectionId: string },
  limits: RunLimits,
  use: RunUse,
  change = false,
): Promise<number | null> {
  const changes = changeLimits(limits);
  const windows = [
    { ms: HOUR_MS, ceiling: runCeiling(limits.runsPerHour, use), changesOnly: false },
    { ms: DAY_MS, ceiling: runCeiling(limits.runsPerDay, use), changesOnly: false },
    // Only where the changes are fewer than the runs: elsewhere the windows above hold them.
    ...(change && changes.runsPerHour < limits.runsPerHour
      ? [{ ms: HOUR_MS, ceiling: runCeiling(changes.runsPerHour, use), changesOnly: true }]
      : []),
    ...(change && changes.runsPerDay < limits.runsPerDay
      ? [{ ms: DAY_MS, ceiling: runCeiling(changes.runsPerDay, use), changesOnly: true }]
      : []),
  ];
  let wait: number | null = null;
  for (const window of windows) {
    // The run that has to age out of the window before another fits under the ceiling.
    const { rows } = await sql<{ started_at: Date }>`
      select started_at from automation_run
      where account_id = ${key.accountId} and connection_id = ${key.connectionId}
        and not continues_session
        and started_at > now() - make_interval(secs => ${window.ms / 1000})
        and (${!window.changesOnly}
          or purpose = 'offer_response'
          or (purpose = 'operation' and operation_id is not null))
      order by started_at desc
      offset ${window.ceiling - 1} limit 1
    `.execute(db);
    const oldest = rows[0]?.started_at;
    if (oldest !== undefined) {
      const freesAt = oldest.getTime() + window.ms - Date.now();
      wait = Math.max(wait ?? 0, freesAt, 1_000);
    }
  }
  return wait;
}
