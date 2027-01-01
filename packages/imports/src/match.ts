/**
 * Whether a listing an import read is an item Listora already has (docs/features/imports.md).
 * Pure: the caller loads the candidates (the account's items that are not on this marketplace
 * yet) and the listing's photo hashes.
 *
 * 1. **By its SKU line.** A listing whose text ends with Listora's SKU line names its item (the
 *    SKU is the item's, or another listing of the item carries the same line): that item.
 * 2. **By its client code.** A listing that carries a client's code (listing-client-code.ts in @listora/db) is the
 *    item with that code: the seller wrote the same code on the item's listing elsewhere. The
 *    item's code is the one the seller set on it, else the one code its own listings carry in
 *    their text (`candidateCode`): an item the seller moved to its client by hand without typing
 *    its code is still found by the code its listing shows. That code is a key only: it finds
 *    an item, and the match never writes it. A listing with a code is never an item the seller
 *    set another code on, however alike the two look: her codes say they are two items. Several
 *    items that one code names (two of the seller's listings carry it, and neither item has it
 *    set) go to the seller as a question.
 * 3. **By title and photos.** Otherwise each candidate is scored by how alike the titles are
 *    (the share of words they have in common) and how alike the closest pair of photos is (the
 *    perceptual hashes' Hamming distance). It is the same item only when both say so: a photo
 *    this alike and a title this close, or a nearly identical title and photos that look alike.
 *    One such item is a match.
 * 4. **Ask when unsure.** Two such items, or an item that only one of them points to (the same
 *    photo with another title, the same title with other photos), go to the seller as a
 *    question with the closest few, best first. Never merged without being sure. Nor on looks
 *    alone when the listing carries a code and the item's own listings carry another
 *    (`carriesAnotherCode`): two codes are two garments or a typing slip, only the seller knows
 *    which, and a wrong join would end one garment's listing when the other sells.
 * 5. **Ask when near** (`near`). Two shops show one photograph differently: one crops it
 *    square, the other keeps it upright, and the hash of the whole frame then lands past the
 *    bar for alike photos. Measured on a seller's own two shops (docs/features/imports.md,
 *    "Measuring doubles"), second copies sat where the title names the same thing and the
 *    closest photos are within `NEAR_PHOTO_BITS`, more often than different garments do. So
 *    that too is a question, never a join, and not when the brands differ.
 * 6. Otherwise it is a new item.
 */
import { hammingDistance } from '@listora/photos';

/** An item a listing may be. */
export interface MatchCandidate {
  itemId: string;
  sku: string;
  /** Its client code, when it is a client's item with one. */
  clientCode?: string | null;
  /** The client codes its own listings carry in their stored text, each once. */
  listingCodes?: readonly string[];
  title: string | null;
  brand: string | null;
  /** The SKU lines its listings carry (their `external_sku`). */
  listingSkus: readonly string[];
  /** Its photos' perceptual hashes. */
  photoHashes: readonly string[];
}

/** The listing being imported, as the match reads it. */
export interface MatchListing {
  sku: string | null;
  /** The client code it carries, when it carries one. */
  clientCode?: string | null;
  title: string | null;
  brand: string | null;
  photoHashes: readonly string[];
}

/**
 * What points to an item. `post` is never the match's: the listing came in after Listora's
 * own post of the item to that shop did not go up (posts-not-up.ts).
 */
export type MatchReason = 'sku' | 'photo_and_title' | 'title' | 'photo' | 'near' | 'post';

export type MatchResult =
  | { type: 'match'; itemId: string; match: 'sku' | 'code' | 'title_photos' }
  | { type: 'unsure'; candidates: { itemId: string; reason: MatchReason }[] }
  | { type: 'new' };

/** Photos at most this many bits apart are the same photo (re-encoded, resized). */
export const SAME_PHOTO_BITS = 6;
/** Photos at most this many bits apart look alike (another shot of the same item). */
export const ALIKE_PHOTO_BITS = 12;
/**
 * Photos at most this many bits apart may be one photograph that two shops crop differently
 * (square on one, upright on the other). With a title that names the same thing, the seller is
 * asked; by itself it says nothing, since a seller's photos share a background.
 */
export const NEAR_PHOTO_BITS = 18;
/** A title sharing this share of its words with the item's names the same thing. */
export const SAME_TITLE = 0.5;
/** Nearly the same title. */
export const NEARLY_SAME_TITLE = 0.8;
/** At most this many items are offered to the seller. */
export const MAX_CANDIDATES = 3;

