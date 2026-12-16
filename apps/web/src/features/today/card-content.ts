// What one Today card shows, from the server's card: its icon, how urgent it looks, its facts as
// chips, and its one action. The same reading as the iPad's `TodayCardContent`. The title, the
// detail, the status, and the button's words are the server's, shown as given.
import type { components } from '@listora/api-contract/types';

import type { IconName, StatusDisplay } from '../../design/index.ts';
import { calendarDay, momentDay } from './dates.ts';
import { actionPath } from './destinations.ts';

export type TodayCard = components['schemas']['TodayCard'];

/** One fact of a card, as a chip. */
export interface CardFact {
  readonly text: string;
  readonly icon: IconName;
  /** Set for a fact the server's card calls out (a date that is due). */
  readonly attention?: boolean;
}

export interface CardContent {
  readonly id: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly icon: IconName;
  /** True for a card only the seller can move on: its icon is drawn in the warning tone. */
  readonly iconAttention: boolean;
  readonly thumbnailUrl: string | undefined;
  /** "Urgent" or "Soon"; none for a card that can wait. */
  readonly urgency: { readonly label: string; readonly tone: 'warning' | 'neutral' } | undefined;
  /** The server's honest status for the card's work (a delist's progress). */
  readonly status: StatusDisplay | undefined;
  readonly facts: readonly CardFact[];
  /** None for a card this build cannot open. */
  readonly action: { readonly label: string; readonly to: string } | undefined;
  /** Whether the action is the page's loudest: an urgent card's. */
  readonly primaryAction: boolean;
}

interface KindContent {
  readonly icon: IconName;
  readonly iconAttention?: boolean;
  readonly status?: StatusDisplay;
  readonly facts?: readonly CardFact[];
}

export interface ContentOptions {
  /** The year it is, so a date in another year is written with its year. */
  readonly thisYear: number;
  /** The time zone moments are written in; the computer's own when left out. */
  readonly timeZone?: string;
}

/**
 * "Ship by Fri, Oct 30", or, with no ship-by date, the day it sold. The iPad says "today",
 * "tomorrow", and "Overdue since" here by counting from the device's clock; the web counts no
 * days, so it writes the date and leaves "how soon" to the card's urgency, which is the server's.
 */
function shipFacts(card: TodayCard, options: ContentOptions): readonly CardFact[] {
  const shipment = card.shipment;
  if (shipment === undefined) return [];
  const zone = options.timeZone === undefined ? {} : { timeZone: options.timeZone };
  const facts: CardFact[] = [
    shipment.shipBy === undefined
      ? { text: `Sold ${momentDay(shipment.soldAt, zone)}`, icon: 'calendar' }
      : {
          text: `Ship by ${momentDay(shipment.shipBy, { weekday: true, ...zone })}`,
          icon: 'calendar',
        },
  ];
  const location = shipment.location;
  if (location !== undefined) {
    facts.push({
      text: location.label === undefined ? location.code : `${location.code} · ${location.label}`,
      icon: 'package',
    });
  }
  return facts;
}

/**
 * A card about a client's pickup: its client as a chip, by number as every list names one, and
 * the date its work is due by, as the seller wrote the pickup day.
 */
function pickupContent(card: TodayCard, options: ContentOptions): KindContent {
  // A pickup card the server raised to `high` is one whose date has come.
  const late = card.urgency === 'high';
  const base: KindContent =
    card.kind === 'give_back'
      ? { icon: 'undo', iconAttention: true }
      : card.kind === 'finish_listing'
        ? { icon: 'pickups', iconAttention: late }
        : { icon: 'clock' };
  const pickup = card.pickup;
  if (pickup === undefined) return base;
  const client: CardFact = { text: `Client ${String(pickup.clientNumber)}`, icon: 'own' };
  const due: CardFact =
    card.kind === 'give_back'
      ? {
          text: `Due back ${calendarDay(pickup.goesBackOn, options.thisYear)}`,
          icon: 'actionNeeded',
          attention: true,
        }
      : card.kind === 'finish_listing'
        ? {
            text: `Finish by ${calendarDay(pickup.finishListingBy, options.thisYear)}`,
            icon: late ? 'actionNeeded' : 'calendar',
            attention: late,
          }
        : {
            text: `Goes back ${calendarDay(pickup.goesBackOn, options.thisYear)}`,
            icon: 'calendar',
          };
  return { ...base, facts: [client, due] };
}

function kindContent(card: TodayCard, options: ContentOptions): KindContent {
  switch (card.kind) {
    case 'ship':
      return { icon: 'package', facts: shipFacts(card, options) };
    case 'delist':
      return {
        icon: 'tag',
        iconAttention: true,
        ...(card.delist === undefined ? {} : { status: card.delist.statusDisplay }),
      };
    case 'sold_unrecorded':
      // The server's words say the rest: which marketplace shows it sold, and what to do.
      return { icon: 'info', iconAttention: true };
    case 'reconnect':
      return {
        icon: 'link',
        iconAttention: true,
        facts:
          card.connection?.displayName === undefined
            ? []
            : [{ text: card.connection.displayName, icon: 'own' }],
      };
    case 'sales_unchecked':
      // The server's words say the rest: which shop, how long ago, and what to do.
      return { icon: 'clock', iconAttention: true };
    case 'review_drafts':
      return {
        icon: 'edit',
        facts:
          card.drafts === undefined
            ? []
            : [
                {
                  text: `Oldest from ${momentDay(
                    card.drafts.oldestCreatedAt,
                    options.timeZone === undefined ? {} : { timeZone: options.timeZone },
                  )}`,
                  icon: 'calendar',
                },
              ],
      };
    case 'give_back':
    case 'finish_listing':
    case 'pickup_heads_up':
      return pickupContent(card, options);
    default:
      // A card added after this build: its title, detail, and action are shown generically.
      return { icon: 'info' };
  }
}

/** What a card shows. */
export function cardContent(card: TodayCard, options: ContentOptions): CardContent {
  const kind = kindContent(card, options);
  const to = actionPath(card.action);
  return {
    id: card.id,
    title: card.title,
    // A status that says it already makes the detail a repeat.
    detail: card.detail === kind.status?.label ? undefined : card.detail,
    icon: kind.icon,
    iconAttention: kind.iconAttention ?? false,
    thumbnailUrl: card.item?.thumbnailUrl,
    urgency:
      card.urgency === 'urgent'
        ? { label: 'Urgent', tone: 'warning' }
        : card.urgency === 'high'
          ? { label: 'Soon', tone: 'neutral' }
          : undefined,
    status: kind.status,
    facts: kind.facts ?? [],
    action: to === undefined ? undefined : { label: card.action.label, to },
    primaryAction: card.urgency === 'urgent',
  };
}
