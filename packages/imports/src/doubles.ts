/**
 * Second copies (docs/features/imports.md, "Second copies"). A garment the seller lists on two
 * shops by hand is one item only when the match recognises the second listing. Before the match
 * asked about listings that are only near an item (match.ts, `near`), such a listing came in as
 * a second item, and a garment sold on one shop and marked as sold by hand on the other came in
 * as two sold items. Nothing says for sure that two such items are one garment, so nothing is
 * joined by itself: the seller is asked, with the import's own question, and only her answer
 * joins them.
 *
 * **The one look** (`findImportDoubles`, the worker's `import_doubles_pass` job, queued at
 * every start). The migration wrote a row in `import_double_pass` for every account that had
 * items an import made; each is looked through once. A second copy can only be an item an
 * import made that nothing of the seller's has touched since: no change of hers in its
 * history, no answer of hers that it is an item of its own, no sale, one listing, on one shop,
 * with nothing under way on it. An item she made, sorted, coded, priced, or renamed is never
 * one. Each such item is set against the items she had before it that are on other shops only
 * (a garment has one listing per shop), with the match's own rules (`matchListing`): a pair
 * the match would join, or ask about, becomes an open pair in `import_double`, the closest
 * three at most. Two items whose codes differ are never a pair.
 *
 * **The question.** An open pair is asked about wherever the second copy's listing is read:
 * each import of its shop settles that listing as a question instead of "already in Listora"
 * (apply.ts), and a listing that is no longer for sale, which no import reads, is asked about
 * when an import of its shop starts (`askSoldDoubles`). It is the import's existing question,
 * so the installed app shows it; the words under each item are the server's (question-words.ts).
 *
 * **Her answer** (`answerDoubleQuestion`).
 * - "It is that item": the second copy's listing becomes a listing of the item she had first,
 *   which keeps its client, code, price, title, text, and photos. The second copy keeps
 *   nothing that counts: it is archived, with the status it had, so it never returns to her
 *   stock, and the code an import read for it is free again. Nothing is ended, hidden, or
 *   changed on a shop, whatever the item she named: for a listing still for sale for an item
 *   that sold, a task asks her whether to end it, and only her tap on that task ends it
 *   (docs/features/shop-removal.md).
 * - "It's a different item", or "Don't import": both stay as they are, and the pair is never
 *   asked about again.
 *
 * Refused in plain words, with nothing changed: the item she named already has a listing on
 * that shop, the second copy's listing sold since she was asked (its sale stays on its item),
 * or a change to that listing is under way.
 *
 * **Two sold items, one garment** (sold-pairs.ts): a pair can also be two items that both sold.
 * When she had entered the sale of the one she keeps by hand, and the shop reported the other's,
 * hers counts, as she entered it, and the shop's is set aside (`setAsideSale`).
 *
 * **Undoing it** (`separatePair`, when she asks for it: same-item.ts). Everything the join
 * changed is back as it was (`JoinBefore`): the second copy as an item of its own, with its
 * listing, its status, its code, its sale, and a sold mark she had set by hand; and the item she
 * had first. Nothing changes on a shop, and the two are never asked about again.
 *
 * **Looking again** (`openJoinReview` in double-pairs.ts, `askJoinReviews`). Only the pairs she
 * answered before answers were asked for one at a time (`import_double.review_owed_at`) are each
 * asked about once more, as the same question, wherever the joined listing is read. "It is that
 * item" keeps them one item, and from then on the two listings are certainly one garment
 * (`join_confirmed_at`, docs/features/shop-removal.md). "It's a different item" separates them.
 * "Don't import" leaves them as they are. No answer given since is asked about again.
 */
import { sql, type Selectable } from 'kysely';

import {
  addJob,
  inTransaction,
  jsonb,
  type Db,
  type DbExecutor,
  type DbTransaction,
  type ItemStatus,
  type JsonObject,
  type ListingImportEntryTable,
  type ListingStatus,
  type Marketplace,
  listingClientCode,
} from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import { syncItemListedStatus, UNFINISHED_STATUSES } from '@listora/operations';
import type { Logger } from '@listora/shared';

import { AnswerRefusedError, type ImportAnswer } from './answers.ts';
import { lockAccount, recount } from './apply.ts';
import { openDoubleCandidates, type DoubleCandidate } from './double-pairs.ts';
import {
  reopenRecord,
  restorePostNotUp,
  withdrawPostNotUp,
  type WithdrawnPost,
} from './posts-not-up.ts';
import { withdrawLookAlikes } from './look-alikes.ts';
import { countAgain, sameSaleTwice, setAsideSale, standingSales } from './sold-pairs.ts';
import { askAboutSoldItemsListing } from './still-for-sale.ts';
import {
  handOver,
  heldClosedWith,
  moveSaleLine,
  postWithdrawnWith,
  refuseWhileBusy,
  releaseSales,
  restoreItemStatus,
  restoreSoldMarks,
  settleSales,
  SOLD,
  soldBy,
  soldMarks,
  type MovingSales,
  type SoldMark,
} from './take-apart.ts';
import { candidateCode, matchListing, type MatchCandidate } from './match.ts';

/** The worker's task, queued at every start. */
export const IMPORT_DOUBLES_TASK = 'import_doubles_pass';
const JOB_KEY = 'import-doubles-pass';

/** A listing in these states is not up on its marketplace any more. */
const NOT_LIVE: readonly ListingStatus[] = ['ended', 'sold'];

type EntryRow = Selectable<ListingImportEntryTable>;

export interface ImportDoublesDependencies {
  db: Db;
  logger: Logger;
}

