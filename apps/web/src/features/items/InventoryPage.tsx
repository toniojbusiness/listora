// The inventory: every item as a photo wall or a list, with a search, the quick filters, whose
// items, which marketplace, and the order. The server searches, filters, and sorts, so each
// covers every item and not only the ones loaded. Each listing's status is the server's own
// words, in full.
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import { useSearchParams } from 'react-router';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  BrightTag,
  Button,
  ChoiceChips,
  CodeChip,
  EmptyState,
  ErrorState,
  IconButton,
  List,
  ListRow,
  LoadingState,
  Money,
  Page,
  PhotoCard,
  PhotoWall,
  SelectField,
  Stack,
  StatusBadge,
  TextField,
  Thumbnail,
  clientColorNamed,
} from '../../design/index.ts';
import { useClients } from '../../frame/Shell.tsx';
import {
  MAX_SEARCH_LENGTH,
  isFiltered,
  itemsQueryKey,
  listItemsQuery,
  ownerOf,
  ownerValue,
  paramsOf,
  queryOf,
  unfiltered,
  type InventoryQuery,
} from './query.ts';
import { FailedListings } from './FailedListings.tsx';
import {
  MARKETPLACE_IDS,
  SHOW_FILTERS,
  SORTS,
  isSold,
  itemTitle,
  marketplaceName,
  needsYou,
  noListingsNote,
  ownerLabel,
  standingLabel,
  type ItemSort,
  type ItemSummary,
} from './words.ts';
import './items.css';

/** How long after the last key the search is asked of the server. */
const SEARCH_DELAY_MS = 300;

function itemPath(item: ItemSummary): string {
  return `/items/${encodeURIComponent(item.id)}`;
}

/** The item's client's color, or none for an item that is no client's. */
function colorOf(item: ItemSummary) {
  return item.client === undefined ? null : clientColorNamed(item.client.color, item.client.number);
}

/** "eBay: Active (confirmed by eBay)" for each of the item's listings, in the server's words. */
function ListingLines({ item }: { readonly item: ItemSummary }) {
  if (item.listings.length === 0) {
    const note = noListingsNote(item);
    return note === null ? null : <p className="items-note">{note}</p>;
  }
  return (
    <ul className="items-listings" aria-label="Marketplaces">
      {item.listings.map((listing) => (
        <li key={listing.listingId}>
          <span className="items-listing-name">{marketplaceName(listing.marketplace)}:</span>{' '}
          <StatusBadge status={listing.statusDisplay} variant="inline" />
        </li>
      ))}
    </ul>
  );
}

/** Whose it is (a client's code in their color), its price, and where it stands. */
function ItemTags({ item }: { readonly item: ItemSummary }) {
  const owner = ownerLabel(item);
  return (
    <>
      {item.clientCode !== undefined ? (
        <CodeChip code={item.clientCode} color={colorOf(item)} />
      ) : owner === null ? null : (
        <BrightTag client={colorOf(item) ?? undefined}>{owner}</BrightTag>
      )}
      {item.listPrice === undefined ? null : (
        <BrightTag ink>
          <Money amount={item.listPrice} size="inherit" />
        </BrightTag>
      )}
      {isSold(item) ? (
        <BrightTag tone="success" icon="check">
          Sold
        </BrightTag>
      ) : (
        <BrightTag>{standingLabel(item)}</BrightTag>
      )}
    </>
  );
}

function Wall({ items }: { readonly items: readonly ItemSummary[] }) {
  return (
    <PhotoWall
      label="Items"
      items={items}
      itemKey={(item) => item.id}
      heightRatio={(item) => {
        const photo = item.coverPhoto;
        // An estimate to balance the columns: the photo's shape, and room for the words.
        return (photo === undefined ? 1.25 : photo.height / photo.width) + 0.45;
      }}
    >
      {(item) => {
        const attention = needsYou(item);
        const photo = item.coverPhoto;
        return (
          <PhotoCard
            title={itemTitle(item.title)}
            to={itemPath(item)}
            photoUrl={photo?.urls?.thumbnail}
            aspectRatio={photo === undefined ? undefined : photo.width / photo.height}
            clientColor={colorOf(item)}
            overlay={attention === null ? undefined : <StatusBadge status={attention} />}
            tags={
              <>
                <ItemTags item={item} />
                <div className="items-card-listings">
                  <ListingLines item={item} />
                </div>
              </>
            }
          />
        );
      }}
    </PhotoWall>
  );
}

function Rows({ items }: { readonly items: readonly ItemSummary[] }) {
  return (
    <List label="Items">
      {items.map((item) => {
        const attention = needsYou(item);
        return (
          <ListRow
            key={item.id}
            title={itemTitle(item.title)}
            to={itemPath(item)}
            leading={<Thumbnail src={item.coverPhoto?.urls?.thumbnail} />}
            above={
              <span className="items-row-tags">
                <ItemTags item={item} />
                {attention === null ? null : <StatusBadge status={attention} variant="inline" />}
              </span>
            }
            subtitle={<ListingLines item={item} />}
          />
        );
      })}
    </List>
  );
}

