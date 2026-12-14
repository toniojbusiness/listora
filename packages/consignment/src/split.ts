/**
 * The split of one sold item between the client and the seller (docs/features/consignment.md).
 * Pure, in integer cents.
 *
 * - **Fees and shipping come off first.** What is shared is the item's net: its sale price plus
 *   its share of the shipping the buyer paid, minus its share of the fees and of the shipping
 *   cost.
 * - **The rate is the item's own.** The high-value share applies when the item's own sale price
 *   is strictly over the threshold ($150.00 is not; $150.01 is). In a bundle each item is tested
 *   by itself, never the order's total.
 * - **The two shares always add up.** The client's share is the net times their rate, rounded
 *   half up to the cent; the seller's is the rest.
 * - **A loss is the seller's.** A net of zero or less gives the client nothing.
 */
import type { ConsignmentTerms } from './terms.ts';

export interface Split {
  /** The rate applied: the client's part of the net; 4000 is 40%. */
  clientShareBasisPoints: number;
  clientShareCents: number;
  sellerShareCents: number;
}

/** The client's rate for an item that sold for `salePriceCents`. */
export function clientShareRate(terms: ConsignmentTerms, salePriceCents: number): number {
  return salePriceCents > terms.highValueThresholdCents
    ? terms.highValueClientShareBasisPoints
    : terms.clientShareBasisPoints;
}

export function splitNet(netCents: number, salePriceCents: number, terms: ConsignmentTerms): Split {
  const clientShareBasisPoints = clientShareRate(terms, salePriceCents);
  // Whole numbers throughout, so the half is exact: 2.5 cents is 3, never a float's 2.4999.
  const clientShareCents =
    netCents <= 0 ? 0 : Math.floor((netCents * clientShareBasisPoints + 5000) / 10_000);
  return {
    clientShareBasisPoints,
    clientShareCents,
    sellerShareCents: netCents - clientShareCents,
  };
}
