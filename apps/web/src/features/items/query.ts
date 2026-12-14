// What the inventory shows, read from the page's address and written back to it. The address
// holds the choice (the web keeps nothing in the browser between visits), so a search or an order
// can be bookmarked, survives a reload, and Back undoes it. It holds only what she typed and
// chose: never a token, and nothing about a client but their id.
import type { operations } from '@listora/api-contract/types';

import {
  MARKETPLACE_IDS,
  SHOW_FILTERS,
  SORTS,
  STANDARD_SORT,
  type ItemSort,
  type MarketplaceId,
  type ShowFilter,
} from './words.ts';

export type ItemsLayout = 'wall' | 'list';

/** Whose items: one client's, every client's, her own, or the ones not sorted yet. */
export type Owner =
  | { readonly kind: 'client'; readonly clientId: string }
  | { readonly kind: 'clients' }
  | { readonly kind: 'own' }
  | { readonly kind: 'unsorted' };

export interface InventoryQuery {
  readonly search: string;
  readonly show: ShowFilter;
  readonly sort: ItemSort;
  readonly owner: Owner | null;
  readonly marketplace: MarketplaceId | null;
  readonly layout: ItemsLayout;
}

export const STANDARD_QUERY: InventoryQuery = {
  search: '',
  show: 'all',
  sort: STANDARD_SORT,
  owner: null,
  marketplace: null,
  layout: 'wall',
};

/** The longest search the API takes. */
export const MAX_SEARCH_LENGTH = 200;

const CLIENT_OWNER = /^client:([A-Za-z0-9_-]{1,64})$/;

/** The owner as one word of the address and of the menu: `client:<id>`, `clients`, `own`, `unsorted`. */
export function ownerValue(owner: Owner | null): string {
  if (owner === null) return '';
  return owner.kind === 'client' ? `client:${owner.clientId}` : owner.kind;
}

export function ownerOf(value: string | null): Owner | null {
  if (value === 'clients' || value === 'own' || value === 'unsorted') return { kind: value };
  const client = value === null ? null : CLIENT_OWNER.exec(value);
  return client?.[1] === undefined ? null : { kind: 'client', clientId: client[1] };
}

/** The query an address asks for; anything it does not say, or says wrongly, is the standard. */
export function queryOf(params: URLSearchParams): InventoryQuery {
  const show = params.get('show');
  const sort = params.get('sort');
  const marketplace = params.get('on');
  return {
    search: (params.get('q') ?? '').slice(0, MAX_SEARCH_LENGTH),
    show: SHOW_FILTERS.find((filter) => filter.value === show)?.value ?? STANDARD_QUERY.show,
    sort: SORTS.find((order) => order.value === sort)?.value ?? STANDARD_QUERY.sort,
    owner: ownerOf(params.get('whose')),
    marketplace: MARKETPLACE_IDS.find((id) => id === marketplace) ?? null,
    layout: params.get('view') === 'list' ? 'list' : 'wall',
  };
}

/** The address's parameters for a query: only what differs from the standard. */
export function paramsOf(query: InventoryQuery): URLSearchParams {
  const params = new URLSearchParams();
  const search = query.search.trim();
  if (search !== '') params.set('q', search);
  if (query.show !== STANDARD_QUERY.show) params.set('show', query.show);
  if (query.sort !== STANDARD_QUERY.sort) params.set('sort', query.sort);
  if (query.owner !== null) params.set('whose', ownerValue(query.owner));
  if (query.marketplace !== null) params.set('on', query.marketplace);
  if (query.layout !== STANDARD_QUERY.layout) params.set('view', query.layout);
  return params;
}

/** A search, a status, an owner, or a marketplace narrows the list (the order and the view do not). */
export function isFiltered(query: InventoryQuery): boolean {
  return (
    query.search.trim() !== '' ||
    query.show !== 'all' ||
    query.owner !== null ||
    query.marketplace !== null
  );
}

/** The same order and view with every filter and the search cleared. */
export function unfiltered(query: InventoryQuery): InventoryQuery {
  return { ...STANDARD_QUERY, sort: query.sort, layout: query.layout };
}

type ListItemsQuery = NonNullable<operations['listItems']['parameters']['query']>;

/** How many items one answer holds. */
export const PAGE_SIZE = 48;

/** What `listItems` is asked for. The server filters and sorts, so it covers every item. */
export function listItemsQuery(query: InventoryQuery, cursor: string | undefined): ListItemsQuery {
  const statuses = SHOW_FILTERS.find((filter) => filter.value === query.show)?.statuses ?? [];
  const search = query.search.trim();
  const { owner } = query;
  return {
    sort: query.sort,
    limit: PAGE_SIZE,
    ...(search === '' ? {} : { q: search }),
    ...(statuses.length === 0 ? {} : { status: [...statuses] }),
    ...(query.show === 'needs_you' ? { attention: true } : {}),
    ...(owner === null ? {} : { ownership: owner.kind === 'clients' ? 'client' : owner.kind }),
    ...(owner?.kind === 'client' ? { clientId: owner.clientId } : {}),
    ...(query.marketplace === null ? {} : { marketplace: query.marketplace }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

/** The cache's key for a query's items: everything the API is asked, and not the view. */
export function itemsQueryKey(query: InventoryQuery): readonly unknown[] {
  return ['items', 'list', listItemsQuery(query, undefined)];
}
