// The words the inventory and an item's page read, the same as on the iPad
// (apps/ios/.../InventoryFeature/Model/Formatting.swift, InventorySort.swift, InventoryFilter.swift,
// MarketplaceRowState.swift, ItemActivityModel.swift). A status of a listing is never worded
// here: it is the server's `statusDisplay`, drawn as sent. Nothing here adds money or counts days.
import type { components } from '@listora/api-contract/types';

type Schemas = components['schemas'];
export type Item = Schemas['Item'];
export type ItemSummary = Schemas['ItemSummary'];
export type ItemSort = Schemas['ItemSort'];
export type Listing = Schemas['Listing'];
export type ActivityEntry = Schemas['ActivityEntry'];

/** A name by its key; a key this build does not know has none (the contract's sets are open). */
type Names = Readonly<Record<string, string | undefined>>;

function named(names: Names, key: string): string | undefined {
  return Object.hasOwn(names, key) ? names[key] : undefined;
}

const MARKETPLACES: Names = {
  ebay: 'eBay',
  depop: 'Depop',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  vinted: 'Vinted',
};

/** The marketplace's own spelling; an id this build does not know shows as sent. */
export function marketplaceName(id: string): string {
  return named(MARKETPLACES, id) ?? id;
}

/** The marketplaces the filter offers, in the iPad's order. */
export const MARKETPLACE_IDS = ['ebay', 'depop', 'poshmark', 'mercari', 'vinted'] as const;
export type MarketplaceId = (typeof MARKETPLACE_IDS)[number];

export function isMarketplaceId(value: string): value is MarketplaceId {
  return (MARKETPLACE_IDS as readonly string[]).includes(value);
}

const ITEM_STATUSES: Names = {
  draft: 'Draft',
  ready: 'Ready to list',
  listed: 'Listed',
  sold_pending_delist: 'Sold, delisting',
  sold: 'Sold',
  shipped: 'Shipped',
  archived: 'Archived',
};

/** "Ready to list", "Sold, delisting"; a status this build does not know shows as sent. */
export function itemStatusLabel(status: string): string {
  return named(ITEM_STATUSES, status) ?? status;
}

