/**
 * Research links: searches the user opens in their own browser, signed in as themselves.
 * Listora builds the URL and nothing else; it never fetches, scrapes, or reads these pages.
 */
import type { ResearchLink } from '@listora/api-contract';

export const EBAY_SOLD_SEARCH_LABEL = 'Search eBay sold listings';
export const TERAPEAK_LABEL = 'Research on Terapeak (eBay Seller Hub)';
/**
 * A marketplace's own search with its own "Sold" filter on, for the price screen: the one tap
 * that shows the seller what sold there, and under which titles. Only a marketplace whose
 * sold filter was read live gets such a label (`SOLD_SEARCH_FILTERS`).
 */
export const POSHMARK_SOLD_SEARCH_LABEL = 'Search Poshmark sold listings';
/**
 * The marketplaces' plain searches. They open the search for the item's words and nothing
 * more: Depop's and Vinted's searches have no sold filter at all, Mercari's is not proven live
 * yet, and the thrift scan's links leave the page's filters to the seller. So these labels
 * never claim sold data.
 */
export const DEPOP_SEARCH_LABEL = 'Search Depop';
export const POSHMARK_SEARCH_LABEL = 'Search Poshmark';
export const MERCARI_SEARCH_LABEL = 'Search Mercari';
export const VINTED_SEARCH_LABEL = 'Search Vinted';

/** The only research link labels; the label guard rejects any other. */
export const RESEARCH_LINK_LABELS: ReadonlySet<string> = new Set([
  EBAY_SOLD_SEARCH_LABEL,
  TERAPEAK_LABEL,
  POSHMARK_SOLD_SEARCH_LABEL,
  DEPOP_SEARCH_LABEL,
  POSHMARK_SEARCH_LABEL,
  MERCARI_SEARCH_LABEL,
  VINTED_SEARCH_LABEL,
]);

/**
 * How each marketplace's public search shows only what sold: the page and the query
 * parameters of its own "Sold" filter, each read live (docs/features/thrift-scan.md: eBay's
 * and Poshmark's). Depop and Vinted are not here because their searches show a visitor no sold
 * listings; Mercari joins once its sold filter passes its live read.
 */
const SOLD_SEARCH_FILTERS: readonly {
  readonly host: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
}[] = [
  { host: 'www.ebay.com', path: '/sch/i.html', params: { LH_Sold: '1', LH_Complete: '1' } },
  { host: 'poshmark.com', path: '/search', params: { availability: 'sold_out' } },
];

/**
 * Whether `url` opens a marketplace's search of sold listings: its page with its own sold
 * filter on. The label guard holds a research link's words to this, so a link says "sold" only
 * when the page it opens shows sold listings.
 */
export function opensSoldListings(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return SOLD_SEARCH_FILTERS.some(
    (filter) =>
      parsed.protocol === 'https:' &&
      parsed.hostname === filter.host &&
      parsed.pathname === filter.path &&
      Object.entries(filter.params).every(
        ([name, value]) => parsed.searchParams.get(name) === value,
      ),
  );
}

/** Search engines match on a few words; a longer query only narrows the results to nothing. */
export const MAX_RESEARCH_QUERY_LENGTH = 100;

export interface ResearchItem {
  readonly title?: string | undefined;
  readonly brand?: string | undefined;
  readonly productName?: string | undefined;
  readonly styleNumber?: string | undefined;
  readonly category?: string | undefined;
}

/**
 * The search words for an item: its title, or else its brand, product name, style number,
 * and category. Undefined when the item has none of them yet.
 */
export function researchQuery(item: ResearchItem): string | undefined {
  const title = clean(item.title);
  const query =
    title ??
    clean(
      [item.brand, item.productName, item.styleNumber, item.category]
        .map(clean)
        .filter((word) => word !== undefined)
        .join(' '),
    );
  if (query === undefined) return undefined;
  if (query.length <= MAX_RESEARCH_QUERY_LENGTH) return query;
  const cut = query.slice(0, MAX_RESEARCH_QUERY_LENGTH + 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut.slice(0, MAX_RESEARCH_QUERY_LENGTH)).trim();
}

/**
 * The price screen's searches for `query`, one tap each: the sold search of every marketplace
 * that has a proven one (eBay, Poshmark), then the plain searches of the others (Depop, Vinted,
 * Mercari), then Terapeak. The seller opens them to see what sold and under which titles;
 * Listora never loads them. None without a query.
 */
export function researchLinks(query: string | undefined): ResearchLink[] {
  if (query === undefined) return [];
  return [
    ebaySoldSearch(query),
    {
      label: POSHMARK_SOLD_SEARCH_LABEL,
      url: search('https://poshmark.com/search', { query, availability: 'sold_out' }),
    },
    { label: DEPOP_SEARCH_LABEL, url: search('https://www.depop.com/search/', { q: query }) },
    {
      label: VINTED_SEARCH_LABEL,
      url: search('https://www.vinted.com/catalog', { search_text: query }),
    },
    {
      label: MERCARI_SEARCH_LABEL,
      url: search('https://www.mercari.com/search/', { keyword: query }),
    },
    {
      label: TERAPEAK_LABEL,
      url: search('https://www.ebay.com/sh/research', {
        marketplace: 'EBAY-US',
        keywords: query,
        tabName: 'SOLD',
      }),
    },
  ];
}

/**
 * The thrift scan's searches for `query` (docs/features/thrift-scan.md): Depop first, then the
 * other marketplaces in `KnownMarketplace` order, eBay's on its sold listings. The seller opens
 * them to look at prices themselves; Listora never loads them. None without a query.
 */
export function scanResearchLinks(query: string | undefined): ResearchLink[] {
  const words = researchQuery({ title: query });
  if (words === undefined) return [];
  return [
    { label: DEPOP_SEARCH_LABEL, url: search('https://www.depop.com/search/', { q: words }) },
    ebaySoldSearch(words),
    { label: POSHMARK_SEARCH_LABEL, url: search('https://poshmark.com/search', { query: words }) },
    {
      label: MERCARI_SEARCH_LABEL,
      url: search('https://www.mercari.com/search/', { keyword: words }),
    },
  ];
}

function ebaySoldSearch(query: string): ResearchLink {
  return {
    label: EBAY_SOLD_SEARCH_LABEL,
    url: search('https://www.ebay.com/sch/i.html', { _nkw: query, LH_Sold: '1', LH_Complete: '1' }),
  };
}

/** `base` with `params` as its query string, encoded. */
function search(base: string, params: Record<string, string>): string {
  const url = new URL(base);
  url.search = new URLSearchParams(params).toString();
  return url.toString();
}

function clean(text: string | undefined): string | undefined {
  const cleaned = text?.replace(/\s+/g, ' ').trim();
  return cleaned === undefined || cleaned === '' ? undefined : cleaned;
}
