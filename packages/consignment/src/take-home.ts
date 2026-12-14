/**
 * The seller's take-home for a month (docs/features/consignment.md): what the seller keeps of
 * the clients' items that sold, plus the profit of the seller's own items, minus the month's
 * supplies. Pure, in integer cents.
 *
 * A sale counts in the month it sold, paid out or not; the return of a paid sale counts
 * against the month it was returned in. It is an estimate while any sale's fees are.
 */
import type { ConsignmentLine } from './lines.ts';

/** One of the seller's own (or unsorted) items sold in the month. */
export interface OwnSale {
  /** Its sale price and shipping charged, minus fees, shipping, and its cost (zero without). */
  netProfitCents: number;
  /** True while its fees are not the marketplace's own. */
  estimated: boolean;
}

export interface TakeHomeInput {
  /** Every client line that falls in the month, paid or not. */
  lines: readonly ConsignmentLine[];
  ownSales: readonly OwnSale[];
  suppliesCents: number;
}

export interface TakeHome {
  /** Clients' items sold in the month (returns of paid sales not counted). */
  clientItemsSold: number;
  /** What the seller keeps of them, returns of paid sales taken off. */
  sellerShareCents: number;
  /** What the clients earned on them. */
  clientShareCents: number;
  ownItemsSold: number;
  ownProfitCents: number;
  suppliesCents: number;
  /** The seller's share plus the own items' profit, minus supplies. */
  takeHomeCents: number;
  estimated: boolean;
}

export function takeHome(input: TakeHomeInput): TakeHome {
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const sellerShareCents = sum(input.lines.map((line) => line.sellerShareCents));
  const ownProfitCents = sum(input.ownSales.map((sale) => sale.netProfitCents));
  return {
    clientItemsSold: input.lines.filter((line) => line.kind === 'sale').length,
    sellerShareCents,
    clientShareCents: sum(input.lines.map((line) => line.clientShareCents)),
    ownItemsSold: input.ownSales.length,
    ownProfitCents,
    suppliesCents: input.suppliesCents,
    takeHomeCents: sellerShareCents + ownProfitCents - input.suppliesCents,
    estimated:
      input.lines.some((line) => line.basis === 'estimated') ||
      input.ownSales.some((sale) => sale.estimated),
  };
}
