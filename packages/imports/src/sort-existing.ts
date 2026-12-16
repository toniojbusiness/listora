/**
 * The one sort of the items imported before client codes were read from listings
 * (docs/features/imports.md, "Items imported before"). Those items arrived under "To sort" for
 * the seller to sort by hand. This job sorts them the way an import now does: an item whose
 * listing carries a client's code becomes that client's with that code, and one with no code
 * becomes the seller's own.
 *
 * **Which accounts.** The migration that brought client codes to imports wrote a row in
 * `imported_item_sort` for every account that had items under "To sort" at that moment. Only
 * those accounts are sorted, each once: the worker queues this job at every start, and the job
 * does the accounts whose row is not finished yet. An account made later has no row.
 *
 * **Which items.** Only items still under "To sort". An item the seller has sorted is not
 * unsorted any more, so it is never read here, and neither is a code the seller typed.
 *
 * - No listing of the item carries a code: the seller's own.
 * - Its listings carry one code: the client's with those letters (made when the account has
 *   none, owner.ts), with that code; without a code when another item has it.
 * - Its listings carry different codes: it stays under "To sort", where the seller sees it.
 *
 * **Safe to run twice.** Each item is sorted in a transaction of its own that also counts it on
 * the account's row, under the account's import lock, so an import settling at the same moment
 * and this job take turns. A run that stops half way is picked up by the next one, which finds
 * only the items still unsorted, and no item is counted twice.
 */
import { sql } from 'kysely';

import { addJob, inTransaction, type Db, type DbExecutor, type DbTransaction } from '@listora/db';
import type { Logger } from '@listora/shared';

import { listingClientCode, type ListingClientCode } from './client-code.ts';
import { sortItemByCode, sortItemToOwn, type SortedBy } from './owner.ts';

/** The worker's task, queued at every start. */
export const IMPORTED_ITEM_SORT_TASK = 'imported_item_sort';
const JOB_KEY = 'imported-item-sort';
/** Items read per round. */
const BATCH = 100;

const BY: SortedBy = { actor: 'system', changes: { sort: 'imported_items' } };

export interface ImportedItemSortDependencies {
  db: Db;
  logger: Logger;
  /** The clock a client made here is added by (tests set it). */
  now?: () => Date;
}

/** What the sort did, in counts only. */
export interface ImportedItemSortCounts {
  /** Accounts sorted in this run. */
  accounts: number;
  clientsMade: number;
  toClients: number;
  /** Of `toClients`: items whose code another item has, so they have none. */
  codesTaken: number;
  toOwn: number;
  /** Items whose listings carry more than one code; they stay under "To sort". */
  leftUnsorted: number;
}

/** Asks the worker to sort what is owed; one job however often it is asked. */
export async function queueImportedItemSort(executor: DbExecutor): Promise<void> {
  await addJob(executor, { task: IMPORTED_ITEM_SORT_TASK, payload: {}, jobKey: JOB_KEY });
}

/** Sorts every account that is still owed it, and says what it did. */
export async function sortImportedItems(
  deps: ImportedItemSortDependencies,
): Promise<ImportedItemSortCounts> {
  const log = deps.logger.child({ task: IMPORTED_ITEM_SORT_TASK });
  const owed = await deps.db
    .selectFrom('imported_item_sort')
    .select('account_id')
    .where('finished_at', 'is', null)
    .orderBy('account_id')
    .execute();
  const total: ImportedItemSortCounts = {
    accounts: 0,
    clientsMade: 0,
    toClients: 0,
    codesTaken: 0,
    toOwn: 0,
    leftUnsorted: 0,
  };
  for (const { account_id: accountId } of owed) {
    const counts = await sortAccount(deps, accountId);
    if (counts === null) continue;
    total.accounts += 1;
    total.clientsMade += counts.clients_made;
    total.toClients += counts.to_clients;
    total.codesTaken += counts.codes_taken;
    total.toOwn += counts.to_own;
    total.leftUnsorted += counts.left_unsorted;
    // Counts and the account's id only: never an item, a code, or a client.
    log.info(
      {
        event: 'imported_items_sorted',
        accountId,
        clientsMade: counts.clients_made,
        toClients: counts.to_clients,
        codesTaken: counts.codes_taken,
        toOwn: counts.to_own,
        leftUnsorted: counts.left_unsorted,
      },
      'imported items sorted by their client codes',
    );
  }
  return total;
}

