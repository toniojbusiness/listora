/**
 * The orders of `listItems` (the contract's `ItemSort`, docs/features/sorting.md): each one's
 * terms over `inventory_item`, ending with the newest added first so ties keep one order. A
 * list of one owner's items in its page's order keeps what is still for sale on top
 * (`itemListOrder`).
 */
import type { ItemSort, KnownItemOwnership } from '@listora/api-contract';
import { assertNever } from '@listora/shared';
import { sql, type RawBuilder } from 'kysely';

import { isStock } from '../pickups/stock.ts';
import { epochMicroseconds, type SortTerm } from '../sorting.ts';
import { IS_SOLD, SOLD_AT } from './sold.ts';

export const DEFAULT_ITEM_SORT = 'added_newest' satisfies ItemSort;

/** Item ids are UUIDv7, so id order is the order they were added. */
const NEWEST_ADDED: SortTerm = { value: sql`inventory_item.id`, direction: 'desc', type: 'uuid' };

/** When the item was first listed on any marketplace; null if it never was. */
const FIRST_LISTED_AT = sql`(
  select min(listing.listed_at) from marketplace_listing as listing
  where listing.account_id = inventory_item.account_id and listing.item_id = inventory_item.id
)`;

/**
 * Still for sale: what the profit dashboard counts as stock (docs/features/profit.md), so not
 * an item given back to its client.
 */
const FOR_SALE = isStock();

/**
 * Where an item stands on its owner's page (docs/features/clients.md, "The order of a page"):
 * what is still for sale first, then what sold, the newest sale first (one without a recorded
 * sale after the dated ones), then what is neither: given back to its client, or archived. The
 * two sale terms are the same for every item that did not sell, so the page's own order
 * decides among those.
 */
const STANDING: SortTerm[] = [
  {
    value: sql`(case when ${FOR_SALE} then 0 when ${IS_SOLD} then 1 else 2 end)::bigint`,
    direction: 'asc',
    type: 'bigint',
  },
  {
    value: sql`(case when ${IS_SOLD} then (${SOLD_AT} is null) else false end)`,
    direction: 'asc',
    type: 'boolean',
  },
  {
    value: sql`(case when ${IS_SOLD} then coalesce(${epochMicroseconds(SOLD_AT)}, 0) else 0 end)::bigint`,
    direction: 'desc',
    type: 'bigint',
  },
];

/** The number of the item's client ("Client 1"); null for an item that is no client's. */
const CLIENT_NUMBER = sql`(
  select client.number from client
  where client.account_id = inventory_item.account_id and client.id = inventory_item.client_id
)`;

/**
 * A client code in its own order: the letters A to Z, then the number as a number, so `JR999`
 * comes before `JR1000`; items without a code last. A code is letters then digits
 * (`CLIENT_CODE_PATTERN` in `@listora/db`), which the database holds every stored code to.
 */
const CLIENT_CODE: SortTerm[] = [
  { value: sql`(inventory_item.client_code is null)`, direction: 'asc', type: 'boolean' },
  {
    value: sql`coalesce(substring(inventory_item.client_code from '^[A-Z]+'), '')`,
    direction: 'asc',
    type: 'text',
  },
  {
    value: sql`coalesce(substring(inventory_item.client_code from '[0-9]+$')::bigint, 0)`,
    direction: 'asc',
    type: 'bigint',
  },
];

/** Clients' items, then the seller's own, then the unsorted; the clients by number. */
const BY_CLIENT: SortTerm[] = [
  {
    value: sql`(case inventory_item.ownership when 'client' then 0 when 'own' then 1 else 2 end)::bigint`,
    direction: 'asc',
    type: 'bigint',
  },
  { value: sql`coalesce(${CLIENT_NUMBER}, 0)::bigint`, direction: 'asc', type: 'bigint' },
];

/** A nullable value's terms: rows without one last, then the value in `direction`. */
function nullsLast(
  value: RawBuilder<unknown>,
  direction: SortTerm['direction'],
  type: 'bigint' | 'text',
  empty: number | string,
): SortTerm[] {
  return [
    { value: sql`(${value} is null)`, direction: 'asc', type: 'boolean' },
    { value: sql`coalesce(${value}, ${sql.lit(empty)})`, direction, type },
  ];
}

