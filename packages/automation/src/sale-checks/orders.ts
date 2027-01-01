/**
 * Turning the orders an automated sale check found into sales (decision D1). The browser runner
 * stores each new order as an `inbound_event` (source `poll`, once per order) and queues
 * `automation_sale_order` for it in the same transaction. The worker runs that job: it records
 * the sale with `recordSale` (@listora/sales), which starts the sale's auto-delist, and finishes
 * the event `processed` (a sale was recorded) or `ignored` (the sale was recorded before, or
 * nothing of it can be recorded).
 *
 * An order of a listing Listora doesn't have is the seller's sale all the same (their sales
 * history, docs/features/sales.md): its line becomes a sold item, made from the sold listing as
 * the marketplace's pages showed it (`SoldItemMaker`, @listora/imports), and the sale is recorded
 * on it. Its photos are fetched between two transactions, never inside one. A sold listing never
 * joins an item Listora has by itself: a wrong match would delist that item everywhere else. One
 * that carries the client code of an item the seller still has for sale waits instead
 * (`SoldItemMaker.waits`): the seller is asked whether it is that item, the order's event stays
 * unfinished, and this job runs again with the answer. Said to be that item, the sale is recorded
 * on it, and its other listings are delisted as after any sale, also for a sale from the history.
 *
 * An order that sold before the connection's sales history ends (when it was linked, or the
 * deploy that brought sales history in) is the seller's sales history (detection source
 * `history`), of Listora's listings too: Listora wasn't acting on it then, so the sale is
 * recorded only, with no auto-delist, delist, notification, or request to ship it. Except an
 * order the marketplace says still waits to ship that sold in the week before the history ends:
 * the seller has it to ship now, so it is a sale like any a check finds (`poll`). An order the
 * marketplace says shipped is `shipped`, and the fees it showed replace the estimate; one a
 * check reads again after it was recorded brings its shipping then (`updateRecordedOrder`).
 *
 * An order the marketplace shows canceled after the buyer paid (`RemoteOrder.canceled`) is never
 * handed over; a sale Listora recorded of it no longer stands (`settleCanceledOrder`): canceled
 * before it shipped, returned after, as the seller would record it, and the seller is told.
 *
 * A listing the marketplace shows as sold with no order (the seller marked it as sold by hand)
 * is handed over the same way and settled by this job too, as no sale at all (sold-elsewhere.ts).
 *
 * The runner hands the sale over instead of recording it, because the auto-delist fan-out
 * decides from each listing's capabilities whether it is marked sold or ended, and only the
 * worker's adapters include the API adapters (eBay, Depop) that decide it.
 */
import { sql } from 'kysely';
import { z } from 'zod';

import {
  addJob,
  FEE_KINDS,
  inTransaction,
  lockConnections,
  type Db,
  type DbExecutor,
  type DbTransaction,
  type JsonObject,
  type Marketplace,
} from '@listora/db';
import { MARKETPLACE_NAMES, type AdapterLookup, type RemoteOrder } from '@listora/marketplaces';
import { isPackCheckEnabled } from '@listora/pack-check';
import { enqueuePush, type PushNotification } from '@listora/push';
import {
  changeSale,
  finishInboundEvent,
  recordSale,
  replaceWithActualFees,
  SaleStateError,
  type SaleChangeResult,
  type SaleLine,
} from '@listora/sales';
import type { Logger } from '@listora/shared';

import { queueLabelReads } from '../label-reads/queue.ts';
import { isSoldElsewhereEvent, recordSoldElsewhere } from './sold-elsewhere.ts';

/** The worker task that records the sale of an order an automated sale check found. */
export const SALE_ORDER_TASK = 'automation_sale_order';

export interface SaleOrderJobPayload {
  accountId: string;
  inboundEventId: string;
}

export function isSaleOrderJobPayload(value: unknown): value is SaleOrderJobPayload {
  if (typeof value !== 'object' || value === null) return false;
  const { accountId, inboundEventId } = value as Record<string, unknown>;
  return typeof accountId === 'string' && typeof inboundEventId === 'string';
}

/**
 * What a sale check keeps of an order in its inbound event: no buyer, no address. It names the
 * check that saw it (`sale_check_run`), which the sale then names too.
 */
