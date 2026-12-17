/**
 * Client codes (docs/features/clients.md): the code the seller sees on a client's item, the
 * client's letters and a number of the client's own, `JR044`. The account's system code
 * (`sku`, sku.ts) stays what the machines use.
 *
 * **The next code** of a client is the code after the highest one its items have, whatever
 * became of those items (for sale, sold, shipped, archived, given back). It is worked out from
 * the items each time and stored nowhere, so it cannot run ahead of them: a code that leaves
 * its item (the item moved to another owner, deleted, or given another code) is the next code
 * again when it was the highest. A code already in use is never offered (`nextClientCodes`).
 *
 * Every function that gives out a code takes the client's row lock first, so the codes of one
 * client are handed out one after another: unique, and gapless unless the seller types a code
 * that skips ahead.
 */
import { sql } from 'kysely';

import type { DbExecutor, DbTransaction } from './database.ts';
import { CLIENT_COLORS, type ClientColor } from './values.ts';

/** The letters a client's codes start with: 2 to 4 capitals. */
export const CLIENT_CODE_LETTERS_PATTERN = /^[A-Z]{2,4}$/;
/** A whole code: the letters, then the number in 3 digits, or more without a leading zero. */
export const CLIENT_CODE_PATTERN = /^([A-Z]{2,4})([0-9]{3}|[1-9][0-9]{3,5})$/;
/** The last number a client's counter can give out. */
export const MAX_CLIENT_CODE_NUMBER = 999_999;
/** The last number an account's client counter can give out. */
export const MAX_CLIENT_NUMBER = 999_999;
/** An account has at most this many clients, so the list of them is always one answer. */
export const MAX_CLIENTS = 200;

export class ClientCodeAllocationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ClientCodeAllocationError';
  }
}

/** `JR` and 44 → `JR044`; `JR` and 1000 → `JR1000`. */
export function formatClientCode(letters: string, number: number): string {
  if (!CLIENT_CODE_LETTERS_PATTERN.test(letters)) {
    throw new RangeError(`Client code letters must be 2-4 capital letters, got ${letters}`);
  }
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_CLIENT_CODE_NUMBER) {
    throw new RangeError(
      `Client code number must be from 1 to ${String(MAX_CLIENT_CODE_NUMBER)}, got ${String(number)}`,
    );
  }
  return `${letters}${String(number).padStart(3, '0')}`;
}

/** `JR044` → `JR` and 44; undefined for anything that is not a code (`JR44`, `JR0044`, `JR000`). */
export function parseClientCode(code: string): { letters: string; number: number } | undefined {
  const match = CLIENT_CODE_PATTERN.exec(code);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const number = Number(match[2]);
  return number < 1 ? undefined : { letters: match[1], number };
}

/**
 * Allocates the account's next client number ("Client 3"). It must run inside the transaction
 * that creates the client: the counter row stays locked until that transaction ends, and a
 * rollback returns the number. The counter only goes up, so a number is never given out twice,
 * even after its client is deleted.
 */
export async function allocateClientNumber(trx: DbTransaction, accountId: string): Promise<number> {
  let allocated: { next_number: number } | undefined;
  try {
    allocated = await trx
      .insertInto('client_sequence')
      .values({ account_id: accountId, next_number: 2 })
      .onConflict((conflict) =>
        conflict
          .column('account_id')
          .doUpdateSet((eb) => ({ next_number: eb('client_sequence.next_number', '+', 1) })),
      )
      .returning('next_number')
      .executeTakeFirst();
  } catch (error) {
    if (isCheckViolation(error, 'client_sequence_next_number_check')) {
      throw new ClientCodeAllocationError(
        `Account ${accountId} has used all ${String(MAX_CLIENT_NUMBER)} client numbers`,
        { cause: error },
      );
    }
    throw error;
  }
  if (allocated === undefined) {
    throw new ClientCodeAllocationError(`Account ${accountId} has no client counter`);
  }
  // The statement returns the incremented counter; the number just allocated is one less.
  return allocated.next_number - 1;
}

/** A client as its next code is worked out: its id and the letters its codes start with. */
export interface ClientCodeOwner {
  id: string;
  code_letters: string;
}

/** How many codes in a row are looked at for one that is free, after the first was in use. */
const FREE_CODE_WINDOW = 64;

/**
 * Each client's next code, by client id: the client's letters and the number after the highest
 * one on its items' codes (`001` for a client whose items have none), under whatever letters
 * those codes were given. A client whose numbers are used up has no entry.
 *
 * A code already in use is passed over, so the code offered is always one the client's next
 * item can take. In use is a code an item of the account has (typed under letters the client
 * had before, or by a client who had these letters before), and a code a listing still carries
 * as its reference (`marketplace_listing.external_sku`): a listing posted under a code keeps
 * that line on the marketplace after its item lost the code, and the scripts find the listing
 * again by it (docs/features/clients.md, "The code in a listing").
 *
 * What the client's page shows and what `allocateClientCode` gives out are both this, so they
 * never differ.
 */
