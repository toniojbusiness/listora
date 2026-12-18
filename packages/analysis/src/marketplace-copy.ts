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
    // keeps all 1,500 for the copy and the seller's measurements (`POSHMARK_DRAFT_LENGTH`).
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
 * Characters the Depop copy and its hashtags may have for the automation scripts to post them:
 * Depop's 1,000 less the 71 the scripts keep free for the SKU line they add before the hashtags
 * (`SKU_LINE_RESERVE` in @listora/automation, docs/features/depop-automation.md, "Finding a
 * listing again"). The seller's measurement lines count toward it too.
 */
export const DEPOP_DRAFT_LENGTH = 929;

/** Hashtags a listing carries on every site that shows them: exactly three (`listing-rules.ts`). */
export const LISTING_HASHTAGS = 3;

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
 * Room the seller's measurements take in a description once the app writes them in, one line
 * each under the size in the details list (docs/features/measurements.md): five lines, the most a
 * category asks for, each as long as the longest the review's keypad can make.
 */
export const MEASUREMENT_LINES_RESERVE = 5 * '\n• Pit to pit: 999.99 cm'.length;

/**
 * Room the automation scripts keep for the code line they add to a description: a blank line,
 * `SKU: `, and 64 characters (`SKU_LINE_RESERVE` in @listora/automation, which imports this
 * package, so the number is repeated here and a unit test holds it to the line's own length).
 */
export const CODE_LINE_RESERVE = 71;

/**
 * Characters the Depop copy and its hashtags are held to when the AI writes them
 * (`listing-rules.ts`): what the scripts can post (`DEPOP_DRAFT_LENGTH`) less the room the
 * seller's measurements take. So a listing with its hashtags, every measurement, and the longest
 * code line fits Depop's 1,000 as it stands. Lengths are UTF-16 units, as the app and the scripts
 * count them and as a form's own counter does: never fewer than any other way of counting, so
 * an emoji counts as two.
 */
export const DEPOP_COPY_LENGTH = DEPOP_DRAFT_LENGTH - MEASUREMENT_LINES_RESERVE;

/**
 * Characters the Poshmark description is held to when the AI writes it, its line of hashtags
 * included: Poshmark's 1,500 less the room the seller's measurements take. Poshmark keeps the
 * item's code in its private SKU field, so no code line comes off.
 */
export const POSHMARK_DRAFT_LENGTH =
  MARKETPLACE_COPY_LIMITS.poshmark.description - MEASUREMENT_LINES_RESERVE;

/**
 * Characters the item's own description may have: Vinted's 2,000 less the code line the scripts
 * end a Vinted description with and the room the seller's measurements take, so a listing that
 * starts from it always fits Vinted's form. The analysis aims at it, and `fitVintedCopy` holds
 * every answer to it.
 */
export const VINTED_DRAFT_LENGTH =
  VINTED_COPY_LIMITS.description - CODE_LINE_RESERVE - MEASUREMENT_LINES_RESERVE;

/** Hashtags as the model writes them: lowercase letters and digits, without the `#`. */
export const HASHTAG = /^[a-z0-9]{1,30}$/;

// Depop's listing text rules are shared with the Depop adapter (`@listora/shared`).
export { depopDescription } from '@listora/shared';

/** Text that looks like an email address, which Depop refuses in descriptions. */
export const EMAIL_ADDRESS = DEPOP_EMAIL_ADDRESS;

/** The item's own title and description, which a Vinted listing starts from. */
export interface OwnCopy {
  readonly title: string;
  readonly description: string;
}

/**
 * The item's own copy held to Vinted's form (`VINTED_COPY_LIMITS`, `VINTED_DRAFT_LENGTH`). The
 * prompt asks the model for copy within these lengths; this is what makes sure of it, on every
 * answer, so a Vinted listing is never refused for copy the model wrote too long. Copy within
 * the lengths comes back exactly as written.
 */
export function fitVintedCopy(copy: OwnCopy): OwnCopy {
  return {
    title: fitTitle(copy.title, VINTED_COPY_LIMITS.title),
    description: fitDescription(copy.description, VINTED_DRAFT_LENGTH),
  };
}

/** A word that only joins others: a dash, a slash, a plus, an ampersand, a bar. */
const JOINING_WORD = /^[-–—/+&|,;:]+$/;

/** The start of one `word` that fits in `limit` characters: whole characters, emoji included. */
function startOfWord(word: string, limit: number): string {
  let kept = '';
  for (const { segment } of new Intl.Segmenter().segment(word)) {
    if (kept.length + segment.length > limit) break;
    kept += segment;
  }
  return kept;
}

/**
 * Whole words of `text` from its start, as many as fit in `limit` characters. A first word
 * longer than the limit stays whole when `keepFirstWord` says so; otherwise it is the one word
 * that is cut, there being no whole word to keep.
 */
export function leadingWords(text: string, limit: number, keepFirstWord = false): string {
  const [first = '', ...rest] = text.split(/\s+/).filter((word) => word !== '');
  if (first.length > limit) return keepFirstWord ? first : startOfWord(first, limit);
  let kept = first;
  for (const word of rest) {
    if (kept.length + 1 + word.length > limit) break;
    kept = `${kept} ${word}`;
  }
  return kept;
}

/** `words` without the joining words and commas a cut left at their end. */
export function withoutLooseEnd(words: readonly string[]): string[] {
  const kept = [...words];
  while (kept.length > 0 && JOINING_WORD.test(kept.at(-1) ?? '')) kept.pop();
  const last = kept.at(-1);
  if (last !== undefined) kept[kept.length - 1] = last.replace(/[,;:]+$/, '');
  return kept;
}

/**
 * `title` in at most `limit` characters, cut only between words. A title that ends with its
 * size ("… Utility Shirt Size S", as a seller's layout writes it) keeps that ending and the two
 * words before it, where the item type is, and the brand it starts with; the words in between
 * go, the last first. Any other title loses its last words.
 */
export function fitTitle(title: string, limit: number): string {
  if (title.length <= limit) return title;
  const words = title.split(/\s+/).filter((word) => word !== '');
  const size = words.findLastIndex((word) => /^size$/i.test(word));
  if (size > 0 && size >= words.length - 4) {
    const dash = JOINING_WORD.test(words[size - 1] ?? '') ? 1 : 0;
    const tailStart = Math.max(1, size - dash - 2);
    const tail = words.slice(tailStart);
    let head = words.slice(0, tailStart);
    while (head.length > 1 && [...head, ...tail].join(' ').length > limit) {
      head = withoutLooseEnd(head.slice(0, -1));
    }
    const fitted = [...head, ...tail].join(' ');
    if (head.length > 0 && fitted.length <= limit) return fitted;
  }
  return withoutLooseEnd(leadingWords(title, limit).split(' ')).join(' ');
}

/** A line of a list ("• Brand: Acme", "- Size: 32"), as the app's measurement lines follow. */
export const BULLETED_LINE = /^\s*[•●▪◦·\-–*]\s+/;
/** A line of hashtags and nothing else ("#levis #denimjacket #90s"). */
export const HASHTAG_LINE = /^\s*#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)*\s*$/u;
/** The code line, should a description carry one. */
export const CODE_LINE = /^\s*SKU: \S+\s*$/;
/** A sentence that tells the item's condition or names a flaw. */
export const CONDITION_SENTENCE =
  /\b(?:condition|flaws?|stain(?:s|ed|ing)?|holes?|tears?|torn|rip(?:s|ped)?|pill(?:s|ed|ing)|fad(?:ed|ing)|marks?|snag(?:s|ged)?|damaged?|defects?|missing|scuff(?:s|ed)?|crack(?:s|ed|ing)?|discolou?r\w*|fray(?:ed|ing)?|signs of wear|(?:light|minor|some|heavy|visible|normal|general) wear|wear (?:at|on|along|around|under|near|throughout))\b/i;

/** One line of a description: kept whole, or prose that may lose sentences. */
export interface ProseLine {
  readonly kind: 'prose';
  sentences: string[];
}
export type DescriptionLine =
  { readonly kind: 'blank' | 'list' | 'kept'; readonly text: string } | ProseLine;

/** A dot that ends no sentence: an abbreviation's or an initial's ("Dr. Martens", "J. Crew"). */
const ABBREVIATION = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|St|No|vs|approx|est|Jr|Sr|Co|Inc|U\.S|[A-Z])\.$/;

