import type { Client, ClientPickup, ItemClient, ItemPickup } from '@listora/api-contract';
import {
  formatClientCode,
  MAX_CLIENT_CODE_NUMBER,
  type DbExecutor,
  type InventoryItem,
} from '@listora/db';

import type { Tenant } from '../tenancy.ts';
import {
  clientRowsById,
  pickupRowsById,
  type ClientPickupRow,
  type ClientRow,
} from './repository.ts';

/** The contract's `Client` for a row and how many items it has. */
export function clientView(row: ClientRow, itemCount: number): Client {
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    codeLetters: row.code_letters,
    color: row.color,
    ...(row.phone === null ? {} : { phone: row.phone }),
    ...(row.email === null ? {} : { email: row.email }),
    updateCadence: row.update_cadence,
    ...(row.payout_label === null
      ? {}
      : {
          payoutMethod: {
            label: row.payout_label,
            ...(row.payout_handle === null ? {} : { handle: row.payout_handle }),
          },
        }),
    itemCount,
    // An item may hold this very code (typed under letters the client had before); the
    // allocator then passes it over, so this is the code to expect, not a promise.
    nextCode: formatClientCode(
      row.code_letters,
      Math.min(row.next_code_number, MAX_CLIENT_CODE_NUMBER),
    ),
    ...(row.details_needed ? { needsDetails: true } : {}),
    ...(row.counts_sales_from === null ? {} : { salesNote: salesNote(row.counts_sales_from) }),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

const LONG_DAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

/**
 * What a client's page says of a client the import made from a code
 * (docs/features/imports.md, "From when a client's sales count"): the day their sales count
 * from, `day` as `YYYY-MM-DD`. A sale before it stays the seller's own.
 */
export function salesNote(day: string): string {
  const shown = LONG_DAY.format(new Date(`${day}T00:00:00Z`));
  return (
    'Listora added this client from the code on your listings. ' +
    `Their sales count from ${shown}; earlier sales stay yours.`
  );
}

export function pickupView(row: ClientPickupRow, itemCount: number): ClientPickup {
  return {
    id: row.id,
    clientId: row.client_id,
    pickedUpOn: row.picked_up_on,
    itemCount,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The client as an item names it. */
export function itemClientView(row: ClientRow): ItemClient {
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    codeLetters: row.code_letters,
    color: row.color,
  };
}

/** The read-only owner properties `Item` and `ItemSummary` share. */
export interface ItemOwnerView {
  ownership: InventoryItem['ownership'];
  client?: ItemClient;
  clientCode?: string;
  pickup?: ItemPickup;
  returnedOn?: string;
}

/** Each item's owner properties, by item id: two lookups for any number of items. */
export async function itemOwnerViews(
  db: DbExecutor,
  tenant: Tenant,
  items: readonly InventoryItem[],
): Promise<Map<string, ItemOwnerView>> {
  const ids = (pick: (item: InventoryItem) => string | null): string[] => [
    ...new Set(items.flatMap((item) => pick(item) ?? [])),
  ];
  const [clients, pickups] = await Promise.all([
    clientRowsById(
      db,
      tenant,
      ids((item) => item.client_id),
    ),
    pickupRowsById(
      db,
      tenant,
      ids((item) => item.pickup_id),
    ),
  ]);
  return new Map(
    items.map((item) => {
      const client = item.client_id === null ? undefined : clients.get(item.client_id);
      const pickup = item.pickup_id === null ? undefined : pickups.get(item.pickup_id);
      return [
        item.id,
        {
          ownership: item.ownership,
          ...(client === undefined ? {} : { client: itemClientView(client) }),
          ...(item.client_code === null ? {} : { clientCode: item.client_code }),
          ...(pickup === undefined
            ? {}
            : { pickup: { id: pickup.id, pickedUpOn: pickup.picked_up_on } }),
          ...(item.returned_on === null ? {} : { returnedOn: item.returned_on }),
        },
      ];
    }),
  );
}
