import type {
  ItemClient,
  PickupClockItem,
  PickupClockPickup,
  PickupTally as ContractTally,
} from '@listora/api-contract';
import type { Marketplace } from '@listora/db';
import {
  daysLeftLabel,
  isOpenPickup,
  pickupClock,
  pickupItemStage,
  pickupItemState,
  type Day,
  type PickupFact,
  type PickupItemState,
  type PickupTally,
} from '@listora/today';
import { assertNever } from '@listora/shared';

import { photoFromRow, type PhotoRow, type PublicUrls } from '../photos/mapping.ts';
import type { PickupItemRow } from './repository.ts';

/** The contract's `PickupClockPickup`: the pickup's clock read on `today`. */
export function pickupClockPickupView(
  fact: PickupFact,
  client: ItemClient,
  today: Day,
): PickupClockPickup {
  const clock = pickupClock(fact.pickedUpOn, today);
  return {
    id: fact.pickupId,
    client,
    pickedUpOn: clock.pickedUpOn,
    finishListingBy: clock.finishListingBy,
    headsUpOn: clock.headsUpOn,
    goesBackOn: clock.goesBackOn,
    day: clock.day,
    daysLeft: clock.daysLeft,
    daysOver: clock.daysOver,
    daysLeftLabel: daysLeftLabel(clock),
    stage: clock.stage,
    open: isOpenPickup(fact.tally),
    // Once its 90 days ended, what was never listed goes back: the day to finish listing by is
    // no longer what the seller is late for.
    listingOverdue:
      fact.tally.toList > 0 && today > clock.finishListingBy && clock.stage !== 'give_back',
    tally: tallyView(fact.tally),
  };
}

function tallyView(tally: PickupTally): ContractTally {
  return {
    items: tally.items,
    toList: tally.toList,
    listed: tally.listed,
    archived: tally.archived,
    sold: tally.sold,
    returned: tally.returned,
    out: tally.out,
  };
}

/** What the item views need besides the rows. */
export interface PickupItemViewContext {
  today: Day;
  clients: ReadonlyMap<string, ItemClient>;
  covers: ReadonlyMap<string, PhotoRow>;
  liveOn: ReadonlyMap<string, Marketplace[]>;
  urls: PublicUrls;
}

/** The row's place on its pickup's clock. */
export function rowState(row: PickupItemRow): PickupItemState {
  return pickupItemState({
    status: row.status,
    preArchiveStatus: row.pre_archive_status,
    returnedOn: row.returned_on,
  });
}

/**
 * The contract's `PickupClockItem`; undefined for a row whose client is not among `clients`
 * (an item moved while the lists were read).
 */
export function pickupClockItemView(
  row: PickupItemRow,
  context: PickupItemViewContext,
): PickupClockItem | undefined {
  const client = row.client_id === null ? undefined : context.clients.get(row.client_id);
  if (client === undefined || row.pickup_id === null) return undefined;
  const clock = pickupClock(row.picked_up_on, context.today);
  const state = rowState(row);
  const stage = pickupItemStage(state, clock);
  const cover = context.covers.get(row.id);
  const thumbnail =
    cover === undefined ? undefined : photoFromRow(cover, context.urls).urls?.thumbnail;
  const title = row.title?.trim() ?? '';
  return {
    id: row.id,
    sku: row.sku,
    ...(row.client_code === null ? {} : { clientCode: row.client_code }),
    ...(title === '' ? {} : { title }),
    ...(thumbnail === undefined ? {} : { thumbnailUrl: thumbnail }),
    ...(row.list_price_cents === null
      ? {}
      : { listPrice: { amountCents: row.list_price_cents, currency: row.currency } }),
    status: row.status,
    state,
    stage,
    client,
    pickup: { id: row.pickup_id, pickedUpOn: row.picked_up_on },
    goesBackOn: clock.goesBackOn,
    daysLeft: clock.daysLeft,
    daysOver: clock.daysOver,
    daysLeftLabel: stage === 'done' ? doneLabel(state) : daysLeftLabel(clock),
    ...(row.returned_on === null ? {} : { returnedOn: row.returned_on }),
    liveOn: context.liveOn.get(row.id) ?? [],
  };
}

function doneLabel(state: PickupItemState): string {
  switch (state) {
    case 'sold':
      return 'Sold';
    case 'returned':
      return 'Returned';
    case 'to_list':
    case 'listed':
    case 'archived':
      // Not reached: an item still out is never `done`.
      return '';
    default:
      return assertNever(state, 'pickup item state');
  }
}

/** A pickup's items in reading order: still out, then sold, then returned; the query's order within each. */
export function inClockOrder(items: readonly PickupClockItem[]): PickupClockItem[] {
  const rank = (item: PickupClockItem): number =>
    item.state === 'returned' ? 2 : item.state === 'sold' ? 1 : 0;
  return items.toSorted((a, b) => rank(a) - rank(b));
}