/** Words that say nothing about which item it is. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'for',
  'with',
  'in',
  'on',
  'size',
  'sz',
  'new',
  'nwt',
  'nwot',
  'euc',
  'gently',
  'used',
  'womens',
  'women',
  'mens',
  'men',
  'vintage',
]);

export function matchListing(
  listing: MatchListing,
  candidates: readonly MatchCandidate[],
): MatchResult {
  if (listing.sku !== null) {
    const sku = listing.sku.toLowerCase();
    const named = candidates.find(
      (candidate) =>
        candidate.sku.toLowerCase() === sku ||
        candidate.listingSkus.some((line) => line.toLowerCase() === sku),
    );
    if (named !== undefined) return { type: 'match', itemId: named.itemId, match: 'sku' };
  }
  const code = listing.clientCode ?? null;
  if (code !== null) {
    const named = codeHolders(code, candidates);
    const [only] = named;
    if (only !== undefined && named.length === 1) {
      return { type: 'match', itemId: only.itemId, match: 'code' };
    }
    if (named.length > 1) {
      return {
        type: 'unsure',
        candidates: named
          .slice(0, MAX_CANDIDATES)
          .map((candidate) => ({ itemId: candidate.itemId, reason: 'sku' })),
      };
    }
  }
  const words = titleWords(listing.title);
  const scored = candidates.flatMap((candidate) => {
    // Another code the seller set on the item: her codes say it is another item.
    if (code !== null && (candidate.clientCode ?? null) !== null) return [];
    const title = titleSimilarity(words, titleWords(candidate.title));
    const photo = closestPhotos(listing.photoHashes, candidate.photoHashes);
    const brandsDiffer =
      listing.brand !== null &&
      candidate.brand !== null &&
      normalized(listing.brand) !== normalized(candidate.brand);
    const samePhoto = photo !== null && photo <= SAME_PHOTO_BITS;
    const alikePhoto = photo !== null && photo <= ALIKE_PHOTO_BITS;
    const nearPhoto = photo !== null && photo <= NEAR_PHOTO_BITS;
    const alike =
      !brandsDiffer &&
      ((samePhoto && title >= SAME_TITLE) || (alikePhoto && title >= NEARLY_SAME_TITLE));
    // Alike, but its own listings carry another code: the seller is asked, never joined.
    const sure = alike && !(code !== null && carriesAnotherCode(candidate, code));
    const reason: MatchReason | null = alike
      ? 'photo_and_title'
      : samePhoto || (alikePhoto && title >= SAME_TITLE)
        ? 'photo'
        : title >= NEARLY_SAME_TITLE
          ? 'title'
          : // One photograph, cropped two ways, under a title that names the same thing.
            !brandsDiffer && title >= SAME_TITLE && nearPhoto
            ? 'near'
            : null;
    if (reason === null) return [];
    // Closer photos and titles first.
    const score = title + (photo === null ? 0 : (64 - photo) / 64);
    return [{ itemId: candidate.itemId, sure, reason, score }];
  });
  scored.sort((a, b) => b.score - a.score || a.itemId.localeCompare(b.itemId));
  const sure = scored.filter((candidate) => candidate.sure);
  if (sure.length === 1 && scored.length === 1 && sure[0] !== undefined) {
    return { type: 'match', itemId: sure[0].itemId, match: 'title_photos' };
  }
  if (scored.length === 0) return { type: 'new' };
  return {
    type: 'unsure',
    candidates: scored
      .slice(0, MAX_CANDIDATES)
      .map((candidate) => ({ itemId: candidate.itemId, reason: candidate.reason })),
  };
}

/**
 * The code that names an item to the match: the one the seller set on it, else the one code its
 * own listings carry. An item whose listings carry different codes is named by none.
 */
export function candidateCode(
  candidate: Pick<MatchCandidate, 'clientCode' | 'listingCodes'>,
): string | null {
  const set = candidate.clientCode ?? null;
  if (set !== null) return set;
  const [first, ...more] = candidate.listingCodes ?? [];
  return first !== undefined && more.length === 0 ? first : null;
}

/**
 * Whether the item has no code set and its own listings carry a code, none of them `code`: a
 * listing with `code` that looks like it is another garment, or one of the two codes is a slip.
 */
export function carriesAnotherCode(
  candidate: Pick<MatchCandidate, 'clientCode' | 'listingCodes'>,
  code: string,
): boolean {
  const carried = candidate.listingCodes ?? [];
  return (candidate.clientCode ?? null) === null && carried.length > 0 && !carried.includes(code);
}

/**
 * The items `code` names, by item id: the one that has it set, which wins over any whose
 * listing text only carries it; else every item whose own listings carry it and no other.
 */
export function codeHolders<Candidate extends MatchCandidate>(
  code: string,
  candidates: readonly Candidate[],
): Candidate[] {
  const set = candidates.filter((candidate) => candidate.clientCode === code);
  const named =
    set.length > 0 ? set : candidates.filter((candidate) => candidateCode(candidate) === code);
  return [...named].sort((a, b) => a.itemId.localeCompare(b.itemId));
}

/** A title's words that tell items apart, lowercased, without punctuation or stop words. */
export function titleWords(title: string | null): Set<string> {
  if (title === null) return new Set();
  return new Set(
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/['’]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
  );
}

/**
 * How alike two titles are: the words they share over the words of the shorter one, so a title
 * that adds words to the other ("Levi's 501 jeans" and "Levi's 501 jeans 32x30 dark wash")
 * still reads as the same thing. 0 when either has no words.
 */
export function titleSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/** The Hamming distance of the closest pair of photos; `null` when either has none. */
export function closestPhotos(a: readonly string[], b: readonly string[]): number | null {
  let closest: number | null = null;
  for (const left of a) {
    for (const right of b) {
      const distance = hammingDistance(left, right);
      if (closest === null || distance < closest) closest = distance;
    }
  }
  return closest;
}

function normalized(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}
