/**
 * `import-ties` (docs/features/imports.md, "Measuring ties"): what ties an item an import made
 * to a listing Listora holds without its id on the shop. A seller who posts a listing by hand
 * from Listora's task leaves Listora holding that listing with no shop id; when the shop's own
 * listing is read later and nothing ties the two, it comes in as a second item. This command
 * measures, on one account, which ties would have told: for the items imports made since a
 * time, on each shop, it sets every one against every held listing of that shop and counts how
 * many find exactly one held listing, none, and more than one, by each tie and by two ties
 * together (words, her code, price, size, number of photos, photo fingerprints, and the time
 * between her confirming the task and the listing appearing in an import).
 *
 * It reads only, in a read-only transaction, and every line it prints is a kind, a count, or a
 * time: no title, text, price, code, size, or name is ever printed, and the account is named by
 * its id. It changes no behaviour: the rules themselves are in @listora/imports.
 */
import { MARKETPLACES, type Db, type JsonObject, type Marketplace } from '@listora/db';
import {
  ALIKE_PHOTO_BITS,
  closestPhotos,
  listingClientCode,
  NEAR_PHOTO_BITS,
  nearlySameWords,
  SAME_PHOTO_BITS,
  SAME_TITLE,
  sameWords,
  titleSimilarity,
  titleWords,
} from '@listora/imports';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';
import { formatCount, formatTable } from './format.ts';

type ImportTiesCommand = Extract<Command, { name: 'import-ties' }>;

/** A listing Listora holds with no id on the shop, with what Listora holds of it and its item. */
interface HeldListing {
  itemId: string;
  /** The listing's own text, its item's text, and its item's title and text. */
  texts: readonly [own: string | null, item: string | null, titled: string | null];
  price: number | null;
  size: string | null;
  /** The code its item has now, and the code the listing stores. */
  itemCode: string | null;
  storedCode: string | null;
  /** When she confirmed the by-hand task. */
  confirmedAt: Date | null;
  itemCreatedAt: Date;
  photos: readonly string[];
  photoCount: number;
}

/** A listing with its id on the shop whose item an import made. */
interface MadeListing {
  itemId: string;
  /** The text the shop showed at the last read that kept it, or else the text stored for it. */
  text: string | null;
  price: number | null;
  size: string | null;
  /** The code its text or its SKU line names. */
  code: string | null;
  /** When an import first had it. */
  appearedAt: Date;
  lastReadAt: Date | null;
  itemCreatedAt: Date;
  photos: readonly string[];
  photoCount: number;
  sold: boolean;
}

/** Fewest telling words either text needs before half of them shared says anything. */
const MIN_WORDS_FOR_HALF = 3;
/** One photograph cropped two ways can be further apart than the match's widest bar. */
const FAR_PHOTO_BITS = 24;

