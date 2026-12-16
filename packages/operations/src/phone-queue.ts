/**
 * Operation steps handed to the phone (docs/features/phone-execution.md). A connection whose
 * automated steps run on the phone (`marketplace_connection.runs_on`) gets each such step as a
 * `phone_work` row instead of a browser runner job. The operation keeps its status and its job:
 * the job only rechecks, every `recheckMs`, that the row is there, that a phone run of it still
 * holds its lease (a run whose lease ran out stopped mid-step and is recovered like any
 * interrupted step), and that it has not waited longer than `maxWaitMs`, after which it fails
 * with a Retry. The phone claims the row through the API, runs the step (executor.ts, with the
 * phone as its host), and the row goes when the step's result is recorded.
 */
import { sql } from 'kysely';

import type { DbExecutor, DbTransaction, Marketplace } from '@listora/db';

import { OPERATION_PRIORITY, scheduleOperationJob } from './jobs.ts';
import { UNFINISHED_STATUSES } from './state-machine.ts';
import { attemptNow, type OperationRow, type Tracked } from './transitions.ts';

export interface PhoneQueueSettings {
  /** How often the worker looks at an operation waiting for the phone (default 15 minutes). */
  recheckMs: number;
  /** How long an operation may wait for the phone before it fails, with a Retry (24 hours). */
  maxWaitMs: number;
}

export const DEFAULT_PHONE_QUEUE: PhoneQueueSettings = {
  recheckMs: 15 * 60_000,
  maxWaitMs: 24 * 3_600_000,
};

/**
 * A delist after a sale goes ahead of everything else that waits for the device: the item is
 * still for sale there. The check of a session the seller just linked comes next (-20), then
 * sale checks (-5), routine changes (0), and reads that decide nothing (5 and up); phone work
 * runs lowest first, as jobs do. In the job queue the same delist is `OPERATION_PRIORITY.urgent`
 * (-10), behind the trust metrics' job, whose minute no queue of operations may delay.
 */
export const PHONE_AFTER_SALE_PRIORITY = -30;

/** Where the operation's step goes among the work that waits for the device. */
export function phoneOperationPriority(op: Pick<OperationRow, 'origin'>): number {
  return op.origin === 'auto_delist' ? PHONE_AFTER_SALE_PRIORITY : OPERATION_PRIORITY.normal;
}

/** The error of an operation that waited for the phone too long. */
export const PHONE_UNAVAILABLE_ERROR = 'phone_unavailable';

export interface PhoneWorkState {
  id: string;
  waitingSince: Date;
  /** Until when a phone run of it holds; `null` while it waits. */
  leaseExpiresAt: Date | null;
}

/** The operation's phone work, if it has some, locked. */
export async function phoneWorkOf(
  trx: DbTransaction,
  op: Pick<OperationRow, 'account_id' | 'id'>,
): Promise<PhoneWorkState | undefined> {
  const row = await trx
    .selectFrom('phone_work')
    .select(['id', 'waiting_since', 'lease_expires_at'])
    .where('account_id', '=', op.account_id)
    .where('operation_id', '=', op.id)
    .forUpdate()
    .executeTakeFirst();
  return row === undefined
    ? undefined
    : { id: row.id, waitingSince: row.waiting_since, leaseExpiresAt: row.lease_expires_at };
}

/**
 * Hands the operation's next step to the phone: its `phone_work` row, waiting since now unless
 * it already waits. Returns since when it waits.
 */
export async function queueOperationForPhone(
  trx: DbTransaction,
  op: Pick<OperationRow, 'account_id' | 'id'>,
  target: { connectionId: string; marketplace: Marketplace; priority: number },
): Promise<Date> {
  await trx
    .insertInto('phone_work')
    .values({
      account_id: op.account_id,
      connection_id: target.connectionId,
      marketplace: target.marketplace,
      purpose: 'operation',
      operation_id: op.id,
      priority: target.priority,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['account_id', 'operation_id'])
        .where('operation_id', 'is not', null)
        .doUpdateSet({ priority: target.priority }),
    )
    .execute();
  const row = await trx
    .selectFrom('phone_work')
    .select('waiting_since')
    .where('account_id', '=', op.account_id)
    .where('operation_id', '=', op.id)
    .executeTakeFirstOrThrow();
  return row.waiting_since;
}

