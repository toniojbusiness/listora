/**
 * Statement lines (docs/features/consignment.md): a sold item of a client as the split shows
 * it, and the return of a sale that was already paid out. Pure, in integer cents.
 *
 * - **The same money as every other screen.** An item's share of its order's shipping and fees
 *   is `soldItemMoney`'s, the split the sale screen, the profit dashboard, and Reports use.
 * - **Where the fees come from.** `marketplace`: the marketplace's own fee lines. `entered`: the
 *   payout the marketplace showed for the order, typed by the seller; it stands in for the fees
 *   while they are estimates, split across the order's items by sale price. `estimated`: only
 *   the fee table's estimate, or no fee line at all. An estimated line is shown as estimated and
 *   is never paid.
 */
import type { ConsignmentLineKind, Marketplace } from '@listora/db';
import {
  soldItemMoney,
  splitByWeight,
  type ProfitFeeRow,
  type ProfitItemRow,
} from '@listora/sales';

import { splitNet } from './split.ts';
import { termsOn, type ConsignmentTerms } from './terms.ts';

/** One sold item of an order, with whose it is. Every item of the order is needed to split it. */
export interface ConsignmentSaleRow extends ProfitItemRow {
  itemId: string;
  /** The client the item is sold for; null for the seller's own and for unsorted items. */
  clientId: string | null;
  clientCode: string | null;
  title: string | null;
  /** True once this item's sale is on a paid statement. */
  paid: boolean;
}

export type ConsignmentLineBasis = 'marketplace' | 'entered' | 'estimated';

/** One sold item's money once the fees and shipping are off. */
export interface ItemNet<Row extends ConsignmentSaleRow = ConsignmentSaleRow> {
  row: Row;
  /** Its share of the shipping the buyer paid. */
  shippingChargedCents: number;
  /** Its share of the fees, labels left out. */
  feesCents: number;
  /** Its share of the labels: those the marketplace deducted and those bought outside. */
  shippingCents: number;
  /** The sale price plus the shipping charged, minus the fees and the shipping. */
  netCents: number;
  basis: ConsignmentLineBasis;
}

export interface ConsignmentLine {
  kind: ConsignmentLineKind;
  clientId: string;
  /** Absent once the sale went with its marketplace's unlinking (a paid line stays). */
  saleId: string | null;
  saleItemId: string | null;
  itemId: string | null;
  /** The day it sold or, for a return, the day it was returned. */
  occurredOn: string;
  marketplace: Marketplace;
  clientCode: string | null;
  title: string | null;
  salePriceCents: number;
  shippingChargedCents: number;
  feesCents: number;
  shippingCents: number;
  netCents: number;
  clientShareBasisPoints: number;
  clientShareCents: number;
  sellerShareCents: number;
  basis: ConsignmentLineBasis;
}

/**
 * Each sold item's net, in the rows' order. `sitePayouts` holds the payout typed for a sale, by
 * sale id; it is used only while the sale's fees are not the marketplace's own.
 */
export function itemNets<Row extends ConsignmentSaleRow>(
  rows: readonly Row[],
  fees: readonly ProfitFeeRow[],
  sitePayouts: ReadonlyMap<string, number>,
): ItemNet<Row>[] {
  const money = soldItemMoney(rows, fees);
  const bySale = Map.groupBy(money, (item) => item.row.saleId);
  const nets: ItemNet<Row>[] = [];
  for (const [saleId, items] of bySale) {
    const first = items[0];
    if (first === undefined) continue;
    const payout = sitePayouts.get(saleId);
    if (first.feeSource === 'actual' || payout === undefined) {
      const basis = first.feeSource === 'actual' ? 'marketplace' : 'estimated';
      for (const item of items) {
        nets.push({
          row: item.row,
          shippingChargedCents: item.revenueCents - item.row.salePriceCents,
          feesCents: item.feesCents,
          shippingCents: item.shippingCents,
          netCents: item.revenueCents - item.feesCents - item.shippingCents,
          basis,
        });
      }
      continue;
    }
    // The typed payout is what the marketplace paid for the whole order: each item's share of
    // it, by sale price, is its price and shipping charged less its fees. The label bought
    // outside the payout still comes off.
    const prices = items.map((item) => item.row.salePriceCents);
    const payoutShares = splitByWeight(payout, prices);
    const labelShares = splitByWeight(first.row.shippingCostCents ?? 0, prices);
    items.forEach((item, index) => {
      const shippingChargedCents = item.revenueCents - item.row.salePriceCents;
      const payoutShare = payoutShares[index] ?? 0;
      const shippingCents = labelShares[index] ?? 0;
      nets.push({
        row: item.row,
        shippingChargedCents,
        feesCents: item.row.salePriceCents + shippingChargedCents - payoutShare,
        shippingCents,
        netCents: payoutShare - shippingCents,
        basis: 'entered',
      });
    });
  }
  return nets;
}

/** The sale line of each client's item among `nets`, under the terms of the day it sold. */
export function saleLines(
  nets: readonly ItemNet[],
  terms: readonly ConsignmentTerms[],
): ConsignmentLine[] {
  return nets.flatMap((net) => {
    const { row } = net;
    if (row.clientId === null) return [];
    return [
      {
        kind: 'sale' as const,
        clientId: row.clientId,
        saleId: row.saleId,
        saleItemId: row.saleItemId,
        itemId: row.itemId,
        occurredOn: row.soldOn,
        marketplace: row.marketplace,
        clientCode: row.clientCode,
        title: row.title,
        salePriceCents: row.salePriceCents,
        shippingChargedCents: net.shippingChargedCents,
        feesCents: net.feesCents,
        shippingCents: net.shippingCents,
        netCents: net.netCents,
        ...splitNet(net.netCents, row.salePriceCents, termsOn(terms, row.soldOn)),
        basis: net.basis,
      },
    ];
  });
}

/**
 * The line that takes back a sale paid on an earlier statement, once the sale is returned or
 * canceled, dated the day of the return. It undoes the paid line's money, so the seller's
 * take-home loses the sale too. Under the terms of the day of the return, either the client's
 * share comes off their next statement, or the client keeps it and the seller bears it all.
 */
export function returnLine(
  paid: ConsignmentLine,
  returnedOn: string,
  terms: readonly ConsignmentTerms[],
): ConsignmentLine {
  const sellerCovers = termsOn(terms, returnedOn).returnAfterPayout === 'seller_covers';
  return {
    ...paid,
    kind: 'return',
    occurredOn: returnedOn,
    salePriceCents: negated(paid.salePriceCents),
    shippingChargedCents: negated(paid.shippingChargedCents),
    feesCents: negated(paid.feesCents),
    shippingCents: negated(paid.shippingCents),
    netCents: negated(paid.netCents),
    clientShareBasisPoints: sellerCovers ? 0 : paid.clientShareBasisPoints,
    clientShareCents: sellerCovers ? 0 : negated(paid.clientShareCents),
    sellerShareCents: sellerCovers ? negated(paid.netCents) : negated(paid.sellerShareCents),
  };
}

/** `-value`, with zero staying a plain zero. */
function negated(value: number): number {
  return value === 0 ? 0 : -value;
}
