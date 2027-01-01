import { afterEach, describe, expect, it } from 'vitest';

import { MARKETPLACES } from '@listora/db';

import {
  appFeaturesOn,
  FEATURE_REQUIRES,
  featuresOn,
  isAppFeatureInTesting,
  isAppFeatureOn,
  isFeatureInTesting,
  isFeatureOn,
  isFeatureVerified,
  isLabelReadOn,
  isLinkingOn,
  isListingAutomationOn,
  LABEL_READS_NOT_VERIFIED,
  LINKING_NOT_VERIFIED,
  LISTING_AUTOMATION_NOT_VERIFIED,
  loadMarketplaceFeatures,
  MARKETPLACE_FEATURES,
  MarketplaceFeaturesConfigError,
  marketplacesWith,
  readsWaitForSeller,
  SELLER_FEATURES,
  useMarketplaceFeatures,
  VERIFIED_APP_FEATURES,
  VERIFIED_FEATURES,
} from './features.ts';

const verifiedFeatures = (marketplace: (typeof MARKETPLACES)[number]) =>
  featuresOn(marketplace, SELLER_FEATURES);

describe('marketplace features (docs/features/verified-features.md)', () => {
  afterEach(() => {
    useMarketplaceFeatures('all');
  });

  it('marks a feature verified only with the live run that proved it', () => {
    for (const marketplace of MARKETPLACES) {
      for (const [feature, evidence] of Object.entries(VERIFIED_FEATURES[marketplace])) {
        expect(MARKETPLACE_FEATURES).toContain(feature);
        expect(evidence.passedOn).toMatch(/^2\d{3}-\d{2}-\d{2}$/);
        expect(evidence.run.length).toBeGreaterThan(20);
        // On ahead of its full live run: it says what no run has shown yet, in a sentence.
        if (evidence.stillToProve !== undefined) {
          expect(evidence.stillToProve).toMatch(/^[A-Z].{20,}\.$/);
        }
      }
    }
  });

  it("turns on Poshmark's three reads and nothing that writes there by itself", () => {
    useMarketplaceFeatures('verified');
    expect(verifiedFeatures('poshmark')).toEqual([
      'sales_history',
      'sale_checks',
      'listing_import',
    ]);
    for (const feature of [
      'offers',
      'offer_answers',
      'listing_refresh',
      'revise',
      'market_comps',
      'price_drops',
    ] as const) {
      expect(isFeatureVerified('poshmark', feature), feature).toBe(false);
    }
    // The two that are on ahead of their full live run say so, and the history read does not.
    const { sales_history, sale_checks, listing_import } = VERIFIED_FEATURES.poshmark;
    expect(sales_history?.stillToProve).toBeUndefined();
    expect(sale_checks?.stillToProve).toMatch(/new Poshmark sale/);
    expect(listing_import?.stillToProve).toMatch(/closet with listings/);
    // Only Poshmark and Vinted (below) are on ahead of a live run, each by the owner's decision.
    for (const marketplace of MARKETPLACES) {
      if (marketplace === 'poshmark' || marketplace === 'vinted') continue;
      for (const evidence of Object.values(VERIFIED_FEATURES[marketplace])) {
        expect(evidence.stillToProve).toBeUndefined();
      }
    }
  });

  it("turns on Vinted's linking and its three reads, and nothing that writes to Vinted", () => {
    useMarketplaceFeatures('verified');
    expect(verifiedFeatures('vinted')).toEqual(['sales_history', 'sale_checks', 'listing_import']);
    // Every one is on ahead of its live run, and says what no run has shown yet.
    for (const evidence of Object.values(VERIFIED_FEATURES.vinted)) {
      expect(evidence.stillToProve).toMatch(/live/);
    }
    // A seller links Vinted like any shop.
    expect(LINKING_NOT_VERIFIED).toEqual([]);
    expect(isLinkingOn('vinted', SELLER_FEATURES)).toBe(true);
    // Nothing that changes anything on Vinted: no offer read or answer, no refresh, no edit,
    // no price drop, no comparison read.
    for (const feature of [
      'offers',
      'offer_answers',
      'listing_refresh',
      'revise',
      'market_comps',
      'price_drops',
    ] as const) {
      expect(isFeatureVerified('vinted', feature), feature).toBe(false);
      expect(isFeatureOn('vinted', feature, SELLER_FEATURES), feature).toBe(false);
    }
    // Its listing steps (post, price, hide, unhide) stay her tasks, and its labels are not read.
    expect(LISTING_AUTOMATION_NOT_VERIFIED).toEqual(['vinted']);
    expect(isListingAutomationOn('vinted', SELLER_FEATURES)).toBe(false);
    expect(LABEL_READS_NOT_VERIFIED).toEqual(['vinted']);
    expect(isLabelReadOn('vinted', SELLER_FEATURES)).toBe(false);
  });

  it('holds the reads of a Vinted connection nobody asked to read, and of no other shop', () => {
    for (const marketplace of ['ebay', 'depop', 'poshmark', 'mercari', 'vinted'] as const) {
      expect(readsWaitForSeller({ marketplace, reads_asked_at: null }), marketplace).toBe(
        marketplace === 'vinted',
      );
      expect(readsWaitForSeller({ marketplace, reads_asked_at: new Date() })).toBe(false);
    }
  });

  it('holds each list to what a feature needs under it', () => {
    for (const marketplace of MARKETPLACES) {
      for (const [feature, needs] of Object.entries(FEATURE_REQUIRES)) {
        if (Object.hasOwn(VERIFIED_FEATURES[marketplace], feature)) {
          expect(
            Object.hasOwn(VERIFIED_FEATURES[marketplace], needs),
            `${marketplace} ${feature}`,
          ).toBe(true);
        }
      }
    }
  });

  it('hides what has not passed live, and shows every built feature on the fakes', () => {
    useMarketplaceFeatures('verified');
    // Poshmark's reads are on (below); no offer read, answer, or refresh of its has run live.
    expect(isFeatureVerified('poshmark', 'offers')).toBe(false);
    expect(verifiedFeatures('ebay')).toEqual([]);
    // Vinted's reads are on (below); nothing else of Vinted's is.
    expect(isFeatureVerified('vinted', 'offers')).toBe(false);
    expect(isFeatureVerified('depop', 'offers')).toBe(true);
    // Depop's refresh (a relist) passed live; Mercari's and Poshmark's have not run live.
    expect(isFeatureVerified('depop', 'listing_refresh')).toBe(true);
    for (const marketplace of MARKETPLACES) {
      expect(isFeatureVerified(marketplace, 'offer_answers')).toBe(false);
      if (marketplace !== 'depop') {
        expect(isFeatureVerified(marketplace, 'listing_refresh')).toBe(false);
      }
      // Editing a live listing's details has not run live anywhere.
      expect(isFeatureVerified(marketplace, 'revise')).toBe(false);
    }
    useMarketplaceFeatures('all');
    expect(verifiedFeatures('poshmark')).toEqual([...MARKETPLACE_FEATURES]);
  });

  it('gives an account in Test mode every built feature, tagging the ones not verified', () => {
    useMarketplaceFeatures('verified');
    const testing = { testMode: true };
    expect(featuresOn('poshmark', testing)).toEqual([...MARKETPLACE_FEATURES]);
    expect(isFeatureOn('depop', 'revise', testing)).toBe(true);
    expect(isFeatureOn('depop', 'revise', SELLER_FEATURES)).toBe(false);
    // A verified feature is no test; one on only because of Test mode is.
    expect(isFeatureInTesting('depop', 'offers', testing)).toBe(false);
    expect(isFeatureInTesting('depop', 'offer_answers', testing)).toBe(true);
    expect(isFeatureInTesting('depop', 'offer_answers', SELLER_FEATURES)).toBe(false);
    expect(marketplacesWith('offers', ['depop', 'poshmark'], SELLER_FEATURES)).toEqual(['depop']);
    expect(marketplacesWith('offers', ['depop', 'poshmark'], testing)).toEqual([
      'depop',
      'poshmark',
    ]);
  });

  it("hides Listora's own features until they pass live, except in Test mode", () => {
    useMarketplaceFeatures('verified');
    // The thrift scan has not passed live: only the owner's Test mode shows it.
    expect(VERIFIED_APP_FEATURES).toEqual({});
    expect(isAppFeatureOn('thrift_scan', SELLER_FEATURES)).toBe(false);
    expect(appFeaturesOn(SELLER_FEATURES)).toEqual([]);
    expect(isAppFeatureOn('thrift_scan', { testMode: true })).toBe(true);
    expect(isAppFeatureInTesting('thrift_scan', { testMode: true })).toBe(true);
    expect(isAppFeatureInTesting('thrift_scan', SELLER_FEATURES)).toBe(false);
    useMarketplaceFeatures('all');
    expect(appFeaturesOn(SELLER_FEATURES)).toEqual(['thrift_scan']);
  });

  it("reads Vinted's order labels only in Test mode until its label read passes live", () => {
    useMarketplaceFeatures('verified');
    expect(isLabelReadOn('vinted', SELLER_FEATURES)).toBe(false);
    expect(isLabelReadOn('vinted', { testMode: true })).toBe(true);
    for (const marketplace of ['depop', 'poshmark', 'mercari'] as const) {
      expect(isLabelReadOn(marketplace, SELLER_FEATURES)).toBe(true);
    }
    useMarketplaceFeatures('all');
    expect(isLabelReadOn('vinted', SELLER_FEATURES)).toBe(true);
  });

  it('reads MARKETPLACE_FEATURES, verified unless set, and never all beside Cognito', () => {
    expect(loadMarketplaceFeatures({})).toBe('verified');
    expect(loadMarketplaceFeatures({ MARKETPLACE_FEATURES: '' })).toBe('verified');
    expect(loadMarketplaceFeatures({ MARKETPLACE_FEATURES: 'all', AUTH_DRIVER: 'dev' })).toBe(
      'all',
    );
    expect(() => loadMarketplaceFeatures({ MARKETPLACE_FEATURES: 'some' })).toThrow(
      MarketplaceFeaturesConfigError,
    );
    expect(() =>
      loadMarketplaceFeatures({ MARKETPLACE_FEATURES: 'all', AUTH_DRIVER: 'cognito' }),
    ).toThrow(/never with Cognito sign-in/);
    expect(() =>
      loadMarketplaceFeatures({ MARKETPLACE_FEATURES: 'all', COGNITO_USER_POOL_ID: 'us-east-1_x' }),
    ).toThrow(MarketplaceFeaturesConfigError);
  });
});
