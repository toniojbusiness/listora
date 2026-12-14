// How marketplaces, statuses, days, and counts read on the sales and reports screens: the same
// words as the iPad's (`SaleFormatting.swift`, `SalesSummaryView.swift`). Everything the server
// words itself (a delist's status, what the seller keeps) is drawn as sent, and nothing here
// adds, splits, or compares amounts of money or counts days.
import type { components } from '@listora/api-contract/types';

import type { StatusDisplay } from '../../design/index.ts';

type Schemas = components['schemas'];
export type Sale = Schemas['Sale'];
export type SaleItem = Schemas['SaleItem'];
export type SaleSort = Schemas['SaleSort'];
export type SalesSummary = Schemas['SalesSummary'];
export type SaleSplit = Schemas['SaleSplit'];
export type ConsignmentLine = Schemas['ConsignmentLine'];
export type SellerKeep = Schemas['SellerKeep'];
export type FeeLine = Schemas['FeeLine'];
export type MoneyAmount = Schemas['Money'];

const MARKETPLACES: Readonly<Record<string, string>> = {
  ebay: 'eBay',
  depop: 'Depop',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  vinted: 'Vinted',
};

/** The marketplace's own spelling; an id this build does not know shows as sent. */
export function marketplaceName(id: string): string {
  return (Object.hasOwn(MARKETPLACES, id) ? MARKETPLACES[id] : undefined) ?? id;
}

const SALE_STATUSES: Readonly<Record<string, StatusDisplay>> = {
  detected: { label: 'New', tone: 'in_progress' },
  confirmed: { label: 'Confirmed', tone: 'success' },
  shipped: { label: 'Shipped', tone: 'success' },
  canceled: { label: 'Canceled', tone: 'neutral' },
  returned: { label: 'Returned', tone: 'neutral' },
};

/** "New", "Shipped"; a status added after this build shows as sent, in the neutral tone. */
export function saleStatus(status: string): StatusDisplay {
  return (
    (Object.hasOwn(SALE_STATUSES, status) ? SALE_STATUSES[status] : undefined) ?? {
      label: status,
      tone: 'neutral',
    }
  );
}

/** The sale no longer stands. */
export function isUndone(status: string): boolean {
  return status === 'canceled' || status === 'returned';
}

/** The item's title; without one, its client code; without either, "Untitled item". */
export function itemName(item: { readonly title?: string; readonly clientCode?: string }): string {
  const title = item.title?.trim() ?? '';
  return title === '' ? (item.clientCode ?? 'Untitled item') : title;
}

/** "Linen Blend Blazer", or "Linen Blend Blazer + 1 more" for a bundle. */
export function saleTitle(sale: Sale): string {
  const [first] = sale.items;
  const name = first === undefined ? 'Sale' : itemName(first);
  return sale.items.length > 1 ? `${name} + ${String(sale.items.length - 1)} more` : name;
}

/** One of the sale's items is a client's: it carries the client's code. */
export function hasClientItem(sale: Sale): boolean {
  return sale.items.some((item) => item.clientCode !== undefined);
}

const DAY = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
const TIMESTAMP = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const MONTH_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });
// A calendar day or month the server sent is drawn as that day, whatever the computer's zone.
const CALENDAR_DAY = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const MONTH_NAME = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const MONTH_AND_YEAR = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function written(format: Intl.DateTimeFormat, value: string, fallback: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : format.format(date);
}

/** "Dec 14, 2026" for a moment, on this computer's calendar. */
export function day(timestamp: string): string {
  return written(DAY, timestamp, timestamp);
}

/** "Dec 14, 3:33 AM". */
export function timestamp(value: string): string {
  return written(TIMESTAMP, value, value);
}

/** "Dec 14, 2026" for a day the server sent as `2026-12-14`. */
export function calendarDay(date: string): string {
  return written(CALENDAR_DAY, `${date}T00:00:00Z`, date);
}

/** "December" for `2026-12`; `withYear` gives "December 2026". */
export function monthName(month: string, withYear = false): string {
  return written(withYear ? MONTH_AND_YEAR : MONTH_NAME, `${month}-01T00:00:00Z`, month);
}

/** "41 sales, 44 items, since Sep 2026"; one item per sale says only the sales. */
export function salesCounts(sales: number, items: number, since?: string): string {
  let text = sales === 1 ? '1 sale' : `${String(sales)} sales`;
  if (items !== sales) text += items === 1 ? ', 1 item' : `, ${String(items)} items`;
  if (since !== undefined) text += `, since ${written(MONTH_YEAR, since, since)}`;
  return text;
}

const ONE_DECIMAL = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/** "40%" for 4000 basis points, "66.7%" for 6670: a rate, never an amount of money. */
export function percent(basisPoints: number): string {
  return `${ONE_DECIMAL.format(basisPoints / 100)}%`;
}

/** "+125.5%" for 12550 basis points; a loss reads "-12%". */
export function roi(basisPoints: number): string {
  return basisPoints > 0 ? `+${percent(basisPoints)}` : percent(basisPoints);
}

const FEE_TYPES: Readonly<Record<string, string>> = {
  marketplace: 'Marketplace fee',
  payment: 'Payment processing',
  shipping_label: 'Shipping label',
  promotion: 'Promotion',
  tax: 'Tax',
};

/** A fee's name: the marketplace's own, else its type; an unknown type reads like `other`. */
export function feeLabel(fee: FeeLine): string {
  if (fee.description !== undefined && fee.description.trim() !== '') return fee.description;
  return (Object.hasOwn(FEE_TYPES, fee.type) ? FEE_TYPES[fee.type] : undefined) ?? 'Other fee';
}

const CATEGORY_WORDS: Readonly<Record<string, string>> = {
  t_shirts: 'T-shirts',
  hoodies_sweatshirts: 'Hoodies & sweatshirts',
  jumpsuits_rompers: 'Jumpsuits & rompers',
  sleep_lounge: 'Sleep & lounge',
  suits_sets: 'Suits & sets',
  one_pieces: 'One-pieces',
  cover_ups: 'Cover-ups',
};

/** "Clothing › Tops › T-shirts" for `clothing/tops/t_shirts`, as the iPad's `VocabularyName`. */
export function categoryName(path: string): string {
  return path
    .split('/')
    .filter((part) => part !== '')
    .map((part) => {
      const known = Object.hasOwn(CATEGORY_WORDS, part) ? CATEGORY_WORDS[part] : undefined;
      if (known !== undefined) return known;
      const words = part.replaceAll('_', ' ');
      return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
    })
    .join(' › ');
}

/** The orders the list can be in, with the iPad's names, in its menu's order. */
export const SALE_SORTS: readonly { readonly value: SaleSort; readonly label: string }[] = [
  { value: 'sold_newest', label: 'Recently sold' },
  { value: 'sold_oldest', label: 'Date sold: oldest' },
  { value: 'price_high', label: 'Price: high to low' },
  { value: 'price_low', label: 'Price: low to high' },
  { value: 'profit_high', label: 'Profit: high to low' },
];

export function isSaleSort(value: string): value is SaleSort {
  return SALE_SORTS.some((sort) => sort.value === value);
}

/** The computer's IANA time zone, which the server counts days and months in. */
export function sellerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** "1 sale" or "3 sales": a count in words. */
export function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${String(count)} ${many}`;
}
