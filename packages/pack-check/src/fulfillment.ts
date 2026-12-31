/**
 * Where an order stands between its sale and its shipping (docs/features/today.md, "Sold items"):
 * to pack, to ship, or completed, in the server's words, with what the seller can do about it
 * with one tap and what she can undo. Worked out from the records that already hold the truth:
 * the sale's status, its package (`sale_pack`, however it was packed), and its items' history,
 * which says who marked it shipped. Everything here is Listora's own record; a marketplace is
 * told nothing.
 */
import { sql } from 'kysely';

import type { DbExecutor, DbTransaction, SaleStatus } from '@listora/db';

import { isPackOrder, OPEN_SALE_STATUSES } from './orders.ts';
import { PackOrderClosedError } from './pack.ts';
import { PackOrderNotFoundError } from './scan.ts';
import { ago } from './verdict.ts';

export const FULFILLMENT_STAGES = ['to_pack', 'to_ship', 'completed'] as const;
export type FulfillmentStage = (typeof FULFILLMENT_STAGES)[number];

export interface Fulfillment {
  stage: FulfillmentStage;
  status: { tone: 'neutral' | 'success'; label: string };
  packedAt: Date | null;
  shippedAt: Date | null;
  canPack: boolean;
  canShip: boolean;
  /** Pack can be undone: the order has not shipped, and its package has no photo to lose. */
  canUndoPack: boolean;
  /** Shipped can be undone: the seller said so herself, not a shop's own order page. */
  canUndoShip: boolean;
}

/** What `describeFulfillment` reads of one order. */
export interface FulfillmentFacts {
  status: SaleStatus;
  /** An open sale that is a package to pack (`isPackOrder`). */
  toPack: boolean;
  shippedAt: Date | null;
  /** The newest record of it being shipped names a person. */
  shippedByHand: boolean;
  pack: { packedAt: Date; hasPhoto: boolean } | null;
  items: number;
  pulled: number;
}

/** The order's place, or `null` for one with nothing to pack or ship (canceled, returned). */
export function describeFulfillment(facts: FulfillmentFacts, now: Date): Fulfillment | null {
  const packedAt = facts.pack?.packedAt ?? null;
  if (facts.status === 'shipped') {
    return {
      stage: 'completed',
      status: {
        tone: 'success',
        label: facts.shippedAt === null ? 'Shipped' : `Shipped ${ago(facts.shippedAt, now)}`,
      },
      packedAt,
      shippedAt: facts.shippedAt,
      canPack: false,
      canShip: false,
      canUndoPack: false,
      canUndoShip: facts.shippedByHand,
    };
  }
  if (!facts.toPack) return null;
  const open = { packedAt, shippedAt: null, canShip: true, canUndoShip: false };
  if (facts.pack !== null) {
    return {
      ...open,
      stage: 'to_ship',
      status: { tone: 'success', label: `Packed ${ago(facts.pack.packedAt, now)}` },
      canPack: false,
      canUndoPack: !facts.pack.hasPhoto,
    };
  }
  const { pulled, items } = facts;
  return {
    ...open,
    stage: 'to_pack',
    // "Ready to pack" once every item is off the shelf for it, as Pack orders says it.
    status:
      pulled === 0
        ? { tone: 'neutral', label: 'To pack' }
        : pulled < items
          ? { tone: 'neutral', label: `${String(pulled)} of ${String(items)} pulled` }
          : { tone: 'success', label: 'Ready to pack' },
    canPack: true,
    canUndoPack: false,
  };
}

/** The place of each of the account's sales that has one, by sale id. */
export async function loadFulfillments(
  executor: DbExecutor,
  accountId: string,
  saleIds: readonly string[],
  now: Date,
): Promise<Map<string, Fulfillment>> {
  if (saleIds.length === 0) return new Map();
  const rows = await executor
    .selectFrom('sale')
    .leftJoin('sale_pack as pack', (join) =>
      join.onRef('pack.account_id', '=', 'sale.account_id').onRef('pack.sale_id', '=', 'sale.id'),
    )
    .select((eb) => [
      'sale.id',
      'sale.status',
      'sale.shipped_at',
      'pack.packed_at',
      'pack.photo_key',
      isPackOrder().as('to_pack'),
      eb
        .selectFrom('sale_item')
        .select(({ fn }) => fn.countAll<number | string>().as('count'))
        .whereRef('sale_item.account_id', '=', 'sale.account_id')
        .whereRef('sale_item.sale_id', '=', 'sale.id')
        .as('items'),
      eb
        .selectFrom('sale_item_pull as pull')
        .select(({ fn }) => fn.countAll<number | string>().as('count'))
        .whereRef('pull.account_id', '=', 'sale.account_id')
        .whereRef('pull.sale_id', '=', 'sale.id')
        .where('pull.put_back_at', 'is', null)
        .as('pulled'),
      // Who shipped it, from the newest line of its items' history that says it shipped.
      eb
        .selectFrom('audit_log as line')
        .innerJoin('sale_item as sold', (join) =>
          join
            .onRef('sold.account_id', '=', 'line.account_id')
            .onRef('sold.item_id', '=', 'line.item_id'),
        )
        .select('line.actor_user_id')
        .whereRef('line.account_id', '=', 'sale.account_id')
        .whereRef('sold.sale_id', '=', 'sale.id')
        .where('line.action', '=', 'item.shipped')
        .where(sql<boolean>`line.changes->>'saleId' = sale.id::text`)
        .orderBy('line.created_at', 'desc')
        .orderBy('line.id', 'desc')
        .limit(1)
        .as('shipped_by'),
    ])
    .where('sale.account_id', '=', accountId)
    .where('sale.id', 'in', [...saleIds])
    .execute();
  return new Map(
    rows.flatMap((row) => {
      const fulfillment = describeFulfillment(
        {
          status: row.status,
          toPack: row.to_pack,
          shippedAt: row.shipped_at,
          shippedByHand: row.shipped_by !== null,
          pack:
            row.packed_at === null
              ? null
              : { packedAt: row.packed_at, hasPhoto: row.photo_key !== null },
          items: Number(row.items ?? 0),
          pulled: Number(row.pulled ?? 0),
        },
        now,
      );
      return fulfillment === null ? [] : [[row.id, fulfillment] as const];
    }),
  );
}