/** One account's unsorted items, then its row finished; `null` when another run finished it. */
async function sortAccount(deps: ImportedItemSortDependencies, accountId: string) {
  let after: string | null = null;
  for (;;) {
    const items: { id: string }[] = await deps.db
      .selectFrom('inventory_item')
      .select('id')
      .where('account_id', '=', accountId)
      .where('ownership', '=', 'unsorted')
      .$if(after !== null, (query) => query.where('id', '>', after ?? ''))
      .orderBy('id')
      .limit(BATCH)
      .execute();
    if (items.length === 0) break;
    for (const item of items) {
      await inTransaction(deps.db, (trx) => sortItem(trx, accountId, item.id, deps.now?.()));
      after = item.id;
    }
  }
  return deps.db
    .updateTable('imported_item_sort')
    .set({
      finished_at: sql<Date>`now()`,
      left_unsorted: (eb) =>
        eb
          .selectFrom('inventory_item')
          .select((item) => item.fn.countAll<number>().as('count'))
          .where('inventory_item.account_id', '=', accountId)
          .where('inventory_item.ownership', '=', 'unsorted'),
    })
    .where('account_id', '=', accountId)
    .where('finished_at', 'is', null)
    .returning(['clients_made', 'to_clients', 'codes_taken', 'to_own', 'left_unsorted'])
    .executeTakeFirst()
    .then((row) => row ?? null);
}

/** One item, and its count on the account's row, in one transaction. */
async function sortItem(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
  now: Date | undefined,
): Promise<void> {
  // The lock an import settles every listing under (apply.ts).
  await sql`select pg_advisory_xact_lock(hashtextextended(${`listing_import:${accountId}`}, 0))`.execute(
    trx,
  );
  const codes = await itemCodes(trx, accountId, itemId);
  if (codes.length > 1) return;
  const code = codes[0];
  if (code === undefined) {
    if (await sortItemToOwn(trx, accountId, itemId, BY)) await count(trx, accountId, { toOwn: 1 });
    return;
  }
  const owner = await sortItemByCode(trx, accountId, itemId, code, BY, now);
  if (owner === null) return;
  await count(trx, accountId, {
    toClients: 1,
    codesTaken: owner.codeTaken === null ? 0 : 1,
    clientsMade: owner.client?.made === true ? 1 : 0,
  });
}

/** The different client codes the item's listings carry. */
async function itemCodes(
  trx: DbTransaction,
  accountId: string,
  itemId: string,
): Promise<ListingClientCode[]> {
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select(['title', 'description', 'external_sku'])
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const codes = new Map<string, ListingClientCode>();
  for (const listing of listings) {
    const code = listingClientCode({
      title: listing.title,
      description: listing.description,
      sku: listing.external_sku,
    });
    if (code !== null) codes.set(code.code, code);
  }
  return [...codes.values()];
}

async function count(
  trx: DbTransaction,
  accountId: string,
  add: { toClients?: number; codesTaken?: number; clientsMade?: number; toOwn?: number },
): Promise<void> {
  await trx
    .updateTable('imported_item_sort')
    .set((eb) => ({
      to_clients: eb('to_clients', '+', add.toClients ?? 0),
      codes_taken: eb('codes_taken', '+', add.codesTaken ?? 0),
      clients_made: eb('clients_made', '+', add.clientsMade ?? 0),
      to_own: eb('to_own', '+', add.toOwn ?? 0),
    }))
    .where('account_id', '=', accountId)
    .execute();
}
