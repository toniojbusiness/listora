/**
 * Listings sold with no order (docs/features/sales.md, "Sold outside the marketplace"). A
 * garment that sold somewhere else leaves no order on the marketplace: the seller marks its
 * listing as sold there by hand. A sale check reads orders, so it never saw one, and an import
 * reads listings for sale, so neither did it. The connection's one read of them (job.ts) hands
 * each to the worker here, the way a check hands over an order: an `inbound_event` (source
 * `poll`, `sold-elsewhere:<listing id>`, once per listing) and the `automation_sale_order` job,
 * which then makes of it what it is (`SoldItemMaker.settleSoldElsewhere`, @listora/imports).
 *
 * - **No sale is recorded.** There was none on the marketplace: no buyer, no sale price, no fee,
 *   no sold day. The listing becomes a sold item with what the marketplace still shows of it,
 *   its price as the price it was listed for, or a listing of the item Listora already has of
 *   that garment. Where and for how much it sold is the seller's to say, or another
 *   marketplace's sale of the same garment.
 * - **A listing Listora has is left as it is.** One it holds under that id, in any state, is
 *   never made again, and nothing of it changes.
 * - **Once.** The event is stored once per listing, so a second read hands over nothing twice,
 *   and the job finishes the event once. A listing that waits for the seller's answer keeps its
 *   event unfinished, and the answer asks for the job again (`requeueSaleOrder`).
 *
 * It rides on the sale order's job rather than one of its own, so the seller's answer to a
 * question about a sold listing finds its work the same way whichever kind of listing it is.
 */
import { sql } from 'kysely';
import { z } from 'zod';

import {
  addJob,
  inTransaction,
  lockConnections,
  type DbExecutor,
  type DbTransaction,
  type JsonObject,
  type Marketplace,
} from '@listora/db';
import type { SoldElsewhereListing } from '@listora/marketplaces';
import { finishInboundEvent, recordInboundEvent } from '@listora/sales';

import {
  SALE_ORDER_PRIORITY,
  SALE_ORDER_TASK,
  type SaleOrderDependencies,
  type SaleOrderJobPayload,
  type SoldItemSource,
} from './orders.ts';

/** What tells the event of a listing sold with no order from an order's (`payload.purpose`). */
const PURPOSE = 'sold_elsewhere';

/** The event of a listing sold with no order, by the listing's id on its marketplace. */
function eventId(externalListingId: string): string {
  return `sold-elsewhere:${externalListingId}`.slice(0, 255);
}

/** Whether an inbound event's id names a listing sold with no order (SQL `like`). */
export const SOLD_ELSEWHERE_EVENT_LIKE = 'sold-elsewhere:%';

const eventSchema = z.object({
  purpose: z.literal(PURPOSE),
  connectionId: z.uuid(),
  externalListingId: z.string().min(1),
  /** The price the listing shows: what it was listed for, never what it sold for. */
  listedPriceCents: z.number().int().nonnegative(),
  markedSoldAt: z.iso.datetime().nullable(),
  /** The sold listing as the check's read showed it (a `ListedListing`). */
  listing: z.unknown(),
});

/** The check whose read showed the listings. */
interface ReadBy {
  key: { accountId: string; connectionId: string };
  marketplace: Marketplace;
  runId: string;
}

/**
 * Hands each listing not handed over before to the worker, each in its own transaction: its
 * event and the job that settles it. Returns how many were new. The jobs run behind the sales
 * a check found, with the sales history: nothing waits on them.
 */
export async function handOverSoldElsewhere(
  db: DbExecutor,
  read: ReadBy,
  listings: readonly SoldElsewhereListing[],
): Promise<number> {
  const { key, marketplace } = read;
  let added = 0;
  for (const sold of listings) {
    const { externalListingId } = sold.listing;
    await inTransaction(db, async (trx) => {
      const event = await recordInboundEvent(trx, {
        accountId: key.accountId,
        source: 'poll',
        marketplace,
        providerEventId: eventId(externalListingId),
        signatureOk: null,
        payload: {
          purpose: PURPOSE,
          connectionId: key.connectionId,
          saleCheckRunId: read.runId,
          externalListingId,
          listedPriceCents: sold.listing.priceCents ?? 0,
          markedSoldAt: sold.markedSoldAt?.toISOString() ?? null,
          // A `ListedListing` is plain JSON.
          listing: sold.listing as unknown as JsonObject,
        },
        externalUserId: null,
      });
      if (event.duplicate) return;
      await addJob(trx, {
        task: SALE_ORDER_TASK,
        payload: { accountId: key.accountId, inboundEventId: event.id },
        jobKey: `inbound:${event.id}`,
        priority: SALE_ORDER_PRIORITY.history,
      });
      added += 1;
    });
  }
  return added;
}

