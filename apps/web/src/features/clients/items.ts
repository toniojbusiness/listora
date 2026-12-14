// An item as the clients' screens show it: enough to recognize it, say whose it is, and read
// its code (the iPad's ClientItem.swift). The system code (`sku`) is never shown.
import type { components } from '@listora/api-contract/types';

import { clientColorNamed, type ClientColorName } from '../../design/index.ts';
import { codeNumber } from './rules.ts';

export type Client = components['schemas']['Client'];
export type ItemSummary = components['schemas']['ItemSummary'];
export type ItemClient = components['schemas']['ItemClient'];

/** Which items a list is of, and so the order the server sends them in. */
export type ItemsFilter =
  | { readonly kind: 'clients' }
  | { readonly kind: 'client'; readonly clientId: string }
  | { readonly kind: 'own' }
  | { readonly kind: 'unsorted' };

/** Whose a moved item is to be. */
export type Destination =
  { readonly kind: 'client'; readonly clientId: string } | { readonly kind: 'own' };

/** "Client 1". The name shows only on the client's own page and where she chooses one. */
export function clientLabel(client: { readonly number: number }): string {
  return `Client ${String(client.number)}`;
}

/** "Client 1 - Jane Roe - JR": the heading of the client's own page. */
export function clientHeading(client: {
  readonly number: number;
  readonly name: string;
  readonly codeLetters: string;
}): string {
  return `${clientLabel(client)} - ${client.name} - ${client.codeLetters}`;
}

/** The color to draw for a client: the one their record names, or the iPad's fallback. */
export function colorOf(client: {
  readonly color: string;
  readonly number: number;
}): ClientColorName {
  return clientColorNamed(client.color, client.number);
}

/** The item's title; without one its code; without either, "Untitled item" (the iPad's ItemName). */
export function displayTitle(item: Pick<ItemSummary, 'title' | 'clientCode'>): string {
  const title = item.title?.trim() ?? '';
  return title === '' ? (item.clientCode ?? 'Untitled item') : title;
}

/** The item has sold (it may still be coming down elsewhere, or already shipped). */
export function isSold(item: Pick<ItemSummary, 'status'>): boolean {
  return ['sold_pending_delist', 'sold', 'shipped'].includes(item.status);
}

/** A client's item that has no code yet: it waits for her to give it one. */
export function needsCode(item: Pick<ItemSummary, 'ownership' | 'clientCode'>): boolean {
  return item.ownership === 'client' && item.clientCode === undefined;
}

const STATUS_LABELS: Readonly<Record<string, string>> = {
  draft: 'Draft',
  ready: 'Ready to list',
  listed: 'Listed',
  sold_pending_delist: 'Sold, delisting',
  sold: 'Sold',
  shipped: 'Shipped',
  archived: 'Archived',
};

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * "Returned Mar 1", or "Returned Mar 1, 2026" for a day in another year than this one. The day
 * is her own calendar day, written out as sent; one that is not a real day shows as sent. No
 * day is counted here.
 */
function returnedLabel(returnedOn: string, thisYear: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(returnedOn);
  const [year, month, day] = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
  const name = MONTHS[month - 1];
  if (match === null || name === undefined || day < 1 || day > 31) return `Returned ${returnedOn}`;
  return year === thisYear
    ? `Returned ${name} ${String(day)}`
    : `Returned ${name} ${String(day)}, ${String(year)}`;
}

/**
 * "Ready to list", "Sold"; a status this build does not know shows as sent. An unsold item
 * given back to its client says so instead, with the day: "Returned Mar 1".
 */
export function statusLabel(
  item: Pick<ItemSummary, 'status' | 'returnedOn'>,
  thisYear: number = new Date().getFullYear(),
): string {
  if (!isSold(item) && item.returnedOn !== undefined) {
    return returnedLabel(item.returnedOn, thisYear);
  }
  return STATUS_LABELS[item.status] ?? item.status;
}

