// What the clients' screens ask of the API: the lists of items, read whole, and the changes.
// Every call is the contract's; nothing is added up, sorted by its own rule, or decided here.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { TYPED_REMOVAL, type ApiClient } from '../../api/client.ts';
import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { useClients } from '../../frame/Shell.tsx';
import { type Client, type Destination, type ItemsFilter, type ItemSummary } from './items.ts';
import { ITEMS_PER_MOVE } from './rules.ts';

/** The most items a list reads: twenty pages of a hundred. */
export const MAX_ITEMS = 2000;
const PAGE_SIZE = 100;

/** A list of items read whole, and whether it stopped at `MAX_ITEMS` with more to come. */
export interface ItemList {
  readonly items: readonly ItemSummary[];
  readonly isCutShort: boolean;
}

function queryOf(filter: ItemsFilter) {
  switch (filter.kind) {
    case 'clients':
      return { ownership: 'client', sort: 'client' } as const;
    case 'client':
      return { ownership: 'client', clientId: filter.clientId, sort: 'client_code' } as const;
    case 'own':
      return { ownership: 'own' } as const;
    case 'unsorted':
      return { ownership: 'unsorted' } as const;
  }
}

/**
 * Reads a list from its start, page after page, because these lists are for cross-checking: a
 * list cut short would hide the very item being looked for. The server sorts: the items come
 * back in the order it sent them.
 */
export async function readItems(
  api: ApiClient,
  filter: ItemsFilter,
  signal?: AbortSignal,
): Promise<ItemList> {
  const items: ItemSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = unwrap(
      await api.GET('/v1/items', {
        params: {
          query: {
            ...queryOf(filter),
            limit: PAGE_SIZE,
            ...(cursor === undefined ? {} : { cursor }),
          },
        },
        ...(signal === undefined ? {} : { signal }),
      }),
    );
    items.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor !== undefined && items.length < MAX_ITEMS);
  return { items, isCutShort: cursor !== undefined };
}

/** The key of every list of items these screens read; a change drops them all. */
export const CLIENT_ITEMS_KEY = ['clients', 'items'] as const;

/** One list of items: every client's, one client's, the seller's own, or the unsorted ones. */
export function useItems(filter: ItemsFilter) {
  const api = useApi();
  return useQuery({
    queryKey: [...CLIENT_ITEMS_KEY, filter],
    queryFn: ({ signal }) => readItems(api, filter, signal),
  });
}

/** The clients, the counts beside them, and one client by id. */
export function useDirectory() {
  const query = useClients();
  const clients: readonly Client[] = query.data?.data ?? [];
  return {
    query,
    clients,
    hasLoaded: query.data !== undefined,
    unsortedItemCount: query.data?.unsortedItemCount ?? 0,
    ownItemCount: query.data?.ownItemCount ?? 0,
    client: (id: string | undefined): Client | undefined =>
      clients.find((client) => client.id === id),
  };
}

/**
 * Items moved or took a code, or a client changed: everything that was read is read again, the
 * clients first, so every list, count, and section on the page follows, whoever drew it. It
 * answers once the clients are the new ones.
 */
export function useChanged(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    await queryClient.invalidateQueries();
  }, [queryClient]);
}

/**
 * Moves the named items, in order, to a client or to the seller's own, and answers them as they
 * are now. `assignCodes` gives each item that has no code afterwards the client's next one.
 * `typedRemoval`: the move takes codes away and she typed the word for it (MoveItemsDialog).
 */
export async function moveItems(
  api: ApiClient,
  options: {
    readonly itemIds: readonly string[];
    readonly destination: Destination;
    readonly assignCodes: boolean;
    readonly idempotencyKey: string;
    readonly typedRemoval?: boolean;
  },
): Promise<readonly ItemSummary[]> {
  const { destination } = options;
  const answer = unwrap(
    await api.POST('/v1/item-owners', {
      params: { header: { 'Idempotency-Key': options.idempotencyKey } },
      ...(options.typedRemoval === true ? { headers: TYPED_REMOVAL } : {}),
      body: {
        itemIds: [...options.itemIds],
        owner:
          destination.kind === 'own'
            ? { ownership: 'own' }
            : { ownership: 'client', clientId: destination.clientId },
        assignCodes: destination.kind === 'client' && options.assignCodes,
      },
    }),
  );
  return answer.data;
}

/** The items a move sends in one call. */
export function firstBatch<Entry>(entries: readonly Entry[]): readonly Entry[] {
  return entries.slice(0, ITEMS_PER_MOVE);
}

/** Gives an item the typed code, or its client's next one when none is typed; answers the code. */
export async function setItemCode(
  api: ApiClient,
  itemId: string,
  code: string | undefined,
): Promise<string> {
  const item = unwrap(
    await api.PUT('/v1/items/{itemId}/client-code', {
      params: { path: { itemId } },
      body: code === undefined ? {} : { code },
    }),
  );
  if (item.clientCode === undefined) throw new Error('The item took no code.');
  return item.clientCode;
}
