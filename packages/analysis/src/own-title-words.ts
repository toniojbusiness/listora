/**
 * The seller's own title words (docs/features/description-style.md, "Title words"): the words in
 * the titles of the items the account sold, each with how many sold and how fast. The analysis
 * gets them with the item, so the titles it writes use the seller's proven words wherever they
 * truthfully describe the item. They come only from the account's own sales; nothing here reads
 * another seller's listing.
 */
import type { DbExecutor } from '@listora/db';

/** Sales older than this teach nothing about what sells now. */
export const OWN_TITLE_WORDS_WINDOW_DAYS = 365;
/** The newest sold items read at most: enough for every word that matters, and one bounded query. */
export const MAX_SOLD_TITLES = 2_000;
/** Words sent with an analysis at most, so they stay a small part of the request. */
export const MAX_OWN_TITLE_WORDS = 40;
/** A word counts once it is in this many sold items' titles: one sale is not a pattern. */
export const MIN_SOLD_PER_TITLE_WORD = 2;

/**
 * The sales that still sold their item (`STANDING_SALE_STATUSES` in @listora/sales, which this
 * package does not depend on): a canceled or returned one taught nothing.
 */
const STANDING_SALE_STATUSES = ['detected', 'confirmed', 'shipped'] as const;

/**
 * eBay-sourced sales stay out, as they stay out of every computed price
 * (`OWN_SALES_MAY_MODEL_PRICES` in @listora/pricing, red flag RF3): until the eBay API License
 * review clears it, nothing is derived from them. Clear the two together.
 */
const EXCLUDED_MARKETPLACES = ['ebay'] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One sold item's title, and what in it is the item's own name rather than a word to learn. */
export interface SoldTitle {
  /** The title it sold under: the sold listing's, else the item's. */
  readonly title: string;
  /** The item's brand: its words name the item, so they are not counted. */
  readonly brand: string | null;
  /** Whole days from its first listing through Listora to the sale; null when unknown. */
  readonly daysToSell: number | null;
}

/** A word of the seller's sold titles. */
export interface OwnTitleWord {
  readonly word: string;
  /** Sold items whose title had the word. */
  readonly sold: number;
  /** The median days those items took to sell; null when none of them has a known listing day. */
  readonly medianDaysToSell: number | null;
}

/** Words that say nothing about an item: grammar, and the size, which every title ends with. */
const IGNORED_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'the',
  'with',
  'for',
  'in',
  'of',
  'on',
  'by',
  'to',
  'from',
  'or',
  'size',
  'sz',
  'xxs',
  'xs',
  's',
  'm',
  'l',
  'xl',
  'xxl',
  'xxxl',
  'os',
  'small',
  'medium',
  'large',
  'us',
  'uk',
  'eu',
]);

/** Sizes written as one token: 32x30, 2x, 10p, 34b. */
const SIZE_TOKEN = /^\d+(?:x\d*|[a-z]{1,2})?$/;
/** Eras are words, though they start with digits: 90s, 1970s, 00s. */
const ERA_TOKEN = /^(?:\d{2}|\d{4})s$/;

/**
 * The words of `title` that count, lowercase, each once: letters and digits only (an apostrophe
 * closes up: "women's" is "womens"), without grammar words, sizes, plain numbers, and one-letter
 * leftovers.
 */
export function titleWords(title: string): string[] {
  const words = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(
      (word) =>
        word.length > 1 &&
        !IGNORED_WORDS.has(word) &&
        (ERA_TOKEN.test(word) || !SIZE_TOKEN.test(word)),
    );
  return [...new Set(words)];
}

/**
 * The title words of `sold`, the most proven first: by how many sold, then the fastest, then
 * the alphabet, so the same sales always give the same list. A word of the item's own brand is
 * not counted for that item, and a word in fewer than `MIN_SOLD_PER_TITLE_WORD` titles is left
 * out. At most `MAX_OWN_TITLE_WORDS`.
 */
