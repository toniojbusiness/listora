// How a sold order reads wherever the website shows one: Today, a sale's page, and a sold item's
// page. Where it stands is the server's words (`fulfillment.statusDisplay`), drawn as sent.
import type { components } from '@listora/api-contract/types';

type Schemas = components['schemas'];
export type Fulfillment = Schemas['SaleFulfillment'];

const MARKETPLACES: Readonly<Record<string, string>> = {
  ebay: 'eBay',
  depop: 'Depop',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  vinted: 'Vinted',
};

/** The shop's own spelling; an id this build does not know shows as sent. */
export function shopName(id: string): string {
  return (Object.hasOwn(MARKETPLACES, id) ? MARKETPLACES[id] : undefined) ?? id;
}

export interface OrderItemWords {
  readonly title?: string;
  readonly clientCode?: string;
  readonly sku: string;
  readonly sizeLabel?: string;
}

/** The item's title; without one, the code she knows it by. */
export function orderItemName(item: OrderItemWords): string {
  const title = item.title?.trim() ?? '';
  return title === '' ? (item.clientCode ?? 'Untitled item') : title;
}

/** "Denim jacket", or "Denim jacket + 2 more" for a bundle. */
export function orderName(items: readonly OrderItemWords[]): string {
  const [first] = items;
  if (first === undefined) return 'This order';
  const name = orderItemName(first);
  return items.length === 1 ? name : `${name} + ${String(items.length - 1)} more`;
}

/** Where to find it: its code, and its bin when it is in one. */
export function whereToFind(item: {
  readonly clientCode?: string;
  readonly sku: string;
  readonly location?: { readonly code: string };
}): string {
  const code = item.clientCode ?? item.sku;
  return item.location === undefined ? code : `${code} · Bin ${item.location.code}`;
}
