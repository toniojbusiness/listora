// What the inventory shows, read from the page's address and written back to it. The address
// holds the choice (the web keeps nothing in the browser between visits), so a search or an order
// can be bookmarked, survives a reload, and Back undoes it. It holds only what she typed and
// chose: never a token, and nothing about a client but their id. The words are the ones every
// web piece links by: `/items?status=draft`, `/items?client=<id>`, `/items?q=<text>`.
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

const CLIENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CLIENT_OWNER = /^client:(.+)$/;

/** The owner as one word of the menu: `client:<id>`, `clients`, `own`, `unsorted`. */
export function ownerValue(owner: Owner | null): string {
  if (owner === null) return '';
  return owner.kind === 'client' ? `client:${owner.clientId}` : owner.kind;
}

export function ownerOf(value: string | null): Owner | null {
  if (value === 'clients' || value === 'own' || value === 'unsorted') return { kind: value };
  const client = value === null ? undefined : CLIENT_OWNER.exec(value)?.[1];
  return client !== undefined && CLIENT_ID.test(client)
    ? { kind: 'client', clientId: client }
    : null;
}

/**
 * `status` in the address: the quick filter by its item status (`draft`, `ready`, `listed`,
 * `sold`, `archived`), or `needs_you`. Any of the three sold statuses is the Sold filter.
 */
const STATUS_WORDS: Readonly<Record<ShowFilter, string>> = {
  all: '',
  needs_you: 'needs_you',
  drafts: 'draft',
  ready: 'ready',
  listed: 'listed',
  sold: 'sold',
  archived: 'archived',
};

function showOf(status: string | null): ShowFilter {
  if (status === null || status === '') return STANDARD_QUERY.show;
  if (status === 'sold_pending_delist' || status === 'shipped') return 'sold';
  return (
    SHOW_FILTERS.find((filter) => STATUS_WORDS[filter.value] === status)?.value ??
    STANDARD_QUERY.show
  );
}

/** The query an address asks for; anything it does not say, or says wrongly, is the standard. */
export function queryOf(params: URLSearchParams): InventoryQuery {
  const sort = params.get('sort');
  const marketplace = params.get('on');
  const client = params.get('client');
  return {
    search: (params.get('q') ?? '').slice(0, MAX_SEARCH_LENGTH),
    show: showOf(params.get('status')),
    sort: SORTS.find((order) => order.value === sort)?.value ?? STANDARD_QUERY.sort,
    // One client's items by `client=<id>`; every client's, her own, or the unsorted by `whose`.
    owner:
      client !== null && CLIENT_ID.test(client)
        ? { kind: 'client', clientId: client }
        : ownerOf(params.get('whose')),
    marketplace: MARKETPLACE_IDS.find((id) => id === marketplace) ?? null,
    layout: params.get('view') === 'list' ? 'list' : 'wall',
  };
}

/** The address's parameters for a query: only what differs from the standard. */
export function paramsOf(query: InventoryQuery): URLSearchParams {
  const params = new URLSearchParams();
  const search = query.search.trim();
  if (search !== '') params.set('q', search);
  if (query.show !== STANDARD_QUERY.show) params.set('status', STATUS_WORDS[query.show]);
  if (query.sort !== STANDARD_QUERY.sort) params.set('sort', query.sort);
  if (query.owner?.kind === 'client') params.set('client', query.owner.clientId);
  else if (query.owner !== null) params.set('whose', query.owner.kind);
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
/** The most one answer can hold (`listItems`' `limit`). */
export const LARGEST_PAGE = 100;

/** Which items `listItems` is asked for, and in which order: everything but the page. */
function itemsAsked(query: InventoryQuery): ListItemsQuery {
  const statuses = SHOW_FILTERS.find((filter) => filter.value === query.show)?.statuses ?? [];
  const search = query.search.trim();
  const { owner } = query;
  return {
    sort: query.sort,
    ...(search === '' ? {} : { q: search }),
    ...(statuses.length === 0 ? {} : { status: [...statuses] }),
    ...(query.show === 'needs_you' ? { attention: true } : {}),
    ...(owner === null ? {} : { ownership: owner.kind === 'clients' ? 'client' : owner.kind }),
    ...(owner?.kind === 'client' ? { clientId: owner.clientId } : {}),
    ...(query.marketplace === null ? {} : { marketplace: query.marketplace }),
  };
}

/**
 * What `listItems` is asked for a page. The server filters and sorts, so it covers every item.
 * The first page (no `cursor`) also asks how many items there are in all.
 */
export function listItemsQuery(query: InventoryQuery, cursor: string | undefined): ListItemsQuery {
  return {
    ...itemsAsked(query),
    limit: PAGE_SIZE,
    ...(cursor === undefined ? { includeTotal: true } : { cursor }),
  };
}

/**
 * A part of the list read again where it stands: the items between the place it was read
 * after (`cursor`; none for the top of the list) and the place it ended at (`until`; none when
 * the list ended in it), as they are now. As many as one answer can hold, so a part that grew
 * by a few items is still one read. `total` asks how many items there are in all as well.
 */
export function listItemsPartQuery(
  query: InventoryQuery,
  part: { readonly cursor: string | undefined; readonly until: string | undefined },
  total: boolean,
): ListItemsQuery {
  return {
    ...itemsAsked(query),
    limit: LARGEST_PAGE,
    ...(part.cursor === undefined ? {} : { cursor: part.cursor }),
    ...(part.until === undefined ? {} : { until: part.until }),
    ...(total ? { includeTotal: true } : {}),
  };
}

/** The cache's key for a query's items: everything the API is asked, and not the view. */
export function itemsQueryKey(query: InventoryQuery): readonly unknown[] {
  return ['items', 'list', listItemsQuery(query, undefined)];
}