export function orderEventPayload(
  connectionId: string,
  order: RemoteOrder,
  saleCheckRunId: string | null = null,
) {
  return {
    connectionId,
    ...(saleCheckRunId === null ? {} : { saleCheckRunId }),
    externalOrderId: order.externalOrderId,
    soldAt: order.soldAt.toISOString(),
    ...(order.shipped === undefined ? {} : { shipped: order.shipped }),
    ...(order.fees === undefined ? {} : { fees: order.fees.map((fee) => ({ ...fee })) }),
    items: order.items.map((item) => ({
      externalListingId: item.externalListingId,
      title: item.title,
      priceCents: item.priceCents,
      currency: item.currency,
      // The sold listing's own photos and details, for a sold item Listora would make of it (a
      // `ListedListing` is plain JSON).
      ...(item.listing === undefined ? {} : { listing: item.listing as unknown as JsonObject }),
    })),
  };
}

const orderEventSchema = z.object({
  connectionId: z.uuid().optional(),
  saleCheckRunId: z.uuid().optional(),
  externalOrderId: z.string().min(1),
  soldAt: z.iso.datetime(),
  shipped: z.boolean().optional(),
  fees: z
    .array(
      z.object({
        kind: z.enum(FEE_KINDS),
        description: z.string(),
        amountCents: z.number().int(),
        currency: z.literal('USD'),
      }),
    )
    .optional(),
  items: z.array(
    z.object({
      externalListingId: z.string().nullable(),
      title: z.string().nullable().optional(),
      priceCents: z.number().int().nonnegative(),
      currency: z.literal('USD'),
      listing: z.unknown().optional(),
    }),
  ),
});
type OrderEvent = z.infer<typeof orderEventSchema>;

/**
 * Graphile runs lower numbers first. A sale a check found (`poll`) is recorded ahead of the
 * orders of the seller's sales history: its delists elsewhere start only once it is recorded,
 * and until then the item can sell a second time there. A history order starts none, and a
 * first read hands over hundreds of them, each with its sold listing's photos to fetch: a found
 * sale waits only for the few already being recorded.
 */
export const SALE_ORDER_PRIORITY = { poll: -10, history: 0 } as const;

/** What of an order says whether it is a sale to act on or the seller's sales history. */
export interface OrderTiming {
  /** The connection whose sale check found it. */
  connectionId: string | undefined;
  soldAt: Date;
  /** Whether the marketplace shows it shipped; undefined when its pages don't say. */
  shipped: boolean | undefined;
}

/**
 * Queues the worker's job for an order's new inbound event, in the caller's transaction. The
 * worker runs these jobs on a runner of their own (`urgentTasks`, @listora/operations), so a
 * sale never waits behind an import's photos or its settling.
 */
export async function queueSaleOrder(
  executor: DbExecutor,
  payload: SaleOrderJobPayload,
  order: OrderTiming,
): Promise<void> {
  const source = await detectedBy(executor, payload.accountId, order);
  await addJob(executor, {
    task: SALE_ORDER_TASK,
    payload: { ...payload },
    jobKey: `inbound:${payload.inboundEventId}`,
    priority: SALE_ORDER_PRIORITY[source],
  });
}

/**
 * Queues the worker's job again for an order whose event is stored and not finished: one that
 * waited for the seller's answer about a sold listing, or for an import to ask her with
 * (@listora/imports). It runs ahead of the sales history like a sale a check found, since the
 * seller is waiting for it, and what she said may delist a listing that is still up.
 */
export async function requeueSaleOrder(
  executor: DbExecutor,
  payload: SaleOrderJobPayload,
): Promise<void> {
  await addJob(executor, {
    task: SALE_ORDER_TASK,
    payload: { ...payload },
    jobKey: `inbound:${payload.inboundEventId}`,
    priority: SALE_ORDER_PRIORITY.poll,
  });
}

/** An order line of a listing Listora doesn't have, to make a sold item of. */
export interface SoldItemSource {
  accountId: string;
  /**
   * The order's inbound event, which a question to the seller about the line names. A line
   * without one is never asked about.
   */
  inboundEventId?: string;
  /** The connection whose sale check found it, which the sold listing belongs to. */
  connectionId: string | null;
  marketplace: Marketplace;
  externalListingId: string | null;
  title: string | null;
  /**
   * What the line sold for. Of a listing sold with no order (`soldElsewhere`), the price its
   * listing shows: what it was listed for, which is never recorded as a sale price.
   */
  priceCents: number;
  /** The sold listing as the sale check stored it (a `ListedListing`), when its pages showed it. */
  listing: unknown;
  /**
   * The listing sold with no order: the seller marked it as sold on the marketplace by hand,
   * because the garment sold somewhere else (sold-elsewhere.ts). No sale is recorded of it.
   * `markedSoldAt`: when the marketplace last changed it, which is when she marked it.
   */
  soldElsewhere?: { markedSoldAt: Date | null };
}

