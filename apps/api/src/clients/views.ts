import type { Client, ClientPickup, ItemClient, ItemPickup } from '@listora/api-contract';
import {
  formatClientCode,
  MAX_CLIENT_CODE_NUMBER,
  parseClientCode,
  type DbExecutor,
  type InventoryItem,
  type NextClientCode,
} from '@listora/db';

import type { Tenant } from '../tenancy.ts';
import {
  clientRowsById,
  pickupRowsById,
  type ClientItemCount,
  type ClientPickupRow,
  type ClientRow,
} from './repository.ts';

/**
 * The contract's `Client` for a row, how many items it has, and the code its next item takes
 * (`nextClientCodeOffers`; no code once the client's numbers are used up).
 */
export function clientView(
  row: ClientRow,
  items: ClientItemCount,
  next: NextClientCode | undefined,
): Client {
  const note = next === undefined ? undefined : nextCodeNote(row.code_letters, next);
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
    itemCount: items.total,
    forSaleItemCount: items.forSale,
    soldItemCount: items.sold,
    itemsNote: itemsNote(items),
    // The code the allocator gives out next. A client whose numbers are used up has none to
    // offer; the contract needs a code, so it shows the last one.
    nextCode: next?.code ?? formatClientCode(row.code_letters, MAX_CLIENT_CODE_NUMBER),
    ...(row.next_code_from === null
      ? {}
      : { nextCodeSet: formatClientCode(row.code_letters, row.next_code_from) }),
    ...(note === undefined ? {} : { nextCodeNote: note }),
    ...(row.details_needed ? { needsDetails: true } : {}),
    ...(row.sales_count_from_day === null
      ? {}
      : {
          salesCountFrom: row.sales_count_from_day,
          salesNote: salesNote(row.sales_count_from_day),
        }),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * What a client's page says beside a next code that is not the first one looked at: the codes
 * from there up to it are all in use, so they were passed over, and the sentence says by what.
 * When no item has any of them, they are only the code line of listings on her shops, which
 * she can change there. Nothing to say when the first code was free. The words are the
 * seller's (docs/features/wording.md): code, item, listing, shop.
 */
export function nextCodeNote(letters: string, next: NextClientCode): string | undefined {
  const number = next.code === undefined ? undefined : parseClientCode(next.code)?.number;
  if (next.code === undefined || number === undefined || number <= next.from) return undefined;
  const first = formatClientCode(letters, next.from);
  const last = formatClientCode(letters, number - 1);
  const one = first === last;
  const passed = number - next.from;
  const codes = one ? first : `${first} to ${last}`;
  if (next.onListingsOnly >= passed) {
    return (
      `${codes} ${one ? 'is' : 'are'} not on any item, but ${one ? 'a listing' : 'listings'} in your shops ` +
      `still ${one ? 'shows it' : 'show them'}, so the next code is ${next.code}. Change the code on ` +
      `${one ? 'that listing' : 'those listings'} in the shop's app and ${one ? 'it is' : 'they are'} free again.`
    );
  }
  const used = `${codes} ${one ? 'is' : 'are'} already in use, so the next code is ${next.code}.`;
  return next.onListingsOnly === 0
    ? used
    : `${used} ${String(next.onListingsOnly)} of them ${next.onListingsOnly === 1 ? 'is' : 'are'} only on listings in your shops, not on an item.`;
}

const LONG_DAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

/**
 * What a client's page says of a client whose sales count from a day of their own
 * (docs/features/consignment.md, "From when a client's sales count"), `day` as `YYYY-MM-DD`:
 * a sale before it stays the seller's own.
 */
export function salesNote(day: string): string {
  const shown = LONG_DAY.format(new Date(`${day}T00:00:00Z`));
  return `This client's sales count from ${shown}. Earlier sales stay yours.`;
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

/**
 * A client's items as two numbers, the way its page groups them: `8 for sale, 4 sold`. Items
 * given back unsold or hidden are in neither, so a client with only those reads `0 for sale, 0
 * sold`.
 */
export function itemsNote(items: Pick<ClientItemCount, 'forSale' | 'sold'>): string {
  return `${String(items.forSale)} for sale, ${String(items.sold)} sold`;
}
