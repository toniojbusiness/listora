/**
 * The import as a worker job (`account_import`): it reads a copy staged under a private prefix
 * of the photo storage, checks it, and either reports what it would load (`check`) or loads it
 * (`load`). The operator's command queues it and reads its outcome, because only the worker
 * reaches the storage (docs/features/account-import.md, Running it).
 *
 * A refusal (a copy that is not whole, an account that is not empty) is an outcome, recorded on
 * the account and not thrown: trying again would only read the whole copy again to the same
 * end. Only an outage throws, and the queue tries the job again.
 */
import { addJob, jsonb } from '@listora/db';
import type { Db, DbExecutor, JsonObject } from '@listora/db';
import { graphilePhotoJobs } from '@listora/photos';
import type { PhotoJobQueue } from '@listora/photos';
import type { Logger } from '@listora/shared';
import type { ObjectStorage } from '@listora/storage';
import { sql } from 'kysely';

import { parseCopy } from './copy.ts';
import { CopyFormatError } from './json.ts';
import { accountNumbers, IMPORT_ACTIONS, ImportRefused, loadCopy } from './load.ts';
import type { Refusal } from './load.ts';
import { planImport } from './plan.ts';
import type { ImportNumbers, ImportPlan } from './plan.ts';
import { isRunId, stagingPrefix, storageSource, verifyCopy } from './source.ts';

export const ACCOUNT_IMPORT_TASK = 'account_import';

export const IMPORT_MODES = ['check', 'load'] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];

