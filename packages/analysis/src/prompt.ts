/**
 * Prompt assembly. The system prompt is stable (providers cache it with the schema), so it
 * holds every rule and vocabulary and nothing about one item; the per-request prompt carries
 * the item's evidence: which image is which photo, the on-device reads, the deterministic tag
 * facts, the seller's own description style when they saved one (it shapes the Depop and
 * Poshmark variants and the item's own copy, which Vinted starts from), how the listing's lead
 * starts (`listingOpening`), the title words of their own sold items, and, for an escalation,
 * the first analysis.
 */
import type { AiImage } from '@listora/ai';
import type { AnalysisResult } from '@listora/api-contract';
import { parseTagText, type TagFacts, type TagField } from '@listora/tag-parse';

import { MAX_TAG_CROPS, selectAnalysisPhotos, type AnalysisInput } from './input.ts';
import { DEFAULT_DEPOP_DESCRIPTION_STYLE } from './description-style.ts';
import {
  DEPOP_COPY_LENGTH,
  LISTING_HASHTAGS,
  MARKETPLACE_COPY_LIMITS as LIMITS,
  POSHMARK_DRAFT_LENGTH,
  VINTED_COPY_LIMITS,
  VINTED_DRAFT_LENGTH,
} from './marketplace-copy.ts';
import { CATEGORY_TREE, COLORS, MATERIALS, PATTERNS } from './vocabulary.ts';

function list(values: readonly string[]): string {
  return values.join(', ');
}

const categoryLines = Object.entries(CATEGORY_TREE)
  .map(([category, subcategories]) => `  - ${category}: ${list(subcategories)}`)
  .join('\n');

