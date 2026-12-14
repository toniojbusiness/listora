// What the pickups screens write that the server does not send as a sentence: a calendar day as
// written ("Dec 15"), a pickup's items in a line, an item's state. Nothing here counts a day or
// adds an amount: the days left, the three dates, and the tally are the server's
// (docs/features/pickups.md, "The clock"), and this file only puts them into words, the way
// `PickupClockContent.swift` does on the iPad.
import type { components } from '@listora/api-contract/types';

import type { IconName, Tone } from '../../design/index.ts';

export type ClockPickup = components['schemas']['PickupClockPickup'];
export type ClockItem = components['schemas']['PickupClockItem'];
export type PickupTally = components['schemas']['PickupTally'];

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const withoutYear = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const withYear = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * A calendar day the server sent (`YYYY-MM-DD`) in words: "Dec 15", or "Dec 15, 2027" when its
 * year is not `today`'s (the seller's day, also the server's). It is a day on the seller's own
 * calendar and no moment in time, so it is written as sent and never moved through a time zone.
 * Anything that is not a real day is shown as it came.
 */
export function dayLabel(day: string, today: string): string {
  const parts = DAY.exec(day);
  if (parts === null) return day;
  const [year, month, date] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  // Noon UTC of that day, read back in UTC: the same day whatever the computer's own zone.
  const noon = new Date(Date.UTC(year, month - 1, date, 12));
  // A day that does not exist (February 30) rolls over; a real one reads back as written.
  if (noon.toISOString().slice(0, 10) !== day) return day;
  return (day.slice(0, 4) === today.slice(0, 4) ? withoutYear : withYear).format(noon);
}

/** "1 to list · 2 listed · 1 sold", leaving out what the pickup has none of; or "No items yet". */
export function tallyLine(tally: PickupTally): string {
  if (tally.items === 0) return 'No items yet';
  const parts: readonly (readonly [number, string])[] = [
    [tally.toList, 'to list'],
    [tally.listed, 'listed'],
    [tally.archived, 'put away'],
    [tally.sold, 'sold'],
    [tally.returned, 'returned'],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, words]) => `${String(count)} ${words}`)
    .join(' · ');
}

/** How a days-left tag is drawn: the server's words, an icon, and how pressing it looks. */
export interface DaysLeftLook {
  readonly label: string;
  readonly icon: IconName;
  /** Undefined is the quiet tag: there is still time. */
  readonly tone: Exclude<Tone, 'brand'> | undefined;
}

/**
 * A pickup's days: quiet while there is time, a warning from the heads-up, and red once it is
 * due back. A pickup whose items all sold or went back has nothing pressing left.
 */
export function pickupDaysLeft(pickup: ClockPickup): DaysLeftLook {
  const stage = pickup.open ? pickup.stage : 'selling';
  return {
    label: pickup.daysLeftLabel,
    icon: 'clock',
    tone: stage === 'give_back' ? 'danger' : stage === 'heads_up' ? 'warning' : undefined,
  };
}

/**
 * An item's place on the clock: its pickup's days while it is still out, otherwise the server's
 * "Sold" or "Returned". Only a sale looks done.
 */
export function itemDaysLeft(item: ClockItem): DaysLeftLook {
  const label = item.daysLeftLabel;
  if (item.stage === 'give_back') return { label, icon: 'clock', tone: 'danger' };
  if (item.stage === 'heads_up') return { label, icon: 'clock', tone: 'warning' };
  if (item.stage === 'done') {
    return { label, icon: 'check', tone: item.state === 'sold' ? 'success' : undefined };
  }
  return { label, icon: 'clock', tone: undefined };
}

/** The title; without one, the client's code; without either, "Untitled item". */
export function itemName(item: ClockItem): string {
  const title = item.title?.trim();
  if (title !== undefined && title !== '') return title;
  return item.clientCode ?? 'Untitled item';
}

/**
 * "Listed", "To list", "Put away", "Sold", or "Returned Mar 1" (the day it went back). A state
 * added after this build is shown as the server names it.
 */
export function itemStateWords(item: ClockItem, today: string): string {
  switch (item.state) {
    case 'to_list':
      return 'To list';
    case 'listed':
      return 'Listed';
    case 'archived':
      return 'Put away';
    case 'sold':
      return 'Sold';
    case 'returned':
      return item.returnedOn === undefined
        ? 'Returned'
        : `Returned ${dayLabel(item.returnedOn, today)}`;
    default:
      return item.state;
  }
}

const MARKETPLACE_NAMES: Readonly<Record<string, string>> = {
  ebay: 'eBay',
  depop: 'Depop',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  vinted: 'Vinted',
};

/** The marketplace's own spelling; one this build does not know shows as sent. */
export function marketplaceName(marketplace: string): string {
  return Object.hasOwn(MARKETPLACE_NAMES, marketplace)
    ? (MARKETPLACE_NAMES[marketplace] ?? marketplace)
    : marketplace;
}

/** "a", "a and b", "a, b, and c". */
export function wordList(parts: readonly string[]): string {
  const last = parts.at(-1);
  if (parts.length <= 2 || last === undefined) return parts.join(' and ');
  return `${parts.slice(0, -1).join(', ')}, and ${last}`;
}

/** "Still up on Depop and Poshmark", for a returned item a buyer can still buy; else undefined. */
export function stillUpWords(item: ClockItem): string | undefined {
  if (item.state !== 'returned' || item.liveOn.length === 0) return undefined;
  return `Still up on ${wordList(item.liveOn.map(marketplaceName))}`;
}

/** "Client 1", as every list names a client: by number, never by name. */
export function clientLabel(client: { readonly number: number }): string {
  return `Client ${String(client.number)}`;
}