/** What the look found, in counts only. */
export interface ImportDoublesCounts {
  /** Accounts looked through in this run. */
  accounts: number;
  /** Items an import made that nothing of the seller's has touched. */
  itemsChecked: number;
  /** Of those: the ones that may be an item she had first. */
  itemsAsked: number;
  pairsAsked: number;
}

/** Asks the worker to look through what is owed; one job however often it is asked. */
export async function queueImportDoublesPass(executor: DbExecutor): Promise<void> {
  await addJob(executor, { task: IMPORT_DOUBLES_TASK, payload: {}, jobKey: JOB_KEY });
}

/** Looks through every account that is still owed it, and says what it found. */
export async function findImportDoubles(
  deps: ImportDoublesDependencies,
): Promise<ImportDoublesCounts> {
  const log = deps.logger.child({ task: IMPORT_DOUBLES_TASK });
  const owed = await deps.db
    .selectFrom('import_double_pass')
    .select('account_id')
    .where('finished_at', 'is', null)
    .orderBy('account_id')
    .execute();
  const total: ImportDoublesCounts = { accounts: 0, itemsChecked: 0, itemsAsked: 0, pairsAsked: 0 };
  for (const { account_id: accountId } of owed) {
    const counts = await inTransaction(deps.db, (trx) => lookThrough(trx, accountId));
    if (counts === null) continue;
    total.accounts += 1;
    total.itemsChecked += counts.itemsChecked;
    total.itemsAsked += counts.itemsAsked;
    total.pairsAsked += counts.pairsAsked;
    // Counts and the account's id only: never an item, a title, or a code.
    log.info(
      { event: 'import_doubles_found', accountId, ...counts },
      'items imports made looked through for second copies',
    );
  }
  return total;
}

/** An item as the look reads it. */
export interface DoubleItem {
  itemId: string;
  createdAt: Date;
  /** The code the seller set on it, and the codes its own listings carry. */
  clientCode: string | null;
  listingCodes: readonly string[];
  title: string | null;
  brand: string | null;
  photoHashes: readonly string[];
  /** The shops it has a listing on, of any status. */
  marketplaces: ReadonlySet<Marketplace>;
  /**
   * The shop of its one listing, when it may be a second copy: an import made it, and nothing
   * of the seller's has touched it since. `null` for every other item.
   */
  secondCopyOn: Marketplace | null;
}

/**
 * The second copies among `items`, each with the items it may be, the closest first. A second
 * copy is set against the items made before it that are on other shops only.
 */
export function doublePairs(
  items: readonly DoubleItem[],
): { itemId: string; candidates: DoubleCandidate[] }[] {
  return items.flatMap((second) => {
    const shop = second.secondCopyOn;
    if (shop === null) return [];
    const firsts = items.filter(
      (first) =>
        first.itemId !== second.itemId &&
        first.marketplaces.size > 0 &&
        !first.marketplaces.has(shop) &&
        madeBefore(first, second),
    );
    const result = matchListing(
      {
        sku: null,
        clientCode: candidateCode(second),
        title: second.title,
        brand: second.brand,
        photoHashes: second.photoHashes,
      },
      firsts.map((first): MatchCandidate => ({
        itemId: first.itemId,
        sku: '',
        clientCode: first.clientCode,
        listingCodes: first.listingCodes,
        title: first.title,
        brand: first.brand,
        listingSkus: [],
        photoHashes: first.photoHashes,
      })),
    );
    // What the match would join by itself is still only asked about here: both items exist.
    const candidates: DoubleCandidate[] =
      result.type === 'match'
        ? [
            {
              itemId: result.itemId,
              reason: result.match === 'title_photos' ? 'photo_and_title' : 'sku',
            },
          ]
        : result.type === 'unsure'
          ? result.candidates
          : [];
    return candidates.length === 0 ? [] : [{ itemId: second.itemId, candidates }];
  });
}

function madeBefore(first: DoubleItem, second: DoubleItem): boolean {
  const gap = first.createdAt.getTime() - second.createdAt.getTime();
  return gap < 0 || (gap === 0 && first.itemId < second.itemId);
}

