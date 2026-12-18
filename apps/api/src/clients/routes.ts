import type {
  ClientCreate,
  ClientPayoutMethod,
  ClientReplace,
  FieldError,
} from '@listora/api-contract';
import {
  allocateClientCode,
  ClientCodeAllocationError,
  clientCodeTaken,
  inTransaction,
  nextClientCodeOffers,
  type ClientColor,
  type DbExecutor,
  type DbTransaction,
  type InventoryItem,
} from '@listora/db';
import type { ObjectStorage } from '@listora/storage';
import type { FastifyInstance } from 'fastify';

import { writeAudit } from '../audit.ts';
import { confirmRemoval } from '../confirm.ts';
import { contractRoute, type RouteDependencies } from '../contract/routes.ts';
import { isPgError, PG_ERROR } from '../db-errors.ts';
import { ApiError, notFound, validationFailed } from '../errors.ts';
import { coverPhotoRows, findItem, itemRowsByIds, lockItem } from '../items/repository.ts';
import { itemSummarySales, withSale } from '../items/sold.ts';
import { joinedCopyStatuses } from '../items/joined-copies.ts';
import { itemSummaryView, itemView } from '../items/views.ts';
import { followItemReferences, itemListingRows } from '../listings/repository.ts';
import { listingStates, type ListingViewContext } from '../listings/views.ts';
import type { Tenant } from '../tenancy.ts';
import { registerClientAgreementRoutes } from './agreement-routes.ts';
import { purgeAgreementFiles } from './agreement.ts';
import {
  checkEmail,
  checkLetters,
  checkName,
  checkNextCode,
  checkPhone,
  checkTypedCode,
  MAX_PAYOUT_HANDLE_LENGTH,
  MAX_PAYOUT_LABEL_LENGTH,
  suggestLetters,
  tidy,
} from './letters.ts';
import { ownerAudit, resolveOwner, type ResolvedOwner } from './owner.ts';
import {
  clientItemCounts,
  NO_CLIENT_ITEMS,
  clientRowsById,
  clientWithLetters,
  countPickups,
  deleteClient,
  deletePickup,
  findClient,
  findPickup,
  insertClient,
  insertPickup,
  leastUsedColor,
  listClientRows,
  listPickupRows,
  lockClient,
  MAX_CLIENTS,
  MAX_PICKUPS,
  ownershipCounts,
  pickupItemCounts,
  setClientNextCodeFrom,
  setItemOwner,
  updateClient,
  updatePickup,
  type ClientRow,
  type ClientValues,
  type OwnerColumns,
} from './repository.ts';
import { clientView, itemOwnerViews, pickupView } from './views.ts';

export interface ClientRouteDependencies extends RouteDependencies {
  /** Photo URLs in the moved items' summaries. */
  storage: ObjectStorage;
  /** Each marketplace's capabilities, for the items' listings. */
  connections: ListingViewContext;
  /** The clock a page of an agreement left unsaved is deleted by. */
  now: () => Date;
}

/**
 * Clients (docs/features/clients.md): `listClients`, `createClient`, `getClient`,
 * `replaceClient`, `deleteClient`, `suggestClientCodeLetters`, `setClientNextCode`; a client's pickups
 * (`listClientPickups`, `createClientPickup`, `replaceClientPickup`, `deleteClientPickup`);
 * sorting items (`setItemsOwner`) and giving a client's item its code (`setItemClientCode`).
 * Every change that touches a client's codes takes that client's row lock first, then its
 * items' locks in id order. A client's signed agreement has its own routes
 * (`registerClientAgreementRoutes`).
 */
