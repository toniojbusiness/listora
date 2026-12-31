/**
 * The listing rules (docs/features/description-style.md, "Listing rules"): what a listing the
 * analysis writes for Depop or Poshmark must be, whatever layout it is written in. The system
 * prompt asks the model for them; this file is what makes sure of them.
 *
 * - `checkListing` is the output checker: each rule, passed or not, with what is wrong.
 * - `repairListing` is the repair step, run on every answer when it is decoded. It only does
 *   what code can do without inventing anything: it drops what Listora adds itself (a code line,
 *   a measurement line, hashtags typed into the copy), brings the hashtags to exactly three,
 *   writes in a detail or a flaw the answer names and the copy left out, in the answer's own
 *   words, and, when the copy is over its length, drops chat (the lead and the styling) and
 *   never a detail or a flaw. A listing that already follows the rules comes back as written.
 *
 * Nothing here fails an analysis. Whether the writing is alive is scored with plain word lists
 * (`writingProblems`); the repair leaves the wording alone, and a listing that fails is written
 * once more by the model (`listing-rewrite.ts`), which replaces only the chat
 * (`withRewrittenChat`) and never a detail, the condition, or a flaw.
 */
import type { ItemCondition } from '@listora/api-contract';
import { splitDepopDescription } from '@listora/shared';

import { COLOR_ALIASES } from './answer-repair.ts';
import {
  BULLETED_LINE,
  DEPOP_COPY_LENGTH,
  depopDescription,
  descriptionLines,
  HASHTAG,
  joinedLines,
  LISTING_HASHTAGS,
  POSHMARK_DRAFT_LENGTH,
  type DescriptionLine,
  type ProseLine,
} from './marketplace-copy.ts';

/** What the analysis found out about the item, as far as a listing has to say it. */
export interface ListingFacts {
  readonly brand: string | null;
  readonly productName: string | null;
  readonly subcategory: string | null;
  readonly sizeLabel: string | null;
  /** Main color first (`COLORS`). */
  readonly colors: readonly string[];
  readonly pattern: string | null;
  /** Main material first (`MATERIALS`). */
  readonly materials: readonly string[];
  readonly condition: ItemCondition | null;
  readonly conditionNotes: string | null;
  readonly flaws: readonly string[];
  /** Search terms a buyer would type. */
  readonly keywords: readonly string[];
}

/** A listing's copy and its hashtags (without the `#`), apart, as Depop's draft holds them. */
export interface Listing {
  readonly description: string;
  readonly hashtags: readonly string[];
}

/** What a site's form does to a listing. */
export interface ListingForm {
  /** Characters the copy and its line of hashtags may have together. */
  readonly limit: number;
  /** Whether the copy opens with the listing's title line, the site having no title field. */
  readonly titleLine: boolean;
}

/** Depop: no title field, so the title line opens the copy; the hashtags are a field. */
export const DEPOP_FORM: ListingForm = { limit: DEPOP_COPY_LENGTH, titleLine: true };
/** Poshmark: the title is a field, and the hashtags end the description. */
export const POSHMARK_FORM: ListingForm = { limit: POSHMARK_DRAFT_LENGTH, titleLine: false };

/** The listing as its site's description field gets it: the copy, then the hashtags' line. */
export function listingText(listing: Listing): string {
  return depopDescription(listing.description, listing.hashtags);
}

/** A Poshmark description as a listing: its last line of hashtags apart from its copy. */
export function poshmarkListing(description: string): Listing {
  return splitDepopDescription(description);
}

export const LISTING_RULES = [
  'complete',
  'nothing_guessed',
  'searchable',
  'alive',
  'hashtags',
  'length',
  'code_line',
] as const;
export type ListingRule = (typeof LISTING_RULES)[number];

/** One rule's verdict on a listing; `problems` says what is wrong, in words, when it failed. */
export interface RuleCheck {
  readonly rule: ListingRule;
  readonly pass: boolean;
  readonly problems: readonly string[];
}

// Words

const lower = (text: string) => text.toLowerCase();
/** Letters and digits only, lowercase: "Levi's" and "levis" compare. */
const squash = (text: string) => lower(text).replace(/[^a-z0-9]/g, '');
const wordsOf = (text: string) =>
  lower(text)
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');

/** A word without its ending, so "faded", "fading", and "fade" compare. Crude on purpose. */
function stem(word: string): string {
  let base = word;
  for (const ending of ['ing', 'ed', 'es', 's']) {
    if (base.endsWith(ending) && base.length - ending.length >= 3) {
      base = base.slice(0, -ending.length);
      break;
    }
  }
  return base.length > 3 && base.endsWith('e') ? base.slice(0, -1) : base;
}

/** Words that carry no meaning of their own in a flaw or a keyword. */
const GRAMMAR_WORDS = new Set([
  'the',
  'and',
  'with',
  'for',
  'from',
  'has',
  'have',
  'its',
  'this',
  'that',
  'there',
  'are',
  'near',
  'some',
  'very',
]);

/** The telling words of a phrase, as stems. */
function tellingStems(phrase: string): string[] {
  const words = wordsOf(phrase).filter((word) => !GRAMMAR_WORDS.has(word));
  const telling = words.filter((word) => word.length >= 3 || /\d/.test(word));
  return [...new Set((telling.length > 0 ? telling : words).map(stem))];
}

