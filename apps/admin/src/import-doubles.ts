/**
 * `import-doubles` (docs/features/imports.md, "Measuring doubles"): whether imports made second
 * items of garments the account already had. A seller who lists one garment on two shops by hand
 * gets one item only when the match (match.ts in @listora/imports) recognises the second listing:
 * by her code, or by a title and photos that are both alike. Two listings that only look alike
 * come in as two items. This command measures how often that happened, and why.
 *
 * For the items imports made new on each shop since a time (the list's listings for sale, the
 * sales history's sold listings, and the listings marked as sold by hand), it counts how many
 * carry a code and how close each one's nearest item on another shop is: the closest pair of
 * photos (perceptual hash distance), the closest title (shared words), and the closest text.
 * Next to that it gives the two measures to read those counts against: the same nearest-item
 * counts among the other shops' items themselves, which are different garments (what chance
 * alone looks like), and how alike the listings that did join an item are to it (what a real
 * pair looks like).
 *
 * It reads only, in a read-only transaction, and every line it prints is a kind and a count: no
 * title, text, price, code, or name is ever printed, and the account is named by its id.
 */
import {
  MARKETPLACES,
  type Db,
  type ItemStatus,
  type JsonObject,
  type Marketplace,
} from '@listora/db';
import {
  ALIKE_PHOTO_BITS,
  candidateCode,
  closestPhotos,
  listingClientCode,
  matchListing,
  NEARLY_SAME_TITLE,
  SAME_PHOTO_BITS,
  SAME_TITLE,
  titleFrom,
  titleSimilarity,
  titleWords,
  type MatchCandidate,
} from '@listora/imports';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';
import { formatCount, formatQuantity, formatTable } from './format.ts';

type ImportDoublesCommand = Extract<Command, { name: 'import-doubles' }>;

/** The bands of the closest pair of photos, in bits apart: the match's two bars, then wider. */
export const PHOTO_BANDS = [
  { name: `0-${String(SAME_PHOTO_BITS)}`, upTo: SAME_PHOTO_BITS },
  { name: `${String(SAME_PHOTO_BITS + 1)}-${String(ALIKE_PHOTO_BITS)}`, upTo: ALIKE_PHOTO_BITS },
  { name: `${String(ALIKE_PHOTO_BITS + 1)}-18`, upTo: 18 },
  { name: '19-24', upTo: 24 },
  { name: '25+', upTo: 64 },
] as const;
/** Either item has no photo with a hash. */
const NO_PHOTO = 'none';
const PHOTO_BAND_NAMES: readonly string[] = [...PHOTO_BANDS.map((band) => band.name), NO_PHOTO];

/** The bands of shared words: the match's two bars, then lower. */
export const WORD_BANDS = [
  { name: `${String(percent(NEARLY_SAME_TITLE))}%+`, from: NEARLY_SAME_TITLE },
  {
    name: `${String(percent(SAME_TITLE))}-${String(percent(NEARLY_SAME_TITLE) - 1)}%`,
    from: SAME_TITLE,
  },
  { name: `25-${String(percent(SAME_TITLE) - 1)}%`, from: 0.25 },
  { name: '1-24%', from: Number.MIN_VALUE },
  { name: '0%', from: 0 },
] as const;
const WORD_BAND_NAMES: readonly string[] = WORD_BANDS.map((band) => band.name);

/** How an import made an item: from the list of listings for sale, or from a sold listing. */
export const NEW_KINDS = ['for_sale', 'sold', 'sold_outside'] as const;
export type NewKind = (typeof NEW_KINDS)[number];

const KIND_WORDS: Record<NewKind, string> = {
  for_sale: 'for sale',
  sold: 'sold, from a sale',
  sold_outside: 'marked as sold by hand, with no sale',
};

/** What the match would say of an item today, set against a group of others. */
export const MATCH_TODAY = ['code', 'looks', 'ask', 'neither'] as const;
export type MatchToday = (typeof MATCH_TODAY)[number];

