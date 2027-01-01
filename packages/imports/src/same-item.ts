/**
 * Undoing a "same item" answer (docs/features/shop-removal.md, "Undoing an answer"): only when
 * she asks for it, and never offered as a question (`undoSameItemAnswer`). Where a second copy
 * was joined, the two are separated (doubles.ts). Where no second item was in Listora, her
 * answer joined a listing to an item (resolve.ts), gave a listing Listora held its id on the
 * shop, or put a sold listing and its sale on an item (sold.ts): each such answer is kept with
 * what it changed, as it was (`rememberAnswer`).
 *
 * Undone, the item is what it was before her answer, and the listing is an item of its own, made
 * from what the shop showed of it, with the sale it made, its offers, and its tasks. What gave
 * way to the listing is back: a record she had posted by hand, or a post that did not go up,
 * with its reason and its Retry. What she changed on the item herself since stays as she set it.
 * Nothing changes on a shop.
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
  type Marketplace,
  type SameItemAnswerTable,
  listingClientCode,
  lockConnections,
} from '@listora/db';
import { MARKETPLACE_NAMES, type ListedListing } from '@listora/marketplaces';
import { syncItemListedStatus } from '@listora/operations';

import { AnswerRefusedError } from './answers.ts';
import {
  fetchPhotoUrls,
  insertItemPhotos,
  lockAccount,
  type ImportApplyDependencies,
} from './apply.ts';
import { importedItem, importedListingColumns, type ImportedItem } from './details.ts';
import { separatePair } from './doubles.ts';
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

type AnswerRow = Selectable<SameItemAnswerTable>;

/** What an answer changed, as it was (`same_item_answer.before`). */
export interface AnswerBefore {
  /** The item she named. */
  itemStatus: ItemStatus;
  /** The post that did not go up that gave way to the listing. */
  post?: WithdrawnPost;
  /** The held listing's own columns, before it took the shop's id (`heldColumns`). */
  held?: JsonObject;
}

/** Keeps a "same item" answer about a listing alone, so that she can undo it. */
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

/** An answer of hers that can be undone, and what undoing it says. */
export interface UndoableAnswer {
  listingId: string;
  marketplace: Marketplace;
  /** What she said. */
  words: string;
  /** What undoing it does, in one sentence. */
  explanation: string;
}

/**
 * Her "same item" answers that stand about the item's listings, the newest listing first: the
 * ones `undoSameItemAnswer` undoes.
 */
export async function undoableAnswers(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
): Promise<UndoableAnswer[]> {
  const rows = await executor
    .selectFrom('marketplace_listing as listing')
    .leftJoin('inventory_item as copy', (join) =>
      join
        .onRef('copy.account_id', '=', 'listing.account_id')
        .onRef('copy.id', '=', 'listing.joined_from_item_id')
        .on('copy.status', '=', 'archived'),
    )
    .leftJoin('same_item_answer as answer', (join) =>
      join
        .onRef('answer.account_id', '=', 'listing.account_id')
        .onRef('answer.listing_id', '=', 'listing.id')
        .onRef('answer.item_id', '=', 'listing.item_id')
        .on('answer.undone_at', 'is', null),
    )
    .select((eb) => [
      'listing.id',
      'listing.marketplace',
      'copy.id as copyId',
      eb
        .or([
          eb.exists(
            eb
              .selectFrom('sale_item')
              .innerJoin('sale', (join) =>
                join
                  .onRef('sale.account_id', '=', 'sale_item.account_id')
                  .onRef('sale.id', '=', 'sale_item.sale_id'),
              )
              .select('sale_item.id')
              .whereRef('sale_item.account_id', '=', 'listing.account_id')
              .whereRef('sale_item.listing_id', '=', 'listing.id')
              .where('sale.status', 'not in', ['canceled', 'returned']),
          ),
          // Set aside for the sale she had entered: it counts again (sold-pairs.ts).
          eb.exists(
            eb
              .selectFrom('sale_item')
              .innerJoin('sale', (join) =>
                join
                  .onRef('sale.account_id', '=', 'sale_item.account_id')
                  .onRef('sale.id', '=', 'sale_item.sale_id'),
              )
              .select('sale_item.id')
              .whereRef('sale_item.account_id', '=', 'copy.account_id')
              .whereRef('sale_item.item_id', '=', 'copy.id')
              .where('sale.set_aside_status', 'is not', null),
          ),
        ])
        .as('sold'),
    ])
    .where('listing.account_id', '=', accountId)
    .where('listing.item_id', '=', itemId)
    .where((eb) => eb.or([eb('copy.id', 'is not', null), eb('answer.id', 'is not', null)]))
    .orderBy('listing.id', 'desc')
    .execute();
  return rows.map((row) => ({
    listingId: row.id,
    marketplace: row.marketplace,
    ...answerWords({
      marketplace: row.marketplace,
      secondCopy: row.copyId !== null,
      sold: row.sold === true,
    }),
  }));
}