/** Telling words a long phrase has at least; one of them may be said another way. */
const LONG_PHRASE = 6;

/**
 * Whether one stretch of text (a line or a sentence) has every telling word of `phrase`, or,
 * with `nearly`, all but one of a long phrase's: a flaw the copy tells in its own sentence
 * ("oval mark" for "oval-shaped mark") is told.
 */
function says(text: string, phrase: string, nearly = false): boolean {
  const wanted = tellingStems(phrase);
  const stems = new Set(wordsOf(text).map(stem));
  const unsaid = wanted.filter((word) => !stems.has(word)).length;
  return unsaid === 0 || (nearly && wanted.length >= LONG_PHRASE && unsaid === 1);
}

// The parts of a description

/** A code line, however it is labeled: Listora's scripts add the item's code themselves. */
const CODE_LINE = /^\s*(?:SKU|Item code|Client code|Code)\s*[:#]?\s*[A-Za-z0-9][\w-]*\s*$/i;
/** A line that is only hashtags. */
const HASHTAGS_LINE = /^\s*#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)*\s*$/u;
/** A hashtag typed into the copy. */
const HASHTAG_IN_COPY = /(?:^|\s)#[\p{L}\p{N}_]+/u;
/** A measurement line as the app writes them ("• Pit to pit: 21\""): the seller's to give. */
const MEASUREMENT_LINE =
  /^\s*(?:[•●▪◦·\-–*]\s*)?(?:pit to pit|length|waist|inseam|rise|chest|bust|hips?|shoulders?|sleeves?)\s*:\s*(?:approx\.?\s*)?\d+(?:\.\d+)?\s*(?:"|”|in|inches|cm)\.?\s*$/i;
/** A measurement written into a sentence. */
const MEASUREMENT_IN_COPY =
  /\b(?:pit to pit|p2p|chest|bust|waist|hips?|inseam|rise|length|shoulders?|sleeves?)\b[^.\n]{0,24}?\b\d+(?:\.\d+)?\s*(?:"|”|in\b|inch(?:es)?\b|cm\b)|\b\d+(?:\.\d+)?\s*(?:"|”|inch(?:es)?\b|cm\b)[^.\n]{0,24}?\b(?:pit to pit|p2p|chest|bust|waist|hips?|inseam|rise|long|length|across)\b/i;

/** A sentence or line that says what condition the item is in. */
const CONDITION_STATEMENT =
  /\bcondition\b|\bpre-?(?:owned|loved)\b|\bgently (?:used|worn)\b|\bnew with(?:out)? tags\b|\bnwo?t\b|\bbrand new\b|\bnever (?:worn|used)\b|\bdeadstock\b/i;
/** Whether `text` says what condition the item is in. */
export const statesCondition = (text: string) => CONDITION_STATEMENT.test(text);
/** A sentence that tells the buyer the condition is not known, which states nothing. */
const UNKNOWN_CONDITION =
  /\bcondition\b[^.!?]*(?:unclear|unknown|unconfirmed|n[o']t (?:be )?(?:clear|confirmed|known|shown|certain)|cannot be (?:confirmed|told|seen))|(?:do(?:es)? not|don't|doesn't|cannot|can't) (?:show|confirm|tell)[^.!?]*\bcondition\b|\b(?:check|inspect|confirm|verify)\b[^.!?]*\bin hand\b/i;
/** A word that names a flaw. */
const FLAW_WORD =
  /\b(?:flaws?|stain(?:s|ed|ing)?|holes?|tears?|torn|rip(?:s|ped)?|pill(?:s|ed|ing)|fad(?:e|es|ed|ing)|marks?|snag(?:s|ged)?|damaged?|defects?|missing|scuff(?:s|ed|ing)?|crack(?:s|ed|ing)?|discolou?r\w*|fray(?:s|ed|ing)?|scratch(?:es|ed)?|yellow(?:ed|ing)|peel(?:s|ed|ing)|chip(?:s|ped)?|creas(?:e|es|ed|ing)|loose (?:threads?|buttons?|stitch\w*))\b/gi;
/** Wear, as a noun: "signs of wear", "light wear at the cuffs". */
const WEAR =
  /\bsigns of wear\b|\b(?:light|minor|some|heavy|visible|normal|general|gentle|slight) wear\b|\bwear (?:at|along|around|under|near|throughout) the\b/i;
/** A sentence that mentions the photos. */
const PHOTOS = /\b(?:photos?|pictures?|pics)\b/i;
/** A sentence that only sends the buyer to the photos ("Please review the photos."). */
const isPointer = (sentence: string) =>
  PHOTOS.test(sentence) && /^(?:please|see|review|check|refer)\b/i.test(sentence.trim());
/** A sentence that says no flaw was found, so its flaw words name none. */
const NO_FLAW = /\b(?:no|not any|without|free of|zero)\b/i;

/**
 * Whether a sentence states a fact the listing must keep: the condition, a flaw, wear, or the
 * pointer to the photos. Every other sentence is chat: the lead and the styling.
 */
function isFact(sentence: string): boolean {
  return (
    CONDITION_STATEMENT.test(sentence) ||
    sentence.search(FLAW_WORD) !== -1 ||
    WEAR.test(sentence) ||
    isPointer(sentence)
  );
}

type Line = DescriptionLine;

const isList = (line: Line | undefined): line is Exclude<Line, ProseLine> => line?.kind === 'list';
const textOf = (line: Line) => (line.kind === 'prose' ? line.sentences.join(' ') : line.text);

/**
 * The description's lines, without the lines Listora adds itself, and with the title line
 * (when the site has no title field) held as a line that never changes. A copy that opens
 * without a title line gets `title` as one, when the caller has it.
 */
function listingLines(description: string, form: ListingForm, title?: string): Line[] {
  const lines = descriptionLines(description).filter((line) => {
    const text = textOf(line);
    return !(CODE_LINE.test(text) || HASHTAGS_LINE.test(text) || MEASUREMENT_LINE.test(text));
  });
  if (!form.titleLine) return lines;
  const first = lines.findIndex((line) => line.kind !== 'blank');
  const opening = lines[first];
  const alone = lines[first + 1]?.kind === 'blank';
  if (opening?.kind === 'prose' && alone && !/[.!?…]$/.test(textOf(opening).trim())) {
    lines[first] = { kind: 'kept', text: textOf(opening) };
  } else if (
    title !== undefined &&
    squash(title) !== '' &&
    !squash(opening === undefined ? '' : textOf(opening)).startsWith(squash(title))
  ) {
    lines.unshift({ kind: 'kept', text: title.trim() }, { kind: 'blank', text: '' });
  }
  return lines;
}

/** Every stretch of the description that says one thing: a list line, the title, a sentence. */
function stretches(lines: readonly Line[]): string[] {
  return lines.flatMap((line) => {
    if (line.kind === 'blank') return [];
    return line.kind === 'prose' ? line.sentences : [line.text];
  });
}

/** The chat: sentences that state no fact, in order, each with the line it is in. */
function chat(lines: readonly Line[]): { line: ProseLine; sentence: string }[] {
  return lines.flatMap((line) =>
    line.kind === 'prose'
      ? line.sentences
          .filter((sentence) => !isFact(sentence))
          .map((sentence) => ({ line, sentence }))
      : [],
  );
}

/**
 * A Depop copy without the title line it opens with, for a site whose title is a field of its
 * own. Only a line that says the title goes: one that names the size, or half of the telling
 * words of one of `titles`. A lead that happens to end without a full stop stays.
 */
export function withoutTitleLine(description: string, titles: readonly string[]): string {
  const lines = listingLines(description, DEPOP_FORM);
  const first = lines.findIndex((line) => line.kind !== 'blank');
  const line = lines[first];
  if (line?.kind !== 'kept') return description;
  const said = new Set(wordsOf(line.text).map(stem));
  const saysTitle = titles.some((title) => {
    const telling = tellingStems(title);
    return (
      telling.length > 0 && telling.filter((word) => said.has(word)).length * 2 >= telling.length
    );
  });
  if (!saysTitle && !/\bsize\b/i.test(line.text)) return description;
  lines.splice(first, 1);
  return joinedLines(lines);
}

// The details

/** Letter sizes as a listing spells them out. */
const SIZE_WORDS: Readonly<Record<string, readonly string[]>> = {
  XXS: ['xxs', '2xs', 'xx-small', 'extra extra small'],
  XS: ['xs', 'x-small', 'extra small'],
  S: ['s', 'small'],
  M: ['m', 'medium'],
  L: ['l', 'large'],
  XL: ['xl', 'x-large', 'extra large'],
  XXL: ['xxl', '2xl', 'xx-large', 'extra extra large'],
  XXXL: ['xxxl', '3xl', 'xxx-large'],
  OS: ['os', 'one size', 'o/s'],
};

/** A material as a tag may print it: spandex is elastane and Lycra too. */
const MATERIAL_WORDS: Readonly<Record<string, readonly string[]>> = {
  spandex: ['spandex', 'elastane', 'lycra'],
  nylon: ['nylon', 'polyamide'],
  lyocell: ['lyocell', 'tencel'],
  viscose: ['viscose', 'rayon'],
  rayon: ['rayon', 'viscose'],
  merino_wool: ['merino'],
  metallic: ['metallic', 'lurex'],
  faux_leather: ['faux leather', 'vegan leather', 'pleather'],
  faux_fur: ['faux fur'],
  sterling_silver: ['sterling', '925'],
};

/** What a listing says for each condition, in plain words. */
const CONDITION_WORDS: Readonly<Record<ItemCondition, string>> = {
  new_with_tags: 'New with tags',
  new_without_tags: 'New without tags',
  new_with_defects: 'New with defects',
  pre_owned_excellent: 'Excellent preowned condition',
  pre_owned_good: 'Good preowned condition',
  pre_owned_fair: 'Fair preowned condition',
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
const words = (id: string) => id.replace(/_/g, ' ');
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const labeled = (label: string) => new RegExp(`^\\s*(?:[•●▪◦·\\-–*]\\s*)?(?:${label})\\s*:`, 'i');

interface Detail {
  readonly name: string;
  /** A line that carries the detail under its own label. */
  readonly line: RegExp;
  /** The line the repair writes, without its bullet; null when the answer has no such detail. */
  readonly written: string | null;
  /** Whether the description says it, labeled or not. */
  readonly said: (text: string) => boolean;
}

/** The details a listing states when the answer has them, in the order the list gives them. */
function detailsOf(facts: ListingFacts): Detail[] {
  const { brand, sizeLabel, materials, colors } = facts;
  const size = sizeLabel?.trim() ?? '';
  const sizes = [size, ...(SIZE_WORDS[size.toUpperCase()] ?? [])].filter((form) => form !== '');
  const color = colors.find((name) => name !== 'multicolor');
  const colorWords =
    color === undefined
      ? []
      : [
          color,
          ...Object.entries(COLOR_ALIASES)
            .filter(([, id]) => id === color)
            .map(([alias]) => words(alias)),
        ];
  return [
    {
      name: 'brand',
      line: labeled('Brand'),
      written: brand === null ? null : `Brand: ${brand}`,
      said: (text) => brand !== null && squash(text).includes(squash(brand)),
    },
    {
      name: 'size',
      line: labeled('Size'),
      written: size === '' ? null : `Size: ${size}`,
      said: (text) =>
        new RegExp(
          `\\bsize\\b[\\s:–—-]*(?:us\\s*)?(?:${sizes.map(escaped).join('|')})(?![a-z0-9])`,
          'i',
        ).test(text),
    },
    {
      name: 'material',
      line: labeled('Materials?|Fabric'),
      written:
        materials.length === 0
          ? null
          : `Material: ${capitalized(materials.map(words).join(' / '))}`,
      said: (text) =>
        materials.every((material) =>
          (MATERIAL_WORDS[material] ?? [words(material)]).some((word) =>
            lower(text).includes(word),
          ),
        ),
    },
    {
      name: 'color',
      line: labeled('Colou?rs?'),
      written: color === undefined ? null : `Color: ${capitalized(words(color))}`,
      said: (text) =>
        colorWords.some((word) => new RegExp(`\\b${escaped(word)}\\b`, 'i').test(text)),
    },
  ];
}

/** The details the answer has and the description leaves out. */
function missingDetails(lines: readonly Line[], facts: ListingFacts): Detail[] {
  const text = stretches(lines).join('\n');
  return detailsOf(facts).filter(
    (detail) =>
      detail.written !== null &&
      !lines.some((line) => line.kind !== 'blank' && detail.line.test(textOf(line))) &&
      !detail.said(text),
  );
}

/** A flaw as the answer names it, without the model's notes to itself in brackets. */
const flawItself = (flaw: string) => flaw.replace(/\s*\([^)]*\)/g, '').trim();

/** The flaws the answer names that no stretch of the description states. */
function missingFlaws(lines: readonly Line[], facts: ListingFacts): string[] {
  const said = stretches(lines);
  return facts.flaws.filter(
    (flaw) => !said.some((stretch) => says(stretch, flawItself(flaw), true)),
  );
}

/** The item's keywords that the description works in. */
function keywordsSaid(lines: readonly Line[], facts: ListingFacts): string[] {
  const text = stretches(lines).join(' ');
  return facts.keywords.filter((keyword) => says(text, keyword));
}

/** Keywords a listing has to work in: two, or all of them when the item has fewer. */
const KEYWORDS_WORKED_IN = 2;

// The repair

const bulletOf = (lines: readonly Line[]) =>
  BULLETED_LINE.exec(lines.find(isList)?.text ?? '')?.[0] ?? '• ';

/** `text` as a list line: after `after` when it is a list line, else as the list's last line. */
function addListLine(lines: Line[], text: string, after = -1): void {
  const line: Line = { kind: 'list', text: `${bulletOf(lines)}${text}` };
  if (isList(lines[after])) {
    lines.splice(after + 1, 0, line);
    return;
  }
  const last = lines.findLastIndex(isList);
  if (last !== -1) {
    lines.splice(last + 1, 0, line);
    return;
  }
  // No list yet: one of its own, under the chat and above what the copy says of the condition.
  const blank: Line = { kind: 'blank', text: '' };
  const at = lines.findIndex(
    (prose) => prose.kind === 'prose' && prose.sentences.some((sentence) => isFact(sentence)),
  );
  const prose = lines[at];
  if (prose?.kind !== 'prose') {
    lines.push(blank, line);
    return;
  }
  const firstFact = prose.sentences.findIndex((sentence) => isFact(sentence));
  if (firstFact === 0) lines.splice(at, 0, blank, line, blank);
  else {
    const condition: Line = { kind: 'prose', sentences: prose.sentences.splice(firstFact) };
    lines.splice(at + 1, 0, blank, line, blank, condition);
  }
}

/** Writes in the details the description left out, each where the list's order has it. */
function addDetails(lines: Line[], facts: ListingFacts): void {
  const order = detailsOf(facts);
  for (const detail of missingDetails(lines, facts)) {
    if (detail.written === null) continue;
    const earlier = order.slice(0, order.indexOf(detail)).reverse();
    const after = earlier
      .map((other) => lines.findIndex((line) => isList(line) && other.line.test(line.text)))
      .find((index) => index !== -1);
    if (after !== undefined) addListLine(lines, detail.written, after);
    else {
      // The first of the list: above its first line.
      const first = lines.findIndex(isList);
      if (first === -1) addListLine(lines, detail.written);
      else lines.splice(first, 0, { kind: 'list', text: `${bulletOf(lines)}${detail.written}` });
    }
  }
}

/**
 * `sentence` where the copy speaks of the condition: in that paragraph, before its pointer to
 * the photos. A copy that says nothing of it gets a paragraph under its list, or at its end.
 */
function addSentence(lines: Line[], sentence: string): void {
  const stated = lines.findLastIndex(
    (line) => line.kind === 'prose' && line.sentences.some((said) => isFact(said)),
  );
  const line = lines[stated];
  if (line?.kind === 'prose') {
    // After what the line says of the condition, before its pointer to the photos.
    const pointer = line.sentences.findLastIndex(isPointer);
    line.sentences.splice(pointer === -1 ? line.sentences.length : pointer, 0, sentence);
    return;
  }
  const last = lines.findLastIndex(isList);
  const at = last === -1 ? lines.length : last + 1;
  lines.splice(at, 0, { kind: 'blank', text: '' }, { kind: 'prose', sentences: [sentence] });
}

/** A flaw as the answer names it, for a sentence that lists several. */
const plainFlaw = (flaw: string) => {
  const text = flawItself(flaw).replace(/[.;]+$/, '');
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
};

/**
 * Drops a sentence that only tells the buyer the condition is not known ("Condition could not
 * be confirmed from the photos"): it states nothing, and the seller is the one who knows. A
 * sentence that also names a flaw stays.
 */
function dropUnknownCondition(lines: Line[]): void {
  for (const line of lines) {
    if (line.kind !== 'prose') continue;
    line.sentences = line.sentences.filter(
      (sentence) => !UNKNOWN_CONDITION.test(sentence) || sentence.search(FLAW_WORD) !== -1,
    );
  }
}

/** States the condition when nothing does, and every flaw the description left out. */
function addCondition(lines: Line[], facts: ListingFacts): void {
  const stated = stretches(lines).some((stretch) => CONDITION_STATEMENT.test(stretch));
  if (!stated && facts.condition !== null) {
    addSentence(lines, `${CONDITION_WORDS[facts.condition]}.`);
  }
  const flaws = missingFlaws(lines, facts);
  if (flaws.length === 0) return;
  const named = `Flaws: ${flaws.map(plainFlaw).join('; ')}`;
  const condition = lines.findLastIndex(
    (line) => isList(line) && CONDITION_STATEMENT.test(line.text),
  );
  if (condition === -1) addSentence(lines, `${named}.`);
  else addListLine(lines, named, condition);
}

/** The label of the line `addKeywords` writes. */
const KEYWORDS_LINE = 'Style: ';

/** Works the item's keywords in as one line of the list when the copy has too few of them. */
function addKeywords(lines: Line[], facts: ListingFacts): void {
  const said = keywordsSaid(lines, facts);
  if (said.length >= Math.min(KEYWORDS_WORKED_IN, facts.keywords.length)) return;
  const unsaid = facts.keywords.filter((keyword) => !said.includes(keyword));
  addListLine(lines, `${KEYWORDS_LINE}${unsaid.slice(0, 3).join(' / ')}`);
}

/**
 * `description` without the line of keywords the repair adds to a copy that has too few, for
 * copy whose sentences are written again: the repair puts it back when they still have too few.
 */
export function withoutKeywordsLine(description: string, facts: ListingFacts): string {
  const added = (line: Line) => {
    const text = isList(line) ? line.text.replace(BULLETED_LINE, '') : '';
    return (
      text.startsWith(KEYWORDS_LINE) &&
      text
        .slice(KEYWORDS_LINE.length)
        .split(' / ')
        .every((keyword) => facts.keywords.includes(keyword))
    );
  };
  return joinedLines(descriptionLines(description).filter((line) => !added(line)));
}

/**
 * Drops chat until the copy and its hashtags fit `limit`, whole sentences at a time. First the
 * sentences a paragraph can lose and still say something, the last first, so the styling
 * shrinks before the lead and each keeps its opening sentence; then those too, the lead's
 * opening last. Details, the condition, and flaws are never chat, so a listing whose facts
 * alone are over the limit stays over it, for the seller to shorten on the review.
 */
function shortenChat(lines: Line[], hashtags: readonly string[], limit: number): void {
  const fits = () => depopDescription(joinedLines(lines), hashtags).length <= limit;
  const sentences = chat(lines);
  const opens = (entry: (typeof sentences)[number]) =>
    sentences.find((other) => other.line === entry.line) === entry;
  const order = [
    ...sentences.filter((entry) => !opens(entry)).reverse(),
    ...sentences.filter(opens).reverse(),
  ];
  for (const { line, sentence } of order) {
    if (fits()) return;
    line.sentences.splice(line.sentences.lastIndexOf(sentence), 1);
  }
}

/** Hashtags that say nothing about one item. */
export const GENERIC_HASHTAGS: ReadonlySet<string> = new Set([
  'fashion',
  'style',
  'stylish',
  'clothing',
  'clothes',
  'apparel',
  'outfit',
  'outfits',
  'ootd',
  'thrift',
  'thrifted',
  'thrifting',
  'secondhand',
  'preloved',
  'preowned',
  'used',
  'resale',
  'reseller',
  'depop',
  'poshmark',
  'sale',
  'forsale',
  'shop',
  'shopping',
  'cute',
  'trendy',
  'trending',
  'aesthetic',
  'women',
  'womens',
  'womenswear',
  'womensfashion',
  'men',
  'mens',
  'menswear',
  'mensfashion',
  'kids',
  'unisex',
  'tops',
  'bottoms',
  'sets',
  'other',
  'musthave',
  'wardrobe',
  'closet',
  'new',
  'love',
  // An item type by itself: "#denimjacket" tells a buyer more than "#jacket".
  'shirt',
  'shirts',
  'tshirt',
  'tee',
  'top',
  'blouse',
  'sweater',
  'hoodie',
  'sweatshirt',
  'pullover',
  'cardigan',
  'jacket',
  'coat',
  'vest',
  'blazer',
  'dress',
  'jeans',
  'pants',
  'shorts',
  'skirt',
  'leggings',
  'shoes',
  'boots',
  'sneakers',
  'sandals',
  'heels',
  'bag',
  'purse',
  'hat',
  'belt',
  'scarf',
  'jewelry',
]);

/** Subcategories that name two item types at once. */
const TWO_TYPES: ReadonlySet<string> = new Set(['hoodies_sweatshirts', 'jumpsuits_rompers']);

/** A word or phrase as a hashtag: lowercase letters and digits, or nothing when it is none. */
function asHashtag(text: string): string {
  const tag = squash(text);
  return HASHTAG.test(tag) ? tag : '';
}

/** Hashtags the answer's own details give, the most telling first: brand, keywords, type. */
function hashtagsFrom(facts: ListingFacts): string[] {
  // "hoodies_sweatshirts" names two types; the first is the tag.
  const subcategory = facts.subcategory ?? '';
  const type = TWO_TYPES.has(subcategory) ? (subcategory.split('_')[0] ?? '') : subcategory;
  const pattern = facts.pattern === 'solid' || facts.pattern === 'other' ? null : facts.pattern;
  return [
    facts.brand,
    ...facts.keywords,
    facts.productName,
    type,
    pattern,
    facts.materials[0],
    facts.colors.find((color) => color !== 'multicolor'),
  ].map((text) => asHashtag(text ?? ''));
}

/**
 * Exactly three hashtags, each about this item: the answer's own, without the generic ones
 * and each once; then, when that leaves fewer than three, ones from the answer's details. A
 * generic one comes back only when the item gives nothing else to tag it with.
 */
export function repairListingHashtags(hashtags: readonly string[], facts: ListingFacts): string[] {
  const own = hashtags.map(asHashtag).filter((tag) => tag !== '');
  const specific = (tags: readonly string[]) => tags.filter((tag) => !GENERIC_HASHTAGS.has(tag));
  const ranked = [
    ...specific(own),
    ...specific(hashtagsFrom(facts)),
    ...own,
    ...hashtagsFrom(facts),
  ].filter((tag) => tag !== '');
  return [...new Set(ranked)].slice(0, LISTING_HASHTAGS);
}

/**
 * The listing held to the rules, as far as code can without inventing anything (see the top
 * of this file). A listing that follows them already comes back exactly as written. `title` is
 * the listing's title line where the layout opens the copy with one (Listora's default on
 * Depop): a copy that left it out gets it back.
 */
export function repairListing(
  listing: Listing,
  facts: ListingFacts,
  form: ListingForm,
  title?: string,
): Listing {
  const hashtags = repairListingHashtags(listing.hashtags, facts);
  const written = joinedLines(descriptionLines(listing.description));
  const lines = listingLines(listing.description, form, title);
  dropUnknownCondition(lines);
  addDetails(lines, facts);
  addCondition(lines, facts);
  addKeywords(lines, facts);
  shortenChat(lines, hashtags, form.limit);
  const description = joinedLines(lines);
  // Untouched copy keeps its own spacing; a copy that was only Listora's lines stays as it was
  // rather than become empty.
  const unchanged = description === written || description === '';
  return { description: unchanged ? listing.description.trim() : description, hashtags };
}

// The checker

/** How a lead that reads like a template opens, or like the request's `opening` said back. */
const STOCK_OPENER =
  /^(?:this (?:is|piece|item|listing|beautiful|stunning|gorgeous|lovely|stylish|classic|versatile|timeless)\b|introducing\b|elevate\b|add a touch\b|step (?:out|into)\b|make a statement\b|upgrade your\b|turn heads\b|look no further\b|whether you\b|get ready\b|discover\b|say hello to\b|meet your new\b|here(?:'s| is) a\b|up for (?:sale|grabs)\b|for sale\b|selling\b|such a cute\b|super cute\b|start(?:ing)? with\b)/i;
/** Phrases that fill a sentence and say nothing of the item. */
const FILLER =
  /\b(?:boasts?|exudes?|showcas(?:es|ing)|perfect addition to (?:any|your)|must[- ]have|wardrobe (?:staple|essential)|timeless (?:piece|classic|style)|effortlessly (?:chic|stylish|cool)|sure to turn heads|turn heads|elevate your|to the next level|for any occasion|versatile (?:piece|addition)|don'?t miss out|a true gem|comfort and style|stylish and comfortable|whether you(?:'re| are))\b/i;
/** A sentence that says how to wear the item or what with. "A pair of jeans" says neither. */
const STYLING =
  /\b(?:pair(?:s|ed)?(?! of\b)|wear (?:it|this|them|yours|with)|worn with|styl(?:e|ed|ing) (?:it|this|them|with)|layer(?:s|ed|ing)?|throw(?:n)? (?:it |this |them )?(?:on|over)|tuck(?:ed)?|dress (?:it|them) (?:up|down)|goes (?:\w+ )?with|looks? (?:\w+ ){0,3}with|(?:over|under|with) (?:(?:a|an|your|some) )?(?:[\w-]+ ){0,3}(?:tees?|tanks?|cami|jeans|denim|skirts?|dress|boots?|sneakers|loafers|heels|sandals|flats|cardigan|blazer|jacket|leggings|shorts|trousers|pants|slip|turtleneck|bodysuit|hoodie|sweater|bikini|swimsuit|tights))\b/i;

/** What keeps a listing from reading alive. */
export interface WritingProblem {
  readonly kind: 'no_lead' | 'no_styling' | 'stock_opener' | 'filler';
  /** What is wrong, in words. */
  readonly text: string;
}

/** The first words of `chat` that open like a template, or none. */
const stockOpener = (sentence: string, layout: string) => {
  const opener = STOCK_OPENER.exec(sentence)?.[0];
  return opener === undefined || layout.includes(lower(opener)) ? undefined : opener;
};

/** The first filler phrase in `text`, or none. */
const fillerIn = (text: string, layout: string) =>
  [...text.matchAll(new RegExp(FILLER.source, 'gi'))]
    .map(([phrase]) => phrase)
    .find((phrase) => !layout.includes(lower(phrase)));

/**
 * Why a listing does not read alive; none when it does. `ownLayout` is the seller's own layout,
 * when the listing is written in one: a layout of theirs may ask for no lead or no styling, and
 * may have a set phrase of its own, so only a stock opener or a filler phrase that the layout
 * does not itself use counts.
 */
export function writingProblems(
  description: string,
  form: ListingForm,
  ownLayout?: string,
): WritingProblem[] {
  const talk = chat(listingLines(description, form)).map(({ sentence }) => sentence);
  const layout = lower(ownLayout ?? '');
  const problems: WritingProblem[] = [];
  if (ownLayout === undefined) {
    if (talk.length === 0) {
      problems.push({ kind: 'no_lead', text: 'it has no lead: only details' });
    } else if (!talk.some((sentence) => STYLING.test(sentence))) {
      problems.push({ kind: 'no_styling', text: 'it has no styling suggestion' });
    }
  }
  const opener = stockOpener(talk[0] ?? '', layout);
  if (opener !== undefined) {
    problems.push({ kind: 'stock_opener', text: `it opens with a stock line: "${opener}"` });
  }
  const filler = fillerIn(talk.join(' '), layout);
  if (filler !== undefined) {
    problems.push({ kind: 'filler', text: `it uses filler: "${filler}"` });
  }
  return problems;
}

/** A line's chat: its sentences that state no fact, as one text. */
const chatOf = (line: ProseLine) =>
  line.sentences.filter((sentence) => !isFact(sentence)).join(' ');

/** The lines a rewrite is about (`rewritableChat`), of `lines`. */
function rewritableLines(lines: readonly Line[], ownLayout?: string): ProseLine[] {
  const talking = lines.filter(
    (line): line is ProseLine => line.kind === 'prose' && chatOf(line) !== '',
  );
  if (ownLayout === undefined) return talking;
  const layout = lower(ownLayout);
  return talking.filter(
    (line, index) =>
      (index === 0 && stockOpener(chatOf(line), layout) !== undefined) ||
      fillerIn(chatOf(line), layout) !== undefined,
  );
}

/**
 * The paragraphs of a listing that a rewrite replaces, as they stand, without any sentence that
 * states a fact. In Listora's default layout they are all of its chat: the lead and the styling.
 * In a seller's own layout they are only the paragraphs with a problem, so whatever else the
 * layout has the listing say stays word for word.
 */
export function rewritableChat(
  description: string,
  form: ListingForm,
  ownLayout?: string,
): string[] {
  return rewritableLines(listingLines(description, form), ownLayout).map(chatOf);
}

/**
 * `description` with `paragraphs` in place of its `rewritableChat`. Every sentence that states a
 * fact, every list line, and the title line stay as they are. In a seller's own layout each
 * paragraph takes the place of its own; in Listora's default they stand together where the lead
 * was, or under the title line when the copy had none. No paragraphs takes the chat out.
 */
export function withRewrittenChat(
  description: string,
  form: ListingForm,
  paragraphs: readonly string[],
  ownLayout?: string,
): string {
  const lines = listingLines(description, form);
  const replaced = rewritableLines(lines, ownLayout);
  const [first] = replaced;
  let at = first === undefined ? -1 : lines.indexOf(first);
  if (at === -1) at = lines.findIndex((line) => line.kind === 'kept') + 1;
  replaced.forEach((line, index) => {
    const own = ownLayout === undefined ? undefined : paragraphs[index];
    line.sentences = [
      ...(own === undefined ? [] : [own]),
      ...line.sentences.filter((sentence) => isFact(sentence)),
    ];
  });
  if (ownLayout === undefined) {
    const blank: Line = { kind: 'blank', text: '' };
    lines.splice(
      at,
      0,
      ...paragraphs.flatMap((text): Line[] => [blank, { kind: 'prose', sentences: [text] }]),
      blank,
    );
  }
  return joinedLines(lines);
}

/** The first words of a listing's lead, for telling two listings that open alike. */
export function leadOpening(description: string, form: ListingForm, count = 2): string {
  const [first] = chat(listingLines(description, form));
  return wordsOf(first?.sentence ?? '')
    .slice(0, count)
    .join(' ');
}

/**
 * The openings that several of `descriptions` share: a set of listings written one after the
 * other should have none.
 */
export function repeatedOpenings(descriptions: readonly string[], form: ListingForm): string[] {
  const seen = new Map<string, number>();
  for (const description of descriptions) {
    const opening = leadOpening(description, form);
    if (opening !== '') seen.set(opening, (seen.get(opening) ?? 0) + 1);
  }
  return [...seen].filter(([, count]) => count > 1).map(([opening]) => opening);
}

/** Flaw words a description uses for a flaw the answer does not name. */
function guessedFlaws(lines: readonly Line[], facts: ListingFacts): string[] {
  const known = new Set(wordsOf([...facts.flaws, facts.conditionNotes ?? ''].join(' ')).map(stem));
  const guessed = stretches(lines)
    .filter((stretch) => !NO_FLAW.test(stretch))
    .flatMap((stretch) => stretch.match(FLAW_WORD) ?? [])
    .map(lower)
    .filter((word) => !/^(?:flaws?|defects?|damaged?)$/.test(word))
    .filter((word) => !wordsOf(word).every((part) => known.has(stem(part))));
  return [...new Set(guessed)];
}

/**
 * Each listing rule's verdict on `listing`. `complete`, `hashtags`, `length`, and `code_line`
 * always pass once `repairListing` has run, unless the item's facts alone are over the length;
 * the others score what only the model can write.
 */
export function checkListing(
  listing: Listing,
  facts: ListingFacts,
  form: ListingForm,
): RuleCheck[] {
  const { description, hashtags } = listing;
  const lines = listingLines(description, form);
  const said = stretches(lines);
  const problems: Record<ListingRule, string[]> = {
    complete: [],
    nothing_guessed: [],
    searchable: [],
    alive: [],
    hashtags: [],
    length: [],
    code_line: [],
  };

  for (const detail of missingDetails(lines, facts)) {
    problems.complete.push(`the ${detail.name} is missing`);
  }
  if (
    (facts.condition !== null || facts.flaws.length > 0) &&
    !said.some((stretch) => CONDITION_STATEMENT.test(stretch) || /^Flaws:/i.test(stretch))
  ) {
    problems.complete.push('the condition is missing');
  }
  for (const flaw of missingFlaws(lines, facts)) {
    problems.complete.push(`a flaw is missing: ${flaw}`);
  }
  if (said.some((stretch) => UNKNOWN_CONDITION.test(stretch))) {
    problems.complete.push('it tells the buyer the condition is not known');
  }

  const everyLine = description.split(/\r?\n/);
  if (
    everyLine.some((line) => MEASUREMENT_LINE.test(line)) ||
    MEASUREMENT_IN_COPY.test(description)
  ) {
    problems.nothing_guessed.push('it gives a measurement, which only the seller knows');
  }
  for (const word of guessedFlaws(lines, facts)) {
    problems.nothing_guessed.push(`it names a flaw the analysis did not find: ${word}`);
  }

  const worked = keywordsSaid(lines, facts).length;
  const wanted = Math.min(KEYWORDS_WORKED_IN, facts.keywords.length);
  if (worked < wanted) {
    problems.searchable.push(
      `${String(worked)} of the item's keywords are in the text; ${String(wanted)} are asked for`,
    );
  }

  problems.alive.push(...writingProblems(description, form).map(({ text }) => text));

  if (hashtags.length !== LISTING_HASHTAGS) {
    problems.hashtags.push(
      `it has ${String(hashtags.length)} hashtags; a listing has exactly ${String(LISTING_HASHTAGS)}`,
    );
  }
  if (new Set(hashtags).size !== hashtags.length) problems.hashtags.push('a hashtag is repeated');
  for (const tag of hashtags) {
    if (!HASHTAG.test(tag)) problems.hashtags.push(`"${tag}" is not a hashtag`);
    else if (GENERIC_HASHTAGS.has(tag)) problems.hashtags.push(`#${tag} is generic`);
  }
  if (HASHTAG_IN_COPY.test(description)) {
    problems.hashtags.push('a hashtag is typed into the copy; they end the listing');
  }

  const length = listingText(listing).length;
  if (length > form.limit) {
    problems.length.push(
      `${String(length)} characters with the hashtags; the limit is ${String(form.limit)}`,
    );
  }

  if (everyLine.some((line) => CODE_LINE.test(line))) {
    problems.code_line.push("it writes a code line, which is Listora's to add");
  }

  return LISTING_RULES.map((rule) => ({
    rule,
    pass: problems[rule].length === 0,
    problems: problems[rule],
  }));
}
