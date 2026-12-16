/**
 * Client codes (docs/features/clients.md): the code the seller sees on a client's item, the
 * client's letters and a number of the client's own, `JR044`. The account's system code
 * (`sku`, sku.ts) stays what the machines use.
 *
 * Every function that gives out or records a number takes the client's row lock first, so the
 * codes of one client are handed out one after another: unique, and gapless unless the seller
 * types a code that skips ahead.
 */
import { sql } from 'kysely';

import type { DbTransaction } from './database.ts';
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

/**
 * Allocates the client's next code. It must run inside the transaction that puts the code on an
 * item: the client's row stays locked until that transaction ends, which serializes the
 * client's codes, and a rollback returns the number. A number whose code an item already has
 * (typed by hand under letters the client had before, or by a client who had these letters
 * before) is passed over.
 */
export async function allocateClientCode(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
): Promise<string> {
  const client = await trx
    .selectFrom('client')
    .select(['code_letters', 'next_code_number'])
    .where('account_id', '=', accountId)
    .where('id', '=', clientId)
    .forUpdate()
    .executeTakeFirst();
  if (client === undefined) {
    throw new ClientCodeAllocationError(`Client ${clientId} does not exist`);
  }
  for (let number = client.next_code_number; number <= MAX_CLIENT_CODE_NUMBER; number += 1) {
    const code = formatClientCode(client.code_letters, number);
    if (await clientCodeTaken(trx, accountId, code)) continue;
    await trx
      .updateTable('client')
      .set({ next_code_number: number + 1 })
      .where('account_id', '=', accountId)
      .where('id', '=', clientId)
      .execute();
    return code;
  }
  throw new ClientCodeAllocationError(
    `Client ${clientId} has used all ${String(MAX_CLIENT_CODE_NUMBER)} code numbers`,
  );
}

/**
 * Records that the client's item took `code` by hand, in the transaction that put it there (the
 * caller holds the client's row lock, `lockClientCodes`): a code in the client's own letters at
 * or past the counter moves the counter after it, so the next code given out follows the
 * highest one used.
 */
export async function noteClientCodeUsed(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
  code: string,
): Promise<void> {
  const parsed = parseClientCode(code);
  if (parsed === undefined) return;
  await trx
    .updateTable('client')
    .set({ next_code_number: parsed.number + 1 })
    .where('account_id', '=', accountId)
    .where('id', '=', clientId)
    .where('code_letters', '=', parsed.letters)
    .where('next_code_number', '<=', parsed.number)
    .execute();
}

/**
 * Row-locks the client until the transaction ends and returns the letters its codes start with
 * and the code its next item would take; undefined when the account has no such client.
 */
export async function lockClientCodes(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
): Promise<{ letters: string; nextNumber: number } | undefined> {
  const client = await trx
    .selectFrom('client')
    .select(['code_letters', 'next_code_number'])
    .where('account_id', '=', accountId)
    .where('id', '=', clientId)
    .forUpdate()
    .executeTakeFirst();
  return client === undefined
    ? undefined
    : { letters: client.code_letters, nextNumber: client.next_code_number };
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