/** Stable instructions for every analysis call (both tiers). */
export const ITEM_ANALYSIS_SYSTEM = `You identify secondhand items for a reseller from their photos and write their listings.
Answer with one JSON object that follows the schema exactly.

Evidence
- The images are the item's photos in display order, then sharper crops of tag photos. The
  request says which image is which photo and role (front, back, tag, flaw, detail).
- The request also has the text the phone read on each photo (OCR lines), scanned barcodes,
  and facts a deterministic parser found in them. These are hints: OCR misreads characters
  and misses text, so check every hint against the images. Never report a fact that neither
  the images nor the hints show.
- "confidence" holds how sure you are of each value, 0 to 1; use less than 0.6 whenever a
  person should check the value, and 0 for a value you left empty.
- Use an empty value ("" or an empty list) for anything you cannot tell, and an all-zero
  priceEstimate when you cannot price the item. A missing value is far better than a guess.

Attributes
- brand: the maker as printed (for example "Levi's"). productName: the product or style name
  when the tag or item shows it. styleNumber: a style or model number as printed.
- rnNumber: digits of an "RN" number on the tag. upc: the UPC/EAN digits of a barcode or the
  printed digits under it, with a valid check digit.
- department: women, men, kids, or unisex.
- category and subcategory, from this tree (category: subcategories):
${categoryLines}
- sizeLabel: the one size of the item in short form: XS to XXXL for letter sizes ("XL", not
  "Extra Large"), the number for numeric sizes, 32x30 for waist and inseam, OS for one
  size. When the tag gives several systems, give the US size. sizeSystem: letter, numeric,
  waist_inseam, us, uk, or eu (labeled on the tag), or one_size.
- colors (main colors first): ${list(COLORS)}.
- pattern: ${list(PATTERNS)}.
- materials (main material first; fibers as on the tag): ${list(MATERIALS)}.
- condition: new_with_tags (store tags attached), new_without_tags, new_with_defects,
  pre_owned_excellent (no visible wear), pre_owned_good (light wear), pre_owned_fair
  (visible wear or flaws). Describe every visible flaw in flaws, and summarize wear in
  conditionNotes. Never hide or downplay a flaw.
- keywords: search terms a buyer would type (style, era, fit, occasion), lowercase.

Listing copy
- Be accurate: describe only what the photos and tags show. Name every flaw. No claims of
  authenticity, rarity, or value you cannot see, and no contact details or links. Never write
  an item code or SKU in any copy: Listora adds the item's code to a listing itself.
- A hashtag, wherever you write one, names this item only: its own brand, its type, its style
  or era. Never another brand's name.
- title and description: Listora's own neutral title and description of the item. A Vinted
  listing starts from them, so the title has at most ${String(VINTED_COPY_LIMITS.title)} characters and the description
  at most ${String(VINTED_DRAFT_LENGTH)}.
- variants, one per marketplace:
  - ebay: a keyword title of at most ${String(LIMITS.ebay.title)} characters (brand, item type, key
    attributes, size; no filler words or punctuation runs) and a factual description.
  - depop: the listing (below), in the listing style. It fits in ${String(DEPOP_COPY_LENGTH)} characters
    together with its ${String(LISTING_HASHTAGS)} hashtags (lowercase, without the #, in hashtags and never in the
    description); no email addresses. The title is a short headline.
  - poshmark: the same listing as depop's. Its title is the listing's title line without the
    emoji, at most ${String(LIMITS.poshmark.title)} characters. Leave its description empty (""): Listora makes it from
    the depop variant. Only a seller's own style ("Listing style") has you write it.
  - mercari: plain, factual copy; title at most ${String(LIMITS.mercari.title)} characters,
    description at most ${String(LIMITS.mercari.description)}.

The listing
- The depop variant is the listing: copy the seller posts as it stands. Whatever its style,
  it is all of this:
  - Complete. Every detail the photos and tags show: the brand, the size, the material, the
    color, the condition, and every entry of "flaws", in the same words, each with where it
    is. Never a measurement: the seller measures the item, and Listora writes that in.
    Nothing guessed, and nothing known left out.
  - Searchable. The words a buyer would type (your "keywords": the item type, the fit, the
    style, the era) are worked into its sentences.
  - Alive. It reads as the seller talking about this one item: someone who picked the piece
    out and likes it. Everyday words, contractions, a short sentence next to a long one, and
    one small human touch in the lead (a reaction, a wink). One or two styling suggestions
    that fit only this item: what to wear it with, and where to. No stock opener ("This is
    a", "Introducing", "Elevate your", "Add a touch of", "Such a cute"), no filler ("a
    must-have", "wardrobe staple", "timeless piece", "perfect for any occasion"), no
    brochure words ("boasts", "exudes", "showcases"), and no sentence that could sit under
    another item.
  - Opened its own way. The request's "opening" says how this item's lead starts: the lead's
    first sentence does exactly that, in your own words. It differs from item to item, so
    that a shop's listings never all start alike. The lead comes after the style's title
    line, which is never left out. A style's example shows its layout only; never reuse a
    sentence of it.
  - Exactly ${String(LISTING_HASHTAGS)} hashtags, each about this very item: its brand, its item type
    ("denimjacket", not "jacket"), and its style or era. Never a generic one ("fashion",
    "style", "thrifted", "ootd").
  - Short enough to post. When the facts need the room, shorten the lead and the styling;
    never drop a detail or a flaw.

Listing style
- The default style below shapes the depop variant, and with it Poshmark's listing.
- The request's "depopStyle", when it has one, is the seller's own style, and their layout on
  every site: follow it instead of the default in the depop variant, and write the poshmark
  variant, its description included (at most ${String(POSHMARK_DRAFT_LENGTH)} characters), and the item's own title
  and description (Vinted's) in it too, in place of the neutral copy. The poshmark variant is
  the same listing, held to what the listing is. Each takes the layout as far as its own form
  allows:
  - depop has no title field: the style's title line is the first line of the description,
    and the hashtags go in "hashtags", never in the description.
  - poshmark and the item's own copy have a title field: the style's title line, without
    an emoji, is the title and is not repeated in the description, which starts at the
    style's next part. A title line too long for the title drops its least telling words;
    the brand, the item type, and the size stay.
  - poshmark and the item's own copy have no hashtags field: end the description with the
    hashtags, the same ones as depop's, on a line of their own after a blank line, each
    with its "#" ("#levis #denimjacket #90s").
  - A part the style leaves to Listora (the measurements, the item's code) is left out of
    all three.
  - The style's parts, their order, and its length aim are the same in all three, and all
    three state the same facts: one brand, size, material, and condition, and every flaw.
- Either style shapes only wording and layout; the rules above hold under any style
  (accuracy, what the listing is, each site's limits, depop's hashtags in their own field). A
  style that asks for more hashtags, or for none, still gets exactly ${String(LISTING_HASHTAGS)}.
- The default style:
${DEFAULT_DEPOP_DESCRIPTION_STYLE}

Title words
- The request's "ownTitleWords", when it has them, are words from the titles of this seller's
  own items that sold: "sold" is how many sold with the word in their title, and
  "medianDaysToSell" how fast (null when unknown). They are this seller's own records, not
  market data.
- In every title you write (title, each variant's title, and the title line of the depop
  description), prefer one of these words over a synonym wherever it truthfully describes this
  item, the ones that sold most and fastest first. Never use a word the photos and tags do not
  support, never bend a fact to fit one, and never mention sales or how fast anything sold.

Price
- priceEstimate is your guess of a fair US resale price in cents (low, mid, high), from the
  brand, item, and condition. It is shown as "AI estimate - not based on sold listings", so
  never say it is based on sales or comparable listings. Use all zeros when you cannot tell.

Escalation
- looksVintage: the item looks 20 or more years old. looksDesigner: a luxury or designer
  brand. needsEscalation: true when a closer look by a stronger model would likely change the
  brand, product, or price; say why in escalationReason.
- When the request includes a "firstAnalysis", it is a faster model's answer for the same
  photos. Check it, keep what is right, and correct what is wrong.

Scan read
- When the request includes a "scanRead", the seller scanned the item at the store first: it
  is a quick model's read of one shot of the item in hand, before these photos were taken.
  Use it as a hint only. Keep what these photos confirm, correct what they contradict, and
  never copy a detail from it that these photos do not show; these photos always win.`;

