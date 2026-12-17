/**
 * Correcting a recorded sale's figures (docs/features/sales.md, "Correcting a sale"): what an
 * item sold for, the day, where it sold, the shipping the buyer paid, the fees, and the label
 * cost. Only Listora's record of the sale changes: nothing is sent to a shop, and no listing is
 * ended, put back, or made.
 *
 * - **Only what differs is a change.** A figure sent as it already is changes nothing and
 *   leaves no line in the history.
 * - **The history keeps every change.** Each one is an `audit_log` row (`item.sale_corrected`)
 *   with what the figure was and what it is now, so the sale's activity says it in plain words.
 * - **Hers stays hers.** A corrected figure is named in `sale.corrected_figures`; the fee check
 *   (`checkSaleFees`) leaves corrected fees alone, so a later read of the shop never puts the
 *   shop's figure back over hers.
 * - **The fees follow.** Fees she corrects become one actual fee line. Otherwise an estimate is
 *   worked out again from the corrected price, day, and shop, and fees the shop reported (or a
 *   payout she typed, which the consignment code keeps) are left as they are.
 * - **The day keeps the listing's.** A listing the sale marked sold ended at the sale's time
 *   (`recordSale`), which is how a cancel or return later knows the row is the sale's to give
 *   back (`restoreSoldListing`); its `ended_at` moves with the corrected day.
 * - **Where it sold** changes only on a sale she marked sold herself. A sale Listora read from
 *   a shop sold where the shop says. The sale's items lose the link to their listing on the
 *   shop it was first recorded on; the listings themselves are not touched.
 *
 * The caller holds the sale's items' locks; this takes the sale's own.
 */
import { sql } from 'kysely';

import {
  inTransaction,
  jsonb,
  type DbExecutor,
  type DbTransaction,
  type Marketplace,
  type SaleFigure,
  type SaleStatus,
} from '@listora/db';

import { recordEstimatedFees, replaceWithActualFees } from './fees.ts';
import { SaleNotFoundError, SaleStateError, STANDING_SALE_STATUSES } from './lifecycle.ts';

/** What the sale's fee line says once the seller corrected the fees. */
export const CORRECTED_FEES_DESCRIPTION = 'Fees, as you corrected them';

export interface SaleCorrection {
  accountId: string;
  saleId: string;
  /** The person making the change, for the audit log. */
  userId: string | null;
  /** The seller's IANA time zone: the history names a corrected day as she counts days. */
  timeZone?: string;
  soldAt?: Date;
  marketplace?: Marketplace;
  /** What an item sold for, by item id; an item left out keeps its price. */
  prices?: ReadonlyMap<string, number>;
  shippingChargedCents?: number;
  /** The sale's fees, as one amount. */
  feesCents?: number;
  /** What the label cost outside the payout. */
  shippingCostCents?: number;
}

export interface SaleFigureChange {
  figure: SaleFigure;
  /** The item whose price changed; null for a figure of the whole sale. */
  itemId: string | null;
  /** Cents for money (null when none was recorded), an ISO time for the day, a shop's id. */
  was: number | string | null;
  is: number | string;
}

export interface SaleCorrectionResult {
  /** What changed, in the order it was applied; empty when every figure was already so. */
  changes: SaleFigureChange[];
  /** What the buyer paid after the correction: the items' prices plus the shipping charged. */
  buyerPaidCents: number;
}

/** A figure that cannot be saved as sent, with the detail that names it. */
export class SaleCorrectionRefused extends Error {
  readonly field: string;
  /** Why, in words the seller reads. */
  readonly userMessage: string;

  constructor(field: string, userMessage: string) {
    super(userMessage);
    this.name = 'SaleCorrectionRefused';
    this.field = field;
    this.userMessage = userMessage;
  }
}

