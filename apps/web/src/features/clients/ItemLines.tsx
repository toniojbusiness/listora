// Items as the clients' screens line them up: a plain list for cross-checking, or a wall of
// photo cards. Choosing an item opens the item sheet over the page (ItemSheet.tsx).
import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import {
  BrightTag,
  Card,
  CodeChip,
  ErrorState,
  formatMoney,
  List,
  ListRow,
  LoadingState,
  Money,
  PhotoCard,
  PhotoWall,
  Stack,
  StatusBadge,
  Thumbnail,
} from '../../design/index.ts';
import { MAX_ITEMS, type ItemList } from './api.ts';
import {
  cardHeightRatio,
  colorOf,
  displayTitle,
  isSold,
  needsCode,
  photoAspectRatio,
  photoUrl,
  shownPrice,
  soldLabel,
  statusDisplay,
  statusLabel,
  thumbnailUrl,
  type ItemSummary,
} from './items.ts';

import './clients.css';

/** The address that opens an item's sheet over the page it is on. */
export function itemSheetLink(item: Pick<ItemSummary, 'id'>): string {
  return `?item=${encodeURIComponent(item.id)}`;
}

/**
 * The item's code as a bright tag in its client's color; "No code" in the tone that asks for
 * her while a client's item still waits for one; nothing for an item that has no client.
 */
export function ItemCodeTag({ item }: { readonly item: ItemSummary }) {
  if (item.clientCode !== undefined && item.client !== undefined) {
    return <CodeChip code={item.clientCode} color={colorOf(item.client)} />;
  }
  if (needsCode(item)) {
    return (
      <BrightTag tone="warning" icon="actionNeeded">
        No code
      </BrightTag>
    );
  }
  return null;
}

/** The code tag when the item has one to show; undefined so a row leaves the line out. */
function codeTagOf(item: ItemSummary): ReactNode {
  return item.clientCode !== undefined || needsCode(item) ? <ItemCodeTag item={item} /> : undefined;
}

/** What ends an item's row: its price, or what it sold for, over its status. */
export function ItemPriceAndStatus({ item }: { readonly item: ItemSummary }) {
  const price = shownPrice(item);
  return (
    <>
      {price === undefined ? null : <Money amount={price} />}
      <StatusBadge variant="inline" status={statusDisplay(item)} />
    </>
  );
}

/** An item in a lined-up list: photo, code, title, then price and status at the end. */
export function ItemRow({ item }: { readonly item: ItemSummary }) {
  return (
    <ListRow
      title={displayTitle(item)}
      to={itemSheetLink(item)}
      leading={<Thumbnail src={thumbnailUrl(item)} />}
      above={codeTagOf(item)}
      trailing={<ItemPriceAndStatus item={item} />}
    />
  );
}

/**
 * An item as a large photo card of the wall, with bright tags for its code, price, and status;
 * a sold item's say what it sold for and the day it sold.
 */
export function ItemPhotoCard({ item }: { readonly item: ItemSummary }) {
  const price = shownPrice(item);
  return (
    <PhotoCard
      title={displayTitle(item)}
      to={itemSheetLink(item)}
      photoUrl={photoUrl(item) ?? thumbnailUrl(item)}
      aspectRatio={photoAspectRatio(item)}
      clientColor={item.client === undefined ? null : colorOf(item.client)}
      tags={
        <>
          <ItemCodeTag item={item} />
          {price === undefined ? null : <BrightTag ink>{formatMoney(price)}</BrightTag>}
          {isSold(item) ? (
            <BrightTag tone="success" icon="check">
              {soldLabel(item)}
            </BrightTag>
          ) : (
            <BrightTag>{statusLabel(item)}</BrightTag>
          )}
        </>
      }
    />
  );
}

export type ItemsLayout = 'wall' | 'list';

/** Some items, as a wall or lined up in a card; an empty list says so in `emptyMessage`. */
export function ItemLines({
  label,
  items,
  layout = 'list',
  emptyMessage = 'No items yet.',
  isCutShort = false,
}: {
  /** What the list is, for a screen reader: "Client 1's items". */
  readonly label: string;
  readonly items: readonly ItemSummary[];
  readonly layout?: ItemsLayout;
  readonly emptyMessage?: string;
  /** True when the list has more items than it reads, so these are not all of them. */
  readonly isCutShort?: boolean;
}) {
  if (items.length === 0)
    return <p className="clients-text ds-type-subheadline ds-text-secondary">{emptyMessage}</p>;
  return (
    <Stack gap="sm">
      {layout === 'wall' ? (
        <PhotoWall
          label={label}
          items={items}
          itemKey={(item) => item.id}
          heightRatio={cardHeightRatio}
        >
          {(item) => <ItemPhotoCard item={item} />}
        </PhotoWall>
      ) : (
        <Card>
          <List label={label}>
            {items.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </List>
        </Card>
      )}
      {isCutShort ? (
        <p className="clients-text ds-type-footnote ds-text-secondary">
          Showing the first {MAX_ITEMS} items.
        </p>
      ) : null}
    </Stack>
  );
}

/**
 * One list of items in the state it is in: being read, failed with a way to try again, empty,
 * or its items. A list that failed keeps what it had and says why above it.
 */
export function ItemsBlock({
  query,
  children,
}: {
  readonly query: UseQueryResult<ItemList>;
  readonly children: (list: ItemList) => ReactNode;
}) {
  const retry = (): void => {
    void query.refetch();
  };
  if (query.data === undefined) {
    return query.isError ? (
      <ErrorState problem={query.error} onRetry={retry} />
    ) : (
      <LoadingState label="Loading items" />
    );
  }
  return (
    <Stack gap="sm">
      {query.isError ? <ErrorState problem={query.error} onRetry={retry} /> : null}
      {children(query.data)}
    </Stack>
  );
}