/** The words of an answer that stands, and of undoing it: what goes back, and what does not. */
export function answerWords(facts: {
  marketplace: Marketplace;
  /** The listing came with an item of its own, which comes back. */
  secondCopy: boolean;
  /** The listing made a sale, which goes with it. */
  sold: boolean;
}): { words: string; explanation: string } {
  const name = MARKETPLACE_NAMES[facts.marketplace];
  const what = facts.sold ? `The ${name} listing and its sale` : `The ${name} listing`;
  const goes = facts.secondCopy
    ? `${facts.sold ? 'go' : 'goes'} back to the item ${facts.sold ? 'they were' : 'it was'} on before`
    : `${facts.sold ? 'get' : 'gets'} an item of ${facts.sold ? 'their' : 'its'} own`;
  return {
    words: `You said this ${name} listing is the same item.`,
    explanation: `${what} ${goes}, this item is as it was before your answer, and nothing changes on ${name}.`,
  };
}

/**
 * Her "same item" about this listing was wrong, and she says so: the answer is undone (see the
 * module comment). Returns the item the listing is now, and its row there. Refused in plain
 * words, with nothing changed: a listing no answer of hers stands about, one with a change under
 * way, and one whose sale is on a statement she paid.
 */
export async function undoSameItemAnswer(
  executor: DbExecutor,
  undo: { accountId: string; userId: string; listingId: string },
): Promise<{ itemId: string; listingId: string }> {
  const { accountId, userId, listingId } = undo;
  return inTransaction(executor, async (trx) => {
    await lockAccount(trx, accountId);
    const listing = await trx
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id', 'connection_id', 'joined_from_item_id'])
      .where('account_id', '=', accountId)
      .where('id', '=', listingId)
      .executeTakeFirst();
    if (listing === undefined) {
      throw new AnswerRefusedError('not_found', 'That listing is no longer in Listora.');
    }
    if (listing.connection_id !== null) {
      await lockConnections(trx, accountId, [listing.connection_id]);
    }
    const copyId = listing.joined_from_item_id;
    if (copyId !== null) {
      await separatePair(trx, { accountId, secondId: copyId, firstId: listing.item_id, userId });
      return { itemId: copyId, listingId };
    }
    const answer = await trx
      .selectFrom('same_item_answer')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('listing_id', '=', listingId)
      .where('item_id', '=', listing.item_id)
      .where('undone_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (answer === undefined) {
      throw new AnswerRefusedError('not_found', 'This listing is already on an item of its own.');
    }
    const own = await undoAnswer(trx, answer, userId);
    await trx
      .updateTable('same_item_answer')
      .set({ undone_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .where('id', '=', answer.id)
      .execute();
    await saidOwnItem(trx, accountId, own);
    return own;
  });
}

/**
 * It is an item of its own by her own word, as if she had said so when an import asked: no
 * import asks about it again (`new_item` on the newest entry that read it).
 */
async function saidOwnItem(
  trx: DbTransaction,
  accountId: string,
  own: { itemId: string; listingId: string },
): Promise<void> {
  const newest = await trx
    .selectFrom('listing_import_entry as entry')
    .innerJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'entry.account_id')
        .onRef('listing.marketplace', '=', 'entry.marketplace')
        .onRef('listing.external_listing_id', '=', 'entry.external_listing_id'),
    )
    .select('entry.id')
    .where('entry.account_id', '=', accountId)
    .where('listing.id', '=', own.listingId)
    .orderBy('entry.id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (newest === undefined) return;
  await trx
    .updateTable('listing_import_entry')
    .set({ new_item: true, item_id: own.itemId, listing_id: own.listingId })
    .where('account_id', '=', accountId)
    .where('id', '=', newest.id)
    .execute();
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
