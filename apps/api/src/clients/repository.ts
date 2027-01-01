/**
 * Client queries (docs/features/clients.md). Every function takes the request's `Tenant` and
 * filters on its account, so another account's client or pickup is indistinguishable from one
 * that does not exist.
 */
import type {
  ClientColor,
  ClientPickupTable,
  ClientTable,
  ClientUpdateCadence,
  DbExecutor,
  DbTransaction,
  ItemOwnership,
} from '@listora/db';
import { allocateClientNumber, leastUsedClientColor, MAX_CLIENTS } from '@listora/db';
import { sql, type Selectable } from 'kysely';

import { hasStatus, isStock, SOLD_ITEM_STATUSES } from '../pickups/stock.ts';
import type { Tenant } from '../tenancy.ts';

export type ClientRow = Selectable<ClientTable>;
export type ClientPickupRow = Selectable<ClientPickupTable>;

/** An account has at most this many clients, so the list is always one answer. */
export { MAX_CLIENTS };
/** A client has at most this many pickups. */
export const MAX_PICKUPS = 500;

/** What the seller sets on a client; the number and the code counter are the server's. */
export interface ClientValues {
  name: string;
  code_letters: string;
  color: ClientColor;
  phone: string | null;
  email: string | null;
  update_cadence: ClientUpdateCadence;
  payout_label: string | null;
  payout_handle: string | null;
}

/** Every client of the account, the first one first. */
export async function listClientRows(db: DbExecutor, tenant: Tenant): Promise<ClientRow[]> {
  return db
    .selectFrom('client')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .orderBy('number')
    .execute();
}

export async function findClient(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
): Promise<ClientRow | undefined> {
  return db
    .selectFrom('client')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', clientId)
    .executeTakeFirst();
}

/**
 * Row-locks the client until the transaction ends: the lock every change to the client, to its
 * pickups, and to its items' codes takes first, so they apply one after another.
 */
export async function lockClient(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
): Promise<ClientRow | undefined> {
  return trx
    .selectFrom('client')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', clientId)
    .forUpdate()
    .executeTakeFirst();
}

/** The id of the account's client with these letters, if any (other than `exceptId`). */
export async function clientWithLetters(
  db: DbExecutor,
  tenant: Tenant,
  letters: string,
  exceptId?: string,
): Promise<ClientRow | undefined> {
  let query = db
    .selectFrom('client')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('code_letters', '=', letters);
  if (exceptId !== undefined) query = query.where('id', '<>', exceptId);
  return query.executeTakeFirst();
}

/** The shade the fewest of the account's clients have, the list's first among equals. */
export function leastUsedColor(clients: readonly Pick<ClientRow, 'color'>[]): ClientColor {
  return leastUsedClientColor(clients);
}