export function registerClientRoutes(app: FastifyInstance, deps: ClientRouteDependencies): void {
  registerClientAgreementRoutes(app, deps);

  contractRoute(app, deps, 'listClients', async ({ tenant, db }) => {
    const rows = await listClientRows(db, tenant);
    const [counts, others, nextCodes] = await Promise.all([
      clientItemCounts(
        db,
        tenant,
        rows.map((row) => row.id),
      ),
      ownershipCounts(db, tenant),
      nextClientCodeOffers(db, tenant.accountId, rows),
    ]);
    return {
      status: 200,
      body: {
        data: rows.map((row) =>
          clientView(row, counts.get(row.id) ?? NO_CLIENT_ITEMS, nextCodes.get(row.id)),
        ),
        unsortedItemCount: others.unsorted,
        ownItemCount: others.own,
      },
    };
  });

  contractRoute(app, deps, 'createClient', async ({ tenant, db, body }) =>
    inTransaction(db, async (trx) => {
      const existing = await listClientRows(trx, tenant);
      const values = checkedValues(body, body.color ?? leastUsedColor(existing));
      if (existing.length >= MAX_CLIENTS) {
        throw validationFailed(
          [],
          `You have ${String(MAX_CLIENTS)} clients, the most an account can have. Delete one you no longer sell for to add another.`,
        );
      }
      await refuseTakenLetters(trx, tenant, values.code_letters);
      const row = await insertClient(trx, tenant, values).catch(translateClientWriteError);
      return { status: 201, body: await clientWithCount(trx, tenant, row) };
    }),
  );

  contractRoute(app, deps, 'getClient', async ({ tenant, db, params }) => {
    const row = await findClient(db, tenant, params.clientId);
    if (!row) throw notFound('Client');
    return { status: 200, body: await clientWithCount(db, tenant, row) };
  });

  contractRoute(app, deps, 'replaceClient', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const current = await lockClient(trx, tenant, params.clientId);
      if (!current) throw notFound('Client');
      const values = checkedValues(body, body.color);
      await refuseTakenLetters(trx, tenant, values.code_letters, current.id);
      // A client the import made from a code has its details once the seller gives it a name
      // of its own; until then it still asks for them.
      const row = await updateClient(trx, tenant, current.id, {
        ...values,
        details_needed: current.details_needed && values.name === current.name,
      }).catch(translateClientWriteError);
      return { status: 200, body: await clientWithCount(trx, tenant, row) };
    }),
  );

  contractRoute(app, deps, 'setClientNextCode', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      // The client's lock, as every change of its codes takes it: a code being given out under
      // the next code as it was is on its item before this one is read.
      const current = await lockClient(trx, tenant, params.clientId);
      if (!current) throw notFound('Client');
      let from: number | null = null;
      if (body.code !== undefined) {
        const checked = checkNextCode(body.code, current.code_letters);
        if (!checked.ok) throw validationFailed([{ field: 'code', message: checked.message }]);
        from = checked.value;
      }
      // Only the client's own number changes: no item is given, loses, or changes a code.
      const row =
        from === current.next_code_from
          ? current
          : await setClientNextCodeFrom(trx, tenant, current.id, from);
      return { status: 200, body: await clientWithCount(trx, tenant, row) };
    }),
  );

  contractRoute(app, deps, 'deleteClient', async ({ tenant, db, params, request }) =>
    inTransaction(db, async (trx) => {
      const client = await lockClient(trx, tenant, params.clientId);
      if (!client) throw notFound('Client');
      const items = (await clientItemCounts(trx, tenant, [client.id])).get(client.id)?.total ?? 0;
      if (items > 0) {
        throw new ApiError(
          'invalid_state_transition',
          `Client ${String(client.number)} still has ${items === 1 ? '1 item' : `${String(items)} items`}. ` +
            'Move them to another client or to your own first.',
        );
      }
      // The first tap only says what is deleted; the same tap again does it.
      await confirmRemoval(deps, tenant, request, {
        action: 'delete_client',
        target: client.id,
        says: `This deletes client ${String(client.number)} from Listora for good. Nothing changes on your shops.`,
      });
      try {
        await deleteClient(trx, tenant, client.id);
      } catch (error) {
        // Records of a later feature (a statement, a sent update) still name the client.
        if (isPgError(error, PG_ERROR.foreignKeyViolation)) {
          throw new ApiError(
            'invalid_state_transition',
            `Client ${String(client.number)} has records in Listora, so they stay.`,
            { cause: error },
          );
        }
        throw error;
      }
      // The signed agreement's rows went with the client; its files go before the commit, so
      // the client shows as deleted only once they are.
      await purgeAgreementFiles(deps.storage, tenant, client.id);
      return { status: 204 };
    }),
  );

  contractRoute(app, deps, 'suggestClientCodeLetters', async ({ tenant, db, query }) => {
    const taken = new Set((await listClientRows(db, tenant)).map((row) => row.code_letters));
    return { status: 200, body: suggestLetters(query.name, taken) };
  });

  contractRoute(app, deps, 'listClientPickups', async ({ tenant, db, params }) => {
    const client = await findClient(db, tenant, params.clientId);
    if (!client) throw notFound('Client');
    const rows = await listPickupRows(db, tenant, client.id);
    const counts = await pickupItemCounts(
      db,
      tenant,
      rows.map((row) => row.id),
    );
    return {
      status: 200,
      body: { data: rows.map((row) => pickupView(row, counts.get(row.id) ?? 0)) },
    };
  });

  contractRoute(app, deps, 'createClientPickup', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const client = await lockClient(trx, tenant, params.clientId);
      if (!client) throw notFound('Client');
      if ((await countPickups(trx, tenant, client.id)) >= MAX_PICKUPS) {
        throw validationFailed(
          [],
          `Client ${String(client.number)} has ${String(MAX_PICKUPS)} pickups, the most a client can have.`,
        );
      }
      const row = await insertPickup(trx, tenant, client.id, body.pickedUpOn);
      return { status: 201, body: pickupView(row, 0) };
    }),
  );

  contractRoute(app, deps, 'replaceClientPickup', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const client = await lockClient(trx, tenant, params.clientId);
      const pickup = client && (await findPickup(trx, tenant, client.id, params.pickupId));
      if (!pickup) throw notFound('Pickup');
      const row = await updatePickup(trx, tenant, pickup.id, body.pickedUpOn);
      const counts = await pickupItemCounts(trx, tenant, [row.id]);
      return { status: 200, body: pickupView(row, counts.get(row.id) ?? 0) };
    }),
  );

  contractRoute(app, deps, 'deleteClientPickup', async ({ tenant, db, params }) =>
    inTransaction(db, async (trx) => {
      const client = await lockClient(trx, tenant, params.clientId);
      const pickup = client && (await findPickup(trx, tenant, client.id, params.pickupId));
      if (!pickup) throw notFound('Pickup');
      const items = (await pickupItemCounts(trx, tenant, [pickup.id])).get(pickup.id) ?? 0;
      if (items > 0) {
        throw new ApiError(
          'invalid_state_transition',
          `${items === 1 ? '1 item' : `${String(items)} items`} came in this pickup. ` +
            'Move them to another pickup first.',
        );
      }
      await deletePickup(trx, tenant, pickup.id);
      return { status: 204 };
    }),
  );

  contractRoute(app, deps, 'setItemsOwner', async ({ tenant, db, body }) =>
    inTransaction(db, async (trx) => {
      // The client's lock first, then the items' in id order, as every code change takes them.
      const owner = await resolveOwner(trx, tenant, body.owner, 'owner');
      if (body.assignCodes && owner.ownership !== 'client') {
        throw validationFailed([
          { field: 'assignCodes', message: "only goes with a client's items" },
        ]);
      }
      const locked = new Map<string, InventoryItem>();
      for (const itemId of [...body.itemIds].sort()) {
        const row = await lockItem(trx, tenant, itemId);
        if (row) locked.set(row.id, row);
      }
      const unknown: FieldError[] = body.itemIds.flatMap((itemId, index) =>
        locked.has(itemId)
          ? []
          : [{ field: `itemIds[${String(index)}]`, message: 'is not an item in this account' }],
      );
      if (unknown.length > 0) throw validationFailed(unknown);

      const formerClients = await clientRowsById(trx, tenant, [
        ...new Set([...locked.values()].flatMap((row) => row.client_id ?? [])),
      ]);
      const changed: { itemId: string; from: string | null }[] = [];
      // In the request's order, so a bag's items take consecutive codes as the seller sees them.
      for (const itemId of body.itemIds) {
        const row = locked.get(itemId);
        if (!row) continue;
        const before = ownerColumnsOf(row);
        const after = await movedOwnerColumns(trx, tenant, row.id, before, owner, body.assignCodes);
        if (sameOwner(before, after)) continue;
        await setItemOwner(trx, tenant, row.id, after).catch((error: unknown) =>
          translateMoveError(
            error,
            row,
            before.client_id === null ? undefined : formerClients.get(before.client_id),
          ),
        );
        changed.push({ itemId: row.id, from: before.client_code });
        await writeAudit(trx, tenant, {
          itemId: row.id,
          action: 'item.owner_changed',
          changes: {
            owner: {
              from: ownerAudit(
                before,
                before.client_id === null ? undefined : formerClients.get(before.client_id),
              ),
              to: ownerAudit(after, owner.ownership === 'client' ? owner.client : undefined),
            },
          },
        });
      }
      await followItemReferences(trx, tenant, changed);
      return { status: 200, body: { data: await summaries(trx, tenant, body.itemIds, deps) } };
    }),
  );

  contractRoute(app, deps, 'setItemClientCode', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      // The item names its client; the client's lock comes before the item's.
      const clientId = (await findItem(trx, tenant, params.itemId))?.client_id ?? null;
      const client = clientId === null ? undefined : await lockClient(trx, tenant, clientId);
      const item = await lockItem(trx, tenant, params.itemId);
      if (!item) throw notFound('Item');
      if (item.client_id === null) {
        throw new ApiError(
          'invalid_state_transition',
          "Only a client's item has a code. Move this item to a client first.",
        );
      }
      if (client?.id !== item.client_id) {
        // It changed hands between the read and the lock.
        throw new ApiError(
          'version_conflict',
          'This item changed while you had it open. Pull down to refresh it, then make your change again.',
        );
      }
      const code = await codeFor(trx, tenant, item, client, body.code);
      if (code !== item.client_code) {
        await setItemOwner(trx, tenant, item.id, {
          ...ownerColumnsOf(item),
          client_code: code,
        }).catch(translateCodeWriteError);
        await followItemReferences(trx, tenant, [{ itemId: item.id, from: item.client_code }]);
        await writeAudit(trx, tenant, {
          itemId: item.id,
          action: 'item.code_changed',
          changes: { clientCode: { from: item.client_code, to: code } },
        });
      }
      const updated = await findItem(trx, tenant, item.id);
      if (!updated) throw new Error(`item ${item.id} vanished inside its own transaction`);
      return { status: 200, body: await itemView(trx, tenant, updated, deps) };
    }),
  );
}

