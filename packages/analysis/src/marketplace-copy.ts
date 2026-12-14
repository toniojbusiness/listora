/**
 * How long each marketplace's listing copy may be, from each marketplace's own documentation
 * (checked 2026-10-24). The analysis writes copy within these limits and the output schema
 * rejects copy that is not, so a variant never needs cutting before it is listed.
 */
import type { KnownMarketplace } from '@listora/api-contract';
import { DEPOP_EMAIL_ADDRESS } from '@listora/shared';

export interface MarketplaceCopyLimits {
  /** Characters in the title. */
  readonly title: number;
  /**
   * Characters in the description. For Depop the hashtags count too: they are part of the
   * description there (see `depopDescription`).
   */
  readonly description: number;
  /**
   * Hashtags the marketplace takes in a field of their own; 0 when it has no such field. A
   * marketplace without one still shows a hashtag typed in a description, so a seller's own
   * description style ends the description with them there (`ITEM_ANALYSIS_SYSTEM`).
   */
  readonly hashtags: number;
  readonly sources: readonly string[];
}

export const MARKETPLACE_COPY_LIMITS = {
  ebay: {
    // Trading API AddFixedPriceItem, Item.Title: "Max length: 80". Descriptions may be far
    // longer (HTML up to 500,000 characters); Listora keeps plain-text copy short.
    title: 80,
    description: 4_000,
    hashtags: 0,
    sources: ['https://developer.ebay.com/devzone/xml/docs/reference/ebay/AddFixedPriceItem.html'],
  },
  depop: {
    // Selling API product `description`: "Limited to 1000 characters", "Can only have up to 5
    // hashtags", "Email addresses are not allowed" (maxLength: 1000). Depop listings have no
    // title; the variant's title is Listora's own short headline for the item.
    title: 80,
    description: 1_000,
    hashtags: 5,
    sources: ['https://partnerapi.depop.com/api-docs/openapi.yaml'],
  },
  poshmark: {
    // Bulk Upload template: Title "80 Character Limit Max", Description "1500 Character
    // Limit Max". Poshmark has no hashtag field and its Community Guidelines name no rule on
    // hashtags (read 2026-12-13); they forbid contact details and anything that takes a sale
    // off Poshmark. The item's code goes in Poshmark's private SKU field, so the description
    // keeps all 1,500.
    title: 80,
    description: 1_500,
    hashtags: 0,
    sources: [
      'https://support.poshmark.com/s/article/Bulk-Upload-Templates',
      'https://poshmark.com/community_guidelines',
    ],
  },
  mercari: {
    // Mercari publishes no limits: the Help Center's "Creating a Listing" guide states none,
    // and the listing form (mercari.com/sell) is behind a bot check that Listora does not get
    // around. These are the limits the listing form is commonly reported to enforce; copy is
    // pasted by the user (assisted mode), so a wrong limit shows up as text the form refuses.
    title: 80,
    description: 1_000,
    hashtags: 0,
    sources: ['https://www.mercari.com/us/help_center/topics/listing/guides/creating-a-listing/'],
  },
  // Vinted gets no variant of its own: its listings start from the item's own title and
  // description (docs/features/vinted.md), which `VINTED_COPY_LIMITS` holds to Vinted's form.
} as const satisfies Record<Exclude<KnownMarketplace, 'vinted'>, MarketplaceCopyLimits>;

/**
 * Characters the analysis aims the Depop copy and its hashtags at: Depop's 1,000 less the 71 the
 * automation scripts keep free for the SKU line they add before the hashtags (`SKU_LINE_RESERVE`
 * in @listora/automation, docs/features/depop-automation.md, "Finding a listing again"). The
 * output schema still allows Depop's own limit, so a draft a little over this is a listing the
 * seller shortens, never a failed analysis.
 */
export const DEPOP_DRAFT_LENGTH = 929;

/**
 * What Vinted's upload form takes, for the item's own title and description: a Vinted listing
 * starts from them. The lengths are the ones Listora's Vinted scripts check before anything is
 * sent (`VINTED_LIMITS` in @listora/automation, docs/features/vinted.md, "Limits"). Vinted has
 * no hashtag field; a hashtag is a word of the description, and its rules allow them there with
 * one condition: "Do not add hashtags of unrelated brand names in your item description"
 * (Help Center, "Uploading step by step"; the Catalog Rules say the same of the title, the
 * description, and hashtags, and forbid links to other websites; read 2026-12-13).
 */
export const VINTED_COPY_LIMITS = {
  title: 100,
  description: 2_000,
  hashtags: 0,
  sources: [
    'https://www.vinted.com/help/4/375-uploading-step-by-step',
    'https://www.vinted.com/catalog-rules',
  ],
} as const satisfies MarketplaceCopyLimits;

/**
 * Characters the analysis aims the item's own description at: Vinted's 2,000 less the 71 the
 * automation scripts keep free for the SKU line they end a Vinted description with
 * (`SKU_LINE_RESERVE` in @listora/automation, as `DEPOP_DRAFT_LENGTH`). The output schema allows
 * the item's own description more, so one over this is copy the seller shortens before it goes
 * to Vinted, never a failed analysis.
 */
export const VINTED_DRAFT_LENGTH = 1_929;

/** Hashtags as the model writes them: lowercase letters and digits, without the `#`. */
export const HASHTAG = /^[a-z0-9]{1,30}$/;

// Depop's listing text rules are shared with the Depop adapter (`@listora/shared`).
export { depopDescription } from '@listora/shared';

/** Text that looks like an email address, which Depop refuses in descriptions. */
export const EMAIL_ADDRESS = DEPOP_EMAIL_ADDRESS;
