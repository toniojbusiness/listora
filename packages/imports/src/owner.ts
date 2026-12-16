/**
 * Whose an imported item is (docs/features/imports.md, "Client codes"). A listing that carries
 * a client's code makes its new item that client's, with that exact code; a listing without one
 * makes it the seller's own, with no code. Nothing imported waits under "To sort".
 *
 * - **The code is kept as it is.** It is never renumbered, and the client's counter moves past
 *   it, so a code Listora gives out later never repeats one a listing already shows.
 * - **A code another item has** is not given twice (a code names one item): the item is still
 *   the client's, but has no code, so it leads the client's lists as one that needs the seller,
 *   and its history says which code its listing carries.
 * - **An item Listora already has is never changed here.** What the seller set up stays: an
 *   import decides whose an item is only when it makes the item. A listing that joins an item
 *   Listora has, by its code, its title and photos, or the seller's answer, leaves the item's
 *   owner and code as they are. The one exception is the one sort of the items imported before
 *   client codes were read (sort-existing.ts), which sorts items still under "To sort", the
 *   only items nobody has sorted.
 *
 * Every change takes the client's row lock first, then the item's, the order every change of an
 * item's owner takes them (docs/features/clients.md).
 */
import {
  clientCodeTaken,
  followItemCodes,
  jsonb,
  noteClientCodeUsed,
  type DbTransaction,
  type ItemOwnership,
  type JsonObject,
} from '@listora/db';

import type { ListingClientCode } from './client-code.ts';
import { clientForLetters, type ImportClient } from './clients.ts';

/** The owner columns of an imported item. */
export interface ImportedOwnerColumns {
  ownership: Extract<ItemOwnership, 'own' | 'client'>;
  client_id: string | null;
  client_code: string | null;
}

export interface ImportedOwner {
  columns: ImportedOwnerColumns;
  /** The client the item is, when it is one's. */
  client: ImportClient | null;
  /** The code the listing carries, when another item already has it. */
  codeTaken: string | null;
}

const OWN: ImportedOwner = {
  columns: { ownership: 'own', client_id: null, client_code: null },
  client: null,
  codeTaken: null,
};

/**
 * Whose an item is whose listing carries `code` (`null`: none): the client with the code's
 * letters, row-locked, whom the import makes when the account has none. The seller's own when
 * the listing has no code, or the account can have no more clients.
 */
export async function ownerByCode(
  trx: DbTransaction,
  accountId: string,
  code: ListingClientCode | null,
  now: Date = new Date(),
): Promise<ImportedOwner> {
  if (code === null) return OWN;
  const client = await clientForLetters(trx, accountId, code.letters, now);
  if (client === null) return OWN;
  // Past the number seen, whether or not this item gets the code.
  await noteClientCodeUsed(trx, accountId, client.id, code.code);
  const taken = await clientCodeTaken(trx, accountId, code.code);
  return {
    columns: { ownership: 'client', client_id: client.id, client_code: taken ? null : code.code },
    client,
    codeTaken: taken ? code.code : null,
  };
}

/**
 * What an item's history says of its owner: the kind, the client by number (a client's name
 * stays out of the history), the code, and a code its listing carries that another item has.
 */
export function ownerAudit(owner: ImportedOwner): JsonObject {
  return {
    ownership: owner.columns.ownership,
    ...(owner.client === null ? {} : { clientNumber: owner.client.number }),
    ...(owner.columns.client_code === null ? {} : { clientCode: owner.columns.client_code }),
    ...(owner.codeTaken === null ? {} : { codeTaken: owner.codeTaken }),
  };
}

/** What sorted the item, for its history line. */
export interface SortedBy {
  actor: 'system';
  /** What the history line adds: which sort it was. */
  changes: JsonObject;
}

/**
 * Sorts an item still under "To sort" to the client the code names; `null` when the item no
 * longer waits there (the seller sorted it meanwhile) or the account can have no more clients,
 * and it is left as it is. The item's never-posted drafts follow its new code.
 */
export async function sortItemByCode(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  code: ListingClientCode,
  by: SortedBy,
  now: Date = new Date(),
): Promise<ImportedOwner | null> {
  // Looked at before the client is made, so an item that stays as it is makes no client.
  if (!(await isUnsorted(trx, accountId, itemId, false))) return null;
  const owner = await ownerByCode(trx, accountId, code, now);
  if (owner.client === null) return null;
  // The client's lock is held; now the item's, and a second look under it.
  if (!(await isUnsorted(trx, accountId, itemId, true))) return null;
  const before = await setOwner(trx, accountId, itemId, owner.columns);
  await followItemCodes(trx, accountId, [itemId]);
  await auditOwnerChange(trx, accountId, itemId, before, owner, by);
  return owner;
}

/** Makes an item still under "To sort" the seller's own; `false` when it no longer waits there. */
export async function sortItemToOwn(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  by: SortedBy,
): Promise<boolean> {
  if (!(await isUnsorted(trx, accountId, itemId, true))) return false;
  const before = await setOwner(trx, accountId, itemId, OWN.columns);
  await auditOwnerChange(trx, accountId, itemId, before, OWN, by);
  return true;
}

/**
 * Whether the item still waits under "To sort": nobody has said whose it is. Anything else is
 * the seller's doing, or an import's when it made the item, and stays.
 */
async function isUnsorted(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  lock: boolean,
): Promise<boolean> {
  const item = await trx
    .selectFrom('inventory_item')
    .select(['ownership', 'client_id', 'client_code'])
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();
  return item?.ownership === 'unsorted' && item.client_id === null && item.client_code === null;
}

/** Writes the item's owner and gives back the ownership it had. */
async function setOwner(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  columns: ImportedOwnerColumns,
): Promise<ItemOwnership> {
  const before = await trx
    .selectFrom('inventory_item')
    .select('ownership')
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .executeTakeFirstOrThrow();
  await trx
    .updateTable('inventory_item')
    .set({ ...columns, pickup_id: null, returned_on: null })
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .execute();
  return before.ownership;
}

async function auditOwnerChange(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  before: ItemOwnership,
  owner: ImportedOwner,
  by: SortedBy,
): Promise<void> {
  await trx
    .insertInto('audit_log')
    .values({
      account_id: accountId,
      item_id: itemId,
      actor_kind: by.actor,
      action: 'item.owner_changed',
      changes: jsonb({
        owner: { from: { ownership: before }, to: ownerAudit(owner) },
        ...by.changes,
      }),
    })
    .execute();
}