/** The client with how many items it has and the code its next item takes. */
async function clientWithCount(db: DbExecutor, tenant: Tenant, row: ClientRow) {
  const [counts, nextCodes] = await Promise.all([
    clientItemCounts(db, tenant, [row.id]),
    nextClientCodeOffers(db, tenant.accountId, [row]),
  ]);
  return clientView(row, counts.get(row.id) ?? NO_CLIENT_ITEMS, nextCodes.get(row.id));
}

/** The request's values as stored, or `422` naming every field that can't be saved. */
function checkedValues(body: ClientCreate | ClientReplace, color: ClientColor): ClientValues {
  const errors: FieldError[] = [];
  const checked = <T>(
    field: string,
    check: { ok: true; value: T } | { ok: false; message: string },
  ): T | undefined => {
    if (check.ok) return check.value;
    errors.push({ field, message: check.message });
    return undefined;
  };
  const name = checked('name', checkName(body.name));
  const letters = checked('codeLetters', checkLetters(body.codeLetters));
  const phone = checked('phone', checkPhone(body.phone));
  const email = checked('email', checkEmail(body.email));
  const payout = checkedPayout(body.payoutMethod, errors);
  if (errors.length > 0 || name === undefined || letters === undefined) {
    throw validationFailed(errors);
  }
  return {
    name,
    code_letters: letters,
    color,
    phone: phone ?? null,
    email: email ?? null,
    update_cadence: body.updateCadence ?? 'before_payday',
    payout_label: payout.label,
    payout_handle: payout.handle,
  };
}