/** One account, under its import lock; `null` when another run looked through it. */
async function lookThrough(
  trx: DbTransaction,
  accountId: string,
): Promise<Omit<ImportDoublesCounts, 'accounts'> | null> {
  // One decision at a time for the account, with its imports' (apply.ts).
  await lockAccount(trx, accountId);
  const owed = await trx
    .selectFrom('import_double_pass')
    .select('account_id')
    .where('account_id', '=', accountId)
    .where('finished_at', 'is', null)
    .forUpdate()
    .executeTakeFirst();
  if (owed === undefined) return null;
  const items = await loadItems(trx, accountId);
  const pairs = doublePairs(items);
  let pairsAsked = 0;
  for (const pair of pairs) {
    for (const [position, candidate] of pair.candidates.entries()) {
      const inserted = await trx
        .insertInto('import_double')
        .values({
          account_id: accountId,
          item_id: pair.itemId,
          candidate_item_id: candidate.itemId,
          reason: candidate.reason,
          position,
        })
        .onConflict((conflict) =>
          conflict.columns(['account_id', 'item_id', 'candidate_item_id']).doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (inserted !== undefined) pairsAsked += 1;
    }
  }
  const counts = {
    itemsChecked: items.filter((item) => item.secondCopyOn !== null).length,
    itemsAsked: pairs.length,
    pairsAsked,
  };
  await trx
    .updateTable('import_double_pass')
    .set({
      finished_at: sql<Date>`now()`,
      items_checked: counts.itemsChecked,
      items_asked: counts.itemsAsked,
      pairs_asked: counts.pairsAsked,
    })
    .where('account_id', '=', accountId)
    .execute();
  return counts;
}

/** Every item of the account that is not archived, as the look reads it. */
async function loadItems(trx: DbTransaction, accountId: string): Promise<DoubleItem[]> {
  const rows = await trx
    .selectFrom('inventory_item')
    .select(['id', 'client_code', 'title', 'brand', 'created_at'])
    .where('account_id', '=', accountId)
    .where('status', '<>', 'archived')
    .execute();
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select([
      'id',
      'item_id',
      'marketplace',
      'status',
      'external_listing_id',
      'title',
      'description',
      'external_sku',
    ])
    .where('account_id', '=', accountId)
    .execute();
  const photos = await trx
    .selectFrom('photo')
    .select(['item_id', 'phash'])
    .where('account_id', '=', accountId)
    .where('phash', 'is not', null)
    .orderBy('position')
    .execute();
  // An item an import made, and whether anything of the seller's is in its history.
  const history = await trx
    .selectFrom('audit_log')
    .select((eb) => [
      'item_id',
      eb.fn.max(sql<number>`(action = 'item.imported')::int`).as('imported'),
      eb.fn.max(sql<number>`(actor_kind = 'user')::int`).as('touched'),
    ])
    .where('account_id', '=', accountId)
    .where('item_id', 'is not', null)
    .groupBy('item_id')
    .execute();
  const sold = await trx
    .selectFrom('sale_item')
    .select('item_id')
    .distinct()
    .where('account_id', '=', accountId)
    .execute();
  // The seller said it is an item of its own when an import asked.
  const ownItems = await trx
    .selectFrom('listing_import_entry')
    .select('item_id')
    .distinct()
    .where('account_id', '=', accountId)
    .where('new_item', '=', true)
    .where('item_id', 'is not', null)
    .execute();
  const busy = await trx
    .selectFrom('marketplace_operation')
    .select('listing_id')
    .distinct()
    .where('account_id', '=', accountId)
    .where('status', 'in', [...UNFINISHED_STATUSES])
    .execute();

  const listingsOf = Map.groupBy(listings, (listing) => listing.item_id);
  const hashesOf = Map.groupBy(photos, (photo) => photo.item_id);
  const untouchedImports = new Set(
    history.flatMap((row) =>
      row.item_id !== null && row.imported === 1 && row.touched !== 1 ? [row.item_id] : [],
    ),
  );
  const withSale = new Set(sold.map((row) => row.item_id));
  const saidOwn = new Set(ownItems.map((row) => row.item_id));
  const busyListings = new Set(busy.map((row) => row.listing_id));
  return rows.map((row): DoubleItem => {
    const held = listingsOf.get(row.id) ?? [];
    const [only, ...more] = held;
    const mayBeSecondCopy =
      untouchedImports.has(row.id) &&
      !withSale.has(row.id) &&
      !saidOwn.has(row.id) &&
      only !== undefined &&
      more.length === 0 &&
      // Up for sale, or marked as sold: one that ended is no garment's listing any more.
      (only.status === 'active' || only.status === 'sold') &&
      only.external_listing_id !== null &&
      !busyListings.has(only.id);
    return {
      itemId: row.id,
      createdAt: row.created_at,
      clientCode: row.client_code,
      listingCodes: [
        ...new Set(
          held.flatMap((listing) => {
            const code = listingClientCode({
              title: listing.title,
              description: listing.description,
              sku: listing.external_sku,
            });
            return code === null ? [] : [code.code];
          }),
        ),
      ],
      title: row.title,
      brand: row.brand,
      photoHashes: (hashesOf.get(row.id) ?? []).flatMap((photo) =>
        photo.phash === null ? [] : [photo.phash],
      ),
      marketplaces: new Set(held.map((listing) => listing.marketplace)),
      secondCopyOn: mayBeSecondCopy ? only.marketplace : null,
    };
  });
}

/**
 * Asks about the second copies whose listing on the import's shop is sold: no import reads a
 * listing that is not for sale, so its question is put when an import of the shop starts, in
 * that import's transaction. A listing still for sale is asked about as the import reads it
 * (apply.ts).
 */
export async function askSoldDoubles(
  trx: DbTransaction,
  started: { accountId: string; importId: string; marketplace: Marketplace },
): Promise<void> {
  if ((await putSoldQuestions(trx, started, false)) > 0) {
    await withdrawLookAlikes(trx, started.accountId);
  }
}

/**
 * Puts a question with the import for each sold listing of its shop whose item has open pairs:
 * the second copies, or the sold items that look alike. Returns how many were new.
 */
export async function putSoldQuestions(
  trx: DbTransaction,
  started: { accountId: string; importId: string; marketplace: Marketplace },
  lookAlike: boolean,
): Promise<number> {
  const sold = await trx
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .select([
      'listing.id',
      'listing.item_id',
      'listing.external_listing_id',
      'listing.external_url',
      'listing.title',
      'listing.price_cents',
      'item.title as itemTitle',
    ])
    .where('listing.account_id', '=', started.accountId)
    .where('listing.marketplace', '=', started.marketplace)
    .where('listing.status', '=', 'sold')
    .where('listing.external_listing_id', 'is not', null)
    .where('item.status', '<>', 'archived')
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('import_double as pair')
          .select('pair.id')
          .whereRef('pair.account_id', '=', 'listing.account_id')
          .whereRef('pair.item_id', '=', 'listing.item_id')
          .where('pair.answer', 'is', null)
          .where('pair.look_alike', '=', lookAlike),
      ),
    )
    .orderBy('listing.id')
    .execute();
  let asked = 0;
  for (const listing of sold) {
    if (listing.external_listing_id === null) continue;
    const candidates = await openDoubleCandidates(
      trx,
      started.accountId,
      listing.item_id,
      lookAlike,
    );
    if (candidates.length === 0) continue;
    const shown: JsonObject = {
      externalListingId: listing.external_listing_id,
      status: 'sold',
      title: listing.title ?? listing.itemTitle,
      priceCents: listing.price_cents,
      currency: 'USD',
      ...(listing.external_url === null ? {} : { externalUrl: listing.external_url }),
    };
    const question = await trx
      .insertInto('listing_import_entry')
      .values({
        account_id: started.accountId,
        import_id: started.importId,
        marketplace: started.marketplace,
        external_listing_id: listing.external_listing_id,
        listing: jsonb(shown),
        outcome: 'needs_you',
        settled_at: sql<Date>`now()`,
        item_id: listing.item_id,
        listing_id: listing.id,
        candidates: jsonb(candidates.map((candidate) => ({ ...candidate }))),
        double_item_id: listing.item_id,
      })
      .onConflict((conflict) =>
        conflict.columns(['account_id', 'import_id', 'external_listing_id']).doNothing(),
      )
      .returning('id')
      .executeTakeFirst();
    if (question !== undefined) asked += 1;
  }
  if (asked > 0) {
    await recount(trx, { account_id: started.accountId, import_id: started.importId });
  }
  return asked;
}

