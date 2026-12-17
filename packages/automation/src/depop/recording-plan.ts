/**
 * What is recorded on Depop (docs/features/recorded-pages.md): the selling hub, the seller's
 * listings for sale, one of them and its edit page, the sold items, and the sell form filled for
 * each of its 17 form shapes (a department and its size list; docs/features/depop-automation.md,
 * "Live verification"), without photos and never posted.
 */
import type { ListingContent } from '@listora/marketplaces';
import { sampleListingContent } from '@listora/marketplaces/testing';

import type { PhotoSource } from '../adapter/photos.ts';
import { automationProfile } from '../profiles.ts';
import {
  firstListingOnSale,
  present,
  RECORDING_SKU,
  type RecordingPlan,
  type RecordingPlanEntry,
} from '../recordings/plan.ts';
import type { ExpandedRecording } from '../recordings/recording.ts';
import { openEditor } from './pages/edit-page.ts';
import { expectSubmit, fillListing, openSellForm } from './pages/listing-form.ts';
import { buildDepopAutomationPayload } from './payload.ts';
import { createDepopScripts } from './scripts.ts';
import { DEPOP_PACING, DEPOP_SITE_URL, DEPOP_SLUG, depopSite } from './site.ts';
import { depopComparisonScript } from '../comps/depop.ts';
import { comparisonProfile } from '../comps/run.ts';
import type { ComparisonQuery } from '../comps/types.ts';

const site = depopSite(DEPOP_SITE_URL);
/** No entry posts, so none gets a photo. */
const noPhotos: PhotoSource = {
  fetch: () => Promise.reject(new Error('a recording sends no photos')),
};
const scripts = createDepopScripts({ site, photos: noPhotos });

const ref = (slug: string) => ({
  listingId: 'recorded',
  externalListingId: slug,
  externalSku: null,
  externalUrl: null,
});

/**
 * What the read-back does on a recorded form that lost its description. On 8 of the 18 forms
 * recorded on 2026-10-27 the description, filled first as the form was drawn, was empty from
 * the moment after and stayed so, and the script of that day called the form filled. Today's
 * script reads the form back and fills the description again, which those recordings hold no
 * page for (docs/features/depop-automation.md, "Filling the form").
 */
const DESCRIPTION_LOST = [
  'the script filled textarea#description where the recording had no more actions',
] as const;

/**
 * One shape of the sell form: a product type of a department with its size list. `lost`: the
 * recorded form is one that lost its description (`DESCRIPTION_LOST`).
 */
function shape(
  name: string,
  categoryRef: string,
  item: Partial<ListingContent['item']>,
  lost = false,
): RecordingPlanEntry {
  const content = sampleListingContent({
    item: { colors: ['blue'], materials: ['100% cotton'], ...item },
    variant: { categoryRef, aspects: [], hashtags: ['vintage'] },
  });
  return {
    name: `form-${name}`,
    page: 'sell-form',
    mode: 'form',
    content,
    ...(lost ? { divergesBy: DESCRIPTION_LOST } : {}),
    script: () => (step) =>
      step('fill in the listing', { mutates: false, timeScale: 4 }, async (page) => {
        await openSellForm(page, site);
        await fillListing(
          page,
          buildDepopAutomationPayload(content.item, content.variant),
          RECORDING_SKU,
          null,
        );
        await expectSubmit(page, 'post');
        return 'filled';
      }),
  };
}

/** The search entry's item: a pair of Levi's 501 jeans, size 28, as a scan would name it. */
const SEARCH_QUERY: ComparisonQuery = {
  words: 'levis 501 jeans',
  brand: "Levi's",
  model: '501',
  sizeLabel: '28',
  productTypes: ['jeans'],
  typeWords: ['jeans', 'denim'],
};
/** Depop dates nothing a visitor sees, so the search's result does not depend on the time. */
const SEARCH_NOW = new Date('2026-10-31T00:00:00Z');

const sized = (sizeLabel: string, sizeSystem: ListingContent['item']['sizeSystem'] = 'letter') => ({
  sizeLabel,
  sizeSystem,
});
const unsized = { sizeLabel: null, sizeSystem: null } as const;

