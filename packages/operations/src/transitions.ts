/**
 * The one place that changes an operation's status. Each change, in the caller's transaction:
 *
 * 1. is checked against the state machine (state-machine.ts);
 * 2. updates the row only if it is still in the status and attempt the caller read (a fencing
 *    check, so a stale worker can never overwrite a newer result);
 * 3. appends an `operation_event` with a redacted detail;
 * 4. schedules the operation's next step when the new status has one, and lets the next
 *    operation on the listing run when this one is settled.
 *
 * `succeeded` can only be set with a `SuccessProof` (evidence.ts).
 */
import { sql, type NotNull, type RawBuilder, type Selectable } from 'kysely';

import {
  jsonb,
  type DbTransaction,
  type JsonObject,
  type Marketplace,
  type MarketplaceOperationTable,
  type OperationKind,
  type OperationStatus,
} from '@listora/db';
import { recordFeatureTestRun, type MarketplaceFeature } from '@listora/marketplaces';
import { assertNever, redactForStorage } from '@listora/shared';

import type { SuccessProof } from './evidence.ts';
import { ConcurrentOperationChangeError, InvalidTransitionError } from './errors.ts';
import { OPERATION_PRIORITY, scheduleOperationJob } from './jobs.ts';
import { canTransition, isScheduled, isSettled } from './state-machine.ts';

/**
 * An operation on a listing Listora tracks: every one the engine runs or changes. One kept after
 * its item was deleted (`deleted_listing_id`, no `listing_id`) is history only, and settled: a
 * delete refuses while a change is in flight. Queries that load one for the engine filter on
 * `listing_id is not null` and narrow with ``Tracked``.
 */
export type OperationRow = Selectable<MarketplaceOperationTable> & { listing_id: string };

/** `$narrowType` for a query on tracked operations (``OperationRow``). */
export interface Tracked {
  listing_id: NotNull;
}

/** A user-readable reason, stored on the operation and in its event. */
export interface OperationError {
  code: string;
  message: string;
}

export type OperationChange =
  /** A step starts; its request may be sent from now on. Adds one attempt. */
  | { to: 'running' }
  /** The next attempt runs after `delayMs`. */
  | { to: 'retrying'; delayMs: number; error: OperationError; attempts?: number }
  /** The listing is read back after `delayMs` to learn the result. */
  | { to: 'verifying'; delayMs: number; error?: OperationError; attempts?: number }
  | { to: 'needs_user_action' }
  | { to: 'succeeded'; proof: SuccessProof; attempts?: number }
  | { to: 'failed'; error: OperationError; attempts?: number }
  /**
   * The user retries a failed operation: a fresh set of attempts, starting now. With `resend`,
   * the retry sends this content, and its read-back must show this state, instead of what the
   * operation was queued with (a failed listing that left nothing on the marketplace goes
   * again as the seller has it now, commands.ts); its history says so.
   */
  | { to: 'queued'; resend?: { content: JsonObject; desired: JsonObject } }
  | { to: 'canceled' };

/** Delists after a sale run ahead of routine changes on other listings. */
export function operationPriority(op: Pick<OperationRow, 'origin'>): number {
  return op.origin === 'auto_delist' ? OPERATION_PRIORITY.urgent : OPERATION_PRIORITY.normal;
}