/** Sold, shipped, or sold and still being taken down elsewhere. */
export function isSold(item: Pick<ItemSummary, 'status'>): boolean {
  return (
    item.status === 'sold' || item.status === 'shipped' || item.status === 'sold_pending_delist'
  );
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A calendar day as the server sends it (`YYYY-MM-DD`), in words: "Dec 3", or "Dec 3, 2025" for
 * a day in another year than this one. It is a day on the seller's own calendar and no moment in
 * time, so it is written as sent and never moved by a time zone; anything that is not a real day
 * shows as sent.
 */
export function dayInWords(day: string, now: Date = new Date()): string {
  const match = DAY.exec(day);
  if (match === null) return day;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const noon = new Date(Date.UTC(year, month - 1, date, 12));
  // The calendar rolls February 30 over into March; a real day reads back as written.
  if (
    noon.getUTCFullYear() !== year ||
    noon.getUTCMonth() !== month - 1 ||
    noon.getUTCDate() !== date
  ) {
    return day;
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(year === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(noon);
}

/** A moment's day on this computer's calendar, as a date field holds one: `2026-12-31`. */
export function localDay(moment: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${String(moment.getFullYear())}-${two(moment.getMonth() + 1)}-${two(moment.getDate())}`;
}

/** The moment sent for a sale on `day`: now for today, else noon of that day here. */
export function soldMoment(day: string, now: Date): string {
  return day === localDay(now) ? now.toISOString() : new Date(`${day}T12:00:00`).toISOString();
}

/** "Dec 30", or "Dec 30, 2025" in another year: a moment's day, in the computer's own zone. */
export function momentDayInWords(timestamp: string, now: Date = new Date()): string {
  const moment = new Date(timestamp);
  return Number.isNaN(moment.getTime()) ? timestamp : dayInWords(localDay(moment), now);
}

/** "Oct 24, 3:05 PM": a moment, in the computer's own time zone. */
export function timestampInWords(timestamp: string): string {
  const moment = new Date(timestamp);
  if (Number.isNaN(moment.getTime())) return timestamp;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(moment);
}

/**
 * Where the item stands, in the words every list and card shows: "Returned Dec 3" for one given
 * back to its client, which is not "Ready to list" however its status reads; else its status.
 */
export function standingLabel(
  item: Pick<ItemSummary, 'status' | 'returnedOn'>,
  now: Date = new Date(),
): string {
  if (!isSold(item) && item.returnedOn !== undefined) {
    return `Returned ${dayInWords(item.returnedOn, now)}`;
  }
  return itemStatusLabel(item.status);
}

/** Why an item that went back to its client is not listed, or listed again. */
export const RETURNED_REASON = "Returned to its client, so it isn't listed.";

/**
 * What an item on no marketplace says instead of its listings; nothing for one given back, which
 * is not waiting to be listed.
 */
export function noListingsNote(item: Pick<ItemSummary, 'status' | 'returnedOn'>): string | null {
  if (item.returnedOn !== undefined) return null;
  if (item.status === 'ready') return 'Not listed anywhere yet';
  if (item.status === 'draft') return 'Review it, then list it';
  return null;
}

/**
 * "Needs you" on an item with a listing whose newest change failed (red) or waits for the seller
 * (amber), as a status in the design system's shape; null for an item that needs nothing.
 */
export function needsYou(
  item: Pick<ItemSummary, 'listings'>,
): { readonly tone: string; readonly label: string } | null {
  const tones = item.listings.map((listing) => listing.statusDisplay.tone as string);
  if (tones.includes('failed')) return { tone: 'failed', label: 'Needs you' };
  if (tones.includes('action_needed')) return { tone: 'action_needed', label: 'Needs you' };
  return null;
}

/**
 * How many items are loaded and how many there are in all for what she is looking at: "120 of
 * 456 items" while there are more to scroll to, "456 items" once they are all loaded. Null with
 * nothing to count, or while the server has not said how many there are.
 */
export function countLabel(
  loaded: number,
  total: number | undefined,
  more: boolean,
): string | null {
  if (loaded === 0) return null;
  if (!more) return loaded === 1 ? '1 item' : `${String(loaded)} items`;
  // A total read before the rows under it were is never less than what is loaded.
  return total === undefined
    ? null
    : `${String(loaded)} of ${String(Math.max(total, loaded))} items`;
}

/** The item's title, or what an item without one is called. */
export function itemTitle(title: string | undefined): string {
  return title === undefined || title.trim() === '' ? 'Untitled item' : title;
}

/** Whose an item is, where a list mixes them: "Client 1", "My own", "To sort". */
export function ownerLabel(item: Pick<ItemSummary, 'ownership' | 'client'>): string | null {
  if (item.client !== undefined) return `Client ${String(item.client.number)}`;
  if (item.ownership === 'own') return 'My own';
  if (item.ownership === 'unsorted') return 'To sort';
  return null;
}

/** The orders the inventory offers, with the iPad's names, in its menu's order. */
export const SORTS: readonly { readonly value: ItemSort; readonly label: string }[] = [
  { value: 'added_newest', label: 'Recently added' },
  { value: 'listed_newest', label: 'Date listed: newest' },
  { value: 'listed_oldest', label: 'Date listed: oldest' },
  { value: 'price_high', label: 'Price: high to low' },
  { value: 'price_low', label: 'Price: low to high' },
  { value: 'stale_first', label: 'Stale first' },
  { value: 'profit_high', label: 'Profit: high to low' },
  { value: 'name_az', label: 'Name: A to Z' },
  { value: 'client', label: 'Client' },
  { value: 'client_code', label: 'Code' },
];

/** The order before she picks one: newest added first. */
export const STANDARD_SORT: ItemSort = 'added_newest';

type KnownItemStatus = Schemas['KnownItemStatus'];

/**
 * The quick filters above the inventory: one press to the items that need her, the drafts, what
 * is not listed yet, what is listed, what sold, and what was put away. `statuses` is what the
 * API is asked for; empty for every status.
 */
export const SHOW_FILTERS = [
  { value: 'all', label: 'All', statuses: [] },
  { value: 'needs_you', label: 'Needs you', statuses: [] },
  { value: 'drafts', label: 'Drafts', statuses: ['draft'] },
  { value: 'ready', label: 'Ready to list', statuses: ['ready'] },
  { value: 'listed', label: 'Listed', statuses: ['listed'] },
  { value: 'sold', label: 'Sold', statuses: ['sold_pending_delist', 'sold', 'shipped'] },
  { value: 'archived', label: 'Archived', statuses: ['archived'] },
] as const satisfies readonly {
  readonly value: string;
  readonly label: string;
  readonly statuses: readonly KnownItemStatus[];
}[];
export type ShowFilter = (typeof SHOW_FILTERS)[number]['value'];

const CONDITIONS: Names = {
  new_with_tags: 'New with tags',
  new_without_tags: 'New without tags',
  new_with_defects: 'New with defects',
  pre_owned_excellent: 'Pre-owned, excellent',
  pre_owned_good: 'Pre-owned, good',
  pre_owned_fair: 'Pre-owned, fair',
};

/** The conditions an item can have, in the contract's order, with the iPad's names. */
export const CONDITION_OPTIONS: readonly {
  readonly value: Schemas['ItemCondition'];
  readonly label: string;
}[] = [
  { value: 'new_with_tags', label: 'New with tags' },
  { value: 'new_without_tags', label: 'New without tags' },
  { value: 'new_with_defects', label: 'New with defects' },
  { value: 'pre_owned_excellent', label: 'Pre-owned, excellent' },
  { value: 'pre_owned_good', label: 'Pre-owned, good' },
  { value: 'pre_owned_fair', label: 'Pre-owned, fair' },
];

export function conditionLabel(condition: string): string {
  return named(CONDITIONS, condition) ?? condition;
}

/** `navy_blue` as "Navy blue": a vocabulary name as a person reads it. */
export function humanize(name: string): string {
  const words = name.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "B-12 · Garage shelf 3"; the code alone when the label says nothing more. */
export function binLabel(bin: Schemas['StorageLocationSummary']): string {
  return bin.label === bin.code ? bin.code : `${bin.code} · ${bin.label}`;
}

/** How Listora works with the marketplace a listing is on. */
export function modeLabel(listing: Pick<Listing, 'marketplace' | 'mode'>): string {
  const name = marketplaceName(listing.marketplace);
  const mode: string = listing.mode;
  if (mode === 'api') return `Listora does it for you through ${name}`;
  if (mode === 'automation') return `Listora does it for you in your linked ${name} account`;
  return `You finish each step in the ${name} app`;
}

/**
 * "Last change: Price changed (confirmed by eBay), Oct 24, 3:05 PM" once a change after the
 * first publish has settled, or "Since Oct 24, 3:05 PM" for a failure or a step waiting for the
 * seller, whose status already names it. While a change runs, the status says it all.
 */
export function lastChangeLine(listing: Pick<Listing, 'latestOperation'>): string | null {
  const operation = listing.latestOperation;
  if (operation === undefined) return null;
  const when = timestampInWords(operation.completedAt ?? operation.updatedAt);
  const status: string = operation.status;
  if (status === 'succeeded') {
    // The status already says the listing went live.
    return (operation.kind as string) === 'create'
      ? null
      : `Last change: ${operation.statusDisplay.label}, ${when}`;
  }
  if (status === 'failed' || status === 'needs_user_action') return `Since ${when}`;
  return null;
}

/** Who did it, in the seller's words: "You", the marketplace, or "Listora". */
export function activitySource(entry: Pick<ActivityEntry, 'source' | 'marketplace'>): string {
  const source: string = entry.source;
  if (source === 'you') return 'You';
  if (source === 'marketplace') {
    return entry.marketplace === undefined ? 'The marketplace' : marketplaceName(entry.marketplace);
  }
  return 'Listora';
}

const OUTCOME_TONES: Names = {
  succeeded: 'success',
  failed: 'failed',
  in_progress: 'in_progress',
  waiting: 'action_needed',
};

/** An activity's outcome as a status tone: only a confirmed outcome looks done. */
export function activityTone(outcome: string): string {
  return named(OUTCOME_TONES, outcome) ?? 'neutral';
}
