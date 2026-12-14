/**
 * The 90-day clock of a client's pickup (docs/features/pickups.md). A pickup is a bag the
 * seller collected from a client on a day; every item that came in it is on that pickup's
 * clock: "finish listing by" (the pickup day plus 14 days), a heads-up from day 75, and "goes
 * back on" (the pickup day plus 90 days), when what did not sell goes on the client's Give back
 * list. The seller's own items have no clock.
 *
 * Pure: plain calendar days in, plain calendar days out. A day is the seller's own (the pickup
 * day as they wrote it, today in their time zone), so nothing here depends on where the server
 * runs, on a month's length, or on a clock change. The Today cards and the pickups API both
 * read the clock here, so they never disagree.
 */
import type { ItemStatus, PreArchiveItemStatus } from '@listora/db';
import { assertNever } from '@listora/shared';

/** A calendar day, `YYYY-MM-DD`. */
export type Day = string;

export const PICKUP_RULES = {
  /** "Finish listing by" is this many days after the pickup day. */
  finishListingDays: 14,
  /** The heads-up starts this many days after the pickup day. */
  headsUpDay: 75,
  /** "Goes back on" is this many days after the pickup day. */
  giveBackDay: 90,
  /** Today's card about a pickup still to list shows from this many days before its date. */
  finishListingNoticeDays: 3,
} as const;

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60_000;

/** The day as a count of days, or NaN for anything that is not a real calendar day. */
function dayNumber(day: Day): number {
  const match = DAY_PATTERN.exec(day);
  if (match === null) return Number.NaN;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, date);
  const back = new Date(time);
  // Date.UTC rolls 2026-02-30 over into March; a real day reads back as written.
  return back.getUTCFullYear() === year &&
    back.getUTCMonth() === month - 1 &&
    back.getUTCDate() === date
    ? time / DAY_MS
    : Number.NaN;
}

/** Whether `value` is a real calendar day written `YYYY-MM-DD`. */
export function isDay(value: string): boolean {
  return !Number.isNaN(dayNumber(value));
}

function checkedDayNumber(day: Day): number {
  const number = dayNumber(day);
  if (Number.isNaN(number)) throw new RangeError(`not a calendar day: ${day}`);
  return number;
}

/** The day `days` after `day` (before it, for a negative count). */
export function addDays(day: Day, days: number): Day {
  return new Date((checkedDayNumber(day) + days) * DAY_MS).toISOString().slice(0, 10);
}

/** How many days `to` is after `from`; negative when it is before. */
export function daysBetween(from: Day, to: Day): number {
  return checkedDayNumber(to) - checkedDayNumber(from);
}