/**
 * Asks once more about the joins whose listing on the import's shop is sold: no import reads a
 * listing that is not for sale, so its question is put when an import of the shop starts, in
 * that import's transaction. A joined listing still for sale is asked about as the import reads
 * it (apply.ts, `openJoinReview`).
 */
export async function askJoinReviews(
  trx: DbTransaction,
  started: { accountId: string; importId: string; marketplace: Marketplace },
): Promise<void> {
  const joined = await trx
    .selectFrom('marketplace_listing as listing')
    .innerJoin('import_double as pair', (join) =>
      join
        .onRef('pair.account_id', '=', 'listing.account_id')
        .onRef('pair.item_id', '=', 'listing.joined_from_item_id')
        .onRef('pair.candidate_item_id', '=', 'listing.item_id'),
    )
    .select([
      'listing.id',
      'listing.item_id',
      'listing.external_listing_id',
      'listing.external_url',
      'listing.title',
      'listing.price_cents',
      'pair.item_id as secondId',
      'pair.reason',
    ])
    .where('listing.account_id', '=', started.accountId)
    .where('listing.marketplace', '=', started.marketplace)
    .where('listing.status', '=', 'sold')
    .where('listing.external_listing_id', 'is not', null)
    .where('pair.answer', '=', 'same')
    .where('pair.review_owed_at', 'is not', null)
    .where('pair.reviewed_at', 'is', null)
    .orderBy('listing.id')
    .execute();
  let asked = 0;
  for (const listing of joined) {
    if (listing.external_listing_id === null) continue;
    const shown: JsonObject = {
      externalListingId: listing.external_listing_id,
      status: 'sold',
      title: listing.title,
      priceCents: listing.price_cents,
      currency: 'USD',
      ...(listing.external_url === null ? {} : { externalUrl: listing.external_url }),
    };
    const question = await trx
      .insertInto('listing_import_entry')
      .values({
        account_id: started.accountId,
        import_id: started.importId,
        marketplace: started.marketplace,
        external_listing_id: listing.external_listing_id,
        listing: jsonb(shown),
        outcome: 'needs_you',
        settled_at: sql<Date>`now()`,
        item_id: listing.item_id,
        listing_id: listing.id,
        candidates: jsonb([{ itemId: listing.item_id, reason: listing.reason }]),
        double_item_id: listing.secondId,
      })
      .onConflict((conflict) =>
        conflict.columns(['account_id', 'import_id', 'external_listing_id']).doNothing(),
      )
      .returning('id')
      .executeTakeFirst();
    if (question !== undefined) asked += 1;
  }
  if (asked > 0) {
    await recount(trx, { account_id: started.accountId, import_id: started.importId });
    await withdrawLookAlikes(trx, started.accountId);
  }
}

/**
 * The seller's answer to a question about a second copy (see the module comment). Called with
 * the account's import lock held and the question's entry locked (resolve.ts).
 */
export async function answerDoubleQuestion(
  trx: DbTransaction,
  entry: EntryRow,
  secondId: string,
  userId: string,
  answer: ImportAnswer,
): Promise<void> {
  const accountId = entry.account_id;
  // Asked once more about a pair she joined before (see the module comment).
  const review = await trx
    .selectFrom('import_double')
    .select(['id', 'candidate_item_id'])
    .where('account_id', '=', accountId)
    .where('item_id', '=', secondId)
    .where('answer', '=', 'same')
    .where('review_owed_at', 'is not', null)
    .where('reviewed_at', 'is', null)
    .forUpdate()
    .executeTakeFirst();
  if (review !== undefined) {
    await answerReview(trx, entry, secondId, review.candidate_item_id, userId, answer);
    return;
  }
  if (answer.answer !== 'same_item') {
    await closePairs(trx, accountId, secondId, null);
    await settleQuestions(trx, accountId, secondId, { outcome: 'already_listed' });
    return;
  }
  const asked = (entry.candidates as { itemId?: unknown }[]).map((candidate) => candidate.itemId);
  if (!asked.includes(answer.itemId)) {
    throw new AnswerRefusedError(
      'not_a_candidate',
      'Tap one of the items shown under this listing.',
    );
  }
  const { listingId, before } = await joinSecondCopy(trx, {
    accountId,
    entryId: entry.id,
    marketplace: entry.marketplace,
    secondId,
    firstId: answer.itemId,
    userId,
  });
  await closePairs(trx, accountId, secondId, { itemId: answer.itemId, before });
  await settleQuestions(trx, accountId, secondId, {
    outcome: 'merged',
    itemId: answer.itemId,
    listingId,
  });
}