/** The terms of `sort`, in order. */
export function itemSortTerms(sort: ItemSort): SortTerm[] {
  switch (sort) {
    case 'added_newest':
      return [NEWEST_ADDED];
    case 'listed_newest':
    case 'listed_oldest':
      return [
        ...nullsLast(
          epochMicroseconds(FIRST_LISTED_AT),
          sort === 'listed_newest' ? 'desc' : 'asc',
          'bigint',
          0,
        ),
        NEWEST_ADDED,
      ];
    case 'price_high':
    case 'price_low':
      return [
        ...nullsLast(
          sql`inventory_item.list_price_cents`,
          sort === 'price_high' ? 'desc' : 'asc',
          'bigint',
          0,
        ),
        NEWEST_ADDED,
      ];
    case 'stale_first':
      // Aged like the dashboard's dead stock: from the purchase date, else from when it was added.
      return [
        { value: sql`(not (${FOR_SALE}))`, direction: 'asc', type: 'boolean' },
        {
          value: epochMicroseconds(
            sql`coalesce(inventory_item.purchase_date::timestamp at time zone 'UTC', inventory_item.created_at)`,
          ),
          direction: 'asc',
          type: 'bigint',
        },
        NEWEST_ADDED,
      ];
    case 'profit_high':
      return [
        ...nullsLast(
          sql`(inventory_item.list_price_cents - inventory_item.cost_cents)`,
          'desc',
          'bigint',
          0,
        ),
        NEWEST_ADDED,
      ];
    case 'name_az':
      return [
        ...nullsLast(sql`lower(nullif(btrim(inventory_item.title), ''))`, 'asc', 'text', ''),
        NEWEST_ADDED,
      ];
    case 'client':
      return [...BY_CLIENT, ...CLIENT_CODE, NEWEST_ADDED];
    case 'client_code':
      return [...CLIENT_CODE, NEWEST_ADDED];
    default:
      return assertNever(sort);
  }
}

/** The order of one list: its terms, and the name its cursors carry. */
export interface ItemListOrder {
  /**
   * `sort`, or another name where the list's filters change the order, so a cursor issued for
   * one of the two never continues the other.
   */
  name: string;
  terms: SortTerm[];
}

/** The filters of a list that say whose items it is of. */
export interface ItemListOwner {
  ownership?: KnownItemOwnership | undefined;
  clientId?: string | undefined;
}

/**
 * The order of a list. One held to an owner (`ownership` or `clientId`: a client's page,
 * Everyone, My own, To sort) in the order those pages ask for (`client_code`, `client`, or
 * `added_newest`, which is also no `sort` at all) is that owner's page: what is still for sale
 * leads it, what sold follows, newest sale first, and what was given back or archived comes
 * last (`STANDING`), each client's items together under `client`. The apps ask for the pages
 * this way and show them as answered, so the page's order is decided here. Every other list is
 * in `sort` as it reads: the orders a seller picks by name stay what their names say.
 */
export function itemListOrder(sort: ItemSort, owner: ItemListOwner): ItemListOrder {
  const isOwnerPage = owner.ownership !== undefined || owner.clientId !== undefined;
  const terms = isOwnerPage ? ownerPageTerms(sort) : undefined;
  return terms === undefined
    ? { name: sort, terms: itemSortTerms(sort) }
    : { name: `${sort}+sold_last`, terms };
}

/** An owner's page in `sort`; undefined for an order no page asks for. */
function ownerPageTerms(sort: ItemSort): SortTerm[] | undefined {
  switch (sort) {
    case 'added_newest':
      return [...STANDING, NEWEST_ADDED];
    case 'client':
      return [...BY_CLIENT, ...STANDING, ...CLIENT_CODE, NEWEST_ADDED];
    case 'client_code':
      return [...STANDING, ...CLIENT_CODE, NEWEST_ADDED];
    // The orders a seller picks by name stay what their names say.
    case 'listed_newest':
    case 'listed_oldest':
    case 'price_high':
    case 'price_low':
    case 'stale_first':
    case 'profit_high':
    case 'name_az':
      return undefined;
    default:
      return assertNever(sort);
  }
}
