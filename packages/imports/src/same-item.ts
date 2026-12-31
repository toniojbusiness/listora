/**
 * Looking again at a "same item" answer, and undoing it (docs/features/shop-removal.md,
 * "Looking again"), where no second item was in Listora: her answer joined a listing to an item
 * (resolve.ts), gave a listing Listora held its id on the shop, or put a sold listing and its
 * sale on an item (sold.ts). An answer about a second item is its pair's (doubles.ts), and is
 * looked at again the same way.
 *
 * Each answer is kept with what it changed as it was (`rememberAnswer`), and is asked about
 * once more, a day later at the soonest, as an import's own question: where an import reads the
 * listing (`openAnswerReview`, apply.ts), and for a sold one, which no page shows, when an
 * import of its shop starts (`askAnswerReviews`). So the app she has installed shows it.
 *
 * - **The item**: they stay one, and from then on the listing is certainly that garment.
 * - **"It's a different item"** (`undoAnswer`): the item is what it was before her answer, and
 *   the listing is an item of its own, made from what the shop showed of it, with the sale it
 *   made, its offers, and its tasks. What gave way to the listing is back: a record she had
 *   posted by hand, or a post that did not go up, with its reason and its Retry. What she
 *   changed on the item herself since stays as she set it.
 * - **"Don't import"**: all stays as it is, and she is not asked again.
 *
 * None of the three changes anything on a shop, and nothing here runs by itself: each change is
 * her tap.
 */
import { sql, type Selectable } from 'kysely';

import { MAX_IMPORTED_PHOTOS } from '@listora/automation';
import {
  addJob,
  createInventoryItem,
  inTransaction,
  jsonb,
  type DbExecutor,
  type DbTransaction,
  type ItemStatus,
  type JsonObject,
  type JsonValue,
  type ListingImportEntryTable,
  type Marketplace,
  type SameItemAnswerTable,
  listingClientCode,
} from '@listora/db';
import type { ListedListing } from '@listora/marketplaces';
import { syncItemListedStatus } from '@listora/operations';

import { AnswerRefusedError, type ImportAnswer } from './answers.ts';
import {
  fetchPhotoUrls,
  insertItemPhotos,
  recount,
  type ImportApplyDependencies,
} from './apply.ts';
import { importedItem, importedListingColumns, type ImportedItem } from './details.ts';
import { ownerAudit, ownerByCode } from './owner.ts';
import { reopenRecord, restorePostNotUp, type WithdrawnPost } from './posts-not-up.ts';
import { listedListing } from './read-entry.ts';
import { SOLD_ITEM_PHOTOS } from './sold.ts';
import {
  handOver,
  heldClosedWith,
  postWithdrawnWith,
  refuseWhileBusy,
  releaseSales,
  restoreItemStatus,
  restoreSoldMarks,
  settleSales,
  soldBy,
  type MovingSales,
} from './take-apart.ts';

type EntryRow = Selectable<ListingImportEntryTable>;
type AnswerRow = Selectable<SameItemAnswerTable>;

/**
 * How long after an answer she is asked about it once more. Right after it, the same question
 * again reads as if Listora had not kept her answer; the next day it is a second look.
 */
export const REVIEW_AFTER_HOURS = 24;

/** From when an answer given now is asked about once more. */
export function reviewOwedFrom() {
  return sql<Date>`now() + make_interval(hours => ${REVIEW_AFTER_HOURS})`;
}

/** What an answer changed, as it was (`same_item_answer.before`). */
export interface AnswerBefore {
  /** The item she named. */
  itemStatus: ItemStatus;
  /** The post that did not go up that gave way to the listing. */
  post?: WithdrawnPost;
  /** The held listing's own columns, before it took the shop's id (`heldColumns`). */
  held?: JsonObject;
}

/** Keeps a "same item" answer about a listing alone, so that she can look again and undo it. */
export async function rememberAnswer(
  trx: DbTransaction,
  answer: {
    accountId: string;
    kind: AnswerRow['kind'];
    itemId: string;
    listingId: string;
    shown: JsonObject;
    before: AnswerBefore;
  },
): Promise<void> {
  await trx
    .insertInto('same_item_answer')
    .values({
      account_id: answer.accountId,
      kind: answer.kind,
      item_id: answer.itemId,
      listing_id: answer.listingId,
      shown: jsonb(answer.shown),
      before: jsonb({ ...answer.before } as unknown as JsonObject),
      answered_at: sql<Date>`now()`,
      review_owed_at: reviewOwedFrom(),
    })
    .execute();
}

