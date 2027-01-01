import { sql, type Selectable } from 'kysely';

import type { DbExecutor, JsonObject, JsonValue, OperationEventTable } from '@listora/db';

import type { OperationRow } from './transitions.ts';

/**
 * Whether any step of the operation started under a mode other than assisted (the API, or the
 * browser runner), so its request may have reached the marketplace. A `running` event without a
 * recorded mode counts.
 */
export async function wasSentThroughApi(
  executor: DbExecutor,
  op: Pick<OperationRow, 'account_id' | 'id'>,
): Promise<boolean> {
  const event = await executor
    .selectFrom('operation_event')
    .select('id')
    .where('account_id', '=', op.account_id)
    .where('operation_id', '=', op.id)
    .where('to_status', '=', 'running')
    .where(sql<string | null>`detail->>'mode'`, 'is distinct from', 'assisted')
    .limit(1)
    .executeTakeFirst();
  return event !== undefined;
}

/** Codes of a send whose session never opened: Listora was pacing it, or another run held it. */
const NEVER_OPENED_CODES: readonly string[] = ['automation_paced', 'automation_busy'];

/**
 * Whether an earlier send of the operation may have changed the listing on the marketplace, from
 * the result each send recorded. A send changed nothing for certain when its step says so: it
 * sent nothing (`sent: false`, or the read before it could not run), the marketplace refused it,
 * or it stopped in a way that tells (an automated script that stopped before any step that
 * changes the listing, `excerpt.mutated: false`, or a session that never opened). Every other
 * send may have: a confirmed or unknown result, a temporary failure that can hide an applied
 * change (a 5xx), a task for the user (they may have done it), and a step that never recorded
 * its result (it was interrupted).
 */
export async function mayHaveSentBefore(
  executor: DbExecutor,
  op: Pick<OperationRow, 'account_id' | 'id'>,
): Promise<boolean> {
  return anySendMayHaveChanged(executor, op, (detail) => changedNothing(detail, false));
}

/**
 * Whether the listing may be on the marketplace from an earlier send of the operation, for a
 * retry that would send the listing as the seller has it now (`retryOperation`). It is
 * `mayHaveSentBefore`, except that a send whose script itself answered "not yet" changed nothing
 * either: the marketplace took nothing and the script saw it (Depop marked the form at Post and
 * stayed on it, `form_not_ready`). The step that follows such a send still reads the listing
 * back first (`mayHaveSentBefore`): a look that costs little. What is sent after it is another
 * matter, since the listing as it was first queued may be the very thing the seller corrected.
 */
export async function mayBeOnMarketplace(
  executor: DbExecutor,
  op: Pick<OperationRow, 'account_id' | 'id'>,
): Promise<boolean> {
  return anySendMayHaveChanged(executor, op, (detail) => changedNothing(detail, true));
}

/**
 * `mayBeOnMarketplace` for several operations of one account in one read: the ids of those that
 * may be there (a list of failed listings asks it of a whole page).
 */
export async function operationsMaybeOnMarketplace(
  executor: DbExecutor,
  accountId: string,
  operationIds: readonly string[],
): Promise<Set<string>> {
  const maybe = new Set<string>();
  if (operationIds.length === 0) return maybe;
  const events = await executor
    .selectFrom('operation_event')
    .select(['operation_id', 'from_status', 'to_status', 'detail'])
    .where('account_id', '=', accountId)
    .where('operation_id', 'in', operationIds)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const byOperation = new Map<string, SendEvent[]>();
  for (const event of events) {
    const own = byOperation.get(event.operation_id) ?? [];
    own.push(event);
    byOperation.set(event.operation_id, own);
  }
  for (const [operationId, own] of byOperation) {
    if (sendMayHaveChanged(own, (detail) => changedNothing(detail, true))) maybe.add(operationId);
  }
  return maybe;
}

/** What a step's history entry says of a send: the statuses it moved between, and its record. */
type SendEvent = Pick<Selectable<OperationEventTable>, 'from_status' | 'to_status' | 'detail'>;

async function anySendMayHaveChanged(
  executor: DbExecutor,
  op: Pick<OperationRow, 'account_id' | 'id'>,
  changedNothing: (detail: JsonObject) => boolean,
): Promise<boolean> {
  const events = await executor
    .selectFrom('operation_event')
    .select(['from_status', 'to_status', 'detail'])
    .where('account_id', '=', op.account_id)
    .where('operation_id', '=', op.id)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return sendMayHaveChanged(events, changedNothing);
}

/** Whether any send in an operation's history, oldest first, may have changed the listing. */
function sendMayHaveChanged(
  events: readonly SendEvent[],
  changedNothing: (detail: JsonObject) => boolean,
): boolean {
  // A send under way: its step started (`running`) and has not recorded its result yet.
  let sending = false;
  for (const event of events) {
    if (sending && event.from_status === 'running') {
      if (!changedNothing(event.detail)) return true;
      sending = false;
    }
    if (event.to_status === 'running') {
      if (sending) return true;
      sending = event.detail['step'] !== 'check';
    }
  }
  return sending;
}

/**
 * Whether a send step's recorded result shows it changed nothing on the marketplace. With
 * `trustNotYet`, a script's own "not yet" (`excerpt.result`) counts as that too.
 */
function changedNothing(detail: JsonObject, trustNotYet: boolean): boolean {
  if (detail['step'] !== 'send') return false;
  // A send to several listings (an end of a pending and a verified id) records each one's.
  const targets = detail['targets'];
  if (Array.isArray(targets)) {
    return targets.every((target) => {
      const each = objectOf(target);
      return each !== undefined && changedNothing(each, trustNotYet);
    });
  }
  if (detail['sent'] === false) return true;
  const outcome = objectOf(detail['outcome']);
  if (outcome === undefined) {
    // The read before the send decided nothing (it failed, or must be repeated): nothing was sent.
    return objectOf(detail['precheck']) !== undefined;
  }
  const type = outcome['type'];
  if (type === 'rejected') return true;
  if (type !== 'transient') return false;
  const code = outcome['code'];
  const excerpt = objectOf(detail['excerpt']);
  return (
    (typeof code === 'string' && NEVER_OPENED_CODES.includes(code)) ||
    excerpt?.['mutated'] === false ||
    (trustNotYet && excerpt?.['result'] === 'not_yet')
  );
}

function objectOf(value: JsonValue | undefined): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : undefined;
}