/** What became of a listing sold with no order (`SoldItemMaker.settleSoldElsewhere`). */
export type SoldElsewhereSettled =
  /** The seller is asked whether it is an item she has; the answer asks for the job again. */
  | { type: 'waits' }
  /** A sold item of its own, with no sale. */
  | { type: 'made'; itemId: string }
  /** A listing of an item Listora has, which changes in nothing else. */
  | { type: 'joined'; itemId: string }
  /**
   * Nothing was made: the seller said not to import it (`answered`), or Listora has that
   * garment with a listing on the marketplace already (`garment_held`).
   */
  | { type: 'left_out'; reason: 'answered' | 'garment_held' };

/**
 * Makes the sold item of an order line Listora has no listing for (@listora/imports, wired by
 * the worker). `prepare` fetches what it needs from outside (the listing's photos) before any
 * transaction; `create`, in the sale's transaction, makes the item and its sold listing. Null
 * from `prepare`: the line shows too little to make an item of (no listing and no title).
 *
 * `waits` says whether the line waits for the seller: it may be an item Listora has for sale,
 * so the seller is asked, and nothing is made of the order until the answer. `create` then
 * gives the item the seller said it is (`joined`), a sold item of its own, or `null` when the
 * seller left the line out.
 */
export interface SoldItemMaker<Prepared = unknown> {
  prepare(source: SoldItemSource): Promise<Prepared | null>;
  waits?(trx: DbTransaction, prepared: Prepared): Promise<boolean>;
  create(
    trx: DbTransaction,
    prepared: Prepared,
  ): Promise<{ itemId: string; listingId: string | null; joined?: boolean } | null>;
  /**
   * Makes of a listing sold with no order (`SoldItemSource.soldElsewhere`) what it is, in one
   * transaction: a sold item with no sale, a listing of the item Listora has of that garment,
   * a question to the seller, or nothing. Without it, such listings are left out.
   */
  settleSoldElsewhere?(trx: DbTransaction, prepared: Prepared): Promise<SoldElsewhereSettled>;
}

export interface SaleOrderDependencies {
  db: Db;
  /** The worker's adapters, which the sale's auto-delist decides each listing's delist with. */
  adapters: AdapterLookup;
  logger: Logger;
  /** Makes sold items of the lines Listora has no listing for; without it, they are dropped. */
  soldItems?: SoldItemMaker;
}

/** The worker's side: records the order's sale once, and finishes its inbound event. */
export async function recordSaleOrder(
  deps: SaleOrderDependencies,
  payload: SaleOrderJobPayload,
): Promise<void> {
  // A listing sold with no order rides on this job too, and is no sale (sold-elsewhere.ts).
  if (await isSoldElsewhereEvent(deps.db, payload)) {
    await recordSoldElsewhere(deps, payload);
    return;
  }
  const first = await inTransaction(deps.db, (trx) => settleOrder(deps, trx, payload, null));
  if (first === null) return;
  // No line is a listing Listora has: each becomes a sold item, its photos fetched first.
  const prepared: PreparedLine[] = [];
  for (const source of first) {
    const made = await deps.soldItems?.prepare(source);
    if (made !== null && made !== undefined) prepared.push({ priceCents: source.priceCents, made });
  }
  await inTransaction(deps.db, (trx) => settleOrder(deps, trx, payload, prepared));
}

/** An order line's sold item, ready to make, and what the line sold for. */
interface PreparedLine {
  priceCents: number;
  made: unknown;
}

/**
 * Records the order's sale and finishes its event, in one transaction; or, when no line is a
 * listing Listora has and `prepared` is null, the lines to make sold items of (the caller
 * prepares them and calls again with them).
 */