const MATCH_TODAY_WORDS: Record<MatchToday, string> = {
  code: 'the same by its code',
  looks: 'the same by title and photos',
  ask: 'a question',
  neither: 'a new item',
};

/** How a listing joined an item (`listing.imported` in the item's history). */
const JOINED_WORDS: Record<string, string> = {
  sku: "by Listora's SKU line",
  code: 'by its code',
  title_photos: 'by title and photos',
  seller: 'by her answer',
  other: 'in another way',
};

const SOLD_STATUSES: readonly ItemStatus[] = ['sold_pending_delist', 'sold', 'shipped'];

/** An item as the measure reads it. Nothing of it is ever printed. */
export interface Garment {
  itemId: string;
  sold: boolean;
  /** The code the seller set on it. */
  clientCode: string | null;
  /** The codes its own listings carry in their text, each once. */
  listingCodes: readonly string[];
  title: string | null;
  brand: string | null;
  photoHashes: readonly string[];
  /** Every telling word of its title, its description, and its listings' text. */
  text: ReadonlySet<string>;
}

/** How close an item's nearest other item is. */
export interface Nearest {
  matchToday: MatchToday;
  /** The closest pair of photos with any of the others; `null` when there is none to compare. */
  photo: number | null;
  /** The closest title among the others. */
  title: number;
  /** The closest text among the others. */
  text: number;
  /** The one item closest by title and photos together, in the match's own order. */
  closest: { photo: number | null; title: number };
}

/** The nearest of `others` to `garment`, each measure by itself and at the one closest item. */
export function nearestOf(garment: Garment, others: readonly Garment[]): Nearest {
  const words = titleWords(garment.title);
  let photo: number | null = null;
  let title = 0;
  let text = 0;
  let closest: Nearest['closest'] = { photo: null, title: 0 };
  let best = -1;
  for (const other of others) {
    const pair = closestPhotos(garment.photoHashes, other.photoHashes);
    const shared = titleSimilarity(words, titleWords(other.title));
    if (pair !== null && (photo === null || pair < photo)) photo = pair;
    title = Math.max(title, shared);
    text = Math.max(text, titleSimilarity(garment.text, other.text));
    // The match's own score (match.ts): closer photos and titles first.
    const score = shared + (pair === null ? 0 : (64 - pair) / 64);
    if (score > best) {
      best = score;
      closest = { photo: pair, title: shared };
    }
  }
  return { matchToday: matchToday(garment, others), photo, title, text, closest };
}

/** What the import's match says of `garment` as a listing, with `others` as the items it may be. */
function matchToday(garment: Garment, others: readonly Garment[]): MatchToday {
  const result = matchListing(
    {
      sku: null,
      clientCode: candidateCode(garment),
      title: garment.title,
      brand: garment.brand,
      photoHashes: garment.photoHashes,
    },
    others.map((other): MatchCandidate => ({
      itemId: other.itemId,
      sku: '',
      clientCode: other.clientCode,
      listingCodes: other.listingCodes,
      title: other.title,
      brand: other.brand,
      listingSkus: [],
      photoHashes: other.photoHashes,
    })),
  );
  if (result.type === 'new') return 'neither';
  if (result.type === 'unsure') return 'ask';
  return result.match === 'code' ? 'code' : 'looks';
}

/** Counts by band; every band is there, with 0 when empty. */
export type BandCounts = Record<string, number>;

/** Nearest-item counts of a group of items against a group of others. */
export interface NearestCounts {
  matchToday: Record<MatchToday, number>;
  /** By the closest pair of photos with any of the others. */
  photos: BandCounts;
  /** By the closest title among the others. */
  title: BandCounts;
  /** By the closest text among the others. */
  text: BandCounts;
  /** At each item's one closest other: its photo band, then its title band. */
  photosByTitle: Record<string, BandCounts>;
}

export function photoBand(bits: number | null): string {
  if (bits === null) return NO_PHOTO;
  return PHOTO_BANDS.find((band) => bits <= band.upTo)?.name ?? NO_PHOTO;
}

