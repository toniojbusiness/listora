/**
 * Why a listing may be an item, in the seller's words (docs/features/imports.md, "Questions").
 * The app shows each sentence as the server writes it, under the item it is about, so an app
 * installed before a kind of question existed asks it in full: what points to the item, where
 * the item stands, and what choosing it does.
 */
import { listingsTheReadDidNotShow, SOLD_ELSEWHERE_EVENT_LIKE } from '@listora/automation';
import {
  type DbExecutor,
  type ListingImportEntryTable,
  type Marketplace,
  listingClientCode,
  type ListingText,
} from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import { isReadOnlyMarketplace, listingIsReadOnly } from '@listora/operations';
import { sql, type Selectable } from 'kysely';

import { importedListingColumns } from './details.ts';
import { candidateCode, carriesAnotherCode, type MatchReason } from './match.ts';
import { postsNotUp } from './posts-not-up.ts';
import { listedListing } from './read-entry.ts';

/**
 * Where an item a question names stands on the question's marketplace. `held`: the listing it
 * has there is one Listora holds without its id on the shop (she posted it herself and
 * confirmed it), so the question's listing may be that very listing, and choosing the item
 * makes the two one (`recogniseHeldListing`, `joinSecondCopy`). `not_up`: the record it has
 * there is of a post that did not go up (posts-not-up.ts), so it has no listing there, and
 * the question's listing may be the one she then posted herself.
 */
export type QuestionStanding = 'free' | 'unseen' | 'listed_there' | 'held' | 'not_up' | 'sold';

export interface CandidateFacts {
  reason: MatchReason;
  /** The marketplace the listing is on. */
  marketplace: Marketplace;
  /** The question is about a listing that sold: a sale check's order, not a listing for sale. */
  soldListing: boolean;
  /**
   * The sold listing has no order: the seller marked it as sold there by hand, because the
   * garment sold somewhere else (sold.ts). Choosing an item records no sale.
   */
  soldElsewhere?: boolean;
  standing: QuestionStanding;
  /**
   * Listora changes nothing here: the listing's account is read only, or the item comes from
   * a read-only account (docs/features/read-only.md).
   */
  readOnly: boolean;
  /**
   * The listing carries one code and the item's own listing another, with none set on the
   * item: two garments, or a typing slip. The words name both, so the seller sees why she is
   * asked.
   */
  otherCode?: { listing: string; item: string };
}

const POINTS: Readonly<Record<MatchReason, string>> = {
  sku: "This listing has this item's code",
  photo_and_title: 'A photo and the title look the same',
  photo: 'A photo looks the same',
  title: 'The title is the same or nearly',
  near: 'The title and a photo are close',
  post: "It came in after its post didn't go up",
};

/**
 * What points to an item whose own post to the shop did not go up, with that said: the post
 * itself when that is the reason, else the reason and the post.
 */
function afterPost(reason: MatchReason, name: string): string {
  return reason === 'post'
    ? `This ${name} listing came in after Listora's post of this item did not go up`
    : `${POINTS[reason]}, and Listora's post of this item to ${name} did not go up`;
}

/** The longest sentence the contract takes (`ListingImportCandidate.why`). */
export const WHY_MAX_LENGTH = 200;

/**
 * What points to the item, then where the item stands, what choosing it does, and what it does
 * not do: an answer never ends, hides, or changes anything on a shop
 * (docs/features/shop-removal.md).
 */