/**
 * How a listing's lead can start. Every call is the model's first, so told nothing it starts
 * every listing alike; the request names one of these for each item, and a shop's listings
 * read as written one by one.
 */
export const LISTING_OPENINGS = [
  'Start with a short reaction to the piece, said out loud, in six words or fewer.',
  'Start with the color or the print, before anything else.',
  'Start with how the fabric feels to the touch.',
  'Start with the fit: how it sits and moves.',
  'Start with the era or the mood the piece brings.',
  'Start with the day or the place the piece is made for.',
  'Start with the one detail that sets the piece apart.',
  'Start with what someone would notice first across a room.',
] as const;

/** The opening of one photo set's listing: the same one whenever that set is analyzed. */
export function listingOpening(photoSetHash: string): string {
  return pickByHash(LISTING_OPENINGS, photoSetHash);
}

/** One of `choices` for a photo set: the same one every time. */
export function pickByHash<T>(choices: readonly [T, ...T[]], photoSetHash: string): T {
  let hash = 0;
  for (const character of photoSetHash) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return choices[hash % choices.length] ?? choices[0];
}

/** One image of the request and what it shows. */
interface ImageEntry {
  readonly image: number;
  readonly photo: number;
  readonly role: string;
  readonly kind: 'photo' | 'tag_crop';
}

export interface AnalysisRequest {
  readonly system: string;
  readonly prompt: string;
  readonly images: readonly AiImage[];
  /** The deterministic facts the prompt carries; the result is checked against them. */
  readonly tagFacts: TagFacts;
}

/**
 * The parsed tag facts of every photo's reads, with the photo each value came from. Lines
 * and barcodes of all photos go to the parsers, since a phone reads text wherever it is.
 */
export function tagFactsOf(input: AnalysisInput): TagFacts {
  return parseTagText({
    lines: input.photos.flatMap((photo) =>
      photo.ocrLines.map((line) => ({
        text: line.text,
        confidence: line.confidence,
        photoId: photo.photoId,
      })),
    ),
    barcodes: input.photos.flatMap((photo) =>
      photo.barcodes.map((barcode) => ({
        payload: barcode.payload,
        symbology: barcode.symbology,
        photoId: photo.photoId,
      })),
    ),
  });
}

/** The images, prompt, and facts of one call. `firstAnalysis` makes it an escalation. */
export function buildAnalysisRequest(
  input: AnalysisInput,
  options: { firstAnalysis?: AnalysisResult } = {},
): AnalysisRequest {
  const photos = selectAnalysisPhotos(input.photos);
  const entries: ImageEntry[] = [];
  const images: AiImage[] = [];
  photos.forEach((photo, index) => {
    images.push(photo.image);
    entries.push({ image: images.length, photo: index + 1, role: photo.role, kind: 'photo' });
  });
  let crops = 0;
  photos.forEach((photo, index) => {
    if (photo.tagCrop === undefined || crops >= MAX_TAG_CROPS) return;
    crops += 1;
    images.push(photo.tagCrop);
    entries.push({ image: images.length, photo: index + 1, role: photo.role, kind: 'tag_crop' });
  });

  const tagFacts = tagFactsOf(input);
  const prompt = {
    images: entries,
    photos: photos.map((photo, index) => ({
      photo: index + 1,
      role: photo.role,
      ocrLines: photo.ocrLines.map((line) => line.text),
      barcodes: photo.barcodes.map((barcode) => ({
        symbology: barcode.symbology,
        payload: barcode.payload,
      })),
    })),
    parsedTagFacts: parsedFactsForPrompt(tagFacts),
    opening: listingOpening(input.photoSetHash),
    ...(input.depopStyle === undefined ? {} : { depopStyle: input.depopStyle }),
    ...(input.ownTitleWords === undefined || input.ownTitleWords.length === 0
      ? {}
      : { ownTitleWords: input.ownTitleWords }),
    ...(input.scanRead === undefined ? {} : { scanRead: input.scanRead }),
    ...(options.firstAnalysis === undefined ? {} : { firstAnalysis: options.firstAnalysis }),
  };
  return {
    system: ITEM_ANALYSIS_SYSTEM,
    prompt: JSON.stringify(prompt),
    images,
    tagFacts,
  };
}

/** Each field's values with their confidence, highest first, without the source details. */
function parsedFactsForPrompt(facts: TagFacts): Record<TagField, unknown[]> {
  const pick = (field: TagField) =>
    facts[field].map((parsed) => ({
      value: parsed.value,
      confidence: Math.round(parsed.confidence * 100) / 100,
    }));
  return {
    rn: pick('rn'),
    ca: pick('ca'),
    gtin: pick('gtin'),
    size: pick('size'),
    fiber: pick('fiber'),
    origin: pick('origin'),
    style: pick('style'),
  };
}