/**
 * Undoes her "same item" about a second copy, when she asks for it: the two are separated
 * (`separateSecondCopy`), the pair is two garments from then on, and no question about it is
 * left. Called with the account's import lock held.
 */
export async function separatePair(
  trx: DbTransaction,
  undo: { accountId: string; secondId: string; firstId: string; userId: string },
): Promise<void> {
  await separateSecondCopy(trx, undo);
  await trx
    .updateTable('import_double')
    .set({
      answer: 'different',
      reviewed_at: sql<Date | null>`case when review_owed_at is null then null else now() end`,
    })
    .where('account_id', '=', undo.accountId)
    .where('item_id', '=', undo.secondId)
    .where('candidate_item_id', '=', undo.firstId)
    .execute();
  await settleQuestions(trx, undo.accountId, undo.secondId, { outcome: 'already_listed' });
}

/** Her answer about a pair she joined before: kept as one item, separated, or left as it is. */
async function answerReview(
  trx: DbTransaction,
  entry: EntryRow,
  secondId: string,
  firstId: string,
  userId: string,
  answer: ImportAnswer,
): Promise<void> {
  const accountId = entry.account_id;
  const reviewed = (separated: boolean) =>
    trx
      .updateTable('import_double')
      .set({
        reviewed_at: sql<Date>`now()`,
        ...(separated ? { answer: 'different' as const } : {}),
      })
      .where('account_id', '=', accountId)
      .where('item_id', '=', secondId)
      .where('candidate_item_id', '=', firstId)
      .execute();
  switch (answer.answer) {
    case 'same_item': {
      if (answer.itemId !== firstId) {
        throw new AnswerRefusedError(
          'not_a_candidate',
          'Choose one of the items Listora asked about.',
        );
      }
      // From now on the listings of this item are certainly one garment.
      await trx
        .updateTable('marketplace_listing')
        .set({ join_confirmed_at: sql<Date>`now()` })
        .where('account_id', '=', accountId)
        .where('item_id', '=', firstId)
        .where('joined_from_item_id', '=', secondId)
        .execute();
      await reviewed(false);
      await settleQuestions(trx, accountId, secondId, {
        outcome: 'merged',
        itemId: firstId,
        listingId: entry.listing_id,
      });
      return;
    }
    case 'new_item':
      await separateSecondCopy(trx, { accountId, secondId, firstId, userId });
      await reviewed(true);
      await settleQuestions(trx, accountId, secondId, { outcome: 'already_listed' });
      return;
    case 'skip':
      await reviewed(false);
      await settleQuestions(trx, accountId, secondId, { outcome: 'already_listed' });
      return;
  }
}

/** What joining a second copy changed, as it was (`import_double.before`). */
export interface JoinBefore {
  /** The item she had first. */
  firstStatus: ItemStatus;
  /** The second copy's listings: sold or not, and what was open about them. */
  marks: SoldMark[];
  /** The first item's records on a shop without an id there that gave way. */
  held: { listingId: string; status: 'active' | 'unknown' }[];
  /** Its posts that did not go up that gave way. */
  posts: WithdrawnPost[];
  /** The sales the second copy brought. */
  saleIds: string[];
  /** The second copy's own sale that was set aside for the one she had entered by hand. */
  setAside: { lineId: string; listingId: string | null } | null;
}

/**
 * Undoes a join: everything it changed is back as it was (`JoinBefore`). The listing the second
 * copy brought goes back to it, with the sale that sold it, its offers, and its tasks, and the
 * copy comes back as an item of its own, with the status it had and, where no other item took
 * it meanwhile, the code it had. A listing she had marked as sold by hand is marked so again,
 * with its shop, its price, and its day. The item she had first is what it was: its records
 * that gave way are open again, and what the copy's sale said of it is taken back. What she
 * changed on either herself since stays. Nothing changes on a shop. Refused in plain words
 * while a change to that listing is under way, and once its sale is on a statement she paid.
 *
 * A pair joined before what it changed was kept is separated by what the histories say.
 */