const spaced = (text: string | null): string =>
  (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The very text, the code line and all. */
function veryText(held: string | null, shown: string | null): boolean {
  const text = spaced(held);
  return text !== '' && text === spaced(shown);
}

/** At least half of the shorter text's telling words are in the other. */
function halfTheWords(held: string | null, shown: string | null): boolean {
  const a = titleWords(held);
  const b = titleWords(shown);
  if (a.size < MIN_WORDS_FOR_HALF || b.size < MIN_WORDS_FOR_HALF) return false;
  return titleSimilarity(a, b) >= SAME_TITLE;
}

const sized = (size: string | null): string =>
  (size ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function photosWithin(bits: number): (made: MadeListing, held: HeldListing) => boolean {
  return (made, held) => {
    const closest = closestPhotos(made.photos, held.photos);
    return closest !== null && closest <= bits;
  };
}

function appearedWithin(minutes: number): (made: MadeListing, held: HeldListing) => boolean {
  return (made, held) =>
    held.confirmedAt !== null &&
    Math.abs(made.appearedAt.getTime() - held.confirmedAt.getTime()) <= minutes * 60_000;
}

type Tie = (made: MadeListing, held: HeldListing) => boolean;

const HELD_TEXTS = ["the held listing's own text", "its item's text", "its item's title and text"];

function eachHeldText(
  name: string,
  alike: (held: string | null, shown: string | null) => boolean,
): { name: string; tie: Tie }[] {
  return [
    ...HELD_TEXTS.map((text, index) => ({
      name: `${name}: ${text}`,
      tie: (made: MadeListing, held: HeldListing) => alike(held.texts[index] ?? null, made.text),
    })),
    {
      name: `${name}: any of the three`,
      tie: (made: MadeListing, held: HeldListing) =>
        held.texts.some((text) => alike(text, made.text)),
    },
  ];
}

/** Every tie measured alone, in the order printed. */
export const TIES: readonly { name: string; tie: Tie }[] = [
  {
    name: 'the very text, code line and all',
    tie: (made, held) => veryText(held.texts[0], made.text),
  },
  ...eachHeldText('same words, code lines left out', sameWords),
  ...eachHeldText('nearly the same words', nearlySameWords),
  ...eachHeldText('half the words', halfTheWords),
  {
    name: "its code is the held listing's item's code",
    tie: (made, held) => made.code !== null && made.code === held.itemCode,
  },
  {
    name: 'its code is the code the held listing stores',
    tie: (made, held) => made.code !== null && made.code === held.storedCode,
  },
  { name: 'same price', tie: (made, held) => made.price !== null && made.price === held.price },
  {
    name: 'same size',
    tie: (made, held) => sized(made.size) !== '' && sized(made.size) === sized(held.size),
  },
  {
    name: 'same number of photos',
    tie: (made, held) => made.photoCount > 0 && made.photoCount === held.photoCount,
  },
  { name: `a photo within ${String(SAME_PHOTO_BITS)} bits`, tie: photosWithin(SAME_PHOTO_BITS) },
  { name: `a photo within ${String(ALIKE_PHOTO_BITS)} bits`, tie: photosWithin(ALIKE_PHOTO_BITS) },
  { name: `a photo within ${String(NEAR_PHOTO_BITS)} bits`, tie: photosWithin(NEAR_PHOTO_BITS) },
  { name: `a photo within ${String(FAR_PHOTO_BITS)} bits`, tie: photosWithin(FAR_PHOTO_BITS) },
  { name: 'in an import within 1 hour of her confirming', tie: appearedWithin(60) },
  { name: 'in an import within 24 hours of her confirming', tie: appearedWithin(24 * 60) },
  { name: 'in an import within 7 days of her confirming', tie: appearedWithin(7 * 24 * 60) },
];

/** The ties also measured two together; two of one kind (two word ties) are never paired. */
const PAIRED: readonly { name: string; kind: string }[] = [
  { name: 'nearly the same words: any of the three', kind: 'words' },
  { name: 'half the words: any of the three', kind: 'words' },
  { name: 'same price', kind: 'price' },
  { name: 'same size', kind: 'size' },
  { name: 'same number of photos', kind: 'count' },
  { name: `a photo within ${String(ALIKE_PHOTO_BITS)} bits`, kind: 'photo' },
  { name: `a photo within ${String(FAR_PHOTO_BITS)} bits`, kind: 'photo' },
  { name: 'in an import within 24 hours of her confirming', kind: 'time' },
];

/** How many of the made listings a tie finds one held listing for, none, and several. */
export interface TieCounts {
  name: string;
  one: number;
  none: number;
  more: number;
  /** How many held listings the ones that found exactly one name between them. */
  heldNamed: number;
}

export interface ShopTies {
  marketplace: Marketplace;
  held: {
    listings: number;
    withOwnText: number;
    withItemText: number;
    withPrice: number;
    withSize: number;
    withPhotoFingerprints: number;
    confirmedByHer: number;
  };
  made: {
    listings: number;
    withText: number;
    withPrice: number;
    withSize: number;
    withPhotoFingerprints: number;
    withCode: number;
    sold: number;
    /** The oldest and the newest of the times an import last read them. */
    lastReadFrom: string | null;
    lastReadTo: string | null;
  };
  ties: TieCounts[];
  pairs: TieCounts[];
  /**
   * What the import's question leaves over today: the made listings whose words are not (even
   * nearly) those of any held listing's own text, set against the held listings no made
   * listing's words are those of, by the same ties.
   */
  left: { made: number; held: number; ties: TieCounts[]; pairs: TieCounts[] };
  /**
   * The minutes between her confirming and the listing appearing in an import, for each made
   * listing's nearest held listing: the least, the middle one, and the most.
   */
  minutes: { least: number; middle: number; most: number } | null;
}

export interface ImportTies {
  accountId: string;
  since: string;
  shops: ShopTies[];
}

/** As the import's own rule: a held listing of another item that was there before it. */
function comparable(listing: MadeListing, row: HeldListing): boolean {
  return (
    row.itemId !== listing.itemId && row.itemCreatedAt.getTime() <= listing.itemCreatedAt.getTime()
  );
}

function tieCounts(made: readonly MadeListing[], held: readonly HeldListing[]): TieCounts[] {
  return TIES.map((entry) => count(entry.name, entry.tie, made, held));
}

function pairCounts(made: readonly MadeListing[], held: readonly HeldListing[]): TieCounts[] {
  const tie = (name: string): Tie =>
    TIES.find((entry) => entry.name === name)?.tie ?? (() => false);
  const pairs: TieCounts[] = [];
  for (const [index, first] of PAIRED.entries()) {
    for (const second of PAIRED.slice(index + 1)) {
      if (first.kind === second.kind) continue;
      const [a, b] = [tie(first.name), tie(second.name)];
      pairs.push(count(`${first.name} + ${second.name}`, (m, h) => a(m, h) && b(m, h), made, held));
    }
  }
  return pairs;
}

function count(name: string, tie: Tie, made: readonly MadeListing[], held: readonly HeldListing[]) {
  const counts: TieCounts = { name, one: 0, none: 0, more: 0, heldNamed: 0 };
  const named = new Set<string>();
  for (const listing of made) {
    const found = held.filter((row) => comparable(listing, row) && tie(listing, row));
    const items = new Set(found.map((row) => row.itemId));
    if (items.size === 0) counts.none += 1;
    else if (items.size > 1) counts.more += 1;
    else {
      counts.one += 1;
      for (const item of items) named.add(item);
    }
  }
  counts.heldNamed = named.size;
  return counts;
}

/** Reads the measure; nothing is written. */
export async function importTies(
  db: Db,
  query: { accountId: string; since: Date; marketplace?: Marketplace | undefined },
): Promise<ImportTies> {
  const { accountId, since } = query;
  const shops = query.marketplace === undefined ? MARKETPLACES : [query.marketplace];
  return db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => {
      const heldRows = await trx
        .selectFrom('marketplace_listing as listing')
        .innerJoin('inventory_item as item', (join) =>
          join
            .onRef('item.account_id', '=', 'listing.account_id')
            .onRef('item.id', '=', 'listing.item_id'),
        )
        .select([
          'listing.marketplace',
          'listing.item_id',
          'listing.description as own',
          'listing.price_cents',
          'listing.external_sku',
          'listing.user_confirmed_at',
          'item.title',
          'item.description',
          'item.list_price_cents',
          'item.size_label',
          'item.client_code',
          'item.created_at',
        ])
        .where('listing.account_id', '=', accountId)
        .where('listing.marketplace', 'in', shops)
        .where('listing.status', 'in', ['active', 'unknown'])
        .where('listing.external_listing_id', 'is', null)
        .where('listing.pending_external_listing_id', 'is', null)
        .where('listing.shop_unlinked_at', 'is', null)
        .where('item.status', '<>', 'archived')
        .execute();
      // The listings with a shop id whose item an import made since then and she never made.
      const madeRows = await trx
        .selectFrom('marketplace_listing as listing')
        .innerJoin('inventory_item as item', (join) =>
          join
            .onRef('item.account_id', '=', 'listing.account_id')
            .onRef('item.id', '=', 'listing.item_id'),
        )
        .select((eb) => [
          'listing.marketplace',
          'listing.item_id',
          'listing.title as listing_title',
          'listing.description as stored',
          'listing.remote_snapshot',
          'listing.price_cents',
          'listing.external_sku',
          'listing.listed_at',
          'listing.created_at as listing_created_at',
          'listing.last_verified_at',
          'item.size_label',
          'item.created_at',
          eb
            .exists(
              eb
                .selectFrom('sale_item')
                .select('sale_item.id')
                .whereRef('sale_item.account_id', '=', 'item.account_id')
                .whereRef('sale_item.item_id', '=', 'item.id'),
            )
            .as('sold'),
        ])
        .where('listing.account_id', '=', accountId)
        .where('listing.marketplace', 'in', shops)
        .where('listing.external_listing_id', 'is not', null)
        .where('item.status', '<>', 'archived')
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('audit_log as made')
              .select('made.id')
              .whereRef('made.account_id', '=', 'item.account_id')
              .whereRef('made.item_id', '=', 'item.id')
              .where('made.action', '=', 'item.imported')
              .where('made.created_at', '>=', since),
          ),
        )
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('audit_log as hers')
                .select('hers.id')
                .whereRef('hers.account_id', '=', 'item.account_id')
                .whereRef('hers.item_id', '=', 'item.id')
                .where('hers.action', '=', 'item.created'),
            ),
          ),
        )
        .execute();
      const itemIds = [...new Set([...heldRows, ...madeRows].map((row) => row.item_id))];
      const photoRows =
        itemIds.length === 0
          ? []
          : await trx
              .selectFrom('photo')
              .select(['item_id', 'phash'])
              .where('account_id', '=', accountId)
              .where('item_id', 'in', itemIds)
              .execute();
      const photosOf = (itemId: string) => {
        const rows = photoRows.filter((row) => row.item_id === itemId);
        return {
          photos: rows.flatMap((row) => (row.phash === null ? [] : [row.phash])),
          photoCount: rows.length,
        };
      };
      const shown = (snapshot: JsonObject | null, key: string): unknown => snapshot?.[key];
      const result: ShopTies[] = [];
      for (const marketplace of shops) {
        const held: HeldListing[] = heldRows
          .filter((row) => row.marketplace === marketplace)
          .map((row) => ({
            itemId: row.item_id,
            texts: [
              row.own,
              row.description,
              row.title === null && row.description === null
                ? null
                : `${row.title ?? ''}\n${row.description ?? ''}`,
            ],
            price: row.price_cents ?? row.list_price_cents,
            size: row.size_label,
            itemCode: row.client_code,
            storedCode: row.external_sku,
            confirmedAt: row.user_confirmed_at,
            itemCreatedAt: row.created_at,
            ...photosOf(row.item_id),
          }));
        const made: MadeListing[] = madeRows
          .filter((row) => row.marketplace === marketplace)
          .map((row) => {
            const text = shown(row.remote_snapshot, 'description');
            const price = shown(row.remote_snapshot, 'priceCents');
            const description = typeof text === 'string' ? text : row.stored;
            return {
              itemId: row.item_id,
              text: description,
              price: typeof price === 'number' ? price : row.price_cents,
              size: row.size_label,
              code:
                listingClientCode({
                  title: row.listing_title,
                  description,
                  sku: row.external_sku,
                })?.code ?? null,
              appearedAt: row.listed_at ?? row.listing_created_at,
              lastReadAt: row.last_verified_at,
              itemCreatedAt: row.created_at,
              sold: Boolean(row.sold),
              ...photosOf(row.item_id),
            };
          });
        if (held.length === 0 && made.length === 0) continue;
        // What the import's question asks by today: a held listing whose own text is the
        // listing's words, or nearly. What that leaves over is measured again by itself.
        const asked = (listing: MadeListing, row: HeldListing): boolean =>
          comparable(listing, row) &&
          (sameWords(row.texts[0], listing.text) || nearlySameWords(row.texts[0], listing.text));
        const madeLeft = made.filter((listing) => !held.some((row) => asked(listing, row)));
        const heldLeft = held.filter((row) => !made.some((listing) => asked(listing, row)));
        const gaps = made
          .flatMap((listing) => {
            const minutes = held.flatMap((row) =>
              row.confirmedAt === null || row.itemId === listing.itemId
                ? []
                : [Math.abs(listing.appearedAt.getTime() - row.confirmedAt.getTime()) / 60_000],
            );
            return minutes.length === 0 ? [] : [Math.round(Math.min(...minutes))];
          })
          .sort((a, b) => a - b);
        const reads = made
          .flatMap((listing) => (listing.lastReadAt === null ? [] : [listing.lastReadAt.getTime()]))
          .sort((a, b) => a - b);
        const at = (time: number | undefined) =>
          time === undefined ? null : new Date(time).toISOString();
        result.push({
          marketplace,
          held: {
            listings: held.length,
            withOwnText: held.filter((row) => titleWords(row.texts[0]).size > 0).length,
            withItemText: held.filter((row) => titleWords(row.texts[1]).size > 0).length,
            withPrice: held.filter((row) => row.price !== null).length,
            withSize: held.filter((row) => sized(row.size) !== '').length,
            withPhotoFingerprints: held.filter((row) => row.photos.length > 0).length,
            confirmedByHer: held.filter((row) => row.confirmedAt !== null).length,
          },
          made: {
            listings: made.length,
            withText: made.filter((row) => titleWords(row.text).size > 0).length,
            withPrice: made.filter((row) => row.price !== null).length,
            withSize: made.filter((row) => sized(row.size) !== '').length,
            withPhotoFingerprints: made.filter((row) => row.photos.length > 0).length,
            withCode: made.filter((row) => row.code !== null).length,
            sold: made.filter((row) => row.sold).length,
            lastReadFrom: at(reads[0]),
            lastReadTo: at(reads.at(-1)),
          },
          ties: tieCounts(made, held),
          pairs: pairCounts(made, held),
          left: {
            made: madeLeft.length,
            held: heldLeft.length,
            ties: tieCounts(madeLeft, heldLeft),
            pairs: pairCounts(madeLeft, heldLeft),
          },
          minutes:
            gaps.length === 0
              ? null
              : {
                  least: gaps[0] ?? 0,
                  middle: gaps[Math.floor(gaps.length / 2)] ?? 0,
                  most: gaps.at(-1) ?? 0,
                },
        });
      }
      return { accountId, since: since.toISOString(), shops: result };
    });
}

