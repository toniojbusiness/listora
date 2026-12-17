/**
 * Giving an item back to its client (docs/features/pickups.md): the day it went back, and its
 * listings taken down through End listing itself (`endListing` in ../listings/actions.ts), so
 * there is no second way to a marketplace. End listing's own refusals (a read-only account, a
 * change in progress, a marketplace Listora cannot end on) leave the listing up, and the
 * answer says so: a listing is never reported as down when it is not.
 */
import type { ItemReturnListing, ItemReturnResult, StatusDisplay } from '@listora/api-contract';
import type { DbExecutor, DbTransaction, InventoryItem, Marketplace } from '@listora/db';
import { dayIn, isDay, isTimeZone, pickupItemState, type Day } from '@listora/today';

import { writeAudit } from '../audit.ts';
import { findClient } from '../clients/repository.ts';
import { ApiError, notFound, validationFailed } from '../errors.ts';
import { lockItem, NOT_LIVE_LISTING_STATUSES } from '../items/repository.ts';
import { endListing } from '../listings/actions.ts';
import { itemListingRows, lockListing, type ListingRow } from '../listings/repository.ts';
import { marketplaceName, type ListingViewContext } from '../listings/views.ts';
import type { Tenant } from '../tenancy.ts';
import { findPickupById, setReturnedOn } from './repository.ts';

/** The seller's today in `timeZone`, or `422` for a zone the runtime does not know. */
export function sellerToday(timeZone: string, now: Date): Day {
  if (!isTimeZone(timeZone)) {
    throw validationFailed([
      { field: 'timeZone', message: 'must be an IANA time zone, for example America/New_York' },
    ]);
  }
  return dayIn(timeZone, now);
}

/** The refusals of End listing that leave a listing up without failing the return. */
const LEFT_UP_CODES: ReadonlySet<string> = new Set([
  'connection_read_only',
  'marketplace_action_unavailable',
  'invalid_state_transition',
]);

function isLive(row: ListingRow): boolean {
  return !(NOT_LIVE_LISTING_STATUSES as readonly string[]).includes(row.status);
}

/** The item's listings that may be live, by id: the order their locks are taken in. */
async function liveListings(db: DbExecutor, tenant: Tenant, itemId: string): Promise<ListingRow[]> {
  const rows = (await itemListingRows(db, tenant, [itemId])).get(itemId) ?? [];
  return rows.filter(isLive).toSorted((a, b) => a.id.localeCompare(b.id));
}

export interface ReturnRequest {
  itemId: string;
  /** The day the seller named; without one, `today`. */
  returnedOn: Day | undefined;
  /** The seller's today. */
  today: Day;
  /** The request's Idempotency-Key: each listing's End operation is keyed by it. */
  key: string;
  /**
   * The seller's "are you sure", asked once the checks have passed and before anything
   * changes, when the return ends listings on these shops (../confirm.ts).
   */
  confirm?: (item: { name: string; shops: readonly Marketplace[] }) => Promise<void>;
}

/**
 * Marks the item as given back and queues End listing for each of its live listings, in the
 * request's transaction. An item already given back keeps its day; its listings still live
 * are tried again. Locks are taken as every listing action takes them: the listings, then the
 * item.
 */
