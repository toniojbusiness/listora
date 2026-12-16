/**
 * Why a listing may be an item, in the seller's words (docs/features/imports.md, "Questions").
 * The app shows each sentence as the server writes it, under the item it is about, so an app
 * installed before a kind of question existed asks it in full: what points to the item, where
 * the item stands, and what choosing it does.
 */
import { listingsTheReadDidNotShow } from '@listora/automation';
import type { DbExecutor, Marketplace } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import { isReadOnlyMarketplace, listingIsReadOnly } from '@listora/operations';

import type { MatchReason } from './match.ts';

/** Where an item a question names stands on the question's marketplace. */
export type QuestionStanding = 'free' | 'left' | 'listed_there' | 'sold';

export interface CandidateFacts {
  reason: MatchReason;
  /** The marketplace the listing is on. */
  marketplace: Marketplace;
  /** The question is about a listing that sold: a sale check's order, not a listing for sale. */
  soldListing: boolean;
  standing: QuestionStanding;
  /**
   * Listora changes nothing here: the listing's account is read only, or the item comes from
   * a read-only account (docs/features/read-only.md).
   */
  readOnly: boolean;
}

const POINTS: Readonly<Record<MatchReason, string>> = {
  sku: 'Its code line names this item',
  photo_and_title: 'A photo and the title look the same',
  photo: 'A photo looks the same',
  title: 'The title is the same or nearly',
};

/** The longest sentence the contract takes (`ListingImportCandidate.why`). */
export const WHY_MAX_LENGTH = 200;

/** What points to the item, then where the item stands and what choosing it does. */
export function candidateWhy(facts: CandidateFacts): string {
  const name = MARKETPLACE_NAMES[facts.marketplace];
  const points = POINTS[facts.reason];
  if (facts.soldListing) {
    return facts.readOnly
      ? `${points}. This ${name} listing sold. Choose it, and Listora records the sale on it. ${name} is read only, so end its other listings yourself.`
      : `${points}. This ${name} listing sold. Choose it, and Listora records the sale on it and takes its other listings down.`;
  }
  switch (facts.standing) {
    case 'sold':
      return facts.readOnly
        ? `${points}. It already sold. Choose it if this is the same garment, and take this listing down yourself: ${name} is read only.`
        : `${points}. It already sold. Choose it if this is the same garment, and Listora takes this listing down.`;
    case 'listed_there':
      return `${points}. It already has a ${name} listing that is still up.`;
    case 'left':
      return `${points}. Its ${name} listing is no longer in your shop, so this may be the same item, listed again.`;
    case 'free':
      return points;
  }
}

/** What a question's words need to know of the items it names. */
export interface QuestionFacts {
  /** The import's marketplace is read only for the account. */
  marketplaceReadOnly: boolean;
  items: Map<string, { standing: QuestionStanding; fromReadOnly: boolean }>;
}

/** Where each of `itemIds` stands for the import's questions, as it is now. */
export async function questionFacts(
  db: DbExecutor,
  question: { accountId: string; importId: string },
  itemIds: readonly string[],
): Promise<QuestionFacts> {
  const read = await db
    .selectFrom('listing_import')
    .select(['marketplace', 'connection_id'])
    .where('account_id', '=', question.accountId)
    .where('id', '=', question.importId)
    .executeTakeFirst();
  if (read === undefined || itemIds.length === 0) {
    return { marketplaceReadOnly: false, items: new Map() };
  }
  const [marketplaceReadOnly, items, live, readOnlyOf] = await Promise.all([
    isReadOnlyMarketplace(db, { accountId: question.accountId, marketplace: read.marketplace }),
    db
      .selectFrom('inventory_item')
      .select(['id', 'status'])
      .where('account_id', '=', question.accountId)
      .where('id', 'in', [...itemIds])
      .execute(),
    db
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id'])
      .where('account_id', '=', question.accountId)
      .where('item_id', 'in', [...itemIds])
      .where('marketplace', '=', read.marketplace)
      .where('status', 'not in', ['ended', 'sold'])
      .execute(),
    db
      .selectFrom('marketplace_listing as listing')
      .select('listing.item_id')
      .distinct()
      .where('listing.account_id', '=', question.accountId)
      .where('listing.item_id', 'in', [...itemIds])
      .where(listingIsReadOnly('listing'))
      .execute(),
  ]);
  const left =
    live.length === 0
      ? new Set<string>()
      : await listingsTheReadDidNotShow(db, {
          accountId: question.accountId,
          importId: question.importId,
          connectionId: read.connection_id,
        });
  const liveOf = new Map(live.map((listing) => [listing.item_id, listing.id]));
  const fromReadOnly = new Set(readOnlyOf.map((row) => row.item_id));
  return {
    marketplaceReadOnly,
    items: new Map(
      items.map((item) => {
        const listingId = liveOf.get(item.id);
        const standing: QuestionStanding = ['sold_pending_delist', 'sold', 'shipped'].includes(
          item.status,
        )
          ? 'sold'
          : listingId === undefined
            ? 'free'
            : left.has(listingId)
              ? 'left'
              : 'listed_there';
        return [item.id, { standing, fromReadOnly: fromReadOnly.has(item.id) }];
      }),
    ),
  };
}