export function wordBand(share: number): string {
  return WORD_BANDS.find((band) => share >= band.from)?.name ?? '0%';
}

function emptyBands(names: readonly string[]): BandCounts {
  return Object.fromEntries(names.map((name) => [name, 0]));
}

function add(counts: BandCounts, band: string): void {
  counts[band] = (counts[band] ?? 0) + 1;
}

/** The counts of each of `items`' nearest among `others` (never itself). */
export function nearestCounts(
  items: readonly Garment[],
  others: readonly Garment[],
): NearestCounts {
  const counts: NearestCounts = {
    matchToday: { code: 0, looks: 0, ask: 0, neither: 0 },
    photos: emptyBands(PHOTO_BAND_NAMES),
    title: emptyBands(WORD_BAND_NAMES),
    text: emptyBands(WORD_BAND_NAMES),
    photosByTitle: Object.fromEntries(
      PHOTO_BAND_NAMES.map((name) => [name, emptyBands(WORD_BAND_NAMES)]),
    ),
  };
  for (const item of items) {
    const nearest = nearestOf(
      item,
      others.filter((other) => other.itemId !== item.itemId),
    );
    counts.matchToday[nearest.matchToday] += 1;
    add(counts.photos, photoBand(nearest.photo));
    add(counts.title, wordBand(nearest.title));
    add(counts.text, wordBand(nearest.text));
    const row = counts.photosByTitle[photoBand(nearest.closest.photo)];
    if (row !== undefined) add(row, wordBand(nearest.closest.title));
  }
  return counts;
}

/** The photos of a group of items, by shape: a shop that crops them changes their hashes. */
export interface PhotoShapes {
  photos: number;
  square: number;
  portrait: number;
  landscape: number;
  /** Without a size or without a hash. */
  unread: number;
}

/** The items imports made new on one shop in one way, against the other shops' items. */
export interface NewGroup {
  kind: NewKind;
  items: number;
  /** Carry a code: set on the item, or in its listing's text. */
  withCode: number;
  /** Have no photo with a hash, so no photo can tell. */
  withoutPhotoHash: number;
  /** The seller answered the import's question about them with "It's a different item". */
  saidDifferent: number;
  photoShapes: PhotoShapes;
  /** Against the other shops' items for sale, then their sold items. */
  against: { others: 'for_sale' | 'sold'; candidates: number; nearest: NearestCounts }[];
}

/** The other shops' items among themselves: different garments, so what chance looks like. */
export interface Comparison {
  others: 'for_sale' | 'sold';
  items: number;
  photoShapes: PhotoShapes;
  nearest: NearestCounts;
}

/** The listings that joined an item the account had, by how: what a real pair looks like. */
export interface Joined {
  how: string;
  listings: number;
  /** The listing's title against its item's. */
  title: BandCounts;
  /** The listing's text against the rest of its item's. */
  text: BandCounts;
}

export interface ShopDoubles {
  marketplace: Marketplace;
  /** Items on other shops only: the ones a new item here may be a second copy of. */
  others: { forSale: number; sold: number };
  groups: NewGroup[];
  comparison: Comparison[];
  joined: Joined[];
}

/**
 * The second copies the seller is asked about (docs/features/imports.md, "Second copies"): what
 * the one look found, and how her answers stand.
 */
export interface SecondCopies {
  /** The look of the account's items; `null` when the account is owed none. */
  look: {
    /** When it finished; `null` while the worker has not run it yet. */
    finishedAt: string | null;
    itemsChecked: number;
    itemsAsked: number;
    pairsAsked: number;
  } | null;
  /**
   * Second copies with a question still open, the ones she joined to the item she had first,
   * and the ones she kept apart; each split by whether the copy is for sale or sold.
   */
  items: { open: SecondCopyCount; joined: SecondCopyCount; keptApart: SecondCopyCount };
}

/** Second copies, by what the copy is: a listing for sale, or one that is sold. */
export interface SecondCopyCount {
  forSale: number;
  sold: number;
}

