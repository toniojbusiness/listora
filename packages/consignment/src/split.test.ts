/**
 * The split's golden cases (docs/features/consignment.md): the deal as the seller's signed
 * agreement states it, with every edge the agreement leaves to arithmetic pinned.
 */
import { describe, expect, it } from 'vitest';

import { clientShareRate, splitNet } from './split.ts';
import { STANDARD_TERMS, type ConsignmentTerms } from './terms.ts';

describe('the split of a sold item', () => {
  it('gives the client 40% and the seller 60% of what is left after fees: $100, $10 fees', () => {
    expect(splitNet(90_00, 100_00, STANDARD_TERMS)).toEqual({
      clientShareBasisPoints: 4000,
      clientShareCents: 36_00,
      sellerShareCents: 54_00,
    });
  });

  it('shares an item sold for over $150 half and half: $200, $20 fees', () => {
    expect(splitNet(180_00, 200_00, STANDARD_TERMS)).toEqual({
      clientShareBasisPoints: 5000,
      clientShareCents: 90_00,
      sellerShareCents: 90_00,
    });
  });

  it('keeps exactly $150.00 at 60/40 and moves $150.01 to 50/50', () => {
    expect(clientShareRate(STANDARD_TERMS, 150_00)).toBe(4000);
    expect(clientShareRate(STANDARD_TERMS, 150_01)).toBe(5000);
    expect(splitNet(135_00, 150_00, STANDARD_TERMS)).toMatchObject({
      clientShareCents: 54_00,
      sellerShareCents: 81_00,
    });
    expect(splitNet(135_01, 150_01, STANDARD_TERMS)).toMatchObject({
      clientShareCents: 67_51,
      sellerShareCents: 67_50,
    });
  });

  it("tests the item's own sale price, not what is left after fees", () => {
    // Sold for $160 with $30 off: the net is under $150, the price is over.
    expect(splitNet(130_00, 160_00, STANDARD_TERMS).clientShareBasisPoints).toBe(5000);
    // Sold for $140 with $20 of shipping charged on top: the net is over, the price is not.
    expect(splitNet(155_00, 140_00, STANDARD_TERMS).clientShareBasisPoints).toBe(4000);
  });

  it("rounds the client's share half up to the cent and gives the seller the rest", () => {
    // 50% of an odd net ends in half a cent: the client gets the cent.
    expect(splitNet(1, 200_00, STANDARD_TERMS)).toMatchObject({
      clientShareCents: 1,
      sellerShareCents: 0,
    });
    expect(splitNet(175_05, 200_00, STANDARD_TERMS)).toMatchObject({
      clientShareCents: 87_53,
      sellerShareCents: 87_52,
    });
    // 40% of $90.01 is $36.004: down. 40% of $90.04 is $36.016: up.
    expect(splitNet(90_01, 100_00, STANDARD_TERMS).clientShareCents).toBe(36_00);
    expect(splitNet(90_04, 100_00, STANDARD_TERMS).clientShareCents).toBe(36_02);
    // A third, under other terms: 33.33% of $10.00 is $3.333.
    const thirds: ConsignmentTerms = { ...STANDARD_TERMS, clientShareBasisPoints: 3333 };
    expect(splitNet(10_00, 20_00, thirds)).toMatchObject({
      clientShareCents: 3_33,
      sellerShareCents: 6_67,
    });
  });

  it('always adds up to the net, for every net and rate', () => {
    for (const rate of [0, 1, 3333, 4000, 5000, 6667, 9999, 10_000]) {
      const terms: ConsignmentTerms = { ...STANDARD_TERMS, clientShareBasisPoints: rate };
      for (let net = -50; net <= 2_500; net += 1) {
        const split = splitNet(net, 100_00, terms);
        expect(split.clientShareCents + split.sellerShareCents).toBe(net);
        expect(Number.isInteger(split.clientShareCents)).toBe(true);
        expect(split.clientShareCents).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('gives the client nothing of a loss; the seller bears it', () => {
    expect(splitNet(-4_25, 5_00, STANDARD_TERMS)).toEqual({
      clientShareBasisPoints: 4000,
      clientShareCents: 0,
      sellerShareCents: -4_25,
    });
    expect(splitNet(0, 5_00, STANDARD_TERMS)).toMatchObject({
      clientShareCents: 0,
      sellerShareCents: 0,
    });
  });
});