export async function nextClientCodes(
  executor: DbExecutor,
  accountId: string,
  clients: readonly ClientCodeOwner[],
): Promise<Map<string, string>> {
  const next = new Map<string, string>();
  if (clients.length === 0) return next;
  const highest = await executor
    .selectFrom('inventory_item')
    .select([
      'client_id',
      sql<number>`max(substring(client_code from '[0-9]+$')::integer)`.as('number'),
    ])
    .where('account_id', '=', accountId)
    .where(
      'client_id',
      'in',
      clients.map((client) => client.id),
    )
    .where('client_code', 'is not', null)
    .groupBy('client_id')
    .execute();
  const after = new Map(highest.map((row) => [row.client_id, row.number + 1]));
  let waiting = clients.map((client) => ({ client, from: after.get(client.id) ?? 1 }));
  // One code each at first, which is nearly always free; then a run of them at a time.
  for (let window = 1; waiting.length > 0; window = FREE_CODE_WINDOW) {
    const offered = waiting.map(({ client, from }) => ({
      client,
      from,
      codes: Array.from(
        { length: Math.max(0, Math.min(window, MAX_CLIENT_CODE_NUMBER - from + 1)) },
        (_, index) => formatClientCode(client.code_letters, from + index),
      ),
    }));
    const inUse = await clientCodesInUse(
      executor,
      accountId,
      offered.flatMap((offer) => offer.codes),
    );
    waiting = [];
    for (const { client, from, codes } of offered) {
      const free = codes.find((code) => !inUse.has(code));
      if (free !== undefined) next.set(client.id, free);
      // None of them is free: on to the run after, unless the numbers end here.
      else if (codes.length === window) waiting.push({ client, from: from + window });
    }
  }
  return next;
}

/** Which of these codes are in use: on an item of the account, or a listing's reference. */
async function clientCodesInUse(
  executor: DbExecutor,
  accountId: string,
  codes: readonly string[],
): Promise<Set<string>> {
  if (codes.length === 0) return new Set();
  const [items, listings] = await Promise.all([
    executor
      .selectFrom('inventory_item')
      .select('client_code')
      .where('account_id', '=', accountId)
      .where('client_code', 'in', codes)
      .execute(),
    executor
      .selectFrom('marketplace_listing')
      .select('external_sku')
      .where('account_id', '=', accountId)
      .where('external_sku', 'in', codes)
      .execute(),
  ]);
  return new Set([
    ...items.flatMap((row) => row.client_code ?? []),
    ...listings.flatMap((row) => row.external_sku ?? []),
  ]);
}

/**
 * Allocates the client's next code (`nextClientCodes`). It must run inside the transaction
 * that puts the code on an item, and the code must be on its item before the next one is
 * allocated: the client's row stays locked until that transaction ends, which serializes the
 * client's codes, and the code is given out again only if it never reaches an item (a
 * rollback).
 */
export async function allocateClientCode(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
): Promise<string> {
  const client = await trx
    .selectFrom('client')
    .select(['id', 'code_letters'])
    .where('account_id', '=', accountId)
    .where('id', '=', clientId)
    .forUpdate()
    .executeTakeFirst();
  if (client === undefined) {
    throw new ClientCodeAllocationError(`Client ${clientId} does not exist`);
  }
  const code = (await nextClientCodes(trx, accountId, [client])).get(client.id);
  if (code === undefined) {
    throw new ClientCodeAllocationError(
      `Client ${clientId} has used all ${String(MAX_CLIENT_CODE_NUMBER)} code numbers`,
    );
  }
  return code;
}

/** Whether an item of the account already has this code. */
export async function clientCodeTaken(
  trx: DbTransaction,
  accountId: string,
  code: string,
  exceptItemId?: string,
): Promise<boolean> {
  let query = trx
    .selectFrom('inventory_item')
    .select('id')
    .where('account_id', '=', accountId)
    .where('client_code', '=', code);
  if (exceptItemId !== undefined) query = query.where('id', '<>', exceptItemId);
  return (await query.executeTakeFirst()) !== undefined;
}

/** The shade the fewest of the account's clients have, the list's first among equals. */
export function leastUsedClientColor(clients: readonly { color: ClientColor }[]): ClientColor {
  const used = Map.groupBy(clients, (client) => client.color);
  let best: ClientColor = CLIENT_COLORS[0];
  for (const color of CLIENT_COLORS) {
    if ((used.get(color)?.length ?? 0) < (used.get(best)?.length ?? 0)) best = color;
  }
  return best;
}

/**
 * Brings the reference of these items' listings that were never posted in step with the items'
 * codes, after a code changed (docs/features/clients.md, "The code in a listing"): the client
 * code, else the system code. A listing is never posted while it is a `draft` no marketplace
 * listing was ever named for, and none of its operations but canceled ones exists (a canceled
 * one never reached the marketplace). Every other listing keeps the reference it was posted
 * with, whatever happens to the item's code: that line is how the scripts find it again, so
 * changing it could post the item twice.
 */
export async function followItemCodes(
  trx: DbTransaction,
  accountId: string,
  itemIds: readonly string[],
): Promise<void> {
  if (itemIds.length === 0) return;
  await trx
    .updateTable('marketplace_listing')
    .set({
      external_sku: (eb) =>
        eb
          .selectFrom('inventory_item')
          .select(
            sql<string>`coalesce(inventory_item.client_code, inventory_item.sku)`.as('reference'),
          )
          .whereRef('inventory_item.account_id', '=', 'marketplace_listing.account_id')
          .whereRef('inventory_item.id', '=', 'marketplace_listing.item_id'),
    })
    .where('account_id', '=', accountId)
    .where('item_id', 'in', itemIds)
    .where('status', '=', 'draft')
    .where('external_listing_id', 'is', null)
    .where('pending_external_listing_id', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_operation as operation')
            .select('operation.id')
            .whereRef('operation.account_id', '=', 'marketplace_listing.account_id')
            .whereRef('operation.listing_id', '=', 'marketplace_listing.id')
            .where('operation.status', '<>', 'canceled'),
        ),
      ),
    )
    .execute();
}

function isCheckViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23514' &&
    'constraint' in error &&
    error.constraint === constraint
  );
}
