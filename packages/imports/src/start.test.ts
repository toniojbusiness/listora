/**
 * Where Listora imports from (docs/features/imports.md): only marketplaces whose reads carry each
 * listing's photos and details, and of those only the ones whose imports passed live, except in
 * the owner's Test mode. Vinted's import is on for every seller by the owner's decision, ahead
 * of its live import (docs/features/verified-features.md, "Vinted's reads").
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SELLER_FEATURES, useMarketplaceFeatures } from '@listora/marketplaces';

import { importableMarketplaces, importsFrom } from './start.ts';

describe('importsFrom', () => {
  afterEach(() => {
    useMarketplaceFeatures('all');
  });

  it("offers Vinted to every seller, by the owner's decision", () => {
    useMarketplaceFeatures('verified');
    expect(importsFrom('vinted', SELLER_FEATURES)).toBe(true);
    expect(importableMarketplaces(SELLER_FEATURES)).toEqual([
      'depop',
      'poshmark',
      'mercari',
      'vinted',
    ]);
  });

  it("offers the same marketplaces in the owner's Test mode", () => {
    useMarketplaceFeatures('verified');
    expect(importsFrom('vinted', { testMode: true })).toBe(true);
    expect(importableMarketplaces({ testMode: true })).toEqual([
      'depop',
      'poshmark',
      'mercari',
      'vinted',
    ]);
  });

  it('never imports from eBay, whose rows carry no photos or details', () => {
    expect(importsFrom('ebay', { testMode: true })).toBe(false);
  });
});
