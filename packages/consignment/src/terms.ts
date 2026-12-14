/**
 * The consignment deal's terms (docs/features/consignment.md). One deal covers every client of
 * an account, and it is data, not code: each version is a row with the day it took effect, so
 * a new agreement adds a version and items sold before it keep the terms they sold under. An
 * account that never recorded terms is under Listora's standard deal. Pure.
 */
import type { ConsignmentReturnPolicy } from '@listora/db';

export interface ConsignmentTerms {
  /** The version's id; null for the standard deal, which is no row. */
  id: string | null;
  /** The first day items sold fall under it; null for the standard deal (from the start). */
  effectiveFrom: string | null;
  /** The client's part of what is left after fees and shipping; 4000 is 40%. */
  clientShareBasisPoints: number;
  /** An item whose own sale price is strictly over this takes the high-value share. */
  highValueThresholdCents: number;
  highValueClientShareBasisPoints: number;
  /** What a return does once its sale was paid out. */
  returnAfterPayout: ConsignmentReturnPolicy;
}

/**
 * The deal every account starts with: the client gets 40% and the seller keeps 60%; an item
 * sold for over $150 is shared 50/50; a return after payout comes off the client's next
 * statement.
 */
export const STANDARD_TERMS: ConsignmentTerms = {
  id: null,
  effectiveFrom: null,
  clientShareBasisPoints: 4000,
  highValueThresholdCents: 150_00,
  highValueClientShareBasisPoints: 5000,
  returnAfterPayout: 'deduct_from_next',
};

/** The most versions an account keeps. */
export const MAX_TERMS_VERSIONS = 100;

/** The standard deal, then the account's versions by the day each took effect. */
export function termsTimeline(versions: readonly ConsignmentTerms[]): ConsignmentTerms[] {
  return [
    STANDARD_TERMS,
    ...versions
      .filter((version) => version.effectiveFrom !== null)
      .sort((a, b) => (a.effectiveFrom ?? '').localeCompare(b.effectiveFrom ?? '')),
  ];
}

/** The terms in effect on `day`: the latest version that took effect on or before it. */
export function termsOn(versions: readonly ConsignmentTerms[], day: string): ConsignmentTerms {
  let current = STANDARD_TERMS;
  for (const version of termsTimeline(versions)) {
    if (version.effectiveFrom !== null && version.effectiveFrom <= day) current = version;
  }
  return current;
}
