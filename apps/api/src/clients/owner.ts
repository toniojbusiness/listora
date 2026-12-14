/**
 * Whose a new or moved item is (contract: `ItemOwnerChoice`), checked against the account: the
 * client must be one of its clients, and the pickup one of that client's.
 */
import type { FieldError, ItemOwnerChoice } from '@listora/api-contract';
import { allocateClientCode, type DbTransaction, type JsonObject } from '@listora/db';

import { validationFailed } from '../errors.ts';
import type { Tenant } from '../tenancy.ts';
import { findPickup, lockClient, type ClientRow, type OwnerColumns } from './repository.ts';

export type ResolvedOwner =
  { ownership: 'own' } | { ownership: 'client'; client: ClientRow; pickupId: string | null };

/**
 * The owner a request names, with the client row-locked until the transaction ends (so the
 * codes its items take are given out one after another). `field` is the choice's place in the
 * request, for the `fieldErrors` of a client or pickup the account does not have.
 */
export async function resolveOwner(
  trx: DbTransaction,
  tenant: Tenant,
  choice: ItemOwnerChoice,
  field: string,
): Promise<ResolvedOwner> {
  if (choice.ownership === 'own') {
    const errors: FieldError[] = [];
    if (choice.clientId !== undefined) {
      errors.push({ field: `${field}.clientId`, message: "only goes with a client's item" });
    }
    if (choice.pickupId !== undefined) {
      errors.push({ field: `${field}.pickupId`, message: "only goes with a client's item" });
    }
    if (errors.length > 0) throw validationFailed(errors);
    return { ownership: 'own' };
  }
  if (choice.clientId === undefined) {
    throw validationFailed([
      { field: `${field}.clientId`, message: "is required for a client's item" },
    ]);
  }
  const client = await lockClient(trx, tenant, choice.clientId);
  if (!client) {
    throw validationFailed([
      { field: `${field}.clientId`, message: 'is not a client in this account' },
    ]);
  }
  if (
    choice.pickupId !== undefined &&
    !(await findPickup(trx, tenant, client.id, choice.pickupId))
  ) {
    throw validationFailed([
      { field: `${field}.pickupId`, message: 'is not a pickup of this client' },
    ]);
  }
  return { ownership: 'client', client, pickupId: choice.pickupId ?? null };
}

/**
 * The columns of a new item of this owner: a client's item takes the client's next code, in
 * the transaction that creates the item. Without an owner the item is `unsorted`.
 */
export async function newItemOwnerColumns(
  trx: DbTransaction,
  tenant: Tenant,
  owner: ResolvedOwner | undefined,
): Promise<OwnerColumns> {
  const none = { client_id: null, client_code: null, pickup_id: null, returned_on: null };
  if (owner === undefined) return { ...none, ownership: 'unsorted' };
  if (owner.ownership === 'own') return { ...none, ownership: 'own' };
  return {
    ownership: 'client',
    client_id: owner.client.id,
    client_code: await allocateClientCode(trx, tenant.accountId, owner.client.id),
    pickup_id: owner.pickupId,
    returned_on: null,
  };
}

/**
 * What an item's history says of its owner: the kind, the client by number (a client's name
 * and contact details stay out of the history), and the code.
 */
export function ownerAudit(
  columns: Pick<OwnerColumns, 'ownership' | 'client_code'>,
  client: Pick<ClientRow, 'number'> | undefined,
): JsonObject {
  return {
    ownership: columns.ownership,
    ...(client === undefined ? {} : { clientNumber: client.number }),
    ...(columns.client_code === null ? {} : { clientCode: columns.client_code }),
  };
}
