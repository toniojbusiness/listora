/**
 * `import-posts` (docs/features/imports.md, "Measuring posts that did not go up"): what the
 * tie of a post that did not go up would ask. When Listora's own post of an item to a shop
 * fails, or waits for the seller to post it by hand and she never confirms it, and she then
 * posts the garment on the shop herself, the shop's listing comes in as a second item. This
 * command counts, on one account and per shop, the items with such a post, the listings of
 * items imports made that came in after one, and for how many of those the seller would be
 * asked whether it is one of those items, with how many items offered.
 *
 * It asks the same code the import asks (`afterPostNotUp` in @listora/imports), in a
 * read-only transaction, and every line it prints is a kind, a count, or a time: no title,
 * text, price, code, size, or name is ever printed, and the account is named by its id. It
 * changes no behaviour and writes nothing.
 */
import { MARKETPLACES, type Db, type Marketplace } from '@listora/db';
import { afterPostNotUp, lastShownText, postsItMayBe, postsNotUp } from '@listora/imports';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';
import { formatCount } from './format.ts';

type ImportPostsCommand = Extract<Command, { name: 'import-posts' }>;

/** The most items one question offers (`MAX_CANDIDATES` in @listora/imports). */
const MOST_OFFERED = 3;

/** One shop's posts that did not go up, and what the listings that came in after would be asked. */
export interface ShopPosts {
  marketplace: Marketplace;
  posts: {
    /** Items with a post there that did not go up, and no listing there. */
    items: number;
    /** Listora's own post failed. */
    failed: number;
    /** It went to her to post by hand, and she has not confirmed it, or dismissed the task. */
    byHand: number;
    /** When the first and the last of them were asked for, and last tried. */
    askedFrom: string | null;
    askedTo: string | null;
    lastTriedFrom: string | null;
    lastTriedTo: string | null;
  };
  listings: {
    /** Listings with their id on the shop whose item an import made and she still has. */
    ofImportedItems: number;
    /** Of those: came in after one of the posts was asked for and within a week of its last try. */
    afterAPost: number;
    /** Of those: a code or words tie it to a listing Listora holds without its id; asked by that. */
    tiedToHeld: number;
    /** Of those: she already said it is a different item than each item it could be. */
    saidDifferent: number;
    /** Of those: she would be asked whether it is one of the items with such a post. */
    asked: number;
    /** Of the asked: a question about it is open already, so the items are added to it. */
    askedWithOpenQuestion: number;
    /** Of the asked: how many items the question offers. */
    offeredOne: number;
    offeredTwo: number;
    offeredThree: number;
    /** Of the asked: more than three items it could be, so the three nearest in time are offered. */
    moreToChooseFrom: number;
  };
  /** Items with such a post that a question would offer, and those no listing came in after. */
  itemsOffered: number;
  itemsNotOffered: number;
}

/** The whole report: counts and times only. */
export interface ImportPosts {
  accountId: string;
  shops: ShopPosts[];
}

const span = (times: readonly Date[], pick: (...values: number[]) => number): string | null =>
  times.length === 0 ? null : new Date(pick(...times.map((time) => time.getTime()))).toISOString();

