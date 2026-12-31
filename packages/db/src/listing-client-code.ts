/**
 * The client code a listing carries (docs/features/imports.md, "Client codes"). A seller who
 * sells for clients writes each client's code into the listing on the marketplace: `JR001` on a
 * line of its own, under the text or under the hashtags. The import reads it there, so the item
 * arrives as that client's with that code, and nobody sorts or types it by hand.
 *
 * A code is a client's letters and number exactly as Listora stores them (`JR001`, `TW1204`;
 * client-codes.ts in @listora/db), in either letter case. It is never made to fit: `JR44` and
 * `JR-044` are not codes here, since the item is to keep the code its listing shows, unchanged.
 *
 * Two letters and a few digits also spell things that are no code: a maker's style number
 * (`GZ5896`), a model (`ZX750`), a season (`SS2019`). So the shape alone never decides. A code
 * counts only where a seller puts one:
 *
 * 1. **Listora's own line**, `SKU: JR044`, which the marketplace scripts end a client's listing
 *    with and the read keeps apart (`sku`).
 * 2. **A line of its own** in the text: the code and nothing else, apart from a label in front
 *    (`SKU`, `Code`), marks around it (`(JR001)`, `JR001.`), and hashtags after it.
 * 3. **Set apart in the title**: the whole title, its first or last word in brackets, or its
 *    first or last word with a separator between it and the rest (`JR001 - Levi's 501 jeans`,
 *    `Levi's 501 jeans | JR001`). The title is only read when the text has no code line.
 *
 * Anywhere else it is ordinary text: inside a sentence, as a bare word of a title, as a hashtag
 * (`#JR001`), or as part of a longer word (`DD1391-100`). Two different codes in one listing
 * name no item, and none is read. Pure: no I/O.
 */
import { parseClientCode } from './client-codes.ts';

/** The listing's own columns, as the import stores them (`importedListingColumns`). */
export interface ListingText {
  title: string | null;
  /** The listing's text, without Listora's SKU line. */
  description: string | null;
  /** The SKU its SKU line names, when it has one. */
  sku: string | null;
}

/** A client code as stored: the letters in capitals and the number. */
export interface ListingClientCode {
  code: string;
  letters: string;
  number: number;
}

/** The shape of a code, in either case, before it is read as one. */
const SHAPE = /^[A-Za-z]{2,4}[0-9]{3,6}$/;
/** A hashtag with the space before it: `#y2k`, `#JR001`. */
const HASHTAG = /(^|\s)#[^\s#]+/gu;
/** A label a seller puts in front of a code on its line: `SKU: `, `Code - `, `SKU #`. */
const LABEL = /^(?:sku|code|item code|client code)(?![\p{L}\p{N}])[\s:#.=\-–—]*/iu;
/** Marks around a code that are not part of it; never a `#`, which makes a hashtag. */
const MARKS_BEFORE = /^[^\p{L}\p{N}#]+/u;
const MARKS_AFTER = /[^\p{L}\p{N}#]+$/u;
/** A word that parts a code from the rest of a title. */
const SEPARATOR = /^[-–—|/•·~:]$/u;
const BRACKETED = /^[([{]([A-Za-z0-9]+)[)\]}]$/;

/** The client code the listing carries, or `null` when it carries none or more than one. */
export function listingClientCode(text: ListingText): ListingClientCode | null {
  return only(listingClientCodes(text));
}

/** Every code the listing carries, as often as it is written: none, one, or ones that differ. */
export function listingClientCodes(text: ListingText): ListingClientCode[] {
  const lines = (text.description ?? '').split(/\r\n|[\r\n\u2028\u2029]/);
  const written = [
    ...(text.sku === null ? [] : [asCode(text.sku.trim())]),
    ...lines.map(lineCode),
  ].filter((code) => code !== null);
  if (written.length > 0) return written;
  const title = text.title?.trim() ?? '';
  return titleCodes(title === '' ? (lines.find((line) => line.trim() !== '') ?? '') : title);
}

/** The code a line is, when the line is a code and nothing else. */
function lineCode(line: string): ListingClientCode | null {
  const unlabelled = line.trim().replace(MARKS_BEFORE, '').replace(LABEL, '');
  const bare = unlabelled.replace(HASHTAG, ' ').trim();
  return asCode(bare.replace(MARKS_BEFORE, '').replace(MARKS_AFTER, ''));
}

/** The codes a title sets apart at its start and its end. */
function titleCodes(title: string): ListingClientCode[] {
  const words = title.split(/\s+/).filter((word) => word !== '' && !word.startsWith('#'));
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return [];
  if (words.length === 1) {
    const code = asCode(unbracketed(first) ?? first);
    return code === null ? [] : [code];
  }
  return [
    // `(JR001) Levi's jeans`, `JR001: Levi's jeans`, `JR001 - Levi's jeans`.
    asCode(unbracketed(first) ?? ''),
    first.endsWith(':') ? asCode(first.slice(0, -1)) : null,
    SEPARATOR.test(words[1] ?? '') ? asCode(first) : null,
    // `Levi's jeans (JR001)`, `Levi's jeans - JR001`.
    asCode(unbracketed(last) ?? ''),
    SEPARATOR.test(words.at(-2) ?? '') ? asCode(last) : null,
  ].filter((code) => code !== null);
}

function unbracketed(word: string): string | undefined {
  return BRACKETED.exec(word)?.[1];
}

/** The one code these all are; `null` when they differ. */
function only(codes: readonly ListingClientCode[]): ListingClientCode | null {
  const first = codes[0];
  if (first === undefined) return null;
  return codes.every((code) => code.code === first.code) ? first : null;
}

/** `jr001` → `JR001`; `null` for anything that is not a code exactly as Listora stores one. */
function asCode(word: string): ListingClientCode | null {
  if (!SHAPE.test(word)) return null;
  const code = word.toUpperCase();
  const parsed = parseClientCode(code);
  return parsed === undefined ? null : { code, ...parsed };
}