async function settleOrder(
  deps: SaleOrderDependencies,
  trx: DbTransaction,
  payload: SaleOrderJobPayload,
  prepared: readonly PreparedLine[] | null,
): Promise<SoldItemSource[] | null> {
  // The check's connection before the event and the sale, which references the check's run (and
  // a label read queues work on the connection): `lockConnections`.
  const checked = await trx
    .selectFrom('inbound_event')
    .select(sql<string | null>`payload->>'connectionId'`.as('connectionId'))
    .where('account_id', '=', payload.accountId)
    .where('id', '=', payload.inboundEventId)
    .executeTakeFirst();
  const connectionId = z.uuid().safeParse(checked?.connectionId);
  if (connectionId.success) await lockConnections(trx, payload.accountId, [connectionId.data]);
  const event = await trx
    .selectFrom('inbound_event')
    .select(['id', 'marketplace', 'payload', 'processed_at'])
    .where('account_id', '=', payload.accountId)
    .where('id', '=', payload.inboundEventId)
    .forUpdate()
    .executeTakeFirst();
  // Finished before (the job ran again), or deleted with the account.
  if (event?.processed_at !== null) return null;

  const parsed = orderEventSchema.safeParse(event.payload);
  if (!parsed.success) {
    deps.logger.error(
      { inboundEventId: event.id, marketplace: event.marketplace },
      'an automated sale check stored an order Listora cannot read',
    );
    await finishInboundEvent(
      trx,
      payload.accountId,
      event.id,
      'failed',
      'Listora could not read this order.',
    );
    return null;
  }
  const order = parsed.data;
  const record = (lines: readonly SaleLine[], source: 'poll' | 'history', delistOthers = false) =>
    recordSale(
      trx,
      {
        accountId: payload.accountId,
        marketplace: event.marketplace,
        externalOrderId: order.externalOrderId,
        soldAt: new Date(order.soldAt),
        currency: order.items[0]?.currency ?? 'USD',
        // The order pages a sale check reads show no shipping charge.
        shippingChargedCents: 0,
        detectionSource: source,
        inboundEventId: event.id,
        saleCheckRunId: order.saleCheckRunId ?? null,
        shipBy: null,
        lines,
        delistOthers,
      },
      { adapters: deps.adapters },
    );
  const source = await detectedBy(trx, payload.accountId, {
    connectionId: order.connectionId,
    soldAt: new Date(order.soldAt),
    shipped: order.shipped,
  });
  let sale = await record(
    order.items.map((item) => ({
      externalListingId: item.externalListingId,
      externalSku: null,
      quantity: 1,
      priceCents: item.priceCents,
    })),
    source,
  );
  if (sale.type === 'not_listora' && deps.soldItems !== undefined) {
    if (prepared === null) {
      return soldItemSources(payload.accountId, event.id, event.marketplace, order);
    }
    // A line that may be an item the seller has for sale waits for her answer, and the whole
    // order with it: the event stays unfinished, and the answer asks for this job again.
    let waiting = false;
    for (const line of prepared) {
      if ((await deps.soldItems.waits?.(trx, line.made)) === true) waiting = true;
    }
    if (waiting) {
      deps.logger.info(
        { inboundEventId: event.id, marketplace: event.marketplace, detectionSource: source },
        'automated sale check order waits for the seller',
      );
      return null;
    }
    const lines: SaleLine[] = [];
    // An item the seller said a line is: it is still listed elsewhere, so the sale delists.
    let joined = false;
    for (const line of prepared) {
      const item = await deps.soldItems.create(trx, line.made);
      if (item === null) continue;
      joined = joined || item.joined === true;
      lines.push({
        itemId: item.itemId,
        listingId: item.listingId,
        quantity: 1,
        priceCents: line.priceCents,
      });
    }
    if (lines.length > 0) sale = await record(lines, source, joined);
  }
  // The fees the marketplace showed take the place of the estimate.
  if (sale.type === 'recorded' && order.fees !== undefined) {
    await replaceWithActualFees(trx, payload.accountId, sale.saleId, order.fees);
  }
  // The marketplace says it shipped: the sale is shipped, as the seller would mark it.
  if (sale.type === 'recorded' && order.shipped === true) {
    await changeSale(trx, {
      accountId: payload.accountId,
      saleId: sale.saleId,
      action: 'mark_shipped',
      userId: null,
    });
  }
  await finishInboundEvent(
    trx,
    payload.accountId,
    event.id,
    sale.type === 'recorded' ? 'processed' : 'ignored',
  );
  // A new sale to pack: with Pack check on, its label is read from the order page now. A sale
  // that shipped, or one from the sales history, is never one to pack.
  if (
    sale.type === 'recorded' &&
    source === 'poll' &&
    order.shipped !== true &&
    (await isPackCheckEnabled(trx, payload.accountId))
  ) {
    await queueLabelReads(trx, {
      accountId: payload.accountId,
      marketplace: event.marketplace,
      now: new Date(),
    });
  }
  deps.logger.info(
    {
      inboundEventId: event.id,
      marketplace: event.marketplace,
      outcome: sale.type,
      detectionSource: source,
    },
    'automated sale check order recorded',
  );
  return null;
}