/** Whether the runtime knows `zone` as an IANA time zone. */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day `at` falls on in `timeZone`: the seller's today. */
export function dayIn(timeZone: string, at: Date): Day {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Where a pickup is in its 90 days, in the order it passes through them. */
export const PICKUP_STAGES = ['listing', 'selling', 'heads_up', 'give_back'] as const;
/**
 * `listing`: through the "finish listing by" day. `selling`: after it, before the heads-up.
 * `heads_up`: from day 75 to the day before it goes back. `give_back`: from the "goes back on"
 * day on.
 */
export type PickupStage = (typeof PICKUP_STAGES)[number];

export interface PickupClock {
  pickedUpOn: Day;
  /** The pickup day plus 14 days. */
  finishListingBy: Day;
  /** The pickup day plus 75 days. */
  headsUpOn: Day;
  /** The pickup day plus 90 days. */
  goesBackOn: Day;
  /** Days since the pickup day: 0 on the day itself. */
  day: number;
  /** Days until it goes back; 0 on that day and after it. */
  daysLeft: number;
  /** Days since it was due back; 0 until the day after. */
  daysOver: number;
  stage: PickupStage;
}

/** The clock of a pickup made on `pickedUpOn`, read on `today`. */
export function pickupClock(pickedUpOn: Day, today: Day): PickupClock {
  const day = daysBetween(pickedUpOn, today);
  const left = PICKUP_RULES.giveBackDay - day;
  return {
    pickedUpOn,
    finishListingBy: addDays(pickedUpOn, PICKUP_RULES.finishListingDays),
    headsUpOn: addDays(pickedUpOn, PICKUP_RULES.headsUpDay),
    goesBackOn: addDays(pickedUpOn, PICKUP_RULES.giveBackDay),
    day,
    daysLeft: Math.max(left, 0),
    daysOver: Math.max(-left, 0),
    stage: stageOn(day),
  };
}

function stageOn(day: number): PickupStage {
  if (day >= PICKUP_RULES.giveBackDay) return 'give_back';
  if (day >= PICKUP_RULES.headsUpDay) return 'heads_up';
  if (day > PICKUP_RULES.finishListingDays) return 'selling';
  return 'listing';
}

/** "62 days left", "1 day left", "Goes back today", "Due back 3 days ago". */
export function daysLeftLabel(clock: Pick<PickupClock, 'daysLeft' | 'daysOver'>): string {
  if (clock.daysOver > 0) {
    return clock.daysOver === 1
      ? 'Due back yesterday'
      : `Due back ${String(clock.daysOver)} days ago`;
  }
  if (clock.daysLeft === 0) return 'Goes back today';
  return clock.daysLeft === 1 ? '1 day left' : `${String(clock.daysLeft)} days left`;
}

/** What became of an item that came in a pickup. */
export const PICKUP_ITEM_STATES = ['to_list', 'listed', 'archived', 'sold', 'returned'] as const;
/**
 * `to_list`: not on a marketplace yet (a draft, or ready). `listed`: on one. `archived`: put
 * away unsold. `sold`: it sold, so it never goes back. `returned`: the seller gave it back.
 */
export type PickupItemState = (typeof PICKUP_ITEM_STATES)[number];

const SOLD_STATUSES: ReadonlySet<ItemStatus> = new Set(['sold_pending_delist', 'sold', 'shipped']);

/** What the clock needs to know of an item. */
export interface PickupItemFact {
  status: ItemStatus;
  /** The status an archived item had before. */
  preArchiveStatus: PreArchiveItemStatus | null;
  /** The day the seller gave it back, if they did. */
  returnedOn: Day | null;
}

/** An item given back is `returned` whatever else it was; one archived after its sale is `sold`. */
export function pickupItemState(item: PickupItemFact): PickupItemState {
  if (item.returnedOn !== null) return 'returned';
  const status = item.status === 'archived' ? (item.preArchiveStatus ?? 'archived') : item.status;
  if (SOLD_STATUSES.has(status)) return 'sold';
  if (item.status === 'archived') return 'archived';
  return item.status === 'listed' ? 'listed' : 'to_list';
}

/** Whether the item is still with the seller, unsold: it goes back when its 90 days end. */
export function isStillOut(state: PickupItemState): boolean {
  return state === 'to_list' || state === 'listed' || state === 'archived';
}

/** What an item on the clock needs from the seller now, if anything. */
export const PICKUP_ITEM_STAGES = ['on_time', 'heads_up', 'give_back', 'done'] as const;
/**
 * `on_time`: unsold, before day 75. `heads_up`: unsold, from day 75. `give_back`: unsold when
 * its 90 days ended. `done`: sold or given back, so off the clock.
 */
export type PickupItemStage = (typeof PICKUP_ITEM_STAGES)[number];

export function pickupItemStage(state: PickupItemState, clock: PickupClock): PickupItemStage {
  if (!isStillOut(state)) return 'done';
  if (clock.stage === 'give_back') return 'give_back';
  return clock.stage === 'heads_up' ? 'heads_up' : 'on_time';
}

/** A pickup's items, counted by what became of them. */
export interface PickupTally {
  /** Every item that came in the pickup. */
  items: number;
  toList: number;
  listed: number;
  archived: number;
  sold: number;
  returned: number;
  /** Still with the seller, unsold: `toList`, `listed`, and `archived` together. */
  out: number;
}

export const EMPTY_TALLY: PickupTally = {
  items: 0,
  toList: 0,
  listed: 0,
  archived: 0,
  sold: 0,
  returned: 0,
  out: 0,
};

/** `tally` with `count` more items in `state`. */
export function tallied(tally: PickupTally, state: PickupItemState, count = 1): PickupTally {
  const next = { ...tally, items: tally.items + count };
  switch (state) {
    case 'to_list':
      return { ...next, toList: tally.toList + count, out: tally.out + count };
    case 'listed':
      return { ...next, listed: tally.listed + count, out: tally.out + count };
    case 'archived':
      return { ...next, archived: tally.archived + count, out: tally.out + count };
    case 'sold':
      return { ...next, sold: tally.sold + count };
    case 'returned':
      return { ...next, returned: tally.returned + count };
    default:
      return assertNever(state, 'pickup item state');
  }
}

/**
 * Whether a pickup still needs the seller: it has no items yet (a bag just collected), or some
 * are still with the seller unsold. One whose items all sold or went back is finished.
 */
export function isOpenPickup(tally: PickupTally): boolean {
  return tally.items === 0 || tally.out > 0;
}