export async function transitionOperation(
  trx: DbTransaction,
  op: OperationRow,
  change: OperationChange,
  detail: Record<string, unknown> = {},
): Promise<OperationRow> {
  if (!canTransition(op.status, change.to)) {
    throw new InvalidTransitionError(op.id, op.status, change.to);
  }
  const update = columnsFor(op, change);

  const updated = await trx
    .updateTable('marketplace_operation')
    .set(update.columns)
    .where('account_id', '=', op.account_id)
    .where('id', '=', op.id)
    .where('status', '=', op.status)
    .where('attempts', '=', op.attempts)
    .returningAll()
    .$narrowType<Tracked>()
    .executeTakeFirst();
  if (updated === undefined) throw new ConcurrentOperationChangeError(op.id);

  await trx
    .insertInto('operation_event')
    .values({
      account_id: op.account_id,
      operation_id: op.id,
      from_status: op.status,
      to_status: updated.status,
      attempt: updated.attempts,
      error_code: update.eventErrorCode,
      detail: jsonb(eventDetail({ ...detail, ...update.detail })),
    })
    .execute();

  if (isScheduled(updated.status)) {
    await scheduleOperationJob(trx, {
      accountId: updated.account_id,
      operationId: updated.id,
      listingId: updated.listing_id,
      priority: operationPriority(updated),
      runAt: updated.next_attempt_at,
    });
  }
  if (isSettled(updated.status)) await wakeNextOperation(trx, updated);
  await recordOperationTest(trx, updated);
  return updated;
}

/** The operations whose feature is shown only once it passed live (verified-features.md). */
const OPERATION_FEATURES: Partial<Record<OperationKind, MarketplaceFeature>> = {
  revise: 'revise',
  refresh: 'listing_refresh',
};

/**
 * A finished operation of a feature on only for Test mode goes in the owner's log
 * (docs/features/test-mode.md): passed with its read-back, or failed with its error.
 */
async function recordOperationTest(trx: DbTransaction, op: OperationRow): Promise<void> {
  // A price drop's price change is the price drops feature's run (docs/features/price-drops.md).
  const feature = op.origin === 'reprice_rule' ? 'price_drops' : OPERATION_FEATURES[op.kind];
  if (feature === undefined || (op.status !== 'succeeded' && op.status !== 'failed')) return;
  const listing = await trx
    .selectFrom('marketplace_listing')
    .select('marketplace')
    .where('account_id', '=', op.account_id)
    .where('id', '=', op.listing_id)
    .executeTakeFirst();
  if (listing === undefined) return;
  await recordFeatureTestRun(trx, {
    accountId: op.account_id,
    marketplace: listing.marketplace,
    feature,
    outcome: op.status === 'succeeded' ? 'passed' : 'failed',
    subjectId: op.id,
    errorCode: op.error_code,
    detail: op.error_message,
  });
}

/**
 * Moves a waiting operation's next attempt to now, keeping its status, attempts, and error
 * (an operator's try-now, commands.ts), with an event in its history and its job run at once.
 */
export async function attemptNow(
  trx: DbTransaction,
  op: OperationRow,
  detail: Record<string, unknown>,
): Promise<OperationRow> {
  const moved = await trx
    .updateTable('marketplace_operation')
    .set({ next_attempt_at: sql<Date>`now()` })
    .where('account_id', '=', op.account_id)
    .where('id', '=', op.id)
    .returningAll()
    .$narrowType<Tracked>()
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('operation_event')
    .values({
      account_id: op.account_id,
      operation_id: op.id,
      from_status: op.status,
      to_status: op.status,
      attempt: op.attempts,
      error_code: op.error_code,
      detail: jsonb(eventDetail(detail)),
    })
    .execute();
  await scheduleOperationJob(trx, {
    accountId: op.account_id,
    operationId: op.id,
    listingId: op.listing_id,
    priority: operationPriority(op),
    runAt: moved.next_attempt_at,
  });
  return moved;
}

/**
 * When the seller deletes an item (docs/features/items.md, Deleting an item), moves the operations
 * of its listings onto those listings' `deleted_listing` rows, which the caller has written, so
 * their history outlives the listings. It changes no status, evidence, or attempt: every one is
 * settled by then, and the listing's delete then clears its `listing_id`.
 */
export async function keepDeletedItemOperations(
  trx: DbTransaction,
  target: { accountId: string; itemId: string },
): Promise<void> {
  await trx
    .updateTable('marketplace_operation')
    .set((eb) => ({ deleted_listing_id: eb.ref('listing_id').$castTo<string>() }))
    .where('account_id', '=', target.accountId)
    .where('listing_id', 'in', (eb) =>
      eb
        .selectFrom('marketplace_listing')
        .select('id')
        .where('account_id', '=', target.accountId)
        .where('item_id', '=', target.itemId),
    )
    .execute();
}