/** Whether the job's event is a listing sold with no order rather than an order. */
export async function isSoldElsewhereEvent(
  db: DbExecutor,
  payload: SaleOrderJobPayload,
): Promise<boolean> {
  const event = await db
    .selectFrom('inbound_event')
    .select(sql<string | null>`payload->>'purpose'`.as('purpose'))
    .where('account_id', '=', payload.accountId)
    .where('id', '=', payload.inboundEventId)
    .executeTakeFirst();
  return event?.purpose === PURPOSE;
}

/**
 * The worker's side: settles the listing once, and finishes its event `processed` (it is a sold
 * item now, or a listing of an item Listora has) or `ignored` (Listora already has it, or the
 * seller left it out). Its photos are fetched between two transactions, never inside one.
 */
export async function recordSoldElsewhere(
  deps: SaleOrderDependencies,
  payload: SaleOrderJobPayload,
): Promise<void> {
  const source = await inTransaction(deps.db, (trx) => openEvent(deps, trx, payload));
  if (source === null) return;
  const prepared = (await deps.soldItems?.prepare(source)) ?? null;
  await inTransaction(deps.db, async (trx) => {
    // Settled meanwhile (the job ran twice), or the listing came in another way.
    if ((await openEvent(deps, trx, payload)) === null) return;
    const maker = deps.soldItems;
    if (prepared === null || maker?.settleSoldElsewhere === undefined) {
      await finishInboundEvent(trx, payload.accountId, payload.inboundEventId, 'ignored');
      return;
    }
    const settled = await maker.settleSoldElsewhere(trx, prepared);
    if (settled.type !== 'waits') {
      await finishInboundEvent(
        trx,
        payload.accountId,
        payload.inboundEventId,
        settled.type === 'left_out' ? 'ignored' : 'processed',
        settled.type === 'left_out' ? LEFT_OUT[settled.reason] : null,
      );
    }
    // The outcome only: never a listing, a code, or a client.
    deps.logger.info(
      {
        inboundEventId: payload.inboundEventId,
        marketplace: source.marketplace,
        outcome: settled.type === 'left_out' ? settled.reason : settled.type,
      },
      'listing sold with no order settled',
    );
  });
}

/** Why a listing sold with no order was left out, as its event keeps it and Activity says it. */
const LEFT_OUT = {
  answered: 'You chose not to import this listing.',
  garment_held: 'Listora already has this garment, with a listing there.',
} as const;

/**
 * The event's listing to settle, with the event locked; `null` when there is nothing to do: the
 * event is finished or gone, or it is finished here because Listora cannot read it or already
 * has that listing.
 */
async function openEvent(
  deps: SaleOrderDependencies,
  trx: DbTransaction,
  payload: SaleOrderJobPayload,
): Promise<SoldItemSource | null> {
  // The check's connection before the event (`lockConnections`), as an order's job takes them.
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
  if (event?.processed_at !== null) return null;
  const parsed = eventSchema.safeParse(event.payload);
  if (!parsed.success) {
    deps.logger.error(
      { inboundEventId: event.id, marketplace: event.marketplace },
      'a sale check stored a sold listing Listora cannot read',
    );
    await finishInboundEvent(
      trx,
      payload.accountId,
      event.id,
      'failed',
      'Listora could not read this sold listing.',
    );
    return null;
  }
  const sold = parsed.data;
  const held = await trx
    .selectFrom('marketplace_listing')
    .select('id')
    .where('account_id', '=', payload.accountId)
    .where('marketplace', '=', event.marketplace)
    .where((eb) =>
      eb.or([
        eb('external_listing_id', '=', sold.externalListingId),
        eb('pending_external_listing_id', '=', sold.externalListingId),
      ]),
    )
    .limit(1)
    .executeTakeFirst();
  if (held !== undefined) {
    // Listora has this listing: it stays exactly as it is.
    await finishInboundEvent(
      trx,
      payload.accountId,
      event.id,
      'ignored',
      'Listora already has this listing.',
    );
    return null;
  }
  return {
    accountId: payload.accountId,
    inboundEventId: event.id,
    connectionId: sold.connectionId,
    marketplace: event.marketplace,
    externalListingId: sold.externalListingId,
    title: null,
    priceCents: sold.listedPriceCents,
    listing: sold.listing,
    soldElsewhere: {
      markedSoldAt: sold.markedSoldAt === null ? null : new Date(sold.markedSoldAt),
    },
  };
}
