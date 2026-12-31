/**
 * The Today screen's card rules (docs/features/today.md): which facts become which cards, how
 * urgent each one is, its one primary action, and the order the cards show in. Pure: the plain
 * queries in summary.ts load the facts, so every rule is tested without a database.
 *
 * A card exists only while its work is not done, so a card disappears by itself once the seller
 * (or Listora) finishes it: a shipped item, a completed delist, a sale recorded for a listing
 * that left its shop sold, a working connection, a shop's sales checked again, a reviewed draft,
 * a pickup's items listed or given back (pickup-cards.ts). Every card is something the seller
 * can do: Listora's own background problems (sale checks that fail or stall) go to the owner's
 * alerts and the support views, never to Today. What Today does say is the fact the seller can
 * act on, whatever its cause: a shop's sales were last checked more than a day ago.
 */
import {
  DELIST_SLA,
  DONE_STATES,
  type DelistResultState,
  type DelistRunView,
} from '@listora/auto-delist';
import type { Marketplace } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import type { StatusDisplay } from '@listora/operations';
import type { CurrencyCode } from '@listora/shared';

import type { PickupCard } from './pickup-cards.ts';

/** In the order the screen groups cards of equal urgency. */
export const TODAY_CARD_KINDS = [
  'delist',
  'ship',
  'sold_unrecorded',
  'reconnect',
  'sales_unchecked',
  'give_back',
  'finish_listing',
  'pickup_heads_up',
  'review_drafts',
] as const;
export type TodayCardKind = (typeof TODAY_CARD_KINDS)[number];

/** Most urgent first. */
export const TODAY_URGENCIES = ['urgent', 'high', 'normal'] as const;
export type TodayUrgency = (typeof TODAY_URGENCIES)[number];

/** The screen a card's primary action opens. */
export const TODAY_DESTINATIONS = ['item', 'sale', 'marketplaces', 'drafts', 'pickups'] as const;
export type TodayDestination = (typeof TODAY_DESTINATIONS)[number];

export const TODAY_RULES = {
  /** A ship-by date this close (or past) makes shipping urgent. */
  shipUrgentWithinMs: 24 * 60 * 60_000,
  /** ... and this close makes it high. */
  shipSoonWithinMs: 72 * 60 * 60_000,
  /** A sale without a ship-by date is high once it is this old. */
  shipUndatedHighAfterMs: 2 * 24 * 60 * 60_000,
  /** A linked shop whose sales were last checked longer ago than this is told to the seller. */
  salesUncheckedAfterMs: 24 * 60 * 60_000,
} as const;

/** The item a card is about, as the seller knows it. */
export interface TodayItemRef {
  id: string;
  sku: string;
  title: string | null;
}

export interface TodayAction {
  label: string;
  destination: TodayDestination;
  itemId: string | null;
  saleId: string | null;
  connectionId: string | null;
  /** The client whose pickups the action opens. */
  clientId: string | null;
}

export interface CardBase {
  /** Stable while the card's work is the same, so the app can animate one leaving. */
  id: string;
  urgency: TodayUrgency;
  title: string;
  detail: string | null;
  action: TodayAction;
}

export interface ShipCard extends CardBase {
  kind: 'ship';
  item: TodayItemRef;
  saleId: string;
  marketplace: Marketplace;
  soldAt: Date;
  shipBy: Date | null;
  location: { code: string; label: string | null } | null;
}

export interface DelistCard extends CardBase {
  kind: 'delist';
  item: TodayItemRef;
  saleId: string;
  delistRunId: string;
  soldOn: Marketplace;
  /** The run's honest summary, exactly as the item screen shows it. */
  status: StatusDisplay;
  /** Where the item is not delisted (or confirmed) yet. */
  remaining: Marketplace[];
}

export interface SoldUnrecordedCard extends CardBase {
  kind: 'sold_unrecorded';
  item: TodayItemRef;
  /** The listing its marketplace shows as sold. */
  listingId: string;
  marketplace: Marketplace;
}