/**
 * Moves the operations of the account's listings on `marketplace` onto those listings'
 * `deleted_listing` rows, which the caller has written, so their history outlives the listings
 * (the listing's delete then clears `listing_id`). Every one is settled by then
 * (`settleUnlinkedOperations`, unlinked.ts).
 */
export async function keepUnlinkedOperations(
  trx: DbTransaction,
  target: { accountId: string; marketplace: Marketplace },
): Promise<void> {
  await trx
    .updateTable('marketplace_operation')
    .set((eb) => ({ deleted_listing_id: eb.ref('listing_id').$castTo<string>() }))
    .where('account_id', '=', target.accountId)
    .where('listing_id', 'in', (eb) =>
      eb
        .selectFrom('marketplace_listing')
        .select('id')
        .where('account_id', '=', target.accountId)
        .where('marketplace', '=', target.marketplace),
    )
    .execute();
}

/** Stores a detail object as JSON with credentials removed (`redactForStorage`). */
export function eventDetail(detail: Record<string, unknown>): JsonObject {
  const redacted = redactForStorage(detail);
  return typeof redacted === 'object' && redacted !== null && !Array.isArray(redacted)
    ? redacted
    : {};
}

/**
 * Lets the oldest operation that is waiting behind this one on the same listing run now, instead
 * of at its next periodic recheck.
 */
export async function wakeNextOperation(trx: DbTransaction, op: OperationRow): Promise<void> {
  const next = await trx
    .selectFrom('marketplace_operation')
    .selectAll()
    .where('listing_id', 'is not', null)
    .$narrowType<Tracked>()
    .where('account_id', '=', op.account_id)
    .where('listing_id', '=', op.listing_id)
    .where('status', '=', 'queued')
    .where('id', '<>', op.id)
    .orderBy('created_at')
    .orderBy('id')
    .limit(1)
    .executeTakeFirst();
  if (next === undefined) return;
  await scheduleOperationJob(trx, {
    accountId: next.account_id,
    operationId: next.id,
    listingId: next.listing_id,
    priority: operationPriority(next),
    runAt: null,
  });
}

interface ColumnUpdate {
  columns: {
    status: OperationStatus;
    attempts: number;
    next_attempt_at: RawBuilder<Date> | null;
    success_evidence?: SuccessProof['evidence'] | null;
    error_code?: string | null;
    error_message?: string | null;
    /** Only a retry that sends the listing as it is now replaces these. */
    content?: RawBuilder<JsonObject>;
    desired?: RawBuilder<JsonObject>;
  };
  eventErrorCode: string | null;
  detail: Record<string, unknown>;
}