export async function separateSecondCopy(
  trx: DbTransaction,
  undo: { accountId: string; secondId: string; firstId: string; userId: string },
): Promise<void> {
  const { accountId, secondId, firstId } = undo;
  const items = await trx
    .selectFrom('inventory_item')
    .select(['id', 'status', 'pre_archive_status'])
    .where('account_id', '=', accountId)
    .where('id', 'in', [firstId, secondId])
    .orderBy('id')
    .forUpdate()
    .execute();
  const second = items.find((item) => item.id === secondId);
  if (second?.status !== 'archived' || !items.some((item) => item.id === firstId)) {
    throw new AnswerRefusedError('not_a_candidate', 'That item is no longer in Listora.');
  }
  const pair = await trx
    .selectFrom('import_double')
    .select(['id', 'before'])
    .where('account_id', '=', accountId)
    .where('item_id', '=', secondId)
    .where('candidate_item_id', '=', firstId)
    .executeTakeFirst();
  const before = (pair?.before ?? null) as unknown as JoinBefore | null;
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'marketplace', 'external_listing_id'])
    .where('account_id', '=', accountId)
    .where('item_id', '=', firstId)
    .where('joined_from_item_id', '=', secondId)
    .orderBy('id')
    .forUpdate()
    .execute();
  const listingIds = listings.map((listing) => listing.id);
  await refuseWhileBusy(trx, accountId, listingIds);
  const sales = await releaseSales(
    trx,
    { accountId, itemId: firstId },
    listingIds,
    before?.saleIds ?? (await salesOf(trx, accountId, secondId)),
  );
  await handOver(trx, { accountId, fromId: firstId, toId: secondId, listingIds }, sales);
  await settleSales(
    trx,
    { accountId, itemId: secondId },
    sales,
    listingIds.map((id) => ({ id, becomes: id })),
  );
  if (before !== null && before.setAside !== null)
    await countAgain(trx, accountId, before.setAside);
  await restoreSoldMarks(trx, accountId, listingIds, before?.marks);
  if (before !== null) {
    for (const held of before.held) {
      await reopenRecord(trx, accountId, held.listingId, held.status);
    }
    for (const post of before.posts) await restorePostNotUp(trx, accountId, post);
  } else if (pair !== undefined) {
    const there = {
      accountId,
      itemId: firstId,
      marketplaces: [...new Set(listings.map((listing) => listing.marketplace))],
    };
    const from = { table: 'import_double', id: pair.id } as const;
    const post = await postWithdrawnWith(trx, there, from);
    if (post !== null) await restorePostNotUp(trx, accountId, post);
    for (const held of await heldClosedWith(trx, there, from)) {
      if (held !== post?.listingId) await reopenRecord(trx, accountId, held, 'active');
    }
  }
  // The code the join set free, when it is still free: the copy's own history kept it.
  const joined = await trx
    .selectFrom('audit_log')
    .select(sql<string | null>`changes->>'clientCode'`.as('code'))
    .where('account_id', '=', accountId)
    .where('item_id', '=', secondId)
    .where('action', '=', 'item.joined')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  const code = joined?.code ?? null;
  const taken =
    code === null
      ? undefined
      : await trx
          .selectFrom('inventory_item')
          .select('id')
          .where('account_id', '=', accountId)
          .where('client_code', '=', code)
          .executeTakeFirst();
  await trx
    .updateTable('inventory_item')
    .set({
      status: copyStatus(second.pre_archive_status, sales),
      pre_archive_status: null,
      ...(code !== null && taken === undefined ? { client_code: code } : {}),
    })
    .where('account_id', '=', accountId)
    .where('id', '=', secondId)
    .execute();
  await restoreItemStatus(trx, accountId, firstId, before?.firstStatus ?? null, sales);
  await syncItemListedStatus(trx, accountId, secondId);
  await trx
    .insertInto('audit_log')
    .values([
      {
        account_id: accountId,
        item_id: secondId,
        actor_kind: 'user',
        actor_user_id: undo.userId,
        action: 'item.separated',
        changes: jsonb({ from: firstId, listings: listingIds.length }),
      },
      ...listings.map((listing) => ({
        account_id: accountId,
        item_id: firstId,
        actor_kind: 'user' as const,
        actor_user_id: undo.userId,
        action: 'listing.separated',
        changes: jsonb({
          marketplace: listing.marketplace,
          externalListingId: listing.external_listing_id,
          to: secondId,
        }),
      })),
    ])
    .execute();
}

/** The sales the second copy's own history says it had, for a pair joined before they were kept. */
async function salesOf(trx: DbTransaction, accountId: string, itemId: string): Promise<string[]> {
  const rows = await trx
    .selectFrom('audit_log')
    .select(sql<string | null>`changes->>'saleId'`.as('saleId'))
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('action', '=', 'item.sold')
    .execute();
  return rows.flatMap((row) => (row.saleId === null ? [] : [row.saleId]));
}

/** What the copy comes back as: what it was, and what the sales that go with it say since. */
function copyStatus(was: ItemStatus | null, sales: MovingSales): ItemStatus {
  const status = was ?? 'ready';
  const sold = soldBy(sales);
  if (sold !== null) return sold === 'sold' && SOLD.includes(status) ? status : sold;
  // Its sale was canceled or returned since: it is for sale again.
  return sales.lines.length > 0 && SOLD.includes(status) ? 'ready' : status;
}

/**
 * The second copy's open pairs are answered: `same` for the item she named, with what joining
 * the two changed, so that she can undo it; else `different`.
 */