export function ownTitleWords(sold: readonly SoldTitle[]): OwnTitleWord[] {
  const days = new Map<string, { sold: number; known: number[] }>();
  for (const item of sold) {
    const brand = new Set(item.brand === null ? [] : titleWords(item.brand));
    for (const word of titleWords(item.title)) {
      if (brand.has(word)) continue;
      const entry = days.get(word) ?? { sold: 0, known: [] };
      entry.sold += 1;
      if (item.daysToSell !== null) entry.known.push(item.daysToSell);
      days.set(word, entry);
    }
  }
  return [...days.entries()]
    .filter(([, entry]) => entry.sold >= MIN_SOLD_PER_TITLE_WORD)
    .map(([word, entry]) => ({ word, sold: entry.sold, medianDaysToSell: median(entry.known) }))
    .sort(
      (a, b) =>
        b.sold - a.sold ||
        (a.medianDaysToSell ?? Infinity) - (b.medianDaysToSell ?? Infinity) ||
        (a.word < b.word ? -1 : 1),
    )
    .slice(0, MAX_OWN_TITLE_WORDS);
}

/** The median of `values` to the whole day (a half rounds up); null without values. */
function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  const lower = sorted.length % 2 === 0 ? (sorted[middle - 1] ?? upper) : upper;
  return Math.round((lower + upper) / 2);
}

/**
 * The titles of the items the account sold in the last `OWN_TITLE_WORDS_WINDOW_DAYS`, the newest
 * `MAX_SOLD_TITLES`: in a sale that stands, not on eBay, with a title. A bundle's items each
 * count. `daysToSell` runs from the item's first listing that Listora itself created (an imported
 * listing's `listed_at` is when Listora read it, so it never counts).
 */
export async function loadSoldTitles(
  db: DbExecutor,
  accountId: string,
  now: Date,
): Promise<SoldTitle[]> {
  const rows = await db
    .selectFrom('sale')
    .innerJoin('sale_item', (join) =>
      join
        .onRef('sale_item.account_id', '=', 'sale.account_id')
        .onRef('sale_item.sale_id', '=', 'sale.id'),
    )
    .innerJoin('inventory_item', (join) =>
      join
        .onRef('inventory_item.account_id', '=', 'sale_item.account_id')
        .onRef('inventory_item.id', '=', 'sale_item.item_id'),
    )
    .where('sale.account_id', '=', accountId)
    .where('sale.status', 'in', STANDING_SALE_STATUSES)
    .where('sale.marketplace', 'not in', EXCLUDED_MARKETPLACES)
    .where('sale.sold_at', '>=', new Date(now.getTime() - OWN_TITLE_WORDS_WINDOW_DAYS * DAY_MS))
    .where('sale.sold_at', '<=', now)
    .select([
      'sale.sold_at',
      'inventory_item.brand',
      'inventory_item.title as item_title',
      (eb) =>
        eb
          .selectFrom('marketplace_listing as sold_listing')
          .select('sold_listing.title')
          .whereRef('sold_listing.account_id', '=', 'sale_item.account_id')
          .whereRef('sold_listing.id', '=', 'sale_item.listing_id')
          .as('listing_title'),
      (eb) =>
        eb
          .selectFrom('marketplace_listing as listing')
          .select((inner) => inner.fn.min('listing.listed_at').as('first'))
          .whereRef('listing.account_id', '=', 'sale_item.account_id')
          .whereRef('listing.item_id', '=', 'sale_item.item_id')
          .whereRef('listing.listed_at', '<=', 'sale.sold_at')
          .where((inner) =>
            inner.exists(
              inner
                .selectFrom('marketplace_operation as operation')
                .select('operation.id')
                .whereRef('operation.account_id', '=', 'listing.account_id')
                .whereRef('operation.listing_id', '=', 'listing.id')
                .where('operation.kind', '=', 'create')
                .where('operation.status', '=', 'succeeded'),
            ),
          )
          .as('listed_at'),
    ])
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale_item.id')
    .limit(MAX_SOLD_TITLES)
    .execute();
  return rows.flatMap((row) => {
    const title = [row.listing_title, row.item_title].find(
      (text) => text !== null && text.trim() !== '',
    );
    if (title === undefined || title === null) return [];
    return [
      {
        title,
        brand: row.brand,
        daysToSell:
          row.listed_at === null
            ? null
            : Math.floor((row.sold_at.getTime() - row.listed_at.getTime()) / DAY_MS),
      },
    ];
  });
}

/** The account's own title words now: what `ownTitleWords` makes of `loadSoldTitles`. */
export async function loadOwnTitleWords(
  db: DbExecutor,
  accountId: string,
  now: Date = new Date(),
): Promise<OwnTitleWord[]> {
  return ownTitleWords(await loadSoldTitles(db, accountId, now));
}