/** Removes the operation's phone work (its step went elsewhere, or was recorded). */
export async function removePhoneWork(
  executor: DbExecutor,
  op: Pick<OperationRow, 'account_id' | 'id'>,
): Promise<void> {
  await executor
    .deleteFrom('phone_work')
    .where('account_id', '=', op.account_id)
    .where('operation_id', '=', op.id)
    .execute();
}

/** Since when each of the operations waits for the phone, for those that do. */
export async function phoneWaits(
  executor: DbExecutor,
  accountId: string,
  operationIds: readonly string[],
): Promise<Map<string, PhoneWait>> {
  if (operationIds.length === 0) return new Map();
  const rows = await executor
    .selectFrom('phone_work')
    .select([
      'operation_id',
      'waiting_since',
      sql<boolean>`lease_expires_at is not null and lease_expires_at > now()`.as('running'),
    ])
    .where('account_id', '=', accountId)
    .where('operation_id', 'in', [...operationIds])
    .execute();
  return new Map(
    rows.flatMap((row) =>
      row.operation_id === null
        ? []
        : [[row.operation_id, { since: row.waiting_since, running: row.running }]],
    ),
  );
}

/** An operation step handed to the phone, as the status display shows it. */
export interface PhoneWait {
  since: Date;
  /** The phone is running it now. */
  running: boolean;
}

/**
 * The connection's operation steps that wait for the phone and are not being run there go back
 * to the engine now (the connection's steps run in the cloud again), which hands each to the
 * browser runner.
 */
export async function releasePhoneOperations(
  trx: DbTransaction,
  connection: { accountId: string; connectionId: string },
): Promise<number> {
  const released = await trx
    .deleteFrom('phone_work')
    .where('account_id', '=', connection.accountId)
    .where('connection_id', '=', connection.connectionId)
    .where('purpose', '=', 'operation')
    .where((eb) =>
      eb.or([eb('lease_expires_at', 'is', null), eb('lease_expires_at', '<=', sql<Date>`now()`)]),
    )
    .returning('operation_id')
    .execute();
  for (const { operation_id: operationId } of released) {
    if (operationId === null) continue;
    const op = await trx
      .selectFrom('marketplace_operation')
      .select(['account_id', 'id', 'listing_id', 'origin'])
      .where('account_id', '=', connection.accountId)
      .where('id', '=', operationId)
      .where('listing_id', 'is not', null)
      .$narrowType<Tracked>()
      .executeTakeFirst();
    if (op === undefined) continue;
    await scheduleOperationJob(trx, {
      accountId: op.account_id,
      operationId: op.id,
      listingId: op.listing_id,
      priority: op.origin === 'auto_delist' ? OPERATION_PRIORITY.urgent : OPERATION_PRIORITY.normal,
      runAt: null,
    });
  }
  return released.length;
}

/**
 * While the seller has Listora open on the phone, its waiting changes do not wait out their
 * backoff (docs/features/phone-execution.md, "While the app is open"): one waiting to be sent
 * again or checked again runs once this long has passed since its last step, so two read-backs
 * of a change stay this far apart.
 */
export const OPEN_APP_GAP_MS = 3_000;

/**
 * Error codes of a wait that is pacing rather than backoff: the marketplace said to slow down
 * (a 429), or Listora paces the seller's runs or another run holds the session. Those waits are
 * kept even while the app is open.
 */
export const PACED_ERROR_CODES = ['rate_limited', 'automation_paced', 'automation_busy'];