export function candidateWhy(facts: CandidateFacts): string {
  const name = MARKETPLACE_NAMES[facts.marketplace];
  // Two codes: said first and short, so the words fit with what follows. Never for a sold
  // listing, whose items are the ones its own code names.
  const other = facts.soldListing ? undefined : facts.otherCode;
  const points =
    other === undefined
      ? POINTS[facts.reason]
      : `It looks the same, but this item's listing says ${other.item} and this one ${other.listing}`;
  if (facts.soldListing && facts.soldElsewhere === true) {
    // No sale to record: the listing joins the item, and what follows depends on the item.
    const marked = `${points}. You marked this ${name} listing as sold.`;
    switch (facts.standing) {
      case 'sold':
        return `${marked} This item is sold in Listora too. Tap it if this is the same garment.`;
      // It got a listing there since she was asked: this one is an earlier listing of it.
      case 'listed_there':
      case 'held':
      case 'not_up':
      case 'unseen':
        return `${marked} This item has a newer ${name} listing. If this is an older listing of the same garment, tap Don't import.`;
      case 'free':
        return `${marked} Tap it if this is the same garment, and Listora asks you where it sold.`;
    }
  }
  if (facts.soldListing) {
    return facts.readOnly
      ? `${points}. This ${name} listing sold. Tap it to record the sale on this item. ${name} is set to Read only, so end its other listings yourself.`
      : `${points}. This ${name} listing sold. Tap it to record the sale on this item. No other listing is ended: a task asks you first.`;
  }
  switch (facts.standing) {
    case 'sold':
      return facts.readOnly
        ? `${points}. This item already sold. Tap it if it's the same garment, then end this listing yourself: ${name} is on Read only.`
        : `${points}. This item already sold. Tap it if it's the same garment. The listing stays for sale: a task asks whether to end it.`;
    case 'listed_there':
      return `${points}. But this item already has a ${name} listing for sale. If this is a second listing of it, tap Don't import.`;
    // The listing it has there has no id on the shop: this one may be it, and choosing the
    // item gives that record the shop's id.
    case 'held':
      return other === undefined
        ? `${points}. You posted this item on ${name} yourself, and this may be that listing. Tap it if it is: no second listing is made. Nothing changes on ${name}.`
        : // Two codes: said short, so the words fit.
          `${points}. You posted this item on ${name} yourself. Tap it only if this is that listing.`;
    // The record it has there is of a post that did not go up: it has no listing there, and
    // this may be the one she then posted herself. Choosing the item closes that record.
    case 'not_up':
      return other === undefined
        ? `${afterPost(facts.reason, name)}. Tap it if you posted it yourself and this is it: no second item is made. Nothing changes on ${name}.`
        : `${points}. Its ${name} post did not go up. Tap it only if this is that garment.`;
    case 'unseen':
      return `${points}. Listora is still checking whether this item's earlier ${name} listing is gone. Answer this a little later.`;
    case 'free':
      return `${points}. Tap it if this is the same garment. Nothing changes on ${name}.`;
  }
}

/** What the words of a question about a second copy need to know (doubles.ts). */
export interface DoubleFacts {
  reason: MatchReason;
  /** The marketplace the second copy's listing is on. */
  marketplace: Marketplace;
  /** That listing is sold: the seller marked it as sold there by hand. */
  soldListing: boolean;
  /** Where the item she had first stands on that marketplace. */
  standing: QuestionStanding;
  readOnly: boolean;
  /**
   * She said before that the two are one garment, and is asked once more (doubles.ts, the one
   * second look at every pair she joined).
   */
  review?: boolean;
  /** For a sold listing: a buyer bought it there, so she did not mark it as sold by hand. */
  bought?: boolean;
  /** Both carry a code and the two differ: said, so she sees why Listora did not join them. */
  otherCode?: { listing: string; item: string };
  /** The item has a sale she entered by hand, which stays as it is whatever she answers. */
  saleEntered?: boolean;
}

/**
 * The words of a second look at an answer about a listing alone (same-item.ts): what she said,
 * what yes keeps, what no gives back, and that neither touches the shop.
 */
export function answerReviewWhy(facts: { marketplace: Marketplace; soldListing: boolean }): string {
  const name = MARKETPLACE_NAMES[facts.marketplace];
  const back = facts.soldListing
    ? 'it becomes a sold item of its own'
    : 'it becomes an item of its own';
  return `You said this ${name} listing is this item. Tap it to keep them as one item. Tap It's a different item, and ${back}. Nothing changes on ${name}.`;
}

/**
 * The words under an item a second copy may be: what points to it, that both are in Listora,
 * what choosing it does, and what it does not do. Nothing of the item she had first changes,
 * and nothing is ended, hidden, or changed on a shop, whatever she answers.
 */