/** What the account holds, to see that nothing moves until she answers. */
export interface AccountTotals {
  /** Every item, by its status (`archived` too). */
  itemsByStatus: Record<string, number>;
  listings: number;
  /** Items with listings on two or more shops: one garment, cross-listed. */
  itemsOnSeveralShops: number;
}

export interface ImportDoubles {
  accountId: string;
  since: string;
  shops: ShopDoubles[];
  secondCopies: SecondCopies;
  account: AccountTotals;
}

/** A listing of an item, as the measure reads it. */
interface LoadedListing {
  marketplace: Marketplace;
  externalListingId: string | null;
  /** Its title as its item would carry it (Depop's have none: the first line of the text). */
  title: string | null;
  words: ReadonlySet<string>;
}

interface LoadedItem extends Garment {
  /** The shops it has a listing on, of any status. */
  marketplaces: ReadonlySet<Marketplace>;
  /** Its own words: the title and the description. */
  ownWords: ReadonlySet<string>;
  listings: readonly LoadedListing[];
  shapes: PhotoShapes;
}

/** Reads the account and measures it; nothing is written. */
export async function importDoubles(
  db: Db,
  query: { accountId: string; since: Date; marketplace?: Marketplace | undefined },
): Promise<ImportDoubles> {
  const { accountId, since } = query;
  const read = await db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => ({
      items: await trx
        .selectFrom('inventory_item')
        .select(['id', 'status', 'client_code', 'title', 'description', 'brand'])
        .where('account_id', '=', accountId)
        .where('status', '<>', 'archived')
        .execute(),
      listings: await trx
        .selectFrom('marketplace_listing')
        .select([
          'item_id',
          'marketplace',
          'external_listing_id',
          'title',
          'description',
          'external_sku',
        ])
        .where('account_id', '=', accountId)
        .execute(),
      photos: await trx
        .selectFrom('photo')
        .select(['item_id', 'phash', 'width', 'height'])
        .where('account_id', '=', accountId)
        .orderBy('position')
        .execute(),
      history: await trx
        .selectFrom('audit_log')
        .select(['item_id', 'action', 'changes'])
        .where('account_id', '=', accountId)
        .where('action', 'in', ['item.imported', 'item.sold_elsewhere', 'listing.imported'])
        .where('created_at', '>=', since)
        .orderBy('created_at')
        .orderBy('id')
        .execute(),
      saidDifferent: await trx
        .selectFrom('listing_import_entry')
        .select('item_id')
        .where('account_id', '=', accountId)
        .where('new_item', '=', true)
        .where('item_id', 'is not', null)
        .execute(),
      look: await trx
        .selectFrom('import_double_pass')
        .select(['finished_at', 'items_checked', 'items_asked', 'pairs_asked'])
        .where('account_id', '=', accountId)
        .executeTakeFirst(),
      pairs: await trx
        .selectFrom('import_double as pair')
        .innerJoin('inventory_item as copy', (join) =>
          join
            .onRef('copy.account_id', '=', 'pair.account_id')
            .onRef('copy.id', '=', 'pair.item_id'),
        )
        .select(['pair.item_id', 'pair.answer', 'copy.status', 'copy.pre_archive_status'])
        .where('pair.account_id', '=', accountId)
        .execute(),
      itemsByStatus: await trx
        .selectFrom('inventory_item')
        .select((eb) => ['status', eb.fn.countAll<string>().as('count')])
        .where('account_id', '=', accountId)
        .groupBy('status')
        .orderBy('status')
        .execute(),
      listingCount: await trx
        .selectFrom('marketplace_listing')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow(),
      severalShops: await trx
        .selectFrom(
          trx
            .selectFrom('marketplace_listing')
            .select('item_id')
            .where('account_id', '=', accountId)
            .groupBy('item_id')
            .having((eb) => eb.fn.count('marketplace').distinct(), '>=', 2)
            .as('cross_listed'),
        )
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow(),
    }));

  const listingsOf = new Map<string, (LoadedListing & { code: string | null })[]>();
  for (const row of read.listings) {
    const held = listingsOf.get(row.item_id) ?? [];
    listingsOf.set(row.item_id, held);
    held.push({
      marketplace: row.marketplace,
      externalListingId: row.external_listing_id,
      title: row.title ?? titleFrom(row.description ?? ''),
      words: titleWords(`${row.title ?? ''} ${row.description ?? ''}`),
      code:
        listingClientCode({
          title: row.title,
          description: row.description,
          sku: row.external_sku,
        })?.code ?? null,
    });
  }
  const photosOf = new Map<string, { hashes: string[]; shapes: PhotoShapes }>();
  for (const row of read.photos) {
    const held = photosOf.get(row.item_id) ?? {
      hashes: [],
      shapes: { photos: 0, square: 0, portrait: 0, landscape: 0, unread: 0 },
    };
    photosOf.set(row.item_id, held);
    held.shapes.photos += 1;
    if (row.phash !== null) held.hashes.push(row.phash);
    held.shapes[row.phash === null ? 'unread' : photoShape(row.width, row.height)] += 1;
  }
  const items = new Map<string, LoadedItem>();
  for (const row of read.items) {
    const listings = listingsOf.get(row.id) ?? [];
    const photos = photosOf.get(row.id);
    const ownWords = titleWords(`${row.title ?? ''} ${row.description ?? ''}`);
    items.set(row.id, {
      itemId: row.id,
      sold: SOLD_STATUSES.includes(row.status),
      clientCode: row.client_code,
      listingCodes: [
        ...new Set(listings.flatMap((held) => (held.code === null ? [] : [held.code]))),
      ],
      title: row.title,
      brand: row.brand,
      photoHashes: photos?.hashes ?? [],
      text: new Set([...ownWords, ...listings.flatMap((held) => [...held.words])]),
      marketplaces: new Set(listings.map((held) => held.marketplace)),
      ownWords,
      listings,
      shapes: photos?.shapes ?? { photos: 0, square: 0, portrait: 0, landscape: 0, unread: 0 },
    });
  }

  const soldOutside = new Set(
    read.history.flatMap((row) =>
      row.action === 'item.sold_elsewhere' && row.item_id !== null ? [row.item_id] : [],
    ),
  );
  const saidDifferent = new Set(read.saidDifferent.map((row) => row.item_id));
  const made = new Map<Marketplace, Record<NewKind, LoadedItem[]>>();
  const joined = new Map<Marketplace, Map<string, Joined>>();
  for (const row of read.history) {
    const marketplace = marketplaceOf(row.changes);
    const item = row.item_id === null ? undefined : items.get(row.item_id);
    if (marketplace === null || item === undefined) continue;
    if (query.marketplace !== undefined && marketplace !== query.marketplace) continue;
    if (row.action === 'item.imported') {
      const kind: NewKind =
        row.changes['sold'] !== true
          ? 'for_sale'
          : soldOutside.has(item.itemId)
            ? 'sold_outside'
            : 'sold';
      const groups = made.get(marketplace) ?? { for_sale: [], sold: [], sold_outside: [] };
      made.set(marketplace, groups);
      if (!groups[kind].includes(item)) groups[kind].push(item);
    } else if (row.action === 'listing.imported') {
      const match = row.changes['match'];
      const how = typeof match === 'string' && match in JOINED_WORDS ? match : 'other';
      const external = row.changes['externalListingId'];
      const listing = item.listings.find(
        (held) =>
          held.marketplace === marketplace &&
          typeof external === 'string' &&
          held.externalListingId === external,
      );
      if (listing === undefined) continue;
      const byHow = joined.get(marketplace) ?? new Map<string, Joined>();
      joined.set(marketplace, byHow);
      const counts = byHow.get(how) ?? {
        how,
        listings: 0,
        title: emptyBands(WORD_BAND_NAMES),
        text: emptyBands(WORD_BAND_NAMES),
      };
      byHow.set(how, counts);
      counts.listings += 1;
      add(
        counts.title,
        wordBand(titleSimilarity(titleWords(listing.title), titleWords(item.title))),
      );
      // The rest of the item: its own words and its other listings', without this listing's.
      const rest = new Set([
        ...item.ownWords,
        ...item.listings.flatMap((held) => (held === listing ? [] : [...held.words])),
      ]);
      add(counts.text, wordBand(titleSimilarity(listing.words, rest)));
    }
  }

  const shops = [...new Set([...made.keys(), ...joined.keys()])]
    .sort((a, b) => MARKETPLACES.indexOf(a) - MARKETPLACES.indexOf(b))
    .map((marketplace): ShopDoubles => {
      // On other shops only: a garment has one listing per shop, so an item with a listing here
      // is not the one a new item here doubles.
      const elsewhere = [...items.values()].filter(
        (item) => item.marketplaces.size > 0 && !item.marketplaces.has(marketplace),
      );
      const pools = [
        { others: 'for_sale' as const, items: elsewhere.filter((item) => !item.sold) },
        { others: 'sold' as const, items: elsewhere.filter((item) => item.sold) },
      ];
      const groups = made.get(marketplace) ?? { for_sale: [], sold: [], sold_outside: [] };
      return {
        marketplace,
        others: { forSale: pools[0]?.items.length ?? 0, sold: pools[1]?.items.length ?? 0 },
        groups: NEW_KINDS.flatMap((kind): NewGroup[] => {
          const group = groups[kind];
          if (group.length === 0) return [];
          return [
            {
              kind,
              items: group.length,
              withCode: group.filter((item) => candidateCode(item) !== null).length,
              withoutPhotoHash: group.filter((item) => item.photoHashes.length === 0).length,
              saidDifferent: group.filter((item) => saidDifferent.has(item.itemId)).length,
              photoShapes: shapesOf(group),
              against: pools.map((pool) => ({
                others: pool.others,
                candidates: pool.items.length,
                nearest: nearestCounts(group, pool.items),
              })),
            },
          ];
        }),
        comparison: pools.map((pool) => ({
          others: pool.others,
          items: pool.items.length,
          photoShapes: shapesOf(pool.items),
          nearest: nearestCounts(pool.items, pool.items),
        })),
        joined: [...(joined.get(marketplace)?.values() ?? [])].sort((a, b) =>
          a.how.localeCompare(b.how),
        ),
      };
    });
  // A second copy is joined when one of its pairs is, open while any is unanswered, else kept
  // apart; and sold when it is, or was when its listing joined the item she had first.
  const counts: SecondCopies['items'] = {
    open: { forSale: 0, sold: 0 },
    joined: { forSale: 0, sold: 0 },
    keptApart: { forSale: 0, sold: 0 },
  };
  for (const pairs of Map.groupBy(read.pairs, (pair) => pair.item_id).values()) {
    const [copy] = pairs;
    if (copy === undefined) continue;
    const state = pairs.some((pair) => pair.answer === 'same')
      ? 'joined'
      : pairs.some((pair) => pair.answer === null)
        ? 'open'
        : 'keptApart';
    const was = copy.status === 'archived' ? copy.pre_archive_status : copy.status;
    counts[state][was !== null && SOLD_STATUSES.includes(was) ? 'sold' : 'forSale'] += 1;
  }
  return {
    accountId,
    since: since.toISOString(),
    shops,
    secondCopies: {
      look:
        read.look === undefined
          ? null
          : {
              finishedAt: read.look.finished_at?.toISOString() ?? null,
              itemsChecked: read.look.items_checked,
              itemsAsked: read.look.items_asked,
              pairsAsked: read.look.pairs_asked,
            },
      items: counts,
    },
    account: {
      itemsByStatus: Object.fromEntries(
        read.itemsByStatus.map((row) => [row.status, Number(row.count)]),
      ),
      listings: Number(read.listingCount.count),
      itemsOnSeveralShops: Number(read.severalShops.count),
    },
  };
}