/** The columns of a held listing that taking the shop's id changes, or a later read of it may. */
const HELD_COLUMNS = [
  'connection_id',
  'status',
  'external_listing_id',
  'external_sku',
  'external_url',
  'title',
  'description',
  'price_cents',
  'listed_at',
  'ended_at',
  'last_verified_at',
  'remote_snapshot',
  'remote_revision',
  'absent_checked_at',
  'sold_unrecorded_at',
  'photos_read_at',
  'photos_tried_at',
] as const;

/** A held listing as it is now, each time to the microsecond, for `AnswerBefore.held`. */
export async function heldColumns(
  trx: DbTransaction,
  accountId: string,
  listingId: string,
): Promise<JsonObject> {
  const row = await trx
    .selectFrom('marketplace_listing')
    .select(sql<JsonObject>`to_jsonb(marketplace_listing)`.as('columns'))
    .where('account_id', '=', accountId)
    .where('id', '=', listingId)
    .executeTakeFirstOrThrow();
  return Object.fromEntries(
    HELD_COLUMNS.map((column): [string, JsonValue] => [column, row.columns[column] ?? null]),
  );
}

/**
 * The answer she is asked about once more, for a listing an import reads; `undefined` for every
 * other listing, and once she has looked.
 */
export async function openAnswerReview(
  executor: DbExecutor,
  accountId: string,
  listingId: string,
): Promise<{ answerId: string; itemId: string } | undefined> {
  const row = await owedReviews(executor, accountId)
    .where('listing.id', '=', listingId)
    .select(['answer.id', 'answer.item_id'])
    .executeTakeFirst();
  return row === undefined ? undefined : { answerId: row.id, itemId: row.item_id };
}

/** Every answer of the account that is due its second look, with its listing. */
function owedReviews(executor: DbExecutor, accountId: string) {
  return executor
    .selectFrom('same_item_answer as answer')
    .innerJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'answer.account_id')
        .onRef('listing.id', '=', 'answer.listing_id')
        // Moved on since (joined to another item with its item): that answer says it now.
        .onRef('listing.item_id', '=', 'answer.item_id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'answer.account_id')
        .onRef('item.id', '=', 'answer.item_id'),
    )
    .where('answer.account_id', '=', accountId)
    .where('answer.reviewed_at', 'is', null)
    .where('answer.review_owed_at', '<=', sql<Date>`now()`)
    .where('item.status', '<>', 'archived');
}

/**
 * Asks once more about the answers whose listing on the import's shop is sold: no import reads
 * a listing that is not for sale, so its question is put when an import of the shop starts, in
 * that import's transaction.
 */