/** Applies the correction in the caller's transaction (or its own) and says what changed. */
export async function correctSale(
  executor: DbExecutor,
  correction: SaleCorrection,
): Promise<SaleCorrectionResult> {
  return inTransaction(executor, async (trx) => {
    const sale = await trx
      .selectFrom('sale')
      .select([
        'id',
        'status',
        'marketplace',
        'sold_at',
        'currency',
        'shipping_charged_cents',
        'shipping_cost_cents',
        'detection_source',
      ])
      .where('account_id', '=', correction.accountId)
      .where('id', '=', correction.saleId)
      .forUpdate()
      .executeTakeFirst();
    if (sale === undefined) throw new SaleNotFoundError(correction.saleId);
    if (!(STANDING_SALE_STATUSES as readonly SaleStatus[]).includes(sale.status)) {
      throw new SaleStateError(
        'This sale was canceled or returned, so its figures stay as they were.',
      );
    }
    const lines = await trx
      .selectFrom('sale_item')
      .select(['id', 'item_id', 'listing_id', 'sale_price_cents'])
      .where('account_id', '=', correction.accountId)
      .where('sale_id', '=', sale.id)
      .orderBy('item_id')
      .execute();
    const scope = { accountId: correction.accountId, saleId: sale.id };
    const changes: SaleFigureChange[] = [];

    for (const [itemId, cents] of correction.prices ?? []) {
      const line = lines.find((candidate) => candidate.item_id === itemId);
      if (line === undefined) {
        throw new SaleCorrectionRefused('items', 'That item is not in this sale.');
      }
      if (cents === line.sale_price_cents) continue;
      await trx
        .updateTable('sale_item')
        .set({ sale_price_cents: cents })
        .where('account_id', '=', correction.accountId)
        .where('id', '=', line.id)
        .execute();
      changes.push({ figure: 'sale_price', itemId, was: line.sale_price_cents, is: cents });
      line.sale_price_cents = cents;
    }

    const shipping = correction.shippingChargedCents;
    if (shipping !== undefined && shipping !== sale.shipping_charged_cents) {
      await setSale(trx, scope, { shipping_charged_cents: shipping });
      changes.push({
        figure: 'shipping_charged',
        itemId: null,
        was: sale.shipping_charged_cents,
        is: shipping,
      });
    }

    const soldAt = correction.soldAt;
    if (soldAt !== undefined && soldAt.getTime() !== sale.sold_at.getTime()) {
      await setSale(trx, scope, { sold_at: soldAt });
      await moveSoldListings(trx, scope, sale.sold_at, soldAt);
      changes.push({
        figure: 'sold_at',
        itemId: null,
        was: sale.sold_at.toISOString(),
        is: soldAt.toISOString(),
      });
    }

    const marketplace = correction.marketplace;
    if (marketplace !== undefined && marketplace !== sale.marketplace) {
      if (sale.detection_source !== 'manual') {
        throw new SaleStateError(
          'Listora read this sale from the shop, so where it sold stays as the shop says.',
        );
      }
      await moveToMarketplace(trx, scope, marketplace);
      changes.push({ figure: 'marketplace', itemId: null, was: sale.marketplace, is: marketplace });
    }

    const labelCost = correction.shippingCostCents;
    if (labelCost !== undefined && labelCost !== sale.shipping_cost_cents) {
      await setSale(trx, scope, { shipping_cost_cents: labelCost });
      changes.push({
        figure: 'shipping_cost',
        itemId: null,
        was: sale.shipping_cost_cents,
        is: labelCost,
      });
    }

    const salePriceCents = lines.reduce((total, line) => total + line.sale_price_cents, 0);
    const buyerPaidCents = salePriceCents + (shipping ?? sale.shipping_charged_cents);
    const feeChange = await correctFees(trx, scope, {
      feesCents: correction.feesCents,
      buyerPaidCents,
      // An estimate is of the price, on the day, at the shop: it follows when one of them moved.
      estimateMoved: changes.some((change) =>
        (['sale_price', 'sold_at', 'marketplace'] as const).some((f) => f === change.figure),
      ),
      marketplace: marketplace ?? sale.marketplace,
      soldAt: soldAt ?? sale.sold_at,
      currency: sale.currency,
      salePriceCents,
    });
    if (feeChange !== null) changes.push(feeChange);

    if (changes.length > 0) {
      const figures = [...new Set(changes.map((change) => change.figure))];
      await trx
        .updateTable('sale')
        .set({
          corrected_figures: sql<SaleFigure[]>`array(
            select distinct unnest(corrected_figures || ${sql.val(figures)}::text[]) order by 1
          )`,
        })
        .where('account_id', '=', correction.accountId)
        .where('id', '=', sale.id)
        .execute();
      // A figure of the whole sale is kept on its first item, so the sale's history says it once.
      const firstItem = lines[0]?.item_id;
      for (const change of changes) {
        const itemId = change.itemId ?? firstItem;
        if (itemId === undefined) continue;
        await trx
          .insertInto('audit_log')
          .values({
            account_id: correction.accountId,
            item_id: itemId,
            actor_kind: 'user',
            actor_user_id: correction.userId,
            action: 'item.sale_corrected',
            changes: jsonb({
              saleId: sale.id,
              marketplace: marketplace ?? sale.marketplace,
              figure: change.figure,
              was: change.was,
              is: change.is,
              ...(change.figure === 'sold_at' && soldAt !== undefined
                ? {
                    wasDay: dayIn(correction.timeZone, sale.sold_at),
                    isDay: dayIn(correction.timeZone, soldAt),
                  }
                : {}),
            }),
          })
          .execute();
      }
    }
    return { changes, buyerPaidCents };
  });
}