function marketplaceOf(changes: JsonObject): Marketplace | null {
  const value = changes['marketplace'];
  return typeof value === 'string' && (MARKETPLACES as readonly string[]).includes(value)
    ? (value as Marketplace)
    : null;
}

/** Square within 2 in 100, else upright or on its side. */
function photoShape(
  width: number | null,
  height: number | null,
): 'square' | 'portrait' | 'landscape' | 'unread' {
  if (width === null || height === null || width < 1 || height < 1) return 'unread';
  if (Math.abs(width - height) / Math.max(width, height) <= 0.02) return 'square';
  return height > width ? 'portrait' : 'landscape';
}

function shapesOf(items: readonly LoadedItem[]): PhotoShapes {
  const total: PhotoShapes = { photos: 0, square: 0, portrait: 0, landscape: 0, unread: 0 };
  for (const item of items) {
    for (const key of Object.keys(total) as (keyof PhotoShapes)[]) total[key] += item.shapes[key];
  }
  return total;
}

function percent(share: number): number {
  return Math.round(share * 100);
}

export async function runImportDoublesCommand(
  command: ImportDoublesCommand,
  context: CommandContext,
): Promise<void> {
  const { db, write } = context;
  const account = await db
    .selectFrom('account')
    .select('id')
    .where('id', '=', command.accountId)
    .executeTakeFirst();
  if (account === undefined) throw new CommandError(`no account ${command.accountId}`);
  const report = await importDoubles(db, command);
  write(command.json ? `${JSON.stringify(report, null, 2)}\n` : reportText(report));
}