export async function runImportTiesCommand(
  command: ImportTiesCommand,
  context: CommandContext,
): Promise<void> {
  const { db, write } = context;
  const account = await db
    .selectFrom('account')
    .select('id')
    .where('id', '=', command.accountId)
    .executeTakeFirst();
  if (account === undefined) throw new CommandError(`no account ${command.accountId}`);
  const report = await importTies(db, command);
  write(command.json ? `${JSON.stringify(report, null, 2)}\n` : reportText(report));
}

const TIE_HEADERS = ['tie', 'exactly one', 'none', 'more than one', 'held listings named'];

function tieTable(rows: readonly TieCounts[]): string {
  return formatTable(
    TIE_HEADERS,
    rows.map((row) => [
      row.name,
      formatCount(row.one),
      formatCount(row.none),
      formatCount(row.more),
      formatCount(row.heldNamed),
    ]),
    [1, 2, 3, 4],
  );
}

function reportText(report: ImportTies): string {
  const lines = [
    `What ties the items imports made since ${report.since} to the listings Listora holds with no id on the shop, account ${report.accountId}. Counts only.`,
  ];
  if (report.shops.length === 0) {
    lines.push('', 'No import made an item since then, and Listora holds no listing with no id.');
  }
  for (const shop of report.shops) {
    const { held, made } = shop;
    lines.push(
      '',
      `== ${MARKETPLACE_NAMES[shop.marketplace]} ==`,
      `Listings Listora holds with no id on the shop: ${formatCount(held.listings)} (a text of their own: ${formatCount(held.withOwnText)}, an item with a text: ${formatCount(held.withItemText)}, a price: ${formatCount(held.withPrice)}, a size: ${formatCount(held.withSize)}, photo fingerprints: ${formatCount(held.withPhotoFingerprints)}, confirmed by her: ${formatCount(held.confirmedByHer)}).`,
      `Listings of items imports made since then: ${formatCount(made.listings)} (a text kept: ${formatCount(made.withText)}, a price: ${formatCount(made.withPrice)}, a size: ${formatCount(made.withSize)}, photo fingerprints: ${formatCount(made.withPhotoFingerprints)}, a code: ${formatCount(made.withCode)}, with a sale: ${formatCount(made.sold)}).`,
      made.lastReadFrom === null
        ? 'No import has read them again.'
        : `An import last read them between ${made.lastReadFrom} and ${made.lastReadTo ?? made.lastReadFrom}.`,
      shop.minutes === null
        ? 'No held listing was confirmed by her, so no time between the two is known.'
        : `Minutes between her confirming and the listing appearing in an import, for each one's nearest held listing: least ${formatCount(shop.minutes.least)}, middle ${formatCount(shop.minutes.middle)}, most ${formatCount(shop.minutes.most)}.`,
      '',
      'How many of them each tie finds one held listing for, none, and more than one:',
      tieTable(shop.ties),
      '',
      'Two ties together:',
      tieTable(shop.pairs),
      '',
      `Left over by the question the import asks today (a held listing whose own text is the listing's words, or nearly): ${formatCount(shop.left.made)} of them, and ${formatCount(shop.left.held)} held listings none of them names.`,
      ...(shop.left.made === 0 || shop.left.held === 0
        ? []
        : [
            'Those against those, by each tie:',
            tieTable(shop.left.ties),
            '',
            'And by two ties together:',
            tieTable(shop.left.pairs),
          ]),
    );
  }
  return `${lines.join('\n')}\n`;
}