export interface ReconnectCard extends CardBase {
  kind: 'reconnect';
  connectionId: string;
  marketplace: Marketplace;
  displayName: string | null;
  status: 'reauth_required' | 'revoked';
}

export interface SalesUncheckedCard extends CardBase {
  kind: 'sales_unchecked';
  connectionId: string;
  marketplace: Marketplace;
  /** When a check of its sales last got through; null when none has yet. */
  lastCheckedAt: Date | null;
}

export interface ReviewDraftsCard extends CardBase {
  kind: 'review_drafts';
  count: number;
  oldestCreatedAt: Date;
}

export type TodayCard =
  | ShipCard
  | DelistCard
  | SoldUnrecordedCard
  | ReconnectCard
  | SalesUncheckedCard
  | ReviewDraftsCard
  | PickupCard;

const LABEL_MAX_LENGTH = 60;

/** The item as the seller knows it: its title, or its SKU when it has none. */
export function itemLabel(item: Pick<TodayItemRef, 'title' | 'sku'>): string {
  const title = item.title?.trim() ?? '';
  if (title === '') return item.sku;
  return title.length <= LABEL_MAX_LENGTH ? title : `${title.slice(0, LABEL_MAX_LENGTH - 3)}...`;
}

/** `$40` for whole dollars, otherwise `$40.50`. */
export function formatMoney(cents: number, currency: CurrencyCode = 'USD'): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

// Ship ----------------------------------------------------------------------------------------

/** An item sold in a sale that is not canceled or returned, and that is not shipped yet. */
export interface ShipFact {
  saleId: string;
  saleItemId: string;
  marketplace: Marketplace;
  soldAt: Date;
  shipBy: Date | null;
  item: TodayItemRef;
  location: { code: string; label: string | null } | null;
}

export function shipCard(fact: ShipFact, now: Date): ShipCard {
  return {
    kind: 'ship',
    id: `ship:${fact.saleItemId}`,
    urgency: shipUrgency(fact, now),
    title: `Ship ${itemLabel(fact.item)}`,
    detail: `Sold on ${MARKETPLACE_NAMES[fact.marketplace]}`,
    action: {
      label: 'Open sale',
      destination: 'sale',
      itemId: fact.item.id,
      saleId: fact.saleId,
      connectionId: null,
      clientId: null,
    },
    item: fact.item,
    saleId: fact.saleId,
    marketplace: fact.marketplace,
    soldAt: fact.soldAt,
    shipBy: fact.shipBy,
    location: fact.location,
  };
}

export function shipUrgency(fact: Pick<ShipFact, 'shipBy' | 'soldAt'>, now: Date): TodayUrgency {
  if (fact.shipBy === null) {
    return now.getTime() - fact.soldAt.getTime() >= TODAY_RULES.shipUndatedHighAfterMs
      ? 'high'
      : 'normal';
  }
  const left = fact.shipBy.getTime() - now.getTime();
  if (left <= TODAY_RULES.shipUrgentWithinMs) return 'urgent';
  if (left <= TODAY_RULES.shipSoonWithinMs) return 'high';
  return 'normal';
}

// Delist --------------------------------------------------------------------------------------

/**
 * A card for a delist run that Listora could not finish by itself, from its computed truth (never
 * the stored status): one that needs the seller, or one still under way when the seller is
 * alerted again (`DELIST_SLA.realertAfterMs`), since the item can sell a second time meanwhile.
 * None while Listora ends the listings as it should, and none once they are ended: a removal
 * that works is no task of the seller's. None for a run whose sale was canceled or returned.
 */