function bandLine(counts: BandCounts, names: readonly string[]): string {
  return names.map((name) => `${name}: ${formatCount(counts[name] ?? 0)}`).join('   ');
}

function shapesLine(shapes: PhotoShapes): string {
  return (
    `${formatQuantity(shapes.photos, 'photo')}: ${formatCount(shapes.square)} square, ` +
    `${formatCount(shapes.portrait)} upright, ${formatCount(shapes.landscape)} on their side, ` +
    `${formatCount(shapes.unread)} with no size or hash`
  );
}

function nearestLines(nearest: NearestCounts, indent: string): string[] {
  const table = formatTable(
    ['photos \\ title', ...WORD_BAND_NAMES],
    PHOTO_BAND_NAMES.map((photo) => [
      photo,
      ...WORD_BAND_NAMES.map((title) => formatCount(nearest.photosByTitle[photo]?.[title] ?? 0)),
    ]),
    WORD_BAND_NAMES.map((_, index) => index + 1),
  );
  return [
    `the match today says: ${MATCH_TODAY.map(
      (says) => `${formatCount(nearest.matchToday[says])} ${MATCH_TODAY_WORDS[says]}`,
    ).join(', ')}`,
    `closest photos  ${bandLine(nearest.photos, PHOTO_BAND_NAMES)}`,
    `closest title   ${bandLine(nearest.title, WORD_BAND_NAMES)}`,
    `closest text    ${bandLine(nearest.text, WORD_BAND_NAMES)}`,
    'photos by title, at the one closest item of each:',
    ...table.split('\n').map((line) => `  ${line}`),
  ].map((line) => `${indent}${line}`);
}