export function doubleWhy(facts: DoubleFacts): string {
  const name = MARKETPLACE_NAMES[facts.marketplace];
  const points = POINTS[facts.reason];
  if (facts.review === true) {
    // Asked once more: what yes keeps, what no gives back, and that neither touches the shop.
    return `You said this ${name} listing is this item. Tap it to keep them as one item. Tap It's a different item, and the listing gets its own item back. Nothing changes on ${name}.`;
  }
  if (facts.soldListing) {
    const marked =
      facts.bought === true
        ? `${points}. This ${name} listing sold.`
        : `${points}. You marked this ${name} listing as sold.`;
    const stays =
      facts.saleEntered === true ? 'The sale you entered stays.' : 'Nothing changes on your shops.';
    // Two codes: said first, and short, so the words fit with what follows.
    if (facts.otherCode !== undefined && facts.standing === 'sold') {
      const { item, listing } = facts.otherCode;
      const which =
        facts.bought === true
          ? `this sold ${name} listing`
          : `the ${name} listing you marked as sold`;
      return `They look alike, but this item has ${item} and ${which} ${listing}. Tap it if they are one garment, and Listora counts the sale once. ${stays}`;
    }
    return facts.standing === 'sold'
      ? `${marked} This item sold too. Tap it if they are one garment, and Listora counts the sale once. ${stays}`
      : `${marked} Tap it if they are one garment. Listora makes them one item and asks you where it sold.`;
  }
  switch (facts.standing) {
    case 'sold':
      return facts.readOnly
        ? `${points}. This item already sold. Tap it if this ${name} listing is the same garment, then end the listing yourself: ${name} is set to Read only.`
        : `${points}. This item already sold. Tap it if this ${name} listing is the same garment. The listing stays for sale: a task asks whether to end it.`;
    case 'listed_there':
    case 'unseen':
      return `${points}. But this item has a ${name} listing of its own, so tap It's a different item.`;
    // The listing it has there has no id on the shop, so it is no listing of its own: the
    // second copy was made of that very listing when the shop was read.
    case 'held':
      return `${points}. You posted this item on ${name} yourself, and this may be that listing. Tap it if it is, and Listora makes the two one item. Nothing changes on ${name}.`;
    // The record it has there is of a post that did not go up, so it is no listing of its
    // own either: the second copy may be the listing she then posted herself.
    case 'not_up':
      return `${afterPost(facts.reason, name)}. Tap it if you posted it yourself and this is it: they become one item. Nothing changes on ${name}.`;
    case 'free':
      return `${points}. Listora has this ${name} listing as a separate item. Tap this one if they are one garment, and Listora makes them one item. Nothing changes on ${name}.`;
  }
}

/** What a question's words need to know of the items it names. */
export interface QuestionFacts {
  /** The import's marketplace is read only for the account. */
  marketplaceReadOnly: boolean;
  /** The second copies whose join she is asked about once more (`DoubleFacts.review`). */
  reviews?: ReadonlySet<string>;
  /** The second copies of the import's questions: how each sold, and the code it goes by. */
  copies?: ReadonlyMap<string, { bought: boolean; code: string | null }>;
  /**
   * The events (`sale_event_id`) of the import's questions about a listing sold with no order.
   * Absent: none.
   */
  soldElsewhere?: ReadonlySet<string>;
  items: Map<
    string,
    {
      standing: QuestionStanding;
      fromReadOnly: boolean;
      /** The code the seller set on it, and the codes its own listings carry. */
      clientCode: string | null;
      listingCodes: string[];
      /** A sale she entered by hand is on it. */
      saleEntered?: boolean;
    }
  >;
}

/**
 * The words under one item of a question: `candidateWhy` of where the item stands now and of
 * the codes the question's listing and the item's own listings carry.
 */
