/**
 * Today's cards about a client's pickup (docs/features/pickups.md): items still to list as the
 * 2 weeks run out, the heads-up from day 75, and what to give back once the 90 days ended. Pure:
 * `pickup-facts.ts` loads each pickup's tally and `pickup-clock.ts` reads its clock.
 *
 * A card is about one pickup (one bag, one day), and it is gone once its work is done: every
 * item listed, sold, or given back. A card names the client by number, as every list does; the
 * name stays on the client's own page.
 */
import type { ClientColor } from '@listora/db';

import type { CardBase, TodayAction, TodayUrgency } from './cards.ts';
import {
  daysBetween,
  pickupClock,
  PICKUP_RULES,
  type Day,
  type PickupClock,
} from './pickup-clock.ts';
import type { PickupFact } from './pickup-facts.ts';

/** The pickup a card is about, with the dates of its clock. */
export interface TodayPickupRef {
  pickupId: string;
  clientId: string;
  clientNumber: number;
  clientColor: ClientColor;
  pickedUpOn: Day;
  finishListingBy: Day;
  goesBackOn: Day;
  /** Days until it goes back; 0 on that day and after. */
  daysLeft: number;
  /** The items the card is about: the ones to list, to push once more, or to give back. */
  itemCount: number;
}

interface PickupCardBase extends CardBase {
  pickup: TodayPickupRef;
}

/** Items of a pickup not on a marketplace yet, as its 2 weeks to list run out. */
export interface FinishListingCard extends PickupCardBase {
  kind: 'finish_listing';
}

/** Unsold items of a pickup from day 75: drop the price or push them once more. */
export interface PickupHeadsUpCard extends PickupCardBase {
  kind: 'pickup_heads_up';
}

/** Unsold items of a pickup whose 90 days ended: they go back to the client. */
export interface GiveBackCard extends PickupCardBase {
  kind: 'give_back';
}

export type PickupCard = FinishListingCard | PickupHeadsUpCard | GiveBackCard;

/** The cards a pickup has on `today`: none, one, or the listing card with the heads-up. */
export function pickupCards(fact: PickupFact, today: Day): PickupCard[] {
  const clock = pickupClock(fact.pickedUpOn, today);
  const cards: PickupCard[] = [];
  if (fact.tally.out === 0) return cards;
  if (clock.stage === 'give_back') return [giveBackCard(fact, clock)];
  const listing = finishListingCard(fact, clock, today);
  if (listing !== null) cards.push(listing);
  if (clock.stage === 'heads_up') cards.push(headsUpCard(fact, clock));
  return cards;
}

function giveBackCard(fact: PickupFact, clock: PickupClock): GiveBackCard {
  const count = fact.tally.out;
  const ended =
    clock.daysOver === 0
      ? 'end today'
      : `ended ${clock.daysOver === 1 ? 'yesterday' : `${String(clock.daysOver)} days ago`}`;
  return {
    kind: 'give_back',
    id: `give_back:${fact.pickupId}`,
    urgency: 'high',
    title: `Give back ${items(count)} to ${clientLabel(fact)}`,
    detail:
      count === 1
        ? `Its 90 days ${ended}. When you hand it back, mark it returned, and Listora ends its listings.`
        : `Their 90 days ${ended}. As you hand each one back, mark it returned, and Listora ends its listings.`,
    action: action('Open Give back list', fact),
    pickup: pickupRef(fact, clock, count),
  };
}

/**
 * Shown from 3 days before the "finish listing by" day until the heads-up takes over at day 75,
 * while any item of the pickup is not on a marketplace yet.
 */
function finishListingCard(
  fact: PickupFact,
  clock: PickupClock,
  today: Day,
): FinishListingCard | null {
  const count = fact.tally.toList;
  if (count === 0 || clock.stage === 'heads_up') return null;
  const daysToFinish = daysBetween(today, clock.finishListingBy);
  if (daysToFinish > PICKUP_RULES.finishListingNoticeDays) return null;
  const urgency: TodayUrgency = daysToFinish > 0 ? 'normal' : 'high';
  return {
    kind: 'finish_listing',
    id: `finish_listing:${fact.pickupId}`,
    urgency,
    title: `${String(count)} of ${clientLabel(fact)}'s items still to list`,
    detail: `The 2 weeks to list this pickup ${finishWords(daysToFinish)}.`,
    action: action('Open pickup', fact),
    pickup: pickupRef(fact, clock, count),
  };
}

function finishWords(daysToFinish: number): string {
  if (daysToFinish > 1) return `end in ${String(daysToFinish)} days`;
  if (daysToFinish === 1) return 'end tomorrow';
  if (daysToFinish === 0) return 'end today';
  return daysToFinish === -1 ? 'ended yesterday' : `ended ${String(-daysToFinish)} days ago`;
}

function headsUpCard(fact: PickupFact, clock: PickupClock): PickupHeadsUpCard {
  const count = fact.tally.out;
  const unlisted = fact.tally.toList;
  const when = clock.daysLeft === 1 ? 'tomorrow' : `in ${String(clock.daysLeft)} days`;
  const advice =
    count === 1
      ? "1 hasn't sold. Drop its price or share it once more."
      : `${String(count)} haven't sold. Drop their prices or share them once more.`;
  const notListed =
    unlisted === 0 ? '' : ` ${unlisted === 1 ? '1 is' : `${String(unlisted)} are`} not listed yet.`;
  return {
    kind: 'pickup_heads_up',
    id: `pickup_heads_up:${fact.pickupId}`,
    urgency: 'normal',
    title: `${clientLabel(fact)}'s items go back ${when}`,
    detail: `${advice}${notListed}`,
    action: action("See what's left", fact),
    pickup: pickupRef(fact, clock, count),
  };
}

function pickupRef(fact: PickupFact, clock: PickupClock, itemCount: number): TodayPickupRef {
  return {
    pickupId: fact.pickupId,
    clientId: fact.clientId,
    clientNumber: fact.clientNumber,
    clientColor: fact.clientColor,
    pickedUpOn: clock.pickedUpOn,
    finishListingBy: clock.finishListingBy,
    goesBackOn: clock.goesBackOn,
    daysLeft: clock.daysLeft,
    itemCount,
  };
}

function action(label: string, fact: PickupFact): TodayAction {
  return {
    label,
    destination: 'pickups',
    itemId: null,
    saleId: null,
    connectionId: null,
    clientId: fact.clientId,
  };
}

function clientLabel(fact: Pick<PickupFact, 'clientNumber'>): string {
  return `Client ${String(fact.clientNumber)}`;
}

function items(count: number): string {
  return count === 1 ? '1 item' : `${String(count)} items`;
}
