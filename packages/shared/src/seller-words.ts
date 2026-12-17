/**
 * The words the seller reads (docs/features/wording.md): what a sentence the server sends her
 * may not say. She has no software background, so a word that only makes sense to someone who
 * knows how Listora is built is a fault, and `sellerWordProblems` names each one with the word
 * to say instead. The source test (seller-words.source.test.ts) holds every message to it.
 */

/**
 * The names of the buttons, screens and switches of the app (the build on the seller's device).
 * A message that tells her where to tap uses the name she sees, and only for that: the name
 * counts only right after a word like "tap" or "open" (`POINTS_AT`).
 */
export const APP_NAMES = [
  // Buttons.
  'Retry',
  'Try again',
  'Sync now',
  'Relist',
  'Relist all',
  'Mark as sold',
  'End listing',
  'Archive',
  'Delete',
  'Done',
  'Dismiss task',
  'Confirm sale',
  "It's a different item",
  "Don't import",
  'Unlink',
  'Link',
  'Relink',
  'Connect',
  'Reconnect',
  'Import again',
  'Accept',
  'Decline',
  'Counter',
  // Screens, tabs and switches.
  'Today',
  'Tasks',
  'Marketplaces',
  'Link accounts',
  'Import listings',
  'Read only',
  'Settings',
  'Clients',
  'Sales',
] as const;

/** The words that point at something on the screen: an app name counts only after one. */
const POINTS_AT = [
  'tap',
  'open',
  'in',
  'under',
  'on',
  'off',
  'choose',
  'use',
  'with',
  'for',
  'or',
  'and',
  'then',
  'from',
  'to',
];

interface BannedWord {
  /** Matches the word in a sentence already lowered or not: every pattern ignores case. */
  pattern: RegExp;
  /** What to say instead. */
  say: string;
}

/** The words she never reads, each with what Listora says instead. */
export const BANNED_WORDS: readonly BannedWord[] = [
  { pattern: /\bmarketplaces?\b/i, say: 'the shop\'s name, or "shop"' },
  { pattern: /\b(?:platform|channel)s?\b/i, say: 'the shop\'s name, or "shop"' },
  { pattern: /\boperations?\b/i, say: '"change", or say what Listora is doing' },
  { pattern: /\bsync(?:s|ed|ing)?\b/i, say: '"check" or "read"; "up to date"' },
  { pattern: /\binvalid\b/i, say: 'what is wrong and what fits' },
  { pattern: /\bvalidation\b/i, say: 'what is wrong and what fits' },
  { pattern: /\bstates?\b/i, say: 'where the item stands, in words' },
  { pattern: /\bstatus(?:es)?\b/i, say: 'where the item stands, in words' },
  { pattern: /\btransitions?\b/i, say: 'what changed, in words' },
  { pattern: /\bdelist(?:s|ed|ing)?\b/i, say: '"end the listing"' },
  { pattern: /\brelist(?:s|ed|ing)?\b/i, say: '"put back for sale"' },
  { pattern: /\bskus?\b/i, say: '"code"' },
  { pattern: /\b(?:re)?connect(?:s|ed|ing|ion|ions)?\b/i, say: '"link", "linked", "link again"' },
  { pattern: /\bsessions?\b/i, say: '"signed in" or "signed out"' },
  {
    pattern: /\b(?:re)?auth(?:orize|orized|orization|enticate|enticated|entication)?\b/i,
    say: '"sign in" or "link again"',
  },
  { pattern: /\b(?:tokens?|credentials?)\b/i, say: '"sign in" or "link again"' },
  { pattern: /\bautomations?\b/i, say: 'what Listora does for her' },
  { pattern: /\bqueue(?:s|d)?\b/i, say: '"waiting"' },
  { pattern: /\bretr(?:y|ies|ied|ying)\b/i, say: '"try again"' },
  { pattern: /\bpayloads?\b/i, say: 'nothing: leave it out' },
  {
    pattern: /\b(?:endpoint|request body|idempotency|schema|enum|cursor|webhook)s?\b/i,
    say: 'nothing: leave it out',
  },
  {
    pattern: /\b(?:json|api|url|uuid|http|https|iana|sql)\b/i,
    say: 'an everyday word ("link" for a URL)',
  },
  {
    pattern: /\b(?:null|undefined|boolean|integer|string|array|parameter)s?\b/i,
    say: 'an everyday word',
  },
  { pattern: /\b(?:server|database|cache|backend)s?\b/i, say: '"Listora"' },
  { pattern: /\bfields?\b/i, say: 'the name of what she typed ("the price")' },
  { pattern: /\btry again later\b/i, say: 'what she can do meanwhile' },
  { pattern: /\bplease\b/i, say: 'the plain instruction' },
  { pattern: /\bduplicates?\b/i, say: '"second copy"' },
];