function checkedPayout(
  method: ClientPayoutMethod | undefined,
  errors: FieldError[],
): { label: string | null; handle: string | null } {
  if (method === undefined) return { label: null, handle: null };
  const label = tidy(method.label);
  const handle = tidy(method.handle);
  if (label === null) {
    errors.push({ field: 'payoutMethod.label', message: 'must not be blank' });
  } else if (label.length > MAX_PAYOUT_LABEL_LENGTH) {
    errors.push({
      field: 'payoutMethod.label',
      message: `must be at most ${String(MAX_PAYOUT_LABEL_LENGTH)} characters`,
    });
  }
  if (handle !== null && handle.length > MAX_PAYOUT_HANDLE_LENGTH) {
    errors.push({
      field: 'payoutMethod.handle',
      message: `must be at most ${String(MAX_PAYOUT_HANDLE_LENGTH)} characters`,
    });
  }
  return { label, handle };
}

async function refuseTakenLetters(
  db: DbExecutor,
  tenant: Tenant,
  letters: string,
  exceptId?: string,
): Promise<void> {
  const holder = await clientWithLetters(db, tenant, letters, exceptId);
  if (holder !== undefined) throw takenLetters(letters, holder.number);
}

function takenLetters(letters: string, clientNumber?: number): ApiError {
  const holder = clientNumber === undefined ? 'Another client' : `Client ${String(clientNumber)}`;
  return new ApiError(
    'already_exists',
    `${holder} already has the letters ${letters}. Add a letter to tell them apart.`,
  );
}