async function closePairs(
  trx: DbTransaction,
  accountId: string,
  secondId: string,
  same: { itemId: string; before: JoinBefore } | null,
): Promise<void> {
  await trx
    .updateTable('import_double')
    .set({ answer: 'different', answered_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('item_id', '=', secondId)
    .where('answer', 'is', null)
    .$if(same !== null, (query) => query.where('candidate_item_id', '<>', same?.itemId ?? ''))
    .execute();
  if (same === null) return;
  await trx
    .updateTable('import_double')
    .set({
      answer: 'same',
      answered_at: sql<Date>`now()`,
      before: jsonb({ ...same.before } as unknown as JsonObject),
    })
    .where('account_id', '=', accountId)
    .where('item_id', '=', secondId)
    .where('candidate_item_id', '=', same.itemId)
    .where('answer', 'is', null)
    .execute();
}

/**
 * Every open question about the second copy is settled with her answer, in whichever import
 * asked it: the app may show an older import's while a newer one asks again.
 */
async function settleQuestions(
  trx: DbTransaction,
  accountId: string,
  secondId: string,
  settled:
    { outcome: 'already_listed' } | { outcome: 'merged'; itemId: string; listingId: string | null },
): Promise<void> {
  const questions = await trx
    .updateTable('listing_import_entry')
    .set({
      outcome: settled.outcome,
      settled_at: sql<Date>`now()`,
      candidates: jsonb([]),
      double_item_id: null,
      ...(settled.outcome === 'merged'
        ? { match: 'seller', item_id: settled.itemId, listing_id: settled.listingId }
        : {}),
    })
    .where('account_id', '=', accountId)
    .where('double_item_id', '=', secondId)
    .where('outcome', '=', 'needs_you')
    .returning('import_id')
    .execute();
  for (const importId of new Set(questions.map((question) => question.import_id))) {
    await recount(trx, { account_id: accountId, import_id: importId });
  }
}

/**
 * The second copy's listing becomes a listing of the item the seller had first, and the second
 * copy is archived (see the module comment); answers that listing's id. Nothing of the first
 * item changes but its listings and, as after any listing it gains, whether it is listed.
 */
async function joinSecondCopy(
  trx: DbTransaction,
  join: {
    accountId: string;
    entryId: string;
    marketplace: Marketplace;
    secondId: string;
    firstId: string;
    userId: string;
  },
): Promise<{ listingId: string | null; before: JoinBefore }> {
  const { accountId, secondId, firstId } = join;
  const items = await trx
    .selectFrom('inventory_item')
    .select(['id', 'status', 'client_code'])
    .where('account_id', '=', accountId)
    .where('id', 'in', [firstId, secondId])
    .orderBy('id')
    .forUpdate()
    .execute();
  const first = items.find((item) => item.id === firstId);
  const second = items.find((item) => item.id === secondId);
  if (
    first === undefined ||
    second === undefined ||
    first.status === 'archived' ||
    second.status === 'archived' ||
    firstId === secondId
  ) {
    throw new AnswerRefusedError(
      'not_a_candidate',
      "That item is no longer in Listora. Tap another one, or tap It's a different item.",
    );
  }
  const before: JoinBefore = {
    firstStatus: first.status,
    marks: await soldMarks(trx, accountId, secondId),
    held: [],
    posts: [],
    saleIds: [],
    setAside: null,
  };
  // A sale already recorded on the second copy is the garment's sale: it becomes a sale of
  // the item she had first, so it counts for that item and for its client. When the first
  // item has a sale of its own that stands, one garment would count as two: the one she
  // entered by hand counts, and the shop's is set aside (sold-pairs.ts). Any other two sales
  // each stay where they are.
  const firstSales = await standingSales(trx, accountId, firstId);
  const secondSales = await standingSales(trx, accountId, secondId);
  const counted = firstSales[0];
  const [aside] = secondSales;
  let secondSold = secondSales.length > 0;
  if (counted !== undefined && aside !== undefined) {
    if (!sameSaleTwice(firstSales, secondSales)) {
      throw new AnswerRefusedError(
        'listed_there',
        "Both of these have a sale in Listora, so each sale stays on its own item. Tap It's a different item.",
      );
    }
    before.setAside = await setAsideSale(trx, accountId, aside, counted.saleId);
    secondSold = false;
  }
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'marketplace', 'status', 'external_listing_id'])
    .where('account_id', '=', accountId)
    .where('item_id', '=', secondId)
    .orderBy('id')
    .forUpdate()
    .execute();
  const listingIds = listings.map((listing) => listing.id);
  if (listingIds.length > 0) {
    const busy = await trx
      .selectFrom('marketplace_operation')
      .select('id')
      .where('account_id', '=', accountId)
      .where('listing_id', 'in', listingIds)
      .where('status', 'in', [...UNFINISHED_STATUSES])
      .executeTakeFirst();
    if (busy !== undefined) {
      throw new AnswerRefusedError(
        'listed_there',
        'Listora is still working on this listing. Answer again in a minute.',
      );
    }
  }
  const live = listings.filter((listing) => !NOT_LIVE.includes(listing.status));
  if (listings.length > 0) {
    // The first item's listing there that Listora holds without its id on the shop is this
    // same listing: she posted it by hand, and the second copy was made when the shop's
    // listing was read. A garment has one listing on a shop, and her "same item" says the two
    // are one garment, so that record is closed and the listing with the shop's id takes its
    // place. Only Listora's record changes: nothing is ended, edited, or posted on the shop.
    const held = await trx
      .selectFrom('marketplace_listing')
      .select(['id', 'status'])
      .where('account_id', '=', accountId)
      .where('item_id', '=', firstId)
      .where('marketplace', 'in', [...new Set(listings.map((listing) => listing.marketplace))])
      .where('status', 'in', ['active', 'unknown'])
      .where('external_listing_id', 'is', null)
      .where('pending_external_listing_id', 'is', null)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('marketplace_operation as operation')
              .select('operation.id')
              .whereRef('operation.account_id', '=', 'marketplace_listing.account_id')
              .whereRef('operation.listing_id', '=', 'marketplace_listing.id')
              .where('operation.status', 'in', [...UNFINISHED_STATUSES]),
          ),
        ),
      )
      .orderBy('id')
      .forUpdate()
      .execute();
    if (held.length > 0) {
      await trx
        .updateTable('marketplace_listing')
        .set({ status: 'ended', ended_at: sql<Date>`now()` })
        .where('account_id', '=', accountId)
        .where(
          'id',
          'in',
          held.map((record) => record.id),
        )
        .execute();
      before.held = held.map((record) => ({
        listingId: record.id,
        status: record.status === 'unknown' ? 'unknown' : 'active',
      }));
    }
  }
  // Or the first item's record there is of a post that did not go up (posts-not-up.ts): the
  // post is withdrawn and its record closed, for the same reason.
  for (const marketplace of new Set(live.map((listing) => listing.marketplace))) {
    const post = await withdrawPostNotUp(trx, accountId, marketplace, firstId);
    if (post !== null) before.posts.push(post);
  }
  if (live.length > 0) {
    // An item has one live listing per marketplace.
    const taken = await trx
      .selectFrom('marketplace_listing')
      .select('marketplace')
      .where('account_id', '=', accountId)
      .where('item_id', '=', firstId)
      .where('marketplace', 'in', [...new Set(live.map((listing) => listing.marketplace))])
      .where('status', 'not in', [...NOT_LIVE])
      .executeTakeFirst();
    if (taken !== undefined) {
      const name = MARKETPLACE_NAMES[taken.marketplace];
      throw new AnswerRefusedError(
        'listed_there',
        `That item already has a ${name} listing that is still for sale, and an item can have only one ${name} listing. If this is another garment, tap It's a different item.`,
      );
    }
  }
  // A sale names its item and its listing together, so the sales let go of the listing while
  // it changes hands, and take it up again with their new item below.
  const sales = secondSold
    ? await trx
        .selectFrom('sale_item')
        .select(['id', 'sale_id', 'listing_id'])
        .where('account_id', '=', accountId)
        .where('item_id', '=', secondId)
        .orderBy('id')
        .forUpdate()
        .execute()
    : [];
  before.saleIds = sales.map((sale) => sale.sale_id);
  if (sales.length > 0) {
    await trx
      .updateTable('sale_item')
      .set({ listing_id: null })
      .where('account_id', '=', accountId)
      .where('item_id', '=', secondId)
      .execute();
  }
  if (listingIds.length > 0) {
    await trx
      .updateTable('marketplace_listing')
      // Joined on her answer: not certainly one garment until she says so once more. The
      // copy it came from stays named, so the two can be separated again.
      .set({
        item_id: firstId,
        joined_by: 'seller',
        join_confirmed_at: null,
        joined_from_item_id: secondId,
      })
      .where('account_id', '=', accountId)
      .where('id', 'in', listingIds)
      .execute();
    // What the marketplace said of the listing follows it: its offers, and what waits on it.
    await trx
      .updateTable('marketplace_offer')
      .set({ item_id: firstId })
      .where('account_id', '=', accountId)
      .where('listing_id', 'in', listingIds)
      .execute();
    await trx
      .updateTable('user_task')
      .set({ item_id: firstId })
      .where('account_id', '=', accountId)
      .where('listing_id', 'in', listingIds)
      .where('item_id', '=', secondId)
      .execute();
    // A listing marked as sold by hand that a sale of the first item explains: Today has no
    // question left about it (`listingSoldUnrecorded` in @listora/sales).
    const sale = await trx
      .selectFrom('sale_item')
      .innerJoin('sale', (on) =>
        on
          .onRef('sale.account_id', '=', 'sale_item.account_id')
          .onRef('sale.id', '=', 'sale_item.sale_id'),
      )
      .select('sale_item.id')
      .where('sale_item.account_id', '=', accountId)
      .where('sale_item.item_id', '=', firstId)
      .where('sale.status', 'not in', ['canceled', 'returned'])
      .executeTakeFirst();
    if (sale !== undefined) {
      await trx
        .updateTable('marketplace_listing')
        .set({ sold_unrecorded_at: null })
        .where('account_id', '=', accountId)
        .where('id', 'in', listingIds)
        .where('sold_unrecorded_at', 'is not', null)
        .execute();
    }
  }
  await syncItemListedStatus(trx, accountId, firstId);
  for (const listing of listings) {
    await trx
      .insertInto('audit_log')
      .values({
        account_id: accountId,
        item_id: firstId,
        actor_kind: 'user',
        actor_user_id: join.userId,
        action: 'listing.imported',
        changes: jsonb({
          marketplace: listing.marketplace,
          externalListingId: listing.external_listing_id,
          match: 'seller',
          secondCopy: true,
        }),
      })
      .execute();
  }
  // The second copy's sale is the first item's now, with what Listora did about it; the item
  // is sold as the second copy was. Nothing she set on it changes: its client, code, price,
  // title, text, and photos stay, so the sale counts for that client.
  if (secondSold) {
    for (const sale of sales) {
      await moveSaleLine(trx, accountId, {
        lineId: sale.id,
        itemId: firstId,
        listingId: sale.listing_id,
      });
    }
    if (SOLD.includes(second.status) && !SOLD.includes(first.status)) {
      await trx
        .updateTable('inventory_item')
        .set({ status: second.status })
        .where('account_id', '=', accountId)
        .where('id', '=', firstId)
        .execute();
    }
  }
  // Still for sale for a garment that sold: a task asks her, and nothing is ended.
  if (SOLD.includes(first.status) || (secondSold && SOLD.includes(second.status))) {
    const stillUp = await trx
      .selectFrom('marketplace_listing')
      .select('id')
      .where('account_id', '=', accountId)
      .where('item_id', '=', firstId)
      .where('status', 'not in', [...NOT_LIVE])
      .orderBy('id')
      .execute();
    for (const listing of stillUp) {
      await askAboutSoldItemsListing(trx, { accountId, itemId: firstId, listingId: listing.id });
    }
  }
  // The second copy holds nothing that counts now. It keeps its own details and photos, out
  // of the seller's stock for good: archived with the status it had, which never comes back.
  await trx
    .updateTable('inventory_item')
    .set({
      status: 'archived',
      pre_archive_status: second.status,
      // The code an import read from the listing that is now the first item's.
      client_code: null,
    })
    .where('account_id', '=', accountId)
    .where('id', '=', secondId)
    .execute();
  await trx
    .insertInto('audit_log')
    .values({
      account_id: accountId,
      item_id: secondId,
      actor_kind: 'user',
      actor_user_id: join.userId,
      action: 'item.joined',
      changes: jsonb({
        into: firstId,
        ...(second.client_code === null ? {} : { clientCode: second.client_code }),
      }),
    })
    .execute();
  const listingId =
    listings.find((listing) => listing.marketplace === join.marketplace)?.id ?? null;
  return { listingId, before };
}