/** `archive` is said only with what it does: the same message says it hides the item. */
const ARCHIVE = /\barchiv(?:e|es|ed|ing)\b/i;
const HIDES = /\bhid(?:e|es|den|ing)\b/i;

/** The device may be an iPad: "iPhone" is said only next to "iPad". */
const IPHONE = /\biphones?\b/i;
const IPAD = /\bipads?\b/i;

/** Names that look like code and are not: brands, and the few short forms everyone reads. */
const KNOWN_NAMES = new Set(['eBay', 'iPad', 'iPhone', 'PayPal', 'iCloud']);
const KNOWN_CAPITALS = new Set([
  'USD',
  'JPEG',
  'PNG',
  'HEIC',
  'PDF',
  'CSV',
  'USPS',
  'UPS',
  'ZIP',
  // What Mercari asks for a phone it lists.
  'IMEI',
]);

const SNAKE_CASE = /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g;
const CAMEL_CASE = /\b[a-z]+[A-Z][A-Za-z]*\b/g;
const ALL_CAPITALS = /\b[A-Z]{3,}\b/g;
const PLACEHOLDER = /\{\{?\s*[A-Za-z_][\w.]*\s*\}?\}|%[sd]\b|\$\{/;

function capitalized(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

const APP_NAME_AFTER_POINTER = new RegExp(
  String.raw`\b(${POINTS_AT.flatMap((word) => [word, capitalized(word)]).join('|')}) (?:the |your )?(?:${APP_NAMES.toSorted(
    (a, b) => b.length - a.length,
  )
    .map(escapeRegExp)
    .join('|')})(?![A-Za-z])`,
  'g',
);

/** The sentence without the app's names it points at ("tap Retry" reads as "tap it"). */
function withoutAppNames(text: string): string {
  return text.replace(APP_NAME_AFTER_POINTER, (_match, pointer: string) => `${pointer} it`);
}

/**
 * What is wrong with a sentence the seller reads; empty when nothing is. A template's filled-in
 * parts are checked as they will read, so pass the sentence with each one replaced by a plain
 * word when checking source.
 */
export function sellerWordProblems(text: string): string[] {
  const problems: string[] = [];
  const words = withoutAppNames(text);
  for (const { pattern, say } of BANNED_WORDS) {
    const found = pattern.exec(words);
    if (found !== null) problems.push(`says "${found[0]}": say ${say}`);
  }
  if (ARCHIVE.test(words) && !HIDES.test(words)) {
    problems.push('says "archive" without saying what it does: it hides the item in Listora');
  }
  if (IPHONE.test(words) && !IPAD.test(words)) {
    problems.push('says "iPhone": the device may be an iPad, so say "the Listora app"');
  }
  problems.push(...internalNameProblems(words));
  for (const shout of words.match(ALL_CAPITALS) ?? []) {
    if (!KNOWN_CAPITALS.has(shout)) problems.push(`shouts "${shout}"`);
  }
  return problems;
}

/**
 * The internal names a sentence shows as they are stored (`sold_pending_delist`, `clientCode`)
 * and the placeholders it left unfilled. What a filled-in part put into a sentence shows only
 * once the sentence is made, so the API's tests check every error they are answered with this
 * way (apps/api/src/test-support.ts).
 */
export function internalNameProblems(text: string): string[] {
  const problems: string[] = [];
  for (const code of text.match(SNAKE_CASE) ?? []) {
    problems.push(`shows the internal name "${code}"`);
  }
  for (const code of text.match(CAMEL_CASE) ?? []) {
    if (!KNOWN_NAMES.has(code)) problems.push(`shows the internal name "${code}"`);
  }
  if (PLACEHOLDER.test(text)) problems.push('leaves a placeholder unfilled');
  return problems;
}