/** How long a shipped order stays under Completed on Today; Sales keeps it for good. */
export const COMPLETED_SHOWN_MS = 24 * 3_600_000;
/** The most orders read for one section. */
export const MAX_FULFILLMENT_ORDERS = 200;

/**
 * The orders Today shows: every one to pack or to ship, the soonest ship-by date first and then
 * the one sold longest ago, and the ones shipped within the last day, newest first. An order
 * whose items are no longer sold in Listora (she hid or put one back by hand) is not one.
 */
export async function fulfillmentSaleIds(
  executor: DbExecutor,
  accountId: string,
  now: Date,
): Promise<{ open: string[]; completed: string[] }> {
  const [open, completed] = await Promise.all([
    executor
      .selectFrom('sale')
      .select('sale.id')
      .where('sale.account_id', '=', accountId)
      .where(isPackOrder())
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('sale_item')
            .innerJoin('inventory_item as item', (join) =>
              join
                .onRef('item.account_id', '=', 'sale_item.account_id')
                .onRef('item.id', '=', 'sale_item.item_id'),
            )
            .select('sale_item.id')
            .whereRef('sale_item.account_id', '=', 'sale.account_id')
            .whereRef('sale_item.sale_id', '=', 'sale.id')
            .where('item.status', 'in', ['sold_pending_delist', 'sold']),
        ),
      )
      .orderBy(sql`sale.ship_by asc nulls last`)
      .orderBy('sale.sold_at')
      .orderBy('sale.id')
      .limit(MAX_FULFILLMENT_ORDERS)
      .execute(),
    executor
      .selectFrom('sale')
      .select('sale.id')
      .where('sale.account_id', '=', accountId)
      .where('sale.status', '=', 'shipped')
      .where('sale.detection_source', '<>', 'history')
      .where('sale.shipped_at', '>', new Date(now.getTime() - COMPLETED_SHOWN_MS))
      .orderBy('sale.shipped_at', 'desc')
      .orderBy('sale.id', 'desc')
      .limit(MAX_FULFILLMENT_ORDERS)
      .execute(),
  ]);
  return { open: open.map((sale) => sale.id), completed: completed.map((sale) => sale.id) };
}

/** The package has a photo, which taking the pack back would delete. */
export class PackHasPhotoError extends Error {
  constructor() {
    super('This package has a photo. Open the package to unpack it, or remove the photo first.');
    this.name = 'PackHasPhotoError';
  }
}

/**
 * One tap on Pack: the order is packed, with nothing scanned (`matched_by` `hand`). Which label
 * went on it is not known, so none is claimed: a label scanned later still names its own order.
 * An order already packed stays packed as it was.
 */
export async function packByHand(
  trx: DbTransaction,
  accountId: string,
  input: { saleId: string; userId: string },
): Promise<void> {
  await lockOpenSale(trx, accountId, input.saleId);
  await trx
    .insertInto('sale_pack')
    .values({
      account_id: accountId,
      sale_id: input.saleId,
      tracking_number: null,
      matched_by: 'hand',
      packed_by_user_id: input.userId,
    })
    .onConflict((conflict) => conflict.columns(['account_id', 'sale_id']).doNothing())
    .execute();
}

/**
 * Undo of Pack: the order is to pack again, exactly as before the tap. Its items stay pulled, its
 * label stays read, and nothing else moves. An order that is not packed stays so.
 */
export async function undoPack(
  trx: DbTransaction,
  accountId: string,
  saleId: string,
): Promise<void> {
  await lockOpenSale(trx, accountId, saleId);
  const pack = await trx
    .selectFrom('sale_pack')
    .select('photo_key')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .executeTakeFirst();
  if (pack === undefined) return;
  if (pack.photo_key !== null) throw new PackHasPhotoError();
  await trx
    .deleteFrom('sale_pack')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .execute();
}

/** Takes the sale's lock, as packing and pulling do; throws unless it still waits to ship. */
async function lockOpenSale(trx: DbTransaction, accountId: string, saleId: string): Promise<void> {
  const sale = await trx
    .selectFrom('sale')
    .select('status')
    .where('account_id', '=', accountId)
    .where('id', '=', saleId)
    .forUpdate()
    .executeTakeFirst();
  if (sale === undefined) throw new PackOrderNotFoundError();
  if (!(OPEN_SALE_STATUSES as readonly SaleStatus[]).includes(sale.status)) {
    throw new PackOrderClosedError();
  }
}
