/**
 * "Still for sale" (docs/features/shop-removal.md): a listing is for sale on one shop while the
 * same garment, as far as Listora knows, sold on another. Listora never ends such a listing by
 * itself unless the sale is one it recorded as it happened and the two listings are certainly
 * one garment (shop-removal.ts). In every other case it leaves the seller one task that says
 * where the listing is for sale and where and when the garment sold, and asks whether to end
 * it. Only her tap on that task ends it (`endStillForSale`); dismissing it leaves the listing
 * for sale and asks no more.
 *
 * The task is a `delist_manually` task with no operation behind it, so the installed app shows
 * it with the server's words and its own two buttons.
 */
import { jsonb, type DbTransaction, type ListingStatus, type Marketplace } from '@listora/db';

import { enqueueOperation } from './commands.ts';
import { skuCheckOf, type SkuCheck } from './listing-sku.ts';
import { readOnlyListing } from './read-only.ts';
import type { OperationRow } from './transitions.ts';

/** `user_task.payload.ask` of a task that asks whether to end a listing still for sale. */
export const END_STILL_FOR_SALE = 'end_still_for_sale';

/** A listing in these states is not on its shop any more, so there is nothing to ask. */
const OFF_ITS_SHOP: readonly ListingStatus[] = ['draft', 'ended', 'sold'];

/** What the task's words need, kept on the task (`user_task.payload`). */
export interface StillForSalePayload {
  ask: typeof END_STILL_FOR_SALE;
  /** The shop the garment sold on, when Listora knows it. */
  soldOn: Marketplace | null;
  /** When it sold there (ISO 8601), when Listora knows it. */
  soldAt: string | null;
  /** Why Listora asks instead of ending it: what the two SKUs say. Absent when that is not why. */
  sku?: SkuCheck;
}

/** The task's payload when it is such an ask, else `undefined`. */
export function stillForSaleOf(payload: unknown): StillForSalePayload | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const { ask, soldOn, soldAt, sku } = payload as Record<string, unknown>;
  if (ask !== END_STILL_FOR_SALE) return undefined;
  const check = skuCheckOf(sku);
  return {
    ask,
    soldOn: typeof soldOn === 'string' ? (soldOn as Marketplace) : null,
    soldAt: typeof soldAt === 'string' ? soldAt : null,
    ...(check === undefined ? {} : { sku: check }),
  };
}

export interface StillForSaleAsk {
  accountId: string;
  itemId: string;
  /** The listing that is still for sale. */
  listingId: string;
  /** The sale that says the garment is gone, when there is one row of it. */
  saleId: string | null;
  soldOn: Marketplace | null;
  soldAt: Date | null;
  /** After a sale: what the two SKUs say, when that is why she is asked. */
  sku?: SkuCheck;
}

/**
 * Leaves the task, once per listing: an open one stands, and so does her earlier answer (a
 * task she dismissed about the same sale is not asked again). Nothing is asked about a listing
 * that is off its shop, or on a read-only connection, which Listora never changes
 * (docs/features/read-only.md). Returns the task's id, or `null` when nothing was asked.
 */
export async function askToEndListing(
  trx: DbTransaction,
  ask: StillForSaleAsk,
): Promise<string | null> {
  const listing = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'status', 'external_url'])
    .where('account_id', '=', ask.accountId)
    .where('id', '=', ask.listingId)
    .where('item_id', '=', ask.itemId)
    .forUpdate()
    .executeTakeFirst();
  if (listing === undefined || OFF_ITS_SHOP.includes(listing.status)) return null;
  const readOnly = await readOnlyListing(trx, ask);
  if (readOnly === undefined || readOnly.readOnly) return null;
  const asked = await trx
    .selectFrom('user_task')
    .select(['id', 'status', 'sale_id'])
    .where('account_id', '=', ask.accountId)
    .where('listing_id', '=', ask.listingId)
    .where('kind', '=', 'delist_manually')
    .where('operation_id', 'is', null)
    .where((eb) => eb(eb.ref('payload', '->>').key('ask'), '=', END_STILL_FOR_SALE))
    .orderBy('id', 'desc')
    .execute();
  // An open one stands; one she dismissed about this same sale is her answer.
  const standing = asked.find(
    (task) =>
      task.status === 'open' || (task.status === 'dismissed' && task.sale_id === ask.saleId),
  );
  if (standing !== undefined) return standing.id;
  const payload: StillForSalePayload = {
    ask: END_STILL_FOR_SALE,
    soldOn: ask.soldOn,
    soldAt: ask.soldAt?.toISOString() ?? null,
    ...(ask.sku === undefined ? {} : { sku: ask.sku }),
  };
  const task = await trx
    .insertInto('user_task')
    .values({
      account_id: ask.accountId,
      kind: 'delist_manually',
      item_id: ask.itemId,
      listing_id: ask.listingId,
      sale_id: ask.saleId,
      urgency: 'high',
      deep_link: listing.external_url,
      payload: jsonb({ ...payload }),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return task.id;
}

/**
 * Her tap on the task: the listing is ended on its shop, as her own End listing ends it. Returns
 * the end, or `null` when the listing is off its shop already and nothing is left to end. The
 * caller settles the task.
 */
export async function endStillForSale(
  trx: DbTransaction,
  tapped: {
    accountId: string;
    taskId: string;
    listingId: string;
    userId: string;
    /** The tap's "are you sure", asked only when there is a listing to end. */
    confirm?: () => Promise<void>;
  },
): Promise<OperationRow | null> {
  const listing = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'status'])
    .where('account_id', '=', tapped.accountId)
    .where('id', '=', tapped.listingId)
    .forUpdate()
    .executeTakeFirst();
  if (listing === undefined || OFF_ITS_SHOP.includes(listing.status)) return null;
  await tapped.confirm?.();
  const { operation } = await enqueueOperation(trx, {
    accountId: tapped.accountId,
    listingId: tapped.listingId,
    kind: 'end',
    desired: { status: 'ended' },
    idempotencyKey: `task.end_still_for_sale:${tapped.taskId}`,
    origin: 'user',
    cause: { type: 'seller_tap', userId: tapped.userId },
  });
  return operation;
}