/**
 * An order that sold this long before the connection's history ends and still waits to ship is
 * the seller's to ship now, not their history (Depop asks for shipping within days).
 */
export const UNSHIPPED_BEFORE_HISTORY_MS = 7 * 24 * 3_600_000;

/**
 * How the sale was found: in the seller's sales history when it sold before the connection's
 * history ends (`sale_check_schedule.history_until`: when it was linked, or the deploy that
 * brought sales history in), otherwise by the sale check. A history sale is recorded only. An
 * order the marketplace says still waits to ship, sold in the week before the history ends, is
 * the sale check's: the seller ships it now.
 */
async function detectedBy(
  executor: DbExecutor,
  accountId: string,
  order: OrderTiming,
): Promise<'poll' | 'history'> {
  if (order.connectionId === undefined) return 'poll';
  const schedule = await executor
    .selectFrom('sale_check_schedule')
    .select('history_until')
    .where('account_id', '=', accountId)
    .where('connection_id', '=', order.connectionId)
    .executeTakeFirst();
  if (schedule === undefined) return 'poll';
  const soldAt = order.soldAt.getTime();
  const historyEnds = schedule.history_until.getTime();
  if (soldAt >= historyEnds) return 'poll';
  const toShip = order.shipped === false && soldAt >= historyEnds - UNSHIPPED_BEFORE_HISTORY_MS;
  return toShip ? 'poll' : 'history';
}

/**
 * An order a check reads again after its sale was recorded: what changed on the marketplace
 * since reaches the sale. An order the marketplace now says shipped (or delivered) is shipped,
 * as the seller would mark it; one shipped, canceled, or returned in Listora is left as it is.
 * In the check's transaction; returns whether the sale changed.
 */
export async function updateRecordedOrder(
  trx: DbTransaction,
  sale: { accountId: string; marketplace: Marketplace },
  order: RemoteOrder,
): Promise<boolean> {
  if (order.shipped !== true) return false;
  const recorded = await trx
    .selectFrom('sale')
    .select('id')
    .where('account_id', '=', sale.accountId)
    .where('marketplace', '=', sale.marketplace)
    .where('external_order_id', '=', order.externalOrderId)
    .where('status', 'in', ['detected', 'confirmed'])
    .executeTakeFirst();
  if (recorded === undefined) return false;
  try {
    await changeSale(trx, {
      accountId: sale.accountId,
      saleId: recorded.id,
      action: 'mark_shipped',
      userId: null,
    });
    return true;
  } catch (error) {
    // Shipped, canceled, or returned in Listora meanwhile.
    if (error instanceof SaleStateError) return false;
    throw error;
  }
}

/** What became of a recorded sale whose order the marketplace canceled after payment. */
export interface CanceledOrderSettled {
  saleId: string;
  /** `cancel` before it shipped; `record_return` after (the buyer was refunded). */
  action: 'cancel' | 'record_return';
  result: SaleChangeResult;
}

/**
 * An order the marketplace shows canceled after the buyer paid (Vinted: it didn't ship in time,
 * the buyer or seller canceled, or Vinted refunded the buyer before the order completed): the
 * sale Listora recorded of it no longer stands. Before it shipped it is canceled, after it
 * shipped it is returned (the buyer got their money back), exactly as the seller would record
 * either (`changeSale`): its delists that reached no marketplace yet stop, its items go back to
 * the inventory, and Listora asks the seller whether to relist them and where. Listora never
 * relists by itself. The seller is told once, by a push.
 *
 * An order a check handed over whose sale the worker has not recorded yet is settled with no
 * sale (its event `ignored`), so it never becomes one. A sale canceled or returned already, or
 * none at all, is left as it is: `null`. In the check's transaction.
 */