/** The device's operations that run on it: their listing's connection runs on this phone. */
function deviceOperations(executor: DbExecutor, device: PhoneDevice) {
  return executor
    .selectFrom('marketplace_operation as op')
    .innerJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'op.account_id')
        .onRef('listing.id', '=', 'op.listing_id'),
    )
    .innerJoin('marketplace_connection as connection', (join) =>
      join
        .onRef('connection.account_id', '=', 'listing.account_id')
        .onRef('connection.id', '=', 'listing.connection_id'),
    )
    .where('op.account_id', '=', device.accountId)
    .where('connection.runs_on', '=', 'phone')
    .where('connection.phone_device_id', '=', device.deviceId);
}

export interface PhoneDevice {
  accountId: string;
  deviceId: string;
}

/**
 * The open app's claim: every change of the device's waiting to be sent or checked again whose
 * last step is `OPEN_APP_GAP_MS` behind runs now, as Try now would run it (its history records
 * it), unless its wait is pacing. Returns how many it moved.
 */
export async function runWaitingPhoneOperationsNow(
  trx: DbTransaction,
  device: PhoneDevice,
): Promise<number> {
  const waiting = await deviceOperations(trx, device)
    .selectAll('op')
    .$narrowType<Tracked>()
    .where('op.status', 'in', ['retrying', 'verifying'])
    .where('op.next_attempt_at', '>', sql<Date>`now()`)
    .where(
      'op.updated_at',
      '<=',
      sql<Date>`now() - make_interval(secs => ${OPEN_APP_GAP_MS / 1000})`,
    )
    .where((eb) =>
      eb.or([eb('op.error_code', 'is', null), eb('op.error_code', 'not in', PACED_ERROR_CODES)]),
    )
    .orderBy('op.next_attempt_at')
    .limit(20)
    .forUpdate('op')
    .skipLocked()
    .execute();
  for (const op of waiting) await attemptNow(trx, op, { action: 'try_now', reason: 'app_open' });
  return waiting.length;
}

/**
 * When the device's next change is due to reach it (`null` when none is): the soonest due time
 * of its changes that the engine has not handed to the phone yet. While the app is open, a
 * change waiting out a backoff is due once its last step is `OPEN_APP_GAP_MS` behind
 * (`runWaitingPhoneOperationsNow`). A change that was due more than `staleMs` ago and still
 * isn't handed over waits for its own job, not for the app's next look.
 */
export async function nextPhoneOperationDue(
  executor: DbExecutor,
  device: PhoneDevice,
  options: { open: boolean; staleMs: number },
): Promise<Date | null> {
  const scheduled = sql<Date>`coalesce(op.next_attempt_at, op.updated_at)`;
  const openDue = sql<Date>`least(${scheduled}, op.updated_at + make_interval(secs => ${OPEN_APP_GAP_MS / 1000}))`;
  const due = options.open
    ? sql<Date>`case when op.status in ('retrying', 'verifying') and (op.error_code is null or op.error_code not in (${sql.join(PACED_ERROR_CODES)})) then ${openDue} else ${scheduled} end`
    : scheduled;
  const found = await deviceOperations(executor, device)
    .select(sql<Date | null>`min(${due})`.as('due'))
    .where('op.status', 'in', ['queued', 'retrying', 'verifying'])
    .where(scheduled, '>', sql<Date>`now() - make_interval(secs => ${options.staleMs / 1000})`)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('phone_work as work')
            .select('work.id')
            .whereRef('work.account_id', '=', 'op.account_id')
            .whereRef('work.operation_id', '=', 'op.id'),
        ),
      ),
    )
    // A change behind an older unfinished one on its listing waits for that one.
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_operation as older')
            .select('older.id')
            .whereRef('older.account_id', '=', 'op.account_id')
            .whereRef('older.listing_id', '=', 'op.listing_id')
            .where('older.status', 'in', [...UNFINISHED_STATUSES])
            .where(sql<boolean>`(older.created_at, older.id) < (op.created_at, op.id)`),
        ),
      ),
    )
    .executeTakeFirst();
  return found?.due ?? null;
}