export const depopRecordingPlan: RecordingPlan = {
  marketplace: 'depop',
  profile: automationProfile('depop'),
  stepTimeoutMs: 30_000,
  sessionGapMs: 10 * 60_000,
  entries: [
    { name: 'hub', page: 'hub', mode: 'read', script: () => (step) => scripts.health(step) },
    {
      // The public search a comparison read makes (comps/), as a logged-out visitor: a fresh
      // browser context with no cookies, never the seller's session.
      name: 'search',
      page: 'search',
      mode: 'read',
      session: 'logged_out',
      profile: comparisonProfile('depop', { pacing: DEPOP_PACING }),
      script: () => depopComparisonScript(DEPOP_SITE_URL, SEARCH_QUERY, SEARCH_NOW),
    },
    {
      name: 'listings',
      page: 'shop',
      mode: 'read',
      script: () => (step) => present(scripts.listings)(null, step, new Set()),
    },
    {
      name: 'listing',
      page: 'listing',
      mode: 'read',
      input: firstListingOnSale,
      script: (slug) => (step) => scripts.read(ref(String(slug)), step),
    },
    {
      name: 'edit',
      page: 'edit',
      mode: 'read',
      input: firstListingOnSale,
      script: (slug) => (step) =>
        step('open the editor', { mutates: false }, (page) => openEditor(page, site, String(slug))),
    },
    {
      name: 'sold',
      page: 'sold',
      mode: 'read',
      script: () => (step) => present(scripts.orders)(null, step),
    },
    {
      name: 'offers',
      page: 'offers',
      mode: 'read',
      script: () => (step) => present(scripts.offers)(step),
    },
    shape('men-tops', 'Men > Tops > T-shirts', { department: 'men', ...sized('L') }),
    shape('men-bottoms', 'Men > Bottoms > Jeans', { department: 'men', ...sized('32', 'numeric') }),
    shape('men-outerwear', 'Men > Coats and jackets > Jackets', {
      department: 'men',
      ...sized('M'),
    }),
    shape(
      'men-shoes',
      'Men > Footwear > Sneakers',
      { department: 'men', ...sized('10.5', 'us') },
      true,
    ),
    shape('men-underwear', 'Men > Underwear > Boxers and briefs', {
      department: 'men',
      ...sized('XL'),
    }),
    shape('men-accessories', 'Men > Accessories > Belts', { department: 'men', ...unsized }),
    shape('women-tops', 'Women > Tops > T-shirts', { department: 'women', ...sized('S') }),
    shape(
      'women-bottoms',
      'Women > Bottoms > Jeans',
      { department: 'women', ...sized('8', 'numeric') },
      true,
    ),
    shape('women-dresses', 'Women > Dresses > Casual dresses', {
      department: 'women',
      ...sized('4', 'numeric'),
    }),
    shape(
      'women-outerwear',
      'Women > Coats and jackets > Coats',
      { department: 'women', ...sized('M') },
      true,
    ),
    shape('women-shoes', 'Women > Footwear > Boots', { department: 'women', ...sized('8', 'us') }),
    shape('women-underwear', 'Women > Underwear > Bras', { department: 'women', ...sized('34B') }),
    shape('women-bags', 'Women > Accessories > Bags', { department: 'women', ...unsized }, true),
    shape(
      'kids-clothing',
      'Kids > Tops > T-shirts',
      { department: 'kids', ...sized('8', 'numeric') },
      true,
    ),
    shape(
      'kids-shoes',
      'Kids > Footwear > Sneakers',
      { department: 'kids', ...sized('11', 'us') },
      true,
    ),
    shape(
      'kids-accessories',
      'Kids > Accessories > Hats and caps',
      { department: 'kids', ...unsized },
      true,
    ),
    shape(
      'home',
      'Everything else > Home > Home accessories',
      { department: null, ...unsized },
      true,
    ),
    shape('makeup', 'Everything else > Beauty > Makeup', {
      department: 'women',
      ...unsized,
      condition: 'new_with_tags',
    }),
  ],
  privateSelectors: [],
  identity: depopIdentity,
};

/**
 * The seller's username, which starts each of their product slugs (`<username>-<words>`); and
 * in a public search, every seller's (their slugs) and the towns their listings ship from.
 */
function depopIdentity(recordings: readonly ExpandedRecording[]): string[] {
  const usernames = new Set<string>();
  const visit = (value: unknown, key: string | null): void => {
    if (typeof value === 'string') {
      const slug = key === 'externalListingId' || key === 'externalOrderId' || key === 'slug';
      if (slug && DEPOP_SLUG.test(value)) usernames.add(value.slice(0, value.indexOf('-')));
      if (key === 'location' && value !== '') usernames.add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, key);
    } else if (value !== null && typeof value === 'object') {
      for (const [name, child] of Object.entries(value)) visit(child, name);
    }
  };
  for (const recording of recordings) {
    if (recording.name === 'listings' || recording.name === 'sold') visit(recording.result, null);
    if (recording.page === 'search') {
      for (const answer of recording.api) visit(answer.json, null);
    }
  }
  return [...usernames];
}
