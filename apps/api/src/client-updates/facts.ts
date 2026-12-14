/**
 * What an update says about a client (docs/features/client-updates.md): what sold and is not
 * paid out yet, what they are owed, what is listed, and what is due back. Pure: the consignment
 * lines and the item counts in, the facts out. The money is `@listora/consignment`'s, the same
 * the statement shows, so an update never promises a different amount than the payout.
 */
import type { ConsignmentLine } from '@listora/consignment';
import type { ClientUpdateCadence, ItemStatus, PreArchiveItemStatus } from '@listora/db';
import { isStillOut, pickupClock, pickupItemState } from '@listora/today';

import type { Day } from './days.ts';

/** A client's items of one kind, as the database counts them. */
export interface ItemCountRow {
  clientId: string;
  status: ItemStatus;
  /** The status an archived item had before. */
  preArchiveStatus: PreArchiveItemStatus | null;
  /** Whether the seller gave the item back. */
  returned: boolean;
  /** The day of the pickup the item came in; null for an item with no pickup. */
  pickedUpOn: Day | null;
  count: number;
}

/** A client's items, counted as an update names them. */
export interface ItemTally {
  /** Every item the client ever had, sold and returned ones included. */
  items: number;
  /** On a marketplace now. */
  listed: number;
  /** With the seller and not on a marketplace yet. */
  toList: number;
  /** Unsold items whose 90 days are over. */
  backNow: number;
  /** Unsold items in the last 15 of their 90 days (the clock's heads-up). */
  backSoon: number;
  /** The first day one of the `backSoon` items goes back. */
  backSoonFirstOn: Day | null;
  /** Whether every `backSoon` item goes back that same day. */
  backSoonSameDay: boolean;
}

/**
 * What became of each item and where its pickup is in its 90 days are the pickup clock's to say
 * (docs/features/pickups.md), so an update and the Pickups screen never disagree.
 */
export function itemTally(rows: readonly ItemCountRow[], today: Day): ItemTally {
  const tally: ItemTally = {
    items: 0,
    listed: 0,
    toList: 0,
    backNow: 0,
    backSoon: 0,
    backSoonFirstOn: null,
    backSoonSameDay: true,
  };
  for (const row of rows) {
    tally.items += row.count;
    const state = pickupItemState({
      status: row.status,
      preArchiveStatus: row.preArchiveStatus,
      // Only whether it went back matters here, not the day.
      returnedOn: row.returned ? 'returned' : null,
    });
    if (state === 'listed') tally.listed += row.count;
    else if (state === 'to_list') tally.toList += row.count;
    // Still with the seller, unsold (listed, not listed yet, or put away): on its pickup's clock.
    if (!isStillOut(state) || row.pickedUpOn === null) continue;
    const clock = pickupClock(row.pickedUpOn, today);
    if (clock.stage === 'give_back') {
      tally.backNow += row.count;
    } else if (clock.stage === 'heads_up') {
      tally.backSoon += row.count;
      if (tally.backSoonFirstOn !== null && tally.backSoonFirstOn !== clock.goesBackOn) {
        tally.backSoonSameDay = false;
      }
      if (tally.backSoonFirstOn === null || clock.goesBackOn < tally.backSoonFirstOn) {
        tally.backSoonFirstOn = clock.goesBackOn;
      }
    }
  }
  return tally;
}

/** A sold item of the client that is not paid out yet. */
export interface SoldItem {
  title: string | null;
  clientCode: string | null;
  soldOn: Day;
  salePriceCents: number;
}

/** Everything an update is written from. */
export interface UpdateFacts {
  /** The client's name as the seller wrote it; the update greets them by its first word. */
  clientName: string;
  /** The seller's own name, for an email's last line. */
  sellerName: string | null;
  cadence: ClientUpdateCadence;
  today: Day;
  /** What sold and is not paid out yet, the oldest sale first. */
  sold: SoldItem[];
  /** Sales paid out earlier that came back since, still to take off. */
  returnedCount: number;
  /** The client's share of everything not paid yet; below zero when returns outweigh sales. */
  owedCents: number;
  /** Whether any of it still rests on estimated fees. */
  estimated: boolean;
  /** The day of the client's latest payout. */
  lastPaidOn: Day | null;
  /** How the client is paid, such as `Venmo`. */
  payoutLabel: string | null;
  tally: ItemTally;
}

/** The money part of the facts, from the client's lines not paid yet. */
export function unpaidFacts(
  lines: readonly ConsignmentLine[],
): Pick<UpdateFacts, 'sold' | 'returnedCount' | 'owedCents' | 'estimated'> {
  const sales = lines
    .filter((line) => line.kind === 'sale')
    .sort(
      (a, b) =>
        a.occurredOn.localeCompare(b.occurredOn) ||
        (a.clientCode ?? '').localeCompare(b.clientCode ?? ''),
    );
  return {
    sold: sales.map((line) => ({
      title: line.title,
      clientCode: line.clientCode,
      soldOn: line.occurredOn,
      salePriceCents: line.salePriceCents,
    })),
    returnedCount: lines.length - sales.length,
    owedCents: lines.reduce((total, line) => total + line.clientShareCents, 0),
    estimated: lines.some((line) => line.basis === 'estimated'),
  };
}