export async function returnItem(
  trx: DbTransaction,
  tenant: Tenant,
  request: ReturnRequest,
  views: ListingViewContext,
): Promise<ItemReturnResult> {
  for (const listing of await liveListings(trx, tenant, request.itemId)) {
    await lockListing(trx, tenant, listing.id);
  }
  const item = await lockItem(trx, tenant, request.itemId);
  if (!item) throw notFound('Item');
  const name = item.client_code ?? 'This item';
  if (item.ownership !== 'client' || item.client_id === null) {
    throw new ApiError(
      'invalid_state_transition',
      "Only a client's item can be given back. This one is not a client's.",
    );
  }
  const state = pickupItemState({
    status: item.status,
    preArchiveStatus: item.pre_archive_status,
    returnedOn: null,
  });
  if (state === 'sold') {
    throw new ApiError(
      'invalid_state_transition',
      `${name} sold, so there is nothing to give back.`,
    );
  }
  const returnedOn = item.returned_on ?? (await newReturnDay(trx, tenant, item, request));
  const ending = await liveListings(trx, tenant, item.id);
  if (ending.length > 0) {
    await request.confirm?.({ name, shops: ending.map((listing) => listing.marketplace) });
  }
  if (item.returned_on === null) {
    await setReturnedOn(trx, tenant, item.id, returnedOn);
    const client = await findClient(trx, tenant, item.client_id);
    await writeAudit(trx, tenant, {
      itemId: item.id,
      action: 'item.returned',
      changes: {
        returnedOn,
        ...(client === undefined ? {} : { clientNumber: client.number }),
        ...(item.client_code === null ? {} : { clientCode: item.client_code }),
      },
    });
  }
  const listings: ItemReturnListing[] = [];
  // Read again under the locks: a listing that went live meanwhile is taken down too.
  for (const listing of await liveListings(trx, tenant, item.id)) {
    listings.push(await takeDown(trx, tenant, listing, request.key, views));
  }
  return { itemId: item.id, returnedOn, listings };
}

/** The day a first return records: the one named, held to the pickup day and to today. */
async function newReturnDay(
  db: DbExecutor,
  tenant: Tenant,
  item: InventoryItem,
  request: ReturnRequest,
): Promise<Day> {
  const day = request.returnedOn ?? request.today;
  if (!isDay(day)) {
    throw validationFailed([{ field: 'returnedOn', message: 'must be a calendar day' }]);
  }
  if (day > request.today) {
    throw validationFailed(
      [{ field: 'returnedOn', message: 'must not be after today' }],
      'An item cannot be given back on a day that has not come yet.',
    );
  }
  const pickup =
    item.pickup_id === null ? undefined : await findPickupById(db, tenant, item.pickup_id);
  if (pickup !== undefined && day < pickup.picked_up_on) {
    throw validationFailed(
      [{ field: 'returnedOn', message: 'must not be before the pickup day' }],
      'An item cannot be given back before the day it was picked up.',
    );
  }
  return day;
}

/** End listing for one live listing, or why it stays up. */
async function takeDown(
  trx: DbTransaction,
  tenant: Tenant,
  row: ListingRow,
  key: string,
  views: ListingViewContext,
): Promise<ItemReturnListing> {
  const name = marketplaceName(row.marketplace);
  const base = { listingId: row.id, marketplace: row.marketplace };
  if (row.status === 'ending') {
    return {
      ...base,
      outcome: 'ending',
      statusDisplay: { tone: 'in_progress', label: 'Ending...' },
      message: `Its ${name} listing is already being taken down.`,
    };
  }
  try {
    const { body } = await endListing(
      trx,
      tenant,
      row.id,
      `${key}:${row.id}`,
      views,
      'not_available',
    );
    return {
      ...base,
      outcome: 'ending',
      statusDisplay: body.listing.statusDisplay,
      message:
        body.listing.mode === 'assisted'
          ? `End its ${name} listing yourself: the step is waiting in Tasks.`
          : `Listora is taking its ${name} listing down.`,
      operationId: body.operation.id,
    };
  } catch (error) {
    if (!(error instanceof ApiError) || !LEFT_UP_CODES.has(error.code)) throw error;
    const stillUp: StatusDisplay = { tone: 'action_needed', label: `Still up on ${name}` };
    return {
      ...base,
      outcome: 'left_up',
      statusDisplay: stillUp,
      message:
        error.code === 'invalid_state_transition'
          ? `Its ${name} listing has a change in progress, so it is still up. Once that is done, take it down here again or in the ${name} app.`
          : `${error.message} Until then, take this listing down in the ${name} app.`,
    };
  }
}

/** Takes the return away, for an item marked by mistake. Nothing is relisted. */
export async function undoItemReturn(
  trx: DbTransaction,
  tenant: Tenant,
  itemId: string,
): Promise<void> {
  const item = await lockItem(trx, tenant, itemId);
  if (!item) throw notFound('Item');
  if (item.returned_on === null) return;
  await setReturnedOn(trx, tenant, item.id, null);
  await writeAudit(trx, tenant, {
    itemId: item.id,
    action: 'item.return_undone',
    changes: { returnedOn: item.returned_on },
  });
}
