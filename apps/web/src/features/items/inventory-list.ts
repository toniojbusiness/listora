// The inventory's items, however many there are: read a page at a time as she scrolls, kept
// while she is elsewhere, and read again in place. Whenever the list is asked again (she comes
// back to it, or to the tab, or something changed an item), only the top of the list (what is
// new, and how many there are in all) and the parts on screen are read, each between the two
// places it was first read between, and put back where they stand: an item added there is in
// it, one deleted or moved away is not, and nothing she has loaded is dropped. A part she is
// not looking at is read again when she scrolls to it (docs/features/inventory.md, "A long
// list").
import {
  keepPreviousData,
  useInfiniteQuery,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';

import { unwrap, type ApiProblem } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { itemsQueryKey, listItemsPartQuery, listItemsQuery, type InventoryQuery } from './query.ts';
import type { ItemSummary } from './words.ts';

/** A stretch of the list as one read answered it. */
export interface ItemsPart {
  readonly data: readonly ItemSummary[];
  /** The place it ends at; none when the list ended in it. */
  readonly nextCursor?: string;
  /** How many items there are in all; only the top of the list says. */
  readonly total?: number;
  /** Its turn among the reads: of two parts holding one item, the later read is right. */
  readonly read: number;
}

type Loaded = InfiniteData<ItemsPart, string | undefined>;

/** How long the loaded items are kept while she is on another page, to come back to. */
const KEPT_FOR_MS = 30 * 60_000;
/** How long after the last scroll the parts now on screen are looked at. */
const SCROLL_REST_MS = 200;
/** How many reads one part takes at most, when it grew past one answer. */
const MOST_READS_OF_A_PART = 10;

let reads = 0;
const nextRead = (): number => {
  reads += 1;
  return reads;
};

/** Each item once: one that moved while a part was read in several answers can be in two. */
function unique(items: readonly ItemSummary[]): ItemSummary[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/**
 * Every loaded item once, in the list's order. An item in two parts moved between their reads:
 * it is where the later read has it.
 */
export function itemsOf(parts: readonly ItemsPart[]): ItemSummary[] {
  const holder = new Map<string, ItemsPart>();
  for (const part of parts) {
    for (const item of part.data) {
      const held = holder.get(item.id);
      if (held === undefined || held.read < part.read) holder.set(item.id, part);
    }
  }
  return parts.flatMap((part) => part.data.filter((item) => holder.get(item.id) === part));
}

/** Every item's card or row in `results`, by the item's id, and where it is in the window. */
export function* itemLinks(
  results: HTMLElement,
): Generator<{ readonly id: string; readonly box: DOMRect }> {
  for (const link of results.querySelectorAll<HTMLAnchorElement>('a[href^="/items/"]')) {
    yield {
      id: decodeURIComponent(link.getAttribute('href')?.slice('/items/'.length) ?? ''),
      box: (link.closest('[role="listitem"], li') ?? link).getBoundingClientRect(),
    };
  }
}

/** The ids of the items whose card or row is in the window now. */
function itemsOnScreen(results: HTMLElement | null): Set<string> {
  const ids = new Set<string>();
  if (results === null) return ids;
  for (const { id, box } of itemLinks(results)) {
    if (box.height > 0 && box.bottom > 0 && box.top < window.innerHeight) ids.add(id);
  }
  return ids;
}

/** The places the parts on screen were read after (none, for the top of the list). */
function partsOnScreen(loaded: Loaded | undefined, results: HTMLElement | null) {
  const showing = new Set<string | undefined>();
  const ids = itemsOnScreen(results);
  if (loaded === undefined || ids.size === 0) return showing;
  for (const [index, part] of loaded.pages.entries()) {
    if (part.data.some((item) => ids.has(item.id))) showing.add(loaded.pageParams[index]);
  }
  return showing;
}

export interface InventoryList {
  /** Every loaded item, in the list's order. */
  readonly shown: readonly ItemSummary[];
  /** How many items there are in all, when the server has said. */
  readonly total: number | undefined;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly loadMore: () => void;
  /** Nothing is loaded yet. */
  readonly isPending: boolean;
  /** The items shown are the last search's or order's, while the next is read. */
  readonly isStale: boolean;
  readonly error: ApiProblem | null;
  readonly retry: () => void;
}

/**
 * The items of `query`. `results` is the element the cards or rows are drawn in, which says
 * which of them are on screen.
 */
export function useInventoryList(
  query: InventoryQuery,
  results: RefObject<HTMLElement | null>,
): InventoryList {
  const api = useApi();
  const key = useMemo(() => itemsQueryKey(query), [query]);
  /** The parts to read in the pass under way, and the ones it left for when they are scrolled to. */
  const wanted = useRef(new Set<string | undefined>());
  const left = useRef(new Set<string | undefined>());

  const readPart = useCallback(
    async (
      client: QueryClient,
      cursor: string | undefined,
      signal: AbortSignal,
    ): Promise<ItemsPart> => {
      const loaded = client.getQueryData<Loaded>(key);
      const index = loaded?.pageParams.indexOf(cursor) ?? -1;
      const part = index < 0 ? undefined : loaded?.pages[index];
      if (part === undefined) {
        // The first page, or the next one: a page of its own.
        const page = unwrap(
          await api.GET('/v1/items', { params: { query: listItemsQuery(query, cursor) }, signal }),
        );
        return { ...page, data: unique(page.data), read: nextRead() };
      }
      // A pass over what is loaded starts at the top of the list: what is on screen now is
      // what it reads.
      if (index === 0) {
        wanted.current = partsOnScreen(loaded, results.current);
        left.current = new Set();
      } else if (!wanted.current.has(cursor)) {
        left.current.add(cursor);
        return part;
      }
      const rows: ItemSummary[] = [];
      let total: number | undefined;
      let until = part.nextCursor;
      let after = cursor;
      for (let read = 0; read < MOST_READS_OF_A_PART; read += 1) {
        const page = unwrap(
          await api.GET('/v1/items', {
            params: {
              query: listItemsPartQuery(
                query,
                { cursor: after, until: part.nextCursor },
                index === 0 && read === 0,
              ),
            },
            signal,
          }),
        );
        rows.push(...page.data);
        total ??= page.total;
        if (page.nextCursor === undefined) break;
        if (part.nextCursor === undefined) {
          // The list ended in this part and goes on past it now: the rest loads as she scrolls.
          until = page.nextCursor;
          break;
        }
        after = page.nextCursor;
      }
      return {
        data: unique(rows),
        ...(until === undefined ? {} : { nextCursor: until }),
        ...(total === undefined ? {} : { total }),
        read: nextRead(),
      };
    },
    [api, key, query, results],
  );

  const items = useInfiniteQuery<
    ItemsPart,
    ApiProblem,
    Loaded,
    readonly unknown[],
    string | undefined
  >({
    queryKey: key,
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal, client }) => readPart(client, pageParam, signal),
    getNextPageParam: (last) => last.nextCursor,
    // The items shown stay while the next search or order is read.
    placeholderData: keepPreviousData,
    gcTime: KEPT_FOR_MS,
  });

  // A part left unread by the last pass is read once she has scrolled to it and stopped.
  const { refetch, isFetching, data } = items;
  useEffect(() => {
    let timer: number | undefined;
    const look = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (isFetching || left.current.size === 0) return;
        const showing = partsOnScreen(data, results.current);
        if ([...showing].some((cursor) => left.current.has(cursor))) {
          void refetch({ cancelRefetch: false });
        }
      }, SCROLL_REST_MS);
    };
    window.addEventListener('scroll', look, { passive: true });
    // A pass that just ended may have left a part she has scrolled to meanwhile.
    look();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', look);
    };
  }, [refetch, isFetching, data, results]);

  const shown = useMemo(() => itemsOf(data?.pages ?? []), [data]);
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = items;
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  return {
    shown,
    total: data?.pages[0]?.total,
    hasMore: hasNextPage,
    isLoadingMore: isFetchingNextPage,
    loadMore,
    isPending: items.isPending,
    isStale: items.isPlaceholderData,
    error: items.isError ? items.error : null,
    retry: () => {
      void refetch();
    },
  };
}