/** What the tie of a post that did not go up would ask on the account, shop by shop. */
export async function importPosts(
  db: Db,
  query: { accountId: string; marketplace?: Marketplace | undefined },
): Promise<ImportPosts> {
  const { accountId } = query;
  const marketplaces = query.marketplace === undefined ? MARKETPLACES : [query.marketplace];
  return db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => {
      const shops: ShopPosts[] = [];
      for (const marketplace of marketplaces) {
        const posts = await postsNotUp(trx, accountId, marketplace);
        // The shop's listings of items an import made and the seller never made herself.
        const made = await trx
          .selectFrom('marketplace_listing as listing')
          .innerJoin('inventory_item as item', (join) =>
            join
              .onRef('item.account_id', '=', 'listing.account_id')
              .onRef('item.id', '=', 'listing.item_id'),
          )
          .select([
            'listing.id',
            'listing.item_id',
            'listing.description',
            'listing.remote_snapshot',
            'listing.listed_at',
            'listing.created_at',
            'item.created_at as item_created_at',
          ])
          .where('listing.account_id', '=', accountId)
          .where('listing.marketplace', '=', marketplace)
          .where('listing.external_listing_id', 'is not', null)
          .where('item.status', '<>', 'archived')
          .where((eb) =>
            eb.exists(
              eb
                .selectFrom('audit_log as line')
                .select('line.id')
                .whereRef('line.account_id', '=', 'item.account_id')
                .whereRef('line.item_id', '=', 'item.id')
                .where('line.action', '=', 'item.imported'),
            ),
          )
          .where((eb) =>
            eb.not(
              eb.exists(
                eb
                  .selectFrom('audit_log as line')
                  .select('line.id')
                  .whereRef('line.account_id', '=', 'item.account_id')
                  .whereRef('line.item_id', '=', 'item.id')
                  .where('line.action', '=', 'item.created'),
              ),
            ),
          )
          .orderBy('listing.id')
          .execute();
        if (posts.length === 0 && made.length === 0) continue;
        const listings: ShopPosts['listings'] = {
          ofImportedItems: made.length,
          afterAPost: 0,
          tiedToHeld: 0,
          saidDifferent: 0,
          asked: 0,
          askedWithOpenQuestion: 0,
          offeredOne: 0,
          offeredTwo: 0,
          offeredThree: 0,
          moreToChooseFrom: 0,
        };
        const offered = new Set<string>();
        for (const listing of made) {
          // Whatever she answered before: did it come in after one of the posts at all?
          const after = postsItMayBe(posts, {
            itemId: listing.item_id,
            itemCreatedAt: listing.item_created_at,
            cameIn: listing.listed_at ?? listing.created_at,
          });
          if (after.length === 0) continue;
          listings.afterAPost += 1;
          const text =
            lastShownText(marketplace, listing.remote_snapshot)?.description ?? listing.description;
          const found = await afterPostNotUp(trx, accountId, marketplace, listing, text, posts);
          if (found.is === 'tied_to_held') {
            listings.tiedToHeld += 1;
            continue;
          }
          if (found.is !== 'posts') continue;
          if (found.mayBe.length === 0) {
            listings.saidDifferent += 1;
            continue;
          }
          listings.asked += 1;
          const open = await trx
            .selectFrom('import_double')
            .select('id')
            .where('account_id', '=', accountId)
            .where('item_id', '=', listing.item_id)
            .where('answer', 'is', null)
            .executeTakeFirst();
          if (open !== undefined) listings.askedWithOpenQuestion += 1;
          const items = found.mayBe.slice(0, MOST_OFFERED);
          for (const post of items) offered.add(post.itemId);
          if (items.length === 1) listings.offeredOne += 1;
          else if (items.length === 2) listings.offeredTwo += 1;
          else listings.offeredThree += 1;
          if (found.mayBe.length > MOST_OFFERED) listings.moreToChooseFrom += 1;
        }
        const asked = posts.map((post) => post.startedAt);
        const tried = posts.map((post) => post.lastAt);
        shops.push({
          marketplace,
          posts: {
            items: posts.length,
            failed: posts.filter((post) => post.how === 'failed').length,
            byHand: posts.filter((post) => post.how === 'by_hand').length,
            askedFrom: span(asked, Math.min),
            askedTo: span(asked, Math.max),
            lastTriedFrom: span(tried, Math.min),
            lastTriedTo: span(tried, Math.max),
          },
          listings,
          itemsOffered: offered.size,
          itemsNotOffered: posts.filter((post) => !offered.has(post.itemId)).length,
        });
      }
      return { accountId, shops };
    });
}

export async function runImportPostsCommand(
  command: ImportPostsCommand,
  context: CommandContext,
): Promise<void> {
  const { db, write } = context;
  const account = await db
    .selectFrom('account')
    .select('id')
    .where('id', '=', command.accountId)
    .executeTakeFirst();
  if (account === undefined) throw new CommandError(`no account ${command.accountId}`);
  const report = await importPosts(db, command);
  write(command.json ? `${JSON.stringify(report, null, 2)}\n` : reportText(report));
}

function reportText(report: ImportPosts): string {
  const lines = [
    `Posts that did not go up, and what the listings that came in after would be asked, account ${report.accountId}. Counts only.`,
  ];
  if (report.shops.length === 0) {
    lines.push('', 'No post that did not go up, and no listing of an item an import made.');
  }
  for (const shop of report.shops) {
    const name = MARKETPLACE_NAMES[shop.marketplace];
    const { posts, listings } = shop;
    lines.push(
      '',
      `== ${name} ==`,
      `Items with a post to ${name} that did not go up, and no listing there: ${formatCount(posts.items)} (the post failed: ${formatCount(posts.failed)}, went to her to post by hand and is not confirmed: ${formatCount(posts.byHand)}).`,
      ...(posts.askedFrom === null
        ? []
        : [
            `  Asked for between ${posts.askedFrom} and ${posts.askedTo ?? posts.askedFrom}; last tried between ${posts.lastTriedFrom ?? posts.askedFrom} and ${posts.lastTriedTo ?? posts.askedFrom}.`,
          ]),
      `Listings on ${name} of items an import made: ${formatCount(listings.ofImportedItems)}.`,
      `  Came in after one of those posts was asked for and within a week of its last try: ${formatCount(listings.afterAPost)}.`,
      `  Of those, tied to a listing Listora holds without its id by a code or words, and asked about by that: ${formatCount(listings.tiedToHeld)}.`,
      `  Of those, she already said it is a different item than each it could be: ${formatCount(listings.saidDifferent)}.`,
      `  She would be asked whether it is one of those items: ${formatCount(listings.asked)} (a question about it is open already: ${formatCount(listings.askedWithOpenQuestion)}).`,
      `    The question would offer 1 item: ${formatCount(listings.offeredOne)}, 2 items: ${formatCount(listings.offeredTwo)}, 3 items: ${formatCount(listings.offeredThree)}; with more than 3 it could be: ${formatCount(listings.moreToChooseFrom)}.`,
      `Of the items with such a post, a question would offer ${formatCount(shop.itemsOffered)}, and no listing came in after ${formatCount(shop.itemsNotOffered)}.`,
    );
  }
  return `${lines.join('\n')}\n`;
}