export async function askAnswerReviews(
  trx: DbTransaction,
  started: { accountId: string; importId: string; marketplace: Marketplace },
): Promise<void> {
  const owed = await owedReviews(trx, started.accountId)
    .where('listing.marketplace', '=', started.marketplace)
    .where('listing.status', '=', 'sold')
    .where('listing.external_listing_id', 'is not', null)
    .select([
      'answer.id',
      'answer.item_id',
      'answer.shown',
      'listing.id as listing_id',
      'listing.external_listing_id',
    ])
    .orderBy('answer.id')
    .execute();
  let asked = 0;
  for (const answer of owed) {
    if (answer.external_listing_id === null) continue;
    const question = await trx
      .insertInto('listing_import_entry')
      .values({
        account_id: started.accountId,
        import_id: started.importId,
        marketplace: started.marketplace,
        external_listing_id: answer.external_listing_id,
        listing: jsonb({ ...answer.shown, status: 'sold' }),
        outcome: 'needs_you',
        settled_at: sql<Date>`now()`,
        item_id: answer.item_id,
        listing_id: answer.listing_id,
        candidates: jsonb([{ itemId: answer.item_id, reason: REVIEWED_REASON }]),
        same_item_answer_id: answer.id,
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
}

/** The reason a second look goes out with; its words say what it is (`answerReviewWhy`). */
export const REVIEWED_REASON = 'photo_and_title';

/**
 * Her answer when she is asked once more (see the module comment). Called with the account's
 * import lock held and the question's entry locked (resolve.ts).
 */
export async function answerReviewed(
  trx: DbTransaction,
  entry: EntryRow,
  answerId: string,
  userId: string,
  said: ImportAnswer,
): Promise<void> {
  const accountId = entry.account_id;
  const answer = await trx
    .selectFrom('same_item_answer')
    .selectAll()
    .where('account_id', '=', accountId)
    .where('id', '=', answerId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (answer.reviewed_at !== null) {
    throw new AnswerRefusedError(
      'answered',
      'This question was already answered. Pull down to see the ones that are left.',
    );
  }
  const reviewed = (undone: boolean) =>
    trx
      .updateTable('same_item_answer')
      .set({
        reviewed_at: sql<Date>`now()`,
        ...(undone ? { undone_at: sql<Date>`now()` } : {}),
      })
      .where('account_id', '=', accountId)
      .where('id', '=', answer.id)
      .execute();
  switch (said.answer) {
    case 'same_item': {
      if (said.itemId !== answer.item_id) {
        throw new AnswerRefusedError(
          'not_a_candidate',
          'Choose one of the items Listora asked about.',
        );
      }
      // From now on the listing is certainly this item's. One that joined nothing (a held
      // listing is the item's own) always was.
      await trx
        .updateTable('marketplace_listing')
        .set({ join_confirmed_at: sql<Date>`now()` })
        .where('account_id', '=', accountId)
        .where('id', '=', answer.listing_id)
        .where('item_id', '=', answer.item_id)
        .where('joined_by', 'is not', null)
        .execute();
      await reviewed(false);
      await settleReviews(trx, accountId, answer.id, {
        outcome: 'merged',
        match: 'seller',
        item_id: answer.item_id,
        listing_id: answer.listing_id,
      });
      return;
    }
    case 'new_item': {
      const own = await undoAnswer(trx, answer, userId);
      await reviewed(true);
      // It is an item of its own by her own word, so it is never asked about again.
      await settleReviews(trx, accountId, answer.id, {
        outcome: 'already_listed',
        new_item: true,
        item_id: own.itemId,
        listing_id: own.listingId,
      });
      return;
    }
    case 'skip':
      await reviewed(false);
      await settleReviews(trx, accountId, answer.id, { outcome: 'already_listed' });
      return;
  }
}

/** Every open question about the answer is settled, in whichever import asked it. */
async function settleReviews(
  trx: DbTransaction,
  accountId: string,
  answerId: string,
  settled: {
    outcome: 'merged' | 'already_listed';
    match?: 'seller';
    new_item?: true;
    item_id?: string;
    listing_id?: string;
  },
): Promise<void> {
  const questions = await trx
    .updateTable('listing_import_entry')
    .set({
      ...settled,
      settled_at: sql<Date>`now()`,
      candidates: jsonb([]),
      same_item_answer_id: null,
    })
    .where('account_id', '=', accountId)
    .where('same_item_answer_id', '=', answerId)
    .where('outcome', '=', 'needs_you')
    .returning('import_id')
    .execute();
  for (const importId of new Set(questions.map((question) => question.import_id))) {
    await recount(trx, { account_id: accountId, import_id: importId });
  }
}

/**
 * Undoes the answer (see the module comment): the listing leaves the item she named for an item
 * of its own, and the item is what it was. Refused in plain words, with nothing changed, while
 * a change to the listing is under way, and once its sale is on a statement she paid.
 */
async function undoAnswer(
  trx: DbTransaction,
  answer: AnswerRow,
  userId: string,
): Promise<{ itemId: string; listingId: string }> {
  const accountId = answer.account_id;
  const itemId = answer.item_id;
  const before = answer.before as unknown as AnswerBefore | null;
  const item = await trx
    .selectFrom('inventory_item')
    .select('status')
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .forUpdate()
    .executeTakeFirst();
  const listing = await trx
    .selectFrom('marketplace_listing')
    .selectAll()
    .where('account_id', '=', accountId)
    .where('id', '=', answer.listing_id)
    .where('item_id', '=', itemId)
    .forUpdate()
    .executeTakeFirst();
  if (item === undefined || listing === undefined) {
    throw new AnswerRefusedError('not_a_candidate', 'That item is no longer in Listora.');
  }
  await refuseWhileBusy(trx, accountId, [listing.id]);
  const sales = await releaseSales(trx, { accountId, itemId }, [listing.id]);
  const own = await ownItem(trx, answer, listing, sales);
  let listingId = listing.id;
  if (answer.kind === 'held') {
    listingId = await splitHeld(trx, answer, own.itemId, before?.held ?? null);
  } else {
    await handOver(
      trx,
      { accountId, fromId: itemId, toId: own.itemId, listingIds: [listing.id] },
      sales,
    );
  }
  await settleSales(trx, { accountId, itemId: own.itemId }, sales, [
    { id: listing.id, becomes: listingId },
  ]);
  await restoreSoldMarks(trx, accountId, [listingId]);
  if (answer.kind === 'listing') {
    const there = { accountId, itemId, marketplaces: [listing.marketplace] };
    const from = { table: 'same_item_answer', id: answer.id } as const;
    const post = before === null ? await postWithdrawnWith(trx, there, from) : before.post;
    if (post !== undefined && post !== null) await restorePostNotUp(trx, accountId, post);
    else if (before === null) {
      for (const held of await heldClosedWith(trx, there, from)) {
        await reopenRecord(trx, accountId, held, 'active');
      }
    }
  }
  await restoreItemStatus(trx, accountId, itemId, before?.itemStatus ?? null, sales);
  await syncItemListedStatus(trx, accountId, own.itemId);
  await trx
    .insertInto('audit_log')
    .values([
      {
        account_id: accountId,
        item_id: own.itemId,
        actor_kind: 'user',
        actor_user_id: userId,
        action: 'item.imported',
        changes: jsonb({
          marketplace: listing.marketplace,
          externalListingId: listing.external_listing_id,
          separatedFrom: itemId,
          owner: own.owner,
        }),
      },
      {
        account_id: accountId,
        item_id: itemId,
        actor_kind: 'user',
        actor_user_id: userId,
        action: 'listing.separated',
        changes: jsonb({
          marketplace: listing.marketplace,
          externalListingId: listing.external_listing_id,
          to: own.itemId,
        }),
      },
    ])
    .execute();
  await queueSeparatedPhotos(trx, { accountId, answerId: answer.id, itemId: own.itemId });
  return { itemId: own.itemId, listingId };
}

/** What of the listing's row its own item is made from. */
interface ListingRow {
  marketplace: Marketplace;
  status: string;
  title: string | null;
  description: string | null;
  price_cents: number | null;
  external_sku: string | null;
  remote_snapshot: JsonObject | null;
}

/**
 * The item the listing becomes: made from what the question showed of it, as an import makes
 * one, with the words and the price its shop has shown since. It is the client's whose code the
 * listing carries, or her own. Its photos are fetched right after (`addSeparatedPhotos`).
 */
async function ownItem(
  trx: DbTransaction,
  answer: AnswerRow,
  listing: ListingRow,
  sales: MovingSales,
): Promise<{ itemId: string; owner: JsonObject }> {
  const shown = shownNow(answer.shown, listing);
  const details =
    shown === null ? fromRow(answer.shown, listing) : importedItem(listing.marketplace, shown);
  const owner = await ownerByCode(
    trx,
    answer.account_id,
    listingClientCode(
      shown === null
        ? { title: details.title, description: listing.description, sku: listing.external_sku }
        : importedListingColumns(listing.marketplace, shown),
    ),
  );
  const status: ItemStatus = soldBy(sales) ?? (listing.status === 'sold' ? 'sold' : 'ready');
  const item = await createInventoryItem(trx, answer.account_id, {
    ...owner.columns,
    title: details.title,
    description: details.description,
    brand: details.brand,
    category: details.category,
    department: details.department,
    size_label: details.sizeLabel,
    size_system: details.sizeSystem,
    condition: details.condition,
    colors: details.colors,
    list_price_cents: details.listPriceCents,
    status,
    field_provenance: jsonb(
      Object.fromEntries(
        details.fromListing.map((field) => [
          field === 'listPriceCents' ? 'listPrice' : field,
          'marketplace',
        ]),
      ) as JsonObject,
    ),
  });
  return { itemId: item.id, owner: ownerAudit(owner) };
}

/** The listing as the question showed it, with what its shop has shown of it since. */
function shownNow(stored: JsonObject, listing: ListingRow): ListedListing | null {
  const shown = listedListing(stored);
  const since = listing.remote_snapshot;
  if (shown === null || since === null) return shown;
  const { title, description, priceCents } = since;
  return {
    ...shown,
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof description === 'string' ? { description } : {}),
    ...(typeof priceCents === 'number' ? { priceCents } : {}),
  };
}

/** An item of what little a sold order's line showed: its title and price. */
function fromRow(stored: JsonObject, listing: ListingRow): ImportedItem {
  const title = typeof stored['title'] === 'string' ? stored['title'] : listing.title;
  const price = typeof stored['priceCents'] === 'number' ? stored['priceCents'] : null;
  return {
    title,
    description: listing.description,
    brand: null,
    category: null,
    department: null,
    sizeLabel: null,
    sizeSystem: null,
    condition: null,
    colors: [],
    listPriceCents: listing.price_cents ?? price,
    fromListing: title === null ? ['listPriceCents'] : ['title', 'listPriceCents'],
  };
}

/**
 * A held listing that took a shop listing's id on her answer: the shop's listing gets a row of
 * its own on its own item, and the held one is what it was, with no id on the shop. The row's
 * history stays the held listing's. For an answer given before what it was is kept (`was` is
 * `null`), it keeps the price it has now, which the shop's read had put there.
 */
async function splitHeld(
  trx: DbTransaction,
  answer: AnswerRow,
  ownItemId: string,
  was: JsonObject | null,
): Promise<string> {
  const accountId = answer.account_id;
  const now = await heldColumns(trx, accountId, answer.listing_id);
  const back: JsonObject = was ?? {
    ...now,
    connection_id: null,
    status: 'active',
    external_listing_id: null,
    external_url: null,
    ended_at: null,
    last_verified_at: null,
    remote_snapshot: null,
    remote_revision: null,
    absent_checked_at: null,
    sold_unrecorded_at: null,
    photos_read_at: null,
    photos_tried_at: null,
  };
  // The id first: a shop's listing is one row.
  await writeColumns(trx, accountId, answer.listing_id, back);
  const made = await trx
    .insertInto('marketplace_listing')
    .columns(['account_id', 'item_id', 'marketplace', 'category_ref', 'condition', 'status'])
    .expression((eb) =>
      eb
        .selectFrom('marketplace_listing')
        .select([
          'account_id',
          sql<string>`${ownItemId}::uuid`.as('item_id'),
          'marketplace',
          'category_ref',
          'condition',
          sql<'draft'>`'draft'`.as('status'),
        ])
        .where('account_id', '=', accountId)
        .where('id', '=', answer.listing_id),
    )
    .returning('id')
    .executeTakeFirstOrThrow();
  await writeColumns(trx, accountId, made.id, now);
  // What came with the shop's listing since her answer is the shop's listing's.
  const since = sql<Date>`(select answered_at from same_item_answer
    where account_id = ${accountId} and id = ${answer.id})`;
  await trx
    .updateTable('marketplace_offer')
    .set({ item_id: ownItemId, listing_id: made.id })
    .where('account_id', '=', accountId)
    .where('listing_id', '=', answer.listing_id)
    .where('first_seen_at', '>=', since)
    .execute();
  await trx
    .updateTable('user_task')
    .set({ item_id: ownItemId, listing_id: made.id })
    .where('account_id', '=', accountId)
    .where('listing_id', '=', answer.listing_id)
    .where('operation_id', 'is', null)
    .where('created_at', '>=', since)
    .execute();
  return made.id;
}

/** Writes `HELD_COLUMNS` as `heldColumns` read them: the database reads its own JSON back. */
async function writeColumns(
  trx: DbTransaction,
  accountId: string,
  listingId: string,
  columns: JsonObject,
): Promise<void> {
  const names = sql.join(HELD_COLUMNS.map((column) => sql.ref(column)));
  await sql`
    update marketplace_listing
    set (${names}) = (
      select ${names}
      from jsonb_populate_record(null::marketplace_listing, ${JSON.stringify(columns)}::jsonb)
    )
    where account_id = ${accountId} and id = ${listingId}
  `.execute(trx);
}

/** The worker's task: the photos of an item an undone answer made. */
export const SEPARATED_PHOTOS_TASK = 'separated_item_photos';

/** How often the photos are tried when the shop's image host gives none, an hour apart. */
const PHOTO_TRIES = 6;
const PHOTO_RETRY_MS = 60 * 60 * 1000;

export interface SeparatedPhotosPayload {
  accountId: string;
  answerId: string;
  itemId: string;
  /** Which try this is, from `1`; absent for the first. */
  attempt?: string;
}

async function queueSeparatedPhotos(
  executor: DbExecutor,
  payload: SeparatedPhotosPayload,
  runAt?: Date,
): Promise<void> {
  await addJob(executor, {
    task: SEPARATED_PHOTOS_TASK,
    payload: { ...payload },
    jobKey: `separated-photos:${payload.itemId}`,
    ...(runAt === undefined ? {} : { runAt }),
  });
}

export function isSeparatedPhotosPayload(value: unknown): value is SeparatedPhotosPayload {
  if (typeof value !== 'object' || value === null) return false;
  const { accountId, answerId, itemId } = value as Record<string, unknown>;
  return (
    typeof accountId === 'string' && typeof answerId === 'string' && typeof itemId === 'string'
  );
}

/**
 * Gives an item an undone answer made the photos its listing showed, fetched like an import's
 * and only while it has none: photos she added meanwhile are hers. When the shop's image host
 * gives none of them, it is tried again an hour later, a few times.
 */
export async function addSeparatedPhotos(
  deps: Pick<ImportApplyDependencies, 'db' | 'storage' | 'photos' | 'photoJobs' | 'logger'>,
  payload: SeparatedPhotosPayload,
): Promise<number> {
  const { accountId, itemId } = payload;
  const answer = await deps.db
    .selectFrom('same_item_answer')
    .select(['shown', 'kind'])
    .where('account_id', '=', accountId)
    .where('id', '=', payload.answerId)
    .executeTakeFirst();
  const shown = answer === undefined ? null : listedListing(answer.shown);
  const urls = (shown?.details.photoUrls ?? []).slice(
    0,
    answer?.kind === 'sale' ? SOLD_ITEM_PHOTOS : MAX_IMPORTED_PHOTOS,
  );
  if (urls.length === 0 || (await hasPhotos(deps.db, accountId, itemId)) !== false) return 0;
  const log = deps.logger.child({ task: SEPARATED_PHOTOS_TASK });
  const photos = await fetchPhotoUrls(deps, urls, log);
  if (photos.length === 0) {
    const attempt = Number(payload.attempt ?? '1');
    if (attempt < PHOTO_TRIES) {
      await queueSeparatedPhotos(
        deps.db,
        { ...payload, attempt: String(attempt + 1) },
        new Date(Date.now() + PHOTO_RETRY_MS),
      );
    }
    return 0;
  }
  return inTransaction(deps.db, async (trx) => {
    if ((await hasPhotos(trx, accountId, itemId, 'lock')) !== false) return 0;
    await insertItemPhotos(deps, trx, accountId, itemId, photos);
    return photos.length;
  });
}

/** Whether the item has a photo; `null` when it is gone. */
async function hasPhotos(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
  lock?: 'lock',
): Promise<boolean | null> {
  const item = await executor
    .selectFrom('inventory_item')
    .select('id')
    .where('account_id', '=', accountId)
    .where('id', '=', itemId)
    .$if(lock === 'lock', (query) => query.forUpdate())
    .executeTakeFirst();
  if (item === undefined) return null;
  const photo = await executor
    .selectFrom('photo')
    .select('id')
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .limit(1)
    .executeTakeFirst();
  return photo !== undefined;
}