export interface AccountImportPayload {
  /** Names the staged copy: its files are under `uploads/import/<runId>/`. */
  runId: string;
  /** The account to load into, by id, so no address is written into a job or a log. */
  accountId: string;
  /** `check` reads and reports and writes nothing but its report; `load` loads. */
  mode: ImportMode;
  /** The SHA-256 of the copy's manifest as the operator has it; checked when given. */
  manifestSha256?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export function isAccountImportPayload(value: unknown): value is AccountImportPayload {
  if (typeof value !== 'object' || value === null) return false;
  const { runId, accountId, mode, manifestSha256 } = value as Record<string, unknown>;
  return (
    typeof runId === 'string' &&
    isRunId(runId) &&
    typeof accountId === 'string' &&
    UUID.test(accountId) &&
    IMPORT_MODES.some((known) => known === mode) &&
    (manifestSha256 === undefined ||
      (typeof manifestSha256 === 'string' && SHA256.test(manifestSha256)))
  );
}

/** One pending job per run: queueing a run again replaces the one that waits. */
export function accountImportJobKey(runId: string): string {
  return `account_import:${runId}`;
}

/** Queues the job on the caller's connection. */
export async function queueAccountImport(
  executor: DbExecutor,
  payload: AccountImportPayload,
): Promise<void> {
  if (!isAccountImportPayload(payload)) throw new RangeError('not an account import to queue');
  await addJob(executor, {
    task: ACCOUNT_IMPORT_TASK,
    payload: {
      runId: payload.runId,
      accountId: payload.accountId,
      mode: payload.mode,
      ...(payload.manifestSha256 === undefined ? {} : { manifestSha256: payload.manifestSha256 }),
    },
    jobKey: accountImportJobKey(payload.runId),
  });
}

export interface AccountImportDependencies {
  db: Db;
  storage: ObjectStorage;
  logger: Logger;
  /** Defaults to the worker's own photo queue; tests record the jobs instead. */
  photoJobs?: PhotoJobQueue;
}

export type ImportOutcome =
  | { result: 'checked'; plan: ImportPlan }
  | { result: 'loaded' | 'already_loaded'; plan: ImportPlan }
  | { result: 'refused'; refusal: Refusal; details: readonly string[] };

/** What a check or a refusal tells the operator: kinds and counts, never a value of the copy. */
function planReport(plan: ImportPlan): JsonObject {
  return {
    counts: { ...plan.numbers.counts },
    countChecks: plan.countChecks.map((check) => ({ ...check })),
    itemsByStatus: { ...plan.numbers.itemsByStatus },
    // Counts only: what the sales came to is the seller's, and is never recorded or printed.
    standing: {
      salesCount: plan.numbers.standing.salesCount,
      itemsSold: plan.numbers.standing.itemsSold,
    },
    switchedOff: { ...plan.switchedOff },
    listingsMidOperation: plan.listingsMidOperation,
    notLoaded: plan.notLoaded.map((entry) => ({ ...entry })),
    problems: [...plan.problems],
  };
}

/** Records an outcome on the account; an account that does not exist has nowhere to keep it. */
async function record(
  deps: AccountImportDependencies,
  payload: AccountImportPayload,
  action: string,
  changes: JsonObject,
): Promise<void> {
  const account = await deps.db
    .selectFrom('account')
    .select('id')
    .where('id', '=', payload.accountId)
    .executeTakeFirst();
  if (account === undefined) return;
  await deps.db
    .insertInto('audit_log')
    .values({
      account_id: payload.accountId,
      actor_kind: 'system',
      action,
      changes: jsonb({ run: payload.runId, mode: payload.mode, ...changes }),
    })
    .execute();
}

/** Deletes every file staged for the run; `list` returns a page at a time, so until none is left. */
export async function deleteStagedCopy(storage: ObjectStorage, runId: string): Promise<number> {
  const prefix = stagingPrefix(runId);
  let deleted = 0;
  for (;;) {
    const keys = await storage.list(prefix);
    if (keys.length === 0) return deleted;
    for (let at = 0; at < keys.length; at += 8) {
      await Promise.all(keys.slice(at, at + 8).map((key) => storage.delete(key)));
    }
    deleted += keys.length;
  }
}

/** Runs one import job to its outcome. Throws only for an outage (the queue tries again). */
export async function runAccountImport(
  deps: AccountImportDependencies,
  payload: AccountImportPayload,
): Promise<ImportOutcome> {
  const log = deps.logger.child({ runId: payload.runId, accountId: payload.accountId });
  const source = storageSource(deps.storage, stagingPrefix(payload.runId));
  try {
    const copy = parseCopy(
      await verifyCopy(
        source,
        payload.manifestSha256 === undefined ? {} : { manifestSha256: payload.manifestSha256 },
      ),
    );
    const plan = planImport(copy);
    if (payload.mode === 'check') {
      await record(deps, payload, IMPORT_ACTIONS.checked, {
        manifestSha256: copy.manifestSha256,
        ...planReport(plan),
      });
      log.info(
        { counts: plan.numbers.counts, problems: plan.problems.length },
        'account import: copy checked',
      );
      return { result: 'checked', plan };
    }
    const result = await loadCopy(
      { db: deps.db, storage: deps.storage, photoJobs: deps.photoJobs ?? graphilePhotoJobs },
      { accountId: payload.accountId, runId: payload.runId, copy, plan, source },
    );
    // The account holds the copy; the staged files have done their work.
    const deleted = await deleteStagedCopy(deps.storage, payload.runId);
    log.info(
      { counts: plan.numbers.counts, stagedFilesDeleted: deleted },
      result === 'loaded'
        ? 'account import: loaded'
        : 'account import: this copy was loaded before',
    );
    return { result, plan };
  } catch (error) {
    const refused =
      error instanceof ImportRefused
        ? { refusal: error.refusal, details: error.details }
        : error instanceof CopyFormatError
          ? { refusal: 'copy_not_whole' as const, details: [error.message] }
          : undefined;
    if (refused === undefined) throw error;
    await record(deps, payload, IMPORT_ACTIONS.refused, {
      refusal: refused.refusal,
      details: [...refused.details],
    });
    log.warn({ refusal: refused.refusal, details: refused.details }, 'account import: refused');
    return { result: 'refused', ...refused };
  }
}

/** One recorded outcome of an import, newest first in `ImportStatus.outcomes`. */
export interface RecordedOutcome {
  action: string;
  at: Date;
  report: JsonObject;
}

export interface ImportStatus {
  /** Whether a job of the run still waits or runs, and the error of its last try, if any. */
  job: { attempts: number; lastError: string | null; running: boolean } | undefined;
  outcomes: RecordedOutcome[];
  /** What the account holds now. */
  numbers: ImportNumbers;
  itemsToSort: number;
  clients: number;
  pickups: number;
  photosByStatus: Record<string, number>;
}

/** The state of a run and of the account it loads, read from the database alone. */
export async function importStatus(
  db: Db,
  accountId: string,
  runId: string,
): Promise<ImportStatus> {
  const [job, outcomes, numbers, sorting, photos] = await Promise.all([
    sql<{ attempts: number; last_error: string | null; locked_at: Date | null }>`
      select attempts, last_error, locked_at from graphile_worker.jobs
      where key = ${accountImportJobKey(runId)}`.execute(db),
    db
      .selectFrom('audit_log')
      .select(['action', 'created_at', 'changes'])
      .where('account_id', '=', accountId)
      .where('action', 'in', Object.values(IMPORT_ACTIONS))
      .where(sql<string>`changes->>'run'`, '=', runId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(10)
      .execute(),
    accountNumbers(db, accountId),
    sql<{ to_sort: number; clients: number; pickups: number }>`
      select
        (select count(*) from inventory_item
          where account_id = ${accountId} and ownership = 'unsorted')::bigint as to_sort,
        (select count(*) from client where account_id = ${accountId})::bigint as clients,
        (select count(*) from client_pickup where account_id = ${accountId})::bigint as pickups
    `.execute(db),
    sql<{ status: string; count: number }>`
      select status, count(*)::bigint as count from photo
      where account_id = ${accountId} group by status`.execute(db),
  ]);
  const waiting = job.rows[0];
  const counts = sorting.rows[0];
  return {
    job:
      waiting === undefined
        ? undefined
        : {
            attempts: waiting.attempts,
            lastError: waiting.last_error,
            running: waiting.locked_at !== null,
          },
    outcomes: outcomes.map((row) => ({
      action: row.action,
      at: row.created_at,
      report: row.changes,
    })),
    numbers,
    itemsToSort: counts?.to_sort ?? 0,
    clients: counts?.clients ?? 0,
    pickups: counts?.pickups ?? 0,
    photosByStatus: Object.fromEntries(photos.rows.map((row) => [row.status, row.count])),
  };
}