export function questionWords(
  entry: Pick<
    Selectable<ListingImportEntryTable>,
    'marketplace' | 'listing' | 'sale_event_id' | 'double_item_id'
  > &
    Partial<Pick<Selectable<ListingImportEntryTable>, 'same_item_answer_id'>>,
  candidate: { itemId: string; reason: MatchReason },
  facts: QuestionFacts,
): string {
  const item = facts.items.get(candidate.itemId);
  const shownSold = (entry.listing as { status?: unknown }).status === 'sold';
  if ((entry.same_item_answer_id ?? null) !== null) {
    return answerReviewWhy({ marketplace: entry.marketplace, soldListing: shownSold });
  }
  // Both the listing's item and this one are in Listora: is it a second copy (doubles.ts)?
  if (entry.double_item_id !== null) {
    const copy = facts.copies?.get(entry.double_item_id);
    const copyCode = copy?.code ?? null;
    const itemCode = item === undefined ? null : candidateCode(item);
    return doubleWhy({
      reason: candidate.reason,
      marketplace: entry.marketplace,
      soldListing: shownSold,
      ...(copy?.bought === true ? { bought: true } : {}),
      ...(item?.saleEntered === true ? { saleEntered: true } : {}),
      // Two sold items may carry two codes; a copy still for sale is never asked about then.
      ...(shownSold && copyCode !== null && itemCode !== null && copyCode !== itemCode
        ? { otherCode: { listing: copyCode, item: itemCode } }
        : {}),
      standing: item?.standing ?? 'free',
      readOnly: facts.marketplaceReadOnly || item?.fromReadOnly === true,
      ...(facts.reviews?.has(entry.double_item_id) === true ? { review: true } : {}),
    });
  }
  // A question about a listing that sold (a sale check's order), not one for sale.
  const soldListing = entry.sale_event_id !== null;
  const code = questionListingCode(entry);
  const other = item?.listingCodes[0];
  return candidateWhy({
    reason: candidate.reason,
    marketplace: entry.marketplace,
    soldListing,
    ...(entry.sale_event_id !== null && facts.soldElsewhere?.has(entry.sale_event_id) === true
      ? { soldElsewhere: true }
      : {}),
    standing: item?.standing ?? 'free',
    readOnly: facts.marketplaceReadOnly || (!soldListing && item?.fromReadOnly === true),
    ...(code !== null && item !== undefined && other !== undefined && carriesAnotherCode(item, code)
      ? { otherCode: { listing: code, item: other } }
      : {}),
  });
}

/** The client code the question's listing carries, as the import read it. */
function questionListingCode(
  entry: Pick<Selectable<ListingImportEntryTable>, 'marketplace' | 'listing'>,
): string | null {
  const read = listedListing(entry.listing);
  if (read !== null) {
    return listingClientCode(importedListingColumns(entry.marketplace, read))?.code ?? null;
  }
  // A sold listing known by its order line alone: its title.
  const { title } = entry.listing as { title?: unknown };
  return typeof title === 'string'
    ? (listingClientCode({ title, description: null, sku: null })?.code ?? null)
    : null;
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
      .selectFrom('inventory_item as item')
      .select((eb) => [
        'item.id',
        'item.status',
        'item.client_code',
        eb
          .selectFrom('marketplace_listing as written')
          .select(
            sql<ListingText[]>`coalesce(jsonb_agg(jsonb_build_object(
              'title', written.title, 'description', written.description, 'sku', written.external_sku
            )), '[]')`.as('texts'),
          )
          .whereRef('written.account_id', '=', 'item.account_id')
          .whereRef('written.item_id', '=', 'item.id')
          .as('listingTexts'),
      ])
      .where('item.account_id', '=', question.accountId)
      .where('item.id', 'in', [...itemIds])
      .execute(),
    db
      .selectFrom('marketplace_listing')
      .select([
        'id',
        'item_id',
        'status',
        'external_listing_id',
        'pending_external_listing_id',
        'shop_unlinked_at',
      ])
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
  const absent =
    live.length === 0
      ? new Set<string>()
      : await listingsTheReadDidNotShow(db, {
          accountId: question.accountId,
          importId: question.importId,
          connectionId: read.connection_id,
        });
  const liveOf = new Map(live.map((listing) => [listing.item_id, listing.id]));
  // The record of a post that did not go up: its item has no listing there.
  const notUp = new Set(
    live.some((listing) => listing.status === 'draft')
      ? (await postsNotUp(db, question.accountId, read.marketplace)).map((post) => post.listingId)
      : [],
  );
  // A listing Listora holds without its id on the shop (`heldWithoutShopId` in apply.ts): its
  // item has no listing there that the question's listing could be a second one of.
  const held = new Set(
    live
      .filter(
        (listing) =>
          (listing.status === 'active' || listing.status === 'unknown') &&
          listing.external_listing_id === null &&
          listing.pending_external_listing_id === null &&
          listing.shop_unlinked_at === null,
      )
      .map((listing) => listing.id),
  );
  const fromReadOnly = new Set(readOnlyOf.map((row) => row.item_id));
  const soldElsewhere = await db
    .selectFrom('listing_import_entry as entry')
    .innerJoin('inbound_event as event', (join) =>
      join
        .onRef('event.account_id', '=', 'entry.account_id')
        .onRef('event.id', '=', 'entry.sale_event_id'),
    )
    .select('event.id')
    .where('entry.account_id', '=', question.accountId)
    .where('entry.import_id', '=', question.importId)
    .where('event.provider_event_id', 'like', SOLD_ELSEWHERE_EVENT_LIKE)
    .execute();
  const reviews = await db
    .selectFrom('import_double')
    .select('item_id')
    .distinct()
    .where('account_id', '=', question.accountId)
    .where('review_owed_at', '<=', sql<Date>`now()`)
    .where('reviewed_at', 'is', null)
    .execute();
  const entered = await db
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .select('sale_item.item_id')
    .distinct()
    .where('sale_item.account_id', '=', question.accountId)
    .where('sale_item.item_id', 'in', [...itemIds])
    .where('sale.detection_source', '=', 'manual')
    .where('sale.status', 'not in', ['canceled', 'returned'])
    .execute();
  const saleEntered = new Set(entered.map((row) => row.item_id));
  return {
    marketplaceReadOnly,
    copies: await questionCopies(db, question),
    reviews: new Set(reviews.map((pair) => pair.item_id)),
    soldElsewhere: new Set(soldElsewhere.map((event) => event.id)),
    items: new Map(
      items.map((item) => {
        const listingId = liveOf.get(item.id);
        const standing: QuestionStanding = ['sold_pending_delist', 'sold', 'shipped'].includes(
          item.status,
        )
          ? 'sold'
          : listingId === undefined
            ? 'free'
            : held.has(listingId)
              ? 'held'
              : notUp.has(listingId)
                ? 'not_up'
                : absent.has(listingId)
                  ? 'unseen'
                  : 'listed_there';
        const listingCodes = [
          ...new Set(
            (item.listingTexts ?? []).flatMap((text) => {
              const code = listingClientCode(text);
              return code === null ? [] : [code.code];
            }),
          ),
        ];
        return [
          item.id,
          {
            standing,
            fromReadOnly: fromReadOnly.has(item.id),
            clientCode: item.client_code,
            listingCodes,
            saleEntered: saleEntered.has(item.id),
          },
        ];
      }),
    ),
  };
}