export function delistCard(run: DelistRunView, item: TodayItemRef, now: Date): DelistCard | null {
  if (run.status === 'completed') return null;
  if (run.saleStatus === 'canceled' || run.saleStatus === 'returned') return null;
  const needsSeller = run.status === 'attention_needed';
  const late = now.getTime() - run.startedAt.getTime() >= DELIST_SLA.realertAfterMs;
  if (!needsSeller && !late) return null;
  return {
    kind: 'delist',
    id: `delist:${run.id}`,
    urgency: needsSeller ? 'urgent' : 'high',
    title: `${itemLabel(item)} sold on ${MARKETPLACE_NAMES[run.soldOn]}`,
    detail: run.display.label,
    action: {
      label: needsSeller ? 'Open item to finish' : 'Open item',
      destination: 'item',
      itemId: item.id,
      saleId: null,
      connectionId: null,
      clientId: null,
    },
    item,
    saleId: run.saleId,
    delistRunId: run.id,
    soldOn: run.soldOn,
    status: run.display,
    remaining: run.results.filter((result) => !isDone(result.state)).map((r) => r.marketplace),
  };
}

function isDone(state: DelistResultState): boolean {
  return (DONE_STATES as readonly DelistResultState[]).includes(state);
}

// Sold, with no sale -------------------------------------------------------------------------

/**
 * A listing its marketplace shows as sold, of an item that is not sold in Listora, once the
 * marketplace's own sales were checked and none is the listing's: the seller marked it as sold
 * there by hand (it sold somewhere else), so only they know where and for how much.
 */
export interface SoldUnrecordedFact {
  listingId: string;
  marketplace: Marketplace;
  item: TodayItemRef;
}

/**
 * Asks the seller where the item sold, and opens it: Mark as sold there records the sale (and
 * delists it everywhere else), and relisting it says it did not sell. High, not normal: the
 * item may still be for sale on another marketplace, and a client's earnings wait on the sale.
 */
export function soldUnrecordedCard(fact: SoldUnrecordedFact): SoldUnrecordedCard {
  const name = MARKETPLACE_NAMES[fact.marketplace];
  return {
    kind: 'sold_unrecorded',
    id: `sold_unrecorded:${fact.listingId}`,
    urgency: 'high',
    title: `Where did ${itemLabel(fact.item)} sell?`,
    detail: `${name} shows this listing as sold, but Listora has no sale for it. Open the item and tap Mark as sold to say where it sold. If it didn't sell, put it back for sale on ${name}.`,
    action: {
      label: 'Open item',
      destination: 'item',
      itemId: fact.item.id,
      saleId: null,
      connectionId: null,
      clientId: null,
    },
    item: fact.item,
    listingId: fact.listingId,
    marketplace: fact.marketplace,
  };
}

// Reconnect -----------------------------------------------------------------------------------

export interface ConnectionFact {
  id: string;
  marketplace: Marketplace;
  displayName: string | null;
  status: 'reauth_required' | 'revoked';
}

export function reconnectCard(fact: ConnectionFact): ReconnectCard {
  const name = MARKETPLACE_NAMES[fact.marketplace];
  return {
    kind: 'reconnect',
    id: `reconnect:${fact.id}`,
    urgency: 'high',
    title: `Link ${name} again`,
    detail:
      fact.status === 'revoked'
        ? `Listora is signed out of ${name}, so it can't check your sales or update your listings there. Open Marketplaces and link ${name} again.`
        : `${name} signed Listora out, so it can't check your sales or update your listings there. Open Marketplaces and link ${name} again.`,
    action: {
      label: 'Open Marketplaces',
      destination: 'marketplaces',
      itemId: null,
      saleId: null,
      connectionId: fact.id,
      clientId: null,
    },
    connectionId: fact.id,
    marketplace: fact.marketplace,
    displayName: fact.displayName,
    status: fact.status,
  };
}

// Sales not checked for a day ----------------------------------------------------------------

/**
 * A working shop Listora checks the sales of (linked by signing in, its sale checks shown), with
 * when a check last got through. Only what the existing checks recorded: the card reads no
 * marketplace and asks for no check.
 */
export interface SaleCheckFact {
  connectionId: string;
  marketplace: Marketplace;
  /** When the shop was linked: one never checked counts from here. */
  linkedAt: Date;
  lastCheckedAt: Date | null;
}

