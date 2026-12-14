import { describe, expect, it } from 'vitest';

import { STANDARD_TERMS, termsOn, termsTimeline, type ConsignmentTerms } from './terms.ts';

const version = (id: string, effectiveFrom: string, client: number): ConsignmentTerms => ({
  ...STANDARD_TERMS,
  id,
  effectiveFrom,
  clientShareBasisPoints: client,
});

describe('the terms in effect on a day', () => {
  const spring = version('spring', '2027-03-01', 4500);
  const fall = version('fall', '2027-09-15', 5000);

  it('are the standard deal until the account records terms of its own', () => {
    expect(termsOn([], '2026-12-13')).toBe(STANDARD_TERMS);
    expect(STANDARD_TERMS).toMatchObject({
      clientShareBasisPoints: 4000,
      highValueThresholdCents: 150_00,
      highValueClientShareBasisPoints: 5000,
      returnAfterPayout: 'deduct_from_next',
    });
  });

  it('are the latest version that took effect on or before the day', () => {
    const versions = [fall, spring];
    expect(termsOn(versions, '2027-02-28')).toBe(STANDARD_TERMS);
    expect(termsOn(versions, '2027-03-01')).toBe(spring);
    expect(termsOn(versions, '2027-09-14')).toBe(spring);
    expect(termsOn(versions, '2027-09-15')).toBe(fall);
    expect(termsOn(versions, '2031-01-01')).toBe(fall);
  });

  it('list the standard deal first, then each version by its day', () => {
    expect(termsTimeline([fall, spring]).map((terms) => terms.id)).toEqual([
      null,
      'spring',
      'fall',
    ]);
  });
});