function columnsFor(op: OperationRow, change: OperationChange): ColumnUpdate {
  const cleared = { success_evidence: null, error_code: null, error_message: null };
  switch (change.to) {
    case 'running':
      // The last error stays visible while the next attempt runs.
      return {
        columns: { status: 'running', attempts: op.attempts + 1, next_attempt_at: null },
        eventErrorCode: null,
        detail: {},
      };
    case 'retrying':
    case 'verifying':
      return {
        columns: {
          status: change.to,
          attempts: change.attempts ?? op.attempts,
          next_attempt_at: sql<Date>`now() + make_interval(secs => ${change.delayMs / 1000})`,
          ...cleared,
          ...(change.error === undefined
            ? {}
            : { error_code: change.error.code, error_message: change.error.message }),
        },
        eventErrorCode: change.error?.code ?? null,
        detail: {
          delayMs: change.delayMs,
          ...(change.error === undefined ? {} : { error: change.error }),
        },
      };
    case 'needs_user_action':
      return {
        columns: {
          status: 'needs_user_action',
          attempts: op.attempts,
          next_attempt_at: null,
          ...cleared,
        },
        eventErrorCode: null,
        detail: {},
      };
    case 'succeeded':
      return {
        columns: {
          status: 'succeeded',
          attempts: change.attempts ?? op.attempts,
          next_attempt_at: null,
          ...cleared,
          success_evidence: change.proof.evidence,
        },
        eventErrorCode: null,
        detail: change.proof.detail,
      };
    case 'failed':
      return {
        columns: {
          status: 'failed',
          attempts: change.attempts ?? op.attempts,
          next_attempt_at: null,
          ...cleared,
          error_code: change.error.code,
          error_message: change.error.message,
        },
        eventErrorCode: change.error.code,
        detail: { error: change.error },
      };
    case 'queued':
      return {
        columns: {
          status: 'queued',
          attempts: 0,
          next_attempt_at: sql<Date>`now()`,
          ...cleared,
          ...(change.resend === undefined
            ? {}
            : { content: jsonb(change.resend.content), desired: jsonb(change.resend.desired) }),
        },
        eventErrorCode: null,
        detail: change.resend === undefined ? {} : { content: 'current' },
      };
    case 'canceled':
      return {
        columns: { status: 'canceled', attempts: op.attempts, next_attempt_at: null, ...cleared },
        eventErrorCode: null,
        detail: {},
      };
    default:
      return assertNever(change, 'operation change');
  }
}

/** A withdrawn operation as it was (`withdrawOperation`), to be put back (`reinstateWithdrawn`). */
export interface WithdrawnOperation {
  operationId: string;
  status: 'failed' | 'needs_user_action';
  attempts: number;
  /** Why it had failed; null for one that waited for the user. */
  error: OperationError | null;
}

/**
 * Puts a withdrawn operation back as it was: the seller undid the answer that withdrew it
 * (docs/features/shop-removal.md, "Undoing an answer"). It is the one way out of `canceled`, and it
 * runs nothing: a failed post is failed again, with its reason and its Retry, and one that
 * waited for her waits again. Nothing is put back when the operation is not canceled any more,
 * or is gone; returns whether it was.
 */
export async function reinstateWithdrawn(
  trx: DbTransaction,
  accountId: string,
  was: WithdrawnOperation,
): Promise<boolean> {
  const failed = was.status === 'failed';
  const back = await trx
    .updateTable('marketplace_operation')
    .set({
      status: was.status,
      attempts: was.attempts,
      next_attempt_at: null,
      error_code: failed ? (was.error?.code ?? 'not_posted') : null,
      error_message: failed ? (was.error?.message ?? 'This post did not go up.') : null,
    })
    .where('account_id', '=', accountId)
    .where('id', '=', was.operationId)
    .where('status', '=', 'canceled')
    .where('listing_id', 'is not', null)
    .returning('id')
    .executeTakeFirst();
  if (back === undefined) return false;
  await trx
    .insertInto('operation_event')
    .values({
      account_id: accountId,
      operation_id: was.operationId,
      from_status: 'canceled',
      to_status: was.status,
      attempt: was.attempts,
      error_code: failed ? (was.error?.code ?? 'not_posted') : null,
      detail: jsonb(eventDetail({ action: 'reinstate', reason: 'answer_undone' })),
    })
    .execute();
  return true;
}

/**
 * Takes canceled delists out of their run: the sale the run is of turned out to be another
 * item's, so ending these listings was never part of it. They stay in their listings' history.
 */
export async function leaveDelistRun(
  trx: DbTransaction,
  accountId: string,
  operationIds: readonly string[],
): Promise<void> {
  if (operationIds.length === 0) return;
  await trx
    .updateTable('marketplace_operation')
    .set({ delist_run_id: null })
    .where('account_id', '=', accountId)
    .where('id', 'in', [...operationIds])
    .where('status', '=', 'canceled')
    .execute();
}