/**
 * Tells the seller a shop's sales were last checked more than a day ago
 * (`salesUncheckedAfterMs`), or not once since it was linked that long ago; none for a shop
 * checked within the day. Listora shows a sale only once a check read it, so a sale made there
 * since is not in Listora, and the item is still for sale everywhere else: high, like the
 * reconnect card. Why the checks stopped is not said: what the seller can do is check again, and
 * see on the marketplaces screen whether the shop needs them (a sign-in that ran out); a fault
 * of Listora's own goes to the owner. The card is gone with the next check that gets through.
 */
export function salesUncheckedCard(fact: SaleCheckFact, now: Date): SalesUncheckedCard | null {
  const since = fact.lastCheckedAt ?? fact.linkedAt;
  const age = now.getTime() - since.getTime();
  if (age <= TODAY_RULES.salesUncheckedAfterMs) return null;
  const name = MARKETPLACE_NAMES[fact.marketplace];
  const next = `Tap Sync now to check again, or open Marketplaces to see if ${name} needs you.`;
  return {
    kind: 'sales_unchecked',
    id: `sales_unchecked:${fact.connectionId}`,
    urgency: 'high',
    title:
      fact.lastCheckedAt === null
        ? `${name} sales haven't been checked yet`
        : `${name} sales were last checked ${daysAgo(age)}`,
    detail:
      fact.lastCheckedAt === null
        ? `Your ${name} sales aren't in Listora yet. ${next}`
        : `If something sold on ${name} since then, Listora doesn't know yet. ${next}`,
    action: {
      label: 'Open Marketplaces',
      destination: 'marketplaces',
      itemId: null,
      saleId: null,
      connectionId: fact.connectionId,
      clientId: null,
    },
    connectionId: fact.connectionId,
    marketplace: fact.marketplace,
    lastCheckedAt: fact.lastCheckedAt,
  };
}

/** "1 day ago", "2 days ago": whole days, rounded down, of a time more than a day back. */
function daysAgo(ms: number): string {
  const days = Math.floor(ms / (24 * 60 * 60_000));
  return days === 1 ? '1 day ago' : `${String(days)} days ago`;
}

// Drafts --------------------------------------------------------------------------------------

export interface DraftsFact {
  count: number;
  oldestCreatedAt: Date | null;
}

/** One card for every draft item, which opens the drafts to finish them. */
export function reviewDraftsCard(fact: DraftsFact): ReviewDraftsCard | null {
  if (fact.count === 0 || fact.oldestCreatedAt === null) return null;
  return {
    kind: 'review_drafts',
    id: 'review_drafts',
    urgency: 'normal',
    title: fact.count === 1 ? '1 draft to review' : `${String(fact.count)} drafts to review`,
    detail:
      fact.count === 1
        ? "Check its details and price, and it's ready to list on your shops."
        : "Check their details and prices, and they're ready to list on your shops.",
    action: {
      label: 'Review drafts',
      destination: 'drafts',
      itemId: null,
      saleId: null,
      connectionId: null,
      clientId: null,
    },
    count: fact.count,
    oldestCreatedAt: fact.oldestCreatedAt,
  };
}

// Order ---------------------------------------------------------------------------------------

/**
 * Most urgent first; within one urgency by kind (`TODAY_CARD_KINDS`), and within one kind in the
 * order given (the queries sort each kind: soonest ship-by, oldest delist).
 */
export function orderCards(cards: readonly TodayCard[]): TodayCard[] {
  const rank = <T extends string>(values: readonly T[], value: T): number => values.indexOf(value);
  return cards.toSorted(
    (a, b) =>
      rank(TODAY_URGENCIES, a.urgency) - rank(TODAY_URGENCIES, b.urgency) ||
      rank(TODAY_CARD_KINDS, a.kind) - rank(TODAY_CARD_KINDS, b.kind),
  );
}