export async function settleCanceledOrder(
  trx: DbTransaction,
  sale: { accountId: string; marketplace: Marketplace },
  order: RemoteOrder,
): Promise<CanceledOrderSettled | null> {
  const recorded = await trx
    .selectFrom('sale')
    .select(['id', 'status'])
    .where('account_id', '=', sale.accountId)
    .where('marketplace', '=', sale.marketplace)
    .where('external_order_id', '=', order.externalOrderId)
    .executeTakeFirst();
  if (recorded === undefined) {
    await trx
      .updateTable('inbound_event')
      .set({
        result: 'ignored',
        processed_at: new Date(),
        error_message: `${MARKETPLACE_NAMES[sale.marketplace]} canceled this order.`,
      })
      .where('account_id', '=', sale.accountId)
      .where('marketplace', '=', sale.marketplace)
      .where('source', '=', 'poll')
      .where('provider_event_id', 'in', [
        `order:${order.externalOrderId}`.slice(0, 255),
        `history:order:${order.externalOrderId}`.slice(0, 255),
      ])
      .where('processed_at', 'is', null)
      .execute();
    return null;
  }
  if (recorded.status === 'canceled' || recorded.status === 'returned') return null;
  const action = recorded.status === 'shipped' ? 'record_return' : 'cancel';
  let result: SaleChangeResult;
  try {
    result = await changeSale(trx, {
      accountId: sale.accountId,
      saleId: recorded.id,
      action,
      userId: null,
    });
  } catch (error) {
    // Changed in Listora meanwhile.
    if (error instanceof SaleStateError) return null;
    throw error;
  }
  const items = await trx
    .selectFrom('sale_item')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'sale_item.account_id')
        .onRef('item.id', '=', 'sale_item.item_id'),
    )
    .select(['item.id', 'item.title', 'item.client_code'])
    .where('sale_item.account_id', '=', sale.accountId)
    .where('sale_item.sale_id', '=', recorded.id)
    .orderBy('sale_item.created_at')
    .orderBy('item.id')
    .execute();
  const first = items[0];
  if (first !== undefined) {
    await enqueuePush(
      trx,
      canceledOrderNotification({
        accountId: sale.accountId,
        saleId: recorded.id,
        itemId: first.id,
        label: itemLabel(first),
        others: items.length - 1,
        marketplace: sale.marketplace,
        action,
        relist: result.relistPending.length > 0,
      }),
      { key: `sale_canceled:${recorded.id}` },
    );
  }
  return { saleId: recorded.id, action, result };
}

const LABEL_MAX_LENGTH = 60;

/**
 * The item as the seller knows it: its title. One without a title is named by the code the seller
 * sees (docs/features/clients.md), never by the system code.
 */
function itemLabel(item: { title: string | null; client_code: string | null }): string {
  const title = item.title?.trim() ?? '';
  if (title === '') return item.client_code === null ? 'An item' : `Item ${item.client_code}`;
  return title.length <= LABEL_MAX_LENGTH ? title : `${title.slice(0, LABEL_MAX_LENGTH - 3)}...`;
}

/**
 * "Order canceled on Vinted": what the marketplace did, what Listora did of it, and what is the
 * seller's to decide. It opens the (first) item, whose screen asks whether to relist it.
 */
export function canceledOrderNotification(input: {
  accountId: string;
  saleId: string;
  itemId: string;
  label: string;
  /** The order's other items (a bundle's). */
  others: number;
  marketplace: Marketplace;
  action: 'cancel' | 'record_return';
  /** Whether an item waits for the seller's "Relist it?". */
  relist: boolean;
}): PushNotification {
  const name = MARKETPLACE_NAMES[input.marketplace];
  const what =
    input.others === 0
      ? input.label
      : `${input.label} and ${String(input.others)} more ${input.others === 1 ? 'item' : 'items'}`;
  const parts =
    input.action === 'cancel'
      ? [`${name} canceled the order of ${what}, so it no longer counts as sold.`]
      : [
          `${name} refunded the buyer for ${what} after it shipped, so Listora recorded it as returned.`,
        ];
  if (input.relist) parts.push('Open it to choose whether to put it back for sale, and where.');
  return {
    accountId: input.accountId,
    category: 'sale_canceled',
    title: input.action === 'cancel' ? `Order canceled on ${name}` : `Order refunded on ${name}`,
    body: parts.join(' '),
    urgency: 'normal',
    threadId: `item:${input.itemId}`,
    data: { itemId: input.itemId, saleId: input.saleId },
  };
}

function soldItemSources(
  accountId: string,
  inboundEventId: string,
  marketplace: Marketplace,
  order: OrderEvent,
): SoldItemSource[] {
  return order.items.map((item) => ({
    accountId,
    inboundEventId,
    connectionId: order.connectionId ?? null,
    marketplace,
    externalListingId: item.externalListingId,
    title: item.title ?? null,
    priceCents: item.priceCents,
    listing: item.listing ?? null,
  }));
}