/** The second copies the import's questions are about: how each sold, and the code it goes by. */
async function questionCopies(
  db: DbExecutor,
  question: { accountId: string; importId: string },
): Promise<Map<string, { bought: boolean; code: string | null }>> {
  const rows = await db
    .selectFrom('listing_import_entry as entry')
    .innerJoin('inventory_item as copy', (join) =>
      join
        .onRef('copy.account_id', '=', 'entry.account_id')
        .onRef('copy.id', '=', 'entry.double_item_id'),
    )
    .select((eb) => [
      'copy.id',
      'copy.client_code',
      eb
        .selectFrom('marketplace_listing as written')
        .select(
          sql<ListingText[]>`coalesce(jsonb_agg(jsonb_build_object(
            'title', written.title, 'description', written.description, 'sku', written.external_sku
          )), '[]')`.as('texts'),
        )
        .whereRef('written.account_id', '=', 'copy.account_id')
        .whereRef('written.item_id', '=', 'copy.id')
        .as('listingTexts'),
      eb
        .exists(
          eb
            .selectFrom('sale_item')
            .select('sale_item.id')
            .whereRef('sale_item.account_id', '=', 'copy.account_id')
            .whereRef('sale_item.item_id', '=', 'copy.id')
            .whereRef('sale_item.listing_id', '=', 'entry.listing_id'),
        )
        .as('bought'),
    ])
    .where('entry.account_id', '=', question.accountId)
    .where('entry.import_id', '=', question.importId)
    .where('entry.outcome', '=', 'needs_you')
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      {
        bought: row.bought === true,
        code: candidateCode({
          clientCode: row.client_code,
          listingCodes: (row.listingTexts ?? []).flatMap((text) => {
            const code = listingClientCode(text);
            return code === null ? [] : [code.code];
          }),
        }),
      },
    ]),
  );
}