/** Nothing to show: nothing needs her, nothing matches, or there are no items at all. */
function Nothing({
  query,
  onClear,
}: {
  readonly query: InventoryQuery;
  readonly onClear: () => void;
}) {
  if (query.show === 'needs_you') {
    return (
      <EmptyState
        icon="success"
        title="Nothing needs you"
        detail="Every listing is going fine. An item shows up here when a change fails or waits for you."
        action={<Button onClick={onClear}>Show all items</Button>}
      />
    );
  }
  if (isFiltered(query)) {
    return (
      <EmptyState
        icon="filter"
        title="No matching items"
        detail="No item matches this search or these filters."
        action={<Button onClick={onClear}>Clear filters</Button>}
      />
    );
  }
  return (
    <EmptyState
      icon="inventory"
      title="No items yet"
      detail="Create an item once, and see where it's listed and what sold on every marketplace."
      steps={[
        'Take photos of the item',
        'Check the details Listora suggests',
        'List it on your marketplaces',
      ]}
    />
  );
}

export function InventoryPage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => queryOf(params), [params]);
  const clients = useClients();

  /** A new choice goes into the address, in place of the last one: Back leaves the inventory. */
  const show = (next: InventoryQuery): void => {
    setParams(paramsOf(next), { replace: true });
  };

  // What is typed is asked of the server a moment after the last key, or at once on Enter.
  const [typed, setTyped] = useState(query.search);
  const [asked, setAsked] = useState(query.search);
  if (asked !== query.search) {
    // The address changed under the field (a cleared filter, Back): the field follows it.
    setAsked(query.search);
    if (typed.trim() !== query.search) setTyped(query.search);
  }
  useEffect(() => {
    if (typed.trim() === query.search) return undefined;
    const timer = window.setTimeout(() => {
      setParams(paramsOf({ ...query, search: typed }), { replace: true });
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [typed, query, setParams]);

  const items = useInfiniteQuery({
    queryKey: itemsQueryKey(query),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      unwrap(
        await api.GET('/v1/items', {
          params: { query: listItemsQuery(query, pageParam) },
          signal,
        }),
      ),
    getNextPageParam: (last) => last.nextCursor,
    // The items shown stay while the next search or order is read.
    placeholderData: keepPreviousData,
  });

  const shown = useMemo(() => {
    // An item added meanwhile can push one onto the next page too: each is shown once.
    const byId = new Map<string, ItemSummary>();
    for (const page of items.data?.pages ?? []) {
      for (const item of page.data) {
        if (!byId.has(item.id)) byId.set(item.id, item);
      }
    }
    return [...byId.values()];
  }, [items.data]);

  const clear = (): void => {
    setTyped('');
    show(unfiltered(query));
  };
  const other = query.layout === 'wall' ? 'list' : 'wall';

  return (
    <Page
      title="Inventory"
      actions={
        <IconButton
          icon={other}
          variant="outlined"
          label={other === 'list' ? 'Show as list' : 'Show as photo wall'}
          onClick={() => {
            show({ ...query, layout: other });
          }}
        />
      }
    >
      <Stack gap="md">
        <form
          role="search"
          className="items-controls"
          onSubmit={(event: SyntheticEvent) => {
            event.preventDefault();
            show({ ...query, search: typed });
          }}
        >
          <div className="items-search">
            <TextField
              label="Search"
              type="search"
              icon="search"
              placeholder="Code, title, or brand"
              autoComplete="off"
              maxLength={MAX_SEARCH_LENGTH}
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
              }}
            />
          </div>
          <SelectField
            label="Sort"
            value={query.sort}
            onChange={(event) => {
              show({ ...query, sort: event.target.value as ItemSort });
            }}
          >
            {SORTS.map((order) => (
              <option key={order.value} value={order.value}>
                {order.label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Whose"
            value={ownerValue(query.owner)}
            onChange={(event) => {
              show({ ...query, owner: ownerOf(event.target.value) });
            }}
          >
            <option value="">Everyone&apos;s</option>
            {(clients.data?.data ?? []).map((client) => (
              <option key={client.id} value={`client:${client.id}`}>
                Client {client.number}
              </option>
            ))}
            <option value="clients">Clients&apos; items</option>
            <option value="own">My own</option>
            <option value="unsorted">To sort</option>
          </SelectField>
          <SelectField
            label="Marketplace"
            value={query.marketplace ?? ''}
            onChange={(event) => {
              const chosen = MARKETPLACE_IDS.find((id) => id === event.target.value);
              show({ ...query, marketplace: chosen ?? null });
            }}
          >
            <option value="">Any marketplace</option>
            {MARKETPLACE_IDS.map((id) => (
              <option key={id} value={id}>
                On {marketplaceName(id)}
              </option>
            ))}
          </SelectField>
        </form>
        <ChoiceChips
          label="Show"
          hideLabel
          options={SHOW_FILTERS}
          value={query.show}
          onChange={(value) => {
            show({ ...query, show: value });
          }}
        />
        {items.isPending ? (
          <LoadingState
            label="Loading your items"
            shape={query.layout === 'wall' ? 'wall' : 'rows'}
          />
        ) : items.isError && shown.length === 0 ? (
          <ErrorState
            problem={items.error}
            onRetry={() => {
              void items.refetch();
            }}
          />
        ) : shown.length === 0 ? (
          <Nothing query={query} onClear={clear} />
        ) : (
          <div className="items-results" aria-busy={items.isPlaceholderData}>
            {query.layout === 'wall' ? <Wall items={shown} /> : <Rows items={shown} />}
            {items.hasNextPage ? (
              <div className="items-more">
                <Button
                  loading={items.isFetchingNextPage}
                  onClick={() => {
                    void items.fetchNextPage();
                  }}
                >
                  Show more items
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </Stack>
      <FailedListings />
    </Page>
  );
}