/** Two requests taking the same letters at once: the unique constraint is the last word. */
function translateClientWriteError(error: unknown): never {
  if (isPgError(error, PG_ERROR.uniqueViolation, 'client_account_id_code_letters_key')) {
    throw new ApiError(
      'already_exists',
      'Another client already has these letters. Add a letter to tell them apart.',
      { cause: error },
    );
  }
  if (error instanceof ClientCodeAllocationError) {
    throw new ApiError(
      'invalid_state_transition',
      'Listora has run out of client numbers for this account. Tell us through Help and contact in Settings.',
      {
        cause: error,
      },
    );
  }
  throw error;
}

/** A code another item took in the meantime: the unique index is the last word. */
function translateCodeWriteError(error: unknown): never {
  if (isPgError(error, PG_ERROR.uniqueViolation, 'inventory_item_client_code_key')) {
    throw new ApiError('already_exists', 'Another item already has this code.', { cause: error });
  }
  if (error instanceof ClientCodeAllocationError) {
    throw new ApiError(
      'invalid_state_transition',
      'This client has used every code number there is. Tell us through Help and contact in Settings.',
      {
        cause: error,
      },
    );
  }
  throw error;
}

/**
 * A move the database refused: an item with a sale already paid out to its client stays that
 * client's (`inventory_item_paid_out_stays`, docs/features/consignment.md).
 */
function translateMoveError(
  error: unknown,
  item: InventoryItem,
  former: ClientRow | undefined,
): never {
  if (isPgError(error, PG_ERROR.checkViolation, 'inventory_item_paid_out_stays')) {
    const whose = former === undefined ? 'its client' : `Client ${String(former.number)}`;
    throw new ApiError(
      'invalid_state_transition',
      `${item.client_code ?? 'This item'} has a sale that was already paid out to ${whose}, so it stays theirs. ` +
        'To move it, undo that payout first.',
      { cause: error },
    );
  }
  return translateCodeWriteError(error);
}

function ownerColumnsOf(row: InventoryItem): OwnerColumns {
  return {
    ownership: row.ownership,
    client_id: row.client_id,
    client_code: row.client_code,
    pickup_id: row.pickup_id,
    returned_on: row.returned_on,
  };
}