/** Adds a client under the account's next number, in the caller's transaction. */
export async function insertClient(
  trx: DbTransaction,
  tenant: Tenant,
  values: ClientValues,
): Promise<ClientRow> {
  const number = await allocateClientNumber(trx, tenant.accountId);
  return trx
    .insertInto('client')
    .values({ ...values, account_id: tenant.accountId, number })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function updateClient(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
  values: ClientValues & { details_needed: boolean },
): Promise<ClientRow> {
  return trx
    .updateTable('client')
    .set(values)
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', clientId)
    .returningAll()
    .executeTakeFirstOrThrow();
}

/**
 * Sets the number the client's next code goes on from, or takes it away (`null`), so that the
 * next code follows the client's items again. Nothing else of the client changes.
 */
export async function setClientNextCodeFrom(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
  from: number | null,
): Promise<ClientRow> {
  return trx
    .updateTable('client')
    .set({ next_code_from: from })
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', clientId)
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Deletes the client with its pickups (foreign-key cascade); the caller checked it has no items. */
export async function deleteClient(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
): Promise<void> {
  await trx
    .deleteFrom('client')
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', clientId)
    .execute();
}

/**
 * How many items a client has: all of them, and the two groups its page leads with
 * (docs/features/clients.md, "The order of a page"). An item given back unsold or hidden is in
 * `total` only.
 */
export interface ClientItemCount {
  /** Every item of the client, whatever became of it. */
  total: number;
  /** Still for sale: a draft, ready, or listed, and not given back. */
  forSale: number;
  /** Sold: sold, sold and still being ended elsewhere, or shipped. */
  sold: number;
}

/** A client with no items. */
export const NO_CLIENT_ITEMS: ClientItemCount = { total: 0, forSale: 0, sold: 0 };

/**
 * How many items each client has, by the rules its page is ordered by (`isStock`,
 * `SOLD_ITEM_STATUSES`), so the numbers are the sizes of the groups she sees. Only reads.
 */
export async function clientItemCounts(
  db: DbExecutor,
  tenant: Tenant,
  clientIds: readonly string[],
): Promise<Map<string, ClientItemCount>> {
  if (clientIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('inventory_item')
    .select([
      'client_id',
      (eb) => eb.fn.countAll<string>().as('count'),
      sql<string>`count(*) filter (where ${isStock()})`.as('for_sale'),
      sql<string>`count(*) filter (where ${hasStatus(SOLD_ITEM_STATUSES)})`.as('sold'),
    ])
    .where('account_id', '=', tenant.accountId)
    .where('client_id', 'in', clientIds)
    .groupBy('client_id')
    .execute();
  return new Map(
    rows.flatMap((row) =>
      row.client_id === null
        ? []
        : [
            [
              row.client_id,
              { total: Number(row.count), forSale: Number(row.for_sale), sold: Number(row.sold) },
            ],
          ],
    ),
  );
}

/** How many of the account's items are of each kind that is not a client's. */
export async function ownershipCounts(
  db: DbExecutor,
  tenant: Tenant,
): Promise<Record<Exclude<ItemOwnership, 'client'>, number>> {
  const rows = await db
    .selectFrom('inventory_item')
    .select(['ownership', (eb) => eb.fn.countAll<string>().as('count')])
    .where('account_id', '=', tenant.accountId)
    .where('ownership', 'in', ['unsorted', 'own'])
    .groupBy('ownership')
    .execute();
  const count = (ownership: ItemOwnership): number =>
    Number(rows.find((row) => row.ownership === ownership)?.count ?? 0);
  return { unsorted: count('unsorted'), own: count('own') };
}

// Pickups ---------------------------------------------------------------------------------------

/** The client's pickups, the newest day first. */
export async function listPickupRows(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
): Promise<ClientPickupRow[]> {
  return db
    .selectFrom('client_pickup')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .orderBy('picked_up_on', 'desc')
    .orderBy('id', 'desc')
    .execute();
}

export async function findPickup(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
  pickupId: string,
): Promise<ClientPickupRow | undefined> {
  return db
    .selectFrom('client_pickup')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .where('id', '=', pickupId)
    .executeTakeFirst();
}

export async function countPickups(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
): Promise<number> {
  const row = await db
    .selectFrom('client_pickup')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function insertPickup(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
  pickedUpOn: string,
): Promise<ClientPickupRow> {
  return trx
    .insertInto('client_pickup')
    .values({ account_id: tenant.accountId, client_id: clientId, picked_up_on: pickedUpOn })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function updatePickup(
  trx: DbTransaction,
  tenant: Tenant,
  pickupId: string,
  pickedUpOn: string,
): Promise<ClientPickupRow> {
  return trx
    .updateTable('client_pickup')
    .set({ picked_up_on: pickedUpOn })
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', pickupId)
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function deletePickup(
  trx: DbTransaction,
  tenant: Tenant,
  pickupId: string,
): Promise<void> {
  await trx
    .deleteFrom('client_pickup')
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', pickupId)
    .execute();
}

/** How many items came in each pickup. */
export async function pickupItemCounts(
  db: DbExecutor,
  tenant: Tenant,
  pickupIds: readonly string[],
): Promise<Map<string, number>> {
  if (pickupIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('inventory_item')
    .select(['pickup_id', (eb) => eb.fn.countAll<string>().as('count')])
    .where('account_id', '=', tenant.accountId)
    .where('pickup_id', 'in', pickupIds)
    .groupBy('pickup_id')
    .execute();
  return new Map(
    rows.flatMap((row) => (row.pickup_id === null ? [] : [[row.pickup_id, Number(row.count)]])),
  );
}

// Items' owners ---------------------------------------------------------------------------------

/** The clients with these ids, by id. */
export async function clientRowsById(
  db: DbExecutor,
  tenant: Tenant,
  clientIds: readonly string[],
): Promise<Map<string, ClientRow>> {
  if (clientIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('client')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('id', 'in', clientIds)
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/** The pickups with these ids, by id. */
export async function pickupRowsById(
  db: DbExecutor,
  tenant: Tenant,
  pickupIds: readonly string[],
): Promise<Map<string, ClientPickupRow>> {
  if (pickupIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('client_pickup')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('id', 'in', pickupIds)
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/** Whose an item is, as the columns keep it. */
export interface OwnerColumns {
  ownership: ItemOwnership;
  client_id: string | null;
  client_code: string | null;
  pickup_id: string | null;
  returned_on: string | null;
}

/** Writes whose the item is; the item's `version` goes up. */
export async function setItemOwner(
  trx: DbTransaction,
  tenant: Tenant,
  itemId: string,
  owner: OwnerColumns,
): Promise<void> {
  await trx
    .updateTable('inventory_item')
    .set(owner)
    .where('account_id', '=', tenant.accountId)
    .where('id', '=', itemId)
    .execute();
}