function othersWords(others: 'for_sale' | 'sold', count: number): string {
  return others === 'for_sale'
    ? `${formatQuantity(count, 'item')} for sale on other shops only`
    : `${formatQuantity(count, 'sold item')} on other shops only`;
}

function reportText(report: ImportDoubles): string {
  const lines: string[] = [
    `Items that imports made new since ${report.since}, account ${report.accountId}. Counts only.`,
    '',
    `Photos: the bits between the closest pair of photos (0-${String(SAME_PHOTO_BITS)} the same ` +
      `photo, up to ${String(ALIKE_PHOTO_BITS)} alike: the match's two bars; 64 bits in all).`,
    `Title: the share of telling words two titles have in common (${String(percent(NEARLY_SAME_TITLE))}%+ ` +
      `nearly the same title, ${String(percent(SAME_TITLE))}%+ the same thing: the match's two bars).`,
    "Text: the same share over every word of the title, the description, and the listings' text.",
  ];
  if (report.shops.length === 0) {
    lines.push('', 'No import made or joined an item since then.');
  }
  for (const shop of report.shops) {
    const name = MARKETPLACE_NAMES[shop.marketplace];
    lines.push('', `== ${name} ==`);
    if (shop.groups.length === 0) lines.push('', 'No import made a new item here since then.');
    for (const group of shop.groups) {
      lines.push(
        '',
        `New on ${name}, ${KIND_WORDS[group.kind]}: ${formatQuantity(group.items, 'item')}. ` +
          `${formatCount(group.withCode)} carry a code, ` +
          `${formatCount(group.withoutPhotoHash)} have no photo to compare, ` +
          `${formatCount(group.saidDifferent)} she said are a different item.`,
        `  ${shapesLine(group.photoShapes)}`,
      );
      for (const against of group.against) {
        lines.push(
          '',
          `  Each one's nearest among the ${othersWords(against.others, against.candidates)}:`,
          ...nearestLines(against.nearest, '    '),
        );
      }
    }
    lines.push('', `For comparison, different garments: the items on other shops only, each`);
    lines.push('against the rest of them.');
    for (const comparison of shop.comparison) {
      lines.push(
        '',
        `  The ${othersWords(comparison.others, comparison.items)}:`,
        `    ${shapesLine(comparison.photoShapes)}`,
        ...nearestLines(comparison.nearest, '    '),
      );
    }
    const joinedTotal = shop.joined.reduce((sum, joined) => sum + joined.listings, 0);
    lines.push(
      '',
      `For comparison, the same garment: ${formatQuantity(joinedTotal, `${name} listing`)} joined ` +
        'an item since then.',
    );
    for (const joined of shop.joined) {
      lines.push(
        '',
        `  ${formatQuantity(joined.listings, 'listing')} ${JOINED_WORDS[joined.how] ?? 'in another way'}:`,
        `    its title against its item's   ${bandLine(joined.title, WORD_BAND_NAMES)}`,
        `    its text against its item's    ${bandLine(joined.text, WORD_BAND_NAMES)}`,
      );
    }
  }
  const { look, items } = report.secondCopies;
  const split = (count: SecondCopyCount) =>
    `${formatCount(count.forSale + count.sold)} (${formatCount(count.forSale)} for sale, ` +
    `${formatCount(count.sold)} sold)`;
  const statuses = Object.entries(report.account.itemsByStatus);
  const totalItems = statuses.reduce((sum, [, count]) => sum + count, 0);
  const byStatus = statuses
    .map(([status, count]) => `${formatCount(count)} ${status.replaceAll('_', ' ')}`)
    .join(', ');
  lines.push(
    '',
    '== Second copies she is asked about ==',
    '',
    look === null
      ? 'This account is owed no look for second copies.'
      : look.finishedAt === null
        ? 'The look for second copies has not run yet.'
        : `The look finished at ${look.finishedAt}: ${formatQuantity(look.itemsChecked, 'item')} ` +
          `an import made and she never touched, ${formatCount(look.itemsAsked)} that may be an ` +
          `item she had first, ${formatQuantity(look.pairsAsked, 'pair')} asked about.`,
    `Her answers: ${split(items.open)} still open, ${split(items.joined)} joined, ` +
      `${split(items.keptApart)} kept apart.`,
    '',
    "== The account's totals ==",
    '',
    `Items: ${formatCount(totalItems)}${byStatus === '' ? '' : ` (${byStatus})`}. ` +
      `Listings: ${formatCount(report.account.listings)}. ` +
      `Items on two or more shops: ${formatCount(report.account.itemsOnSeveralShops)}.`,
    '',
  );
  return lines.join('\n');
}
