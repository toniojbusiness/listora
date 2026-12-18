/**
 * Whether a shop listing's text is the text Listora holds for a listing
 * (docs/features/imports.md, "A listing Listora holds without its id"). A listing the seller
 * posts by hand from Listora's own words has those words on the shop, so the words tie the
 * shop's listing to the one Listora holds when no code does. Pure.
 */
import { listingClientCode } from './client-code.ts';
import { NEARLY_SAME_TITLE, SAME_TITLE, titleSimilarity, titleWords } from './match.ts';

/**
 * Whether a shop listing's text is the text Listora holds for a listing: the same words once
 * the lines that are only a code (`TW016`, `SKU: TW016`) and the spacing are left out. Never
 * true for two empty texts.
 */
export function sameWords(held: string | null, shown: string | null | undefined): boolean {
  const words = (text: string | null | undefined): string =>
    (text ?? '')
      .split(/\r\n|[\r\n]/)
      .filter((line) => listingClientCode({ title: null, description: line, sku: null }) === null)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  const text = words(held);
  return text !== '' && text === words(shown);
}

/** The fewest telling words two texts need each before they can be nearly the same. */
const MIN_WORDS_FOR_NEAR = 6;

/**
 * Whether a shop listing's text is nearly the text Listora holds for a listing: both have
 * enough telling words, and nearly all of the shorter one's are in the other (the match's own
 * bar for a title, `NEARLY_SAME_TITLE`). Enough to ask the seller, never to settle.
 */
export function nearlySameWords(held: string | null, shown: string | null | undefined): boolean {
  const a = titleWords(held);
  const b = titleWords(shown ?? null);
  if (a.size < MIN_WORDS_FOR_NEAR || b.size < MIN_WORDS_FOR_NEAR) return false;
  return titleSimilarity(a, b) >= NEARLY_SAME_TITLE;
}

/** The fewest telling words two texts need each before half of them shared says anything. */
const MIN_WORDS_FOR_HALF = 3;

/**
 * Whether at least half of the shorter text's telling words are in the other (the match's bar
 * for a title next to a photo, `SAME_TITLE`). A seller's listings share half their words often,
 * so this ties nothing by itself: it only keeps a question from being asked about two texts
 * with nothing in common.
 */
export function halfTheWords(held: string | null, shown: string | null | undefined): boolean {
  const a = titleWords(held);
  const b = titleWords(shown ?? null);
  if (a.size < MIN_WORDS_FOR_HALF || b.size < MIN_WORDS_FOR_HALF) return false;
  return titleSimilarity(a, b) >= SAME_TITLE;
}