function sameOwner(a: OwnerColumns, b: OwnerColumns): boolean {
  return (
    a.ownership === b.ownership &&
    a.client_id === b.client_id &&
    a.client_code === b.client_code &&
    a.pickup_id === b.pickup_id &&
    a.returned_on === b.returned_on
  );
}

/**
 * Whose the item is after a move. To the seller's own, or to another client: the code, pickup,
 * and returned date it had from its former client go. Within its client: it keeps its code and
 * returned date, and takes the named pickup when one is named. With `assignCodes`, an item left
 * without a code takes the code its own listing carries, or else the client's next one
 * (`allocateClientCode`).
 */
async function movedOwnerColumns(
  trx: DbTransaction,
  tenant: Tenant,
  itemId: string,
  before: OwnerColumns,
  owner: ResolvedOwner,
  assignCodes: boolean,
): Promise<OwnerColumns> {
  if (owner.ownership === 'own') {
    return {
      ownership: 'own',
      client_id: null,
      client_code: null,
      pickup_id: null,
      returned_on: null,
    };
  }
  const stays = before.client_id === owner.client.id;
  const code = stays ? before.client_code : null;
  return {
    ownership: 'client',
    client_id: owner.client.id,
    client_code:
      code === null && assignCodes
        ? await allocateClientCode(trx, tenant.accountId, owner.client.id, itemId).catch(
            translateCodeWriteError,
          )
        : code,
    pickup_id: stays ? (owner.pickupId ?? before.pickup_id) : owner.pickupId,
    returned_on: stays ? before.returned_on : null,
  };
}

/**
 * The code a client's item is to have: the one the seller typed, checked and not on another
 * item, or else the one it has, or else the one its own listing carries, or else the client's
 * next (`allocateClientCode`).
 */
async function codeFor(
  trx: DbTransaction,
  tenant: Tenant,
  item: InventoryItem,
  client: ClientRow,
  typed: string | undefined,
): Promise<string> {
  if (typed === undefined) {
    return (
      item.client_code ??
      (await allocateClientCode(trx, tenant.accountId, client.id, item.id).catch(
        translateCodeWriteError,
      ))
    );
  }
  const checked = checkTypedCode(typed, client.code_letters);
  if (!checked.ok) throw validationFailed([{ field: 'code', message: checked.message }]);
  if (await clientCodeTaken(trx, tenant.accountId, checked.value, item.id)) {
    throw new ApiError(
      'already_exists',
      `Another item already has the code ${checked.value}. Type a different one, or take the next code.`,
    );
  }
  return checked.value;
}

/** The named items as inventory lists show them, in the request's order. */
async function summaries(
  db: DbExecutor,
  tenant: Tenant,
  itemIds: readonly string[],
  deps: ClientRouteDependencies,
) {
  const rows = await itemRowsByIds(db, tenant, itemIds);
  const ids = [...rows.keys()];
  const [covers, listingRows, owners, sales] = await Promise.all([
    coverPhotoRows(db, tenant, ids),
    itemListingRows(db, tenant, ids),
    itemOwnerViews(db, tenant, [...rows.values()]),
    itemSummarySales(db, tenant, [...rows.values()]),
  ]);
  const states = await listingStates(db, tenant, [...listingRows.values()].flat());
  const listings = Map.groupBy(states, (state) => state.row.item_id);
  // One statement whatever the items are, so the page costs the same at any size.
  const joinedCopies = await joinedCopyStatuses(
    db,
    tenant,
    [...rows.values()].map((row) => row.id),
  );
  return itemIds.flatMap((itemId) => {
    const row = rows.get(itemId);
    return row
      ? [
          withSale(
            itemSummaryView(
              row,
              covers.get(row.id),
              deps.storage,
              listings.get(row.id),
              owners.get(row.id),
              joinedCopies.get(row.id),
            ),
            sales,
          ),
        ]
      : [];
  });
}