/** The sentences of a line of prose, never cut at an abbreviation. */
function sentencesOf(text: string): string[] {
  const sentences: string[] = [];
  for (const part of text.split(/(?<=[.!?…]["'”’)\]]?)\s+/)) {
    if (part.trim() === '') continue;
    const last = sentences.at(-1);
    if (last !== undefined && ABBREVIATION.test(last)) {
      sentences[sentences.length - 1] = `${last} ${part}`;
    } else sentences.push(part);
  }
  return sentences;
}

export function descriptionLines(description: string): DescriptionLine[] {
  return description.split(/\r?\n/).map((text): DescriptionLine => {
    if (text.trim() === '') return { kind: 'blank', text: '' };
    if (HASHTAG_LINE.test(text) || CODE_LINE.test(text)) return { kind: 'kept', text };
    if (BULLETED_LINE.test(text)) return { kind: 'list', text };
    return { kind: 'prose', sentences: sentencesOf(text) };
  });
}

/** The lines as text again: no emptied line, and no two blank lines in a row. */
export function joinedLines(lines: readonly DescriptionLine[]): string {
  const texts: string[] = [];
  for (const line of lines) {
    const text = line.kind === 'prose' ? line.sentences.join(' ') : line.text;
    if (line.kind === 'prose' && text === '') continue;
    if (text === '' && (texts.length === 0 || texts.at(-1) === '')) continue;
    texts.push(text);
  }
  while (texts.at(-1) === '') texts.pop();
  return texts.join('\n');
}

/**
 * `description` in at most `limit` characters, re-fitted rather than cut at its end, so what a
 * listing needs last is never what goes first:
 * - a line of hashtags (a seller's layout ends with its three) and a code line always stay;
 * - the bulleted lists stay: a seller's layout keeps the brand, size, material, and condition
 *   there, with every flaw, and the app adds the measurements under its size;
 * - the prose gives way, whole sentences from its end: first those that say nothing of the
 *   item's condition, then those that do. The first sentence stays;
 * - should that not be enough, the first sentence loses its last words, never part of a word;
 * - only a description whose lists alone are over the limit loses list lines, the last first,
 *   and then the rest of its prose.
 */
export function fitDescription(description: string, limit: number): string {
  if (description.length <= limit) return description;
  const lines = descriptionLines(description);
  const fits = () => joinedLines(lines).length <= limit;
  const prose = lines.filter((line): line is ProseLine => line.kind === 'prose');
  const first = prose[0];

  // Whole sentences, from the end: the ones about the condition last.
  for (const aboutCondition of [false, true]) {
    for (const line of [...prose].reverse()) {
      for (let index = line.sentences.length - 1; index >= 0 && !fits(); index -= 1) {
        if (line === first && index === 0) continue;
        if (CONDITION_SENTENCE.test(line.sentences[index] ?? '') !== aboutCondition) continue;
        line.sentences.splice(index, 1);
      }
    }
  }
  // The first sentence, by whole words, down to its first word.
  if (!fits() && first !== undefined) {
    const sentence = first.sentences[0] ?? '';
    const room = sentence.length - (joinedLines(lines).length - limit);
    first.sentences[0] = withoutLooseEnd(leadingWords(sentence, room, true).split(' ')).join(' ');
  }
  // Then the lists' last lines, then the last of the prose.
  for (let index = lines.length - 1; index >= 0 && !fits(); index -= 1) {
    if (lines[index]?.kind === 'list') lines.splice(index, 1);
  }
  if (!fits() && first !== undefined) first.sentences.length = 0;
  // Hashtags or a code line longer than the limit by themselves: whatever whole words fit.
  const fitted = joinedLines(lines);
  return fitted.length <= limit ? fitted : leadingWords(fitted, limit);
}