/** The item's status as the design language draws one: only a sold item looks done. */
export function statusDisplay(item: Pick<ItemSummary, 'status' | 'returnedOn'>): {
  readonly tone: string;
  readonly label: string;
} {
  return { tone: isSold(item) ? 'success' : 'neutral', label: statusLabel(item) };
}

/** The small photo of a row; undefined until the item has a photo that is ready. */
export function thumbnailUrl(item: Pick<ItemSummary, 'coverPhoto'>): string | undefined {
  return item.coverPhoto?.urls?.thumbnail;
}

/** The larger photo of a photo card. */
export function photoUrl(item: Pick<ItemSummary, 'coverPhoto'>): string | undefined {
  return item.coverPhoto?.urls?.listing;
}

/** The photo's width over its height; undefined when the item has no photo. */
export function photoAspectRatio(item: Pick<ItemSummary, 'coverPhoto'>): number | undefined {
  const photo = item.coverPhoto;
  return photo === undefined || photo.height <= 0 ? undefined : photo.width / photo.height;
}

/** A card's height over its width, so the wall's columns end about level (the iPad's rule). */
export function cardHeightRatio(item: Pick<ItemSummary, 'coverPhoto'>): number {
  const ratio = Math.min(Math.max(photoAspectRatio(item) ?? 0.8, 0.5), 2);
  return 1 / ratio + 0.5;
}

/**
 * One client's items line up by code, the ones still without a code first, since those need
 * her: the server's order with the uncoded ones brought up from its end. Every other list keeps
 * the server's order.
 */
export function linedUp(
  items: readonly ItemSummary[],
  filter: ItemsFilter,
): readonly ItemSummary[] {
  if (filter.kind !== 'client') return items;
  return items
    .map((item, index) => ({ item, index, number: codeNumber(item.clientCode) }))
    .toSorted((left, right) => {
      if (left.number === undefined || right.number === undefined) {
        if (left.number === right.number) return left.index - right.index;
        return left.number === undefined ? -1 : 1;
      }
      return left.number === right.number ? left.index - right.index : left.number - right.number;
    })
    .map((entry) => entry.item);
}

/** Whether an item belongs in a list of this kind. */
export function belongs(item: ItemSummary, filter: ItemsFilter): boolean {
  switch (filter.kind) {
    case 'clients':
      return item.ownership === 'client';
    case 'client':
      return item.ownership === 'client' && item.client?.id === filter.clientId;
    case 'own':
      return item.ownership === 'own';
    case 'unsorted':
      // An item of a kind this build does not know shows with the unsorted ones.
      return item.ownership !== 'client' && item.ownership !== 'own';
  }
}

/** One client's items, or the seller's own, as Everyone lines them up. */
export interface EveryoneGroup {
  /** The group's client; undefined for My own. */
  readonly client: ItemClient | undefined;
  readonly items: readonly ItemSummary[];
}

/**
 * Everyone's groups: each client by number, also one with no items yet, then the seller's own.
 * The server sorts every client's items by client and code; they are only cut into the clients'
 * groups here. A client whose items were read before the clients were has a group all the same,
 * under the name their items carry.
 */
export function everyoneGroups(
  clients: readonly Client[],
  clientItems: readonly ItemSummary[],
  ownItems: readonly ItemSummary[],
): readonly EveryoneGroup[] {
  const known = new Map<string, ItemClient>();
  const byClient = new Map<string, ItemSummary[]>();
  for (const item of clientItems) {
    if (item.client === undefined) continue;
    if (!known.has(item.client.id)) known.set(item.client.id, item.client);
    const group = byClient.get(item.client.id) ?? [];
    group.push(item);
    byClient.set(item.client.id, group);
  }
  for (const client of clients) known.set(client.id, client);
  return [
    ...[...known.values()]
      .toSorted((left, right) => left.number - right.number)
      .map((client) => ({ client, items: byClient.get(client.id) ?? [] })),
    { client: undefined, items: ownItems },
  ];
}