interface SaleScope {
  accountId: string;
  saleId: string;
}

async function setSale(
  trx: DbTransaction,
  scope: SaleScope,
  values: { shipping_charged_cents?: number; sold_at?: Date; shipping_cost_cents?: number },
): Promise<void> {
  await trx
    .updateTable('sale')
    .set(values)
    .where('account_id', '=', scope.accountId)
    .where('id', '=', scope.saleId)
    .execute();
}

/**
 * The listings the sale marked sold end at the sale's time, which a cancel or return matches
 * on. They move to the corrected time; a listing a read of the shop found sold keeps its own.
 */
async function moveSoldListings(
  trx: DbTransaction,
  scope: SaleScope,
  from: Date,
  to: Date,
): Promise<void> {
  await trx
    .updateTable('marketplace_listing as listing')
    .set({ ended_at: to })
    .where('listing.account_id', '=', scope.accountId)
    .where('listing.status', '=', 'sold')
    .where('listing.ended_at', '=', from)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('sale_item')
          .select('sale_item.id')
          .where('sale_item.account_id', '=', scope.accountId)
          .where('sale_item.sale_id', '=', scope.saleId)
          .whereRef('sale_item.listing_id', '=', 'listing.id'),
      ),
    )
    .execute();
}

/**
 * The sale and its items move to another shop in one statement, as their foreign key asks. The
 * items' listings were on the first shop, so the link to them goes; the listings stay as they
 * are. An order number the other shop's sales already have is refused.
 */
async function moveToMarketplace(
  trx: DbTransaction,
  scope: SaleScope,
  marketplace: Marketplace,
): Promise<void> {
  try {
    await sql`
      with moved as (
        update sale set marketplace = ${marketplace}
        where account_id = ${scope.accountId}::uuid and id = ${scope.saleId}::uuid
        returning id
      )
      update sale_item set marketplace = ${marketplace}, listing_id = null
      where account_id = ${scope.accountId}::uuid and sale_id in (select id from moved)
    `.execute(trx);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new SaleStateError(
        'Listora already has a sale with this order number on that shop, so this one stays where it is.',
      );
    }
    throw error;
  }
}

/** The calendar day of `at` (`YYYY-MM-DD`) as the zone counts days; UTC without a zone. */
function dayIn(timeZone: string | undefined, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Whether Postgres refused a row its unique key already has (SQLSTATE 23505). */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

/**
 * The sale's fees after the other figures moved: one actual line of what she corrected them
 * to, or the estimate worked out again. Fees a shop reported, or fees she set before, stay.
 */
async function correctFees(
  trx: DbTransaction,
  scope: SaleScope,
  sale: {
    feesCents: number | undefined;
    buyerPaidCents: number;
    estimateMoved: boolean;
    marketplace: Marketplace;
    soldAt: Date;
    currency: 'USD';
    salePriceCents: number;
  },
): Promise<SaleFigureChange | null> {
  const fees = await trx
    .selectFrom('fee_line')
    .select(['amount_cents', 'source'])
    .where('account_id', '=', scope.accountId)
    .where('sale_id', '=', scope.saleId)
    .where('sale_item_id', 'is', null)
    .execute();
  const total = fees.length === 0 ? null : fees.reduce((sum, fee) => sum + fee.amount_cents, 0);
  if (sale.feesCents !== undefined) {
    if (sale.feesCents > sale.buyerPaidCents) {
      throw new SaleCorrectionRefused(
        'fees',
        'The fees are more than what the buyer paid. Check the fees and the price.',
      );
    }
    if (sale.feesCents === total) return null;
    await replaceWithActualFees(trx, scope.accountId, scope.saleId, [
      {
        kind: 'marketplace',
        description: CORRECTED_FEES_DESCRIPTION,
        amountCents: sale.feesCents,
        currency: sale.currency,
      },
    ]);
    return { figure: 'fees', itemId: null, was: total, is: sale.feesCents };
  }
  if (sale.estimateMoved && fees.length > 0 && fees.every((fee) => fee.source === 'estimated')) {
    await replaceWithActualFees(trx, scope.accountId, scope.saleId, []);
    await recordEstimatedFees(trx, { ...scope, ...sale });
  }
  return null;
}
