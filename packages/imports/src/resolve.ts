/**
 * The seller's answer to an import's question (docs/features/imports.md): a listing that may be
 * an item Listora has is that item (`same_item`, one of the items it was asked about), an item of
 * its own (`new_item`, which the worker imports with its photos), or not imported (`skip`).
 *
 * `same_item` adds the listing to the item and changes nothing else of it. Where the item
 * stands decides the rest ("One garment, one item" in the doc):
 *
 * - **It has a listing there**: refused in plain words. An item has one listing per
 *   marketplace, so a second listing of one garment is not imported. When the import's read did
 *   not show that listing, it may be gone (relisted as this one), but an absence alone decides
 *   nothing: the words say that Listora is checking, and the listing joins once the old one's
 *   own page was read as gone.
 * - **It sold or shipped**: the listing is still up for a garment that is gone, so Listora ends
 *   it, exactly as the seller's own End listing, sold elsewhere, would. Never on a read-only
 *   connection, nor for an item from one (docs/features/read-only.md): the listing then stays
 *   as it is, for the seller to take down.
 *
 * A question about a sold listing (a sale check's order, `sale_event_id`) only records the
 * answer here: the worker's sale job then records the sale on the item it is, makes a sold item
 * of its own, or leaves the sale out (sold.ts).
 */
import { sql } from 'kysely';

import { queueImportApply, requeueSaleOrder } from '@listora/automation';
import {
  inTransaction,
  jsonb,
  type DbExecutor,
  type DbTransaction,
  type ListingImportEntryTable,
} from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import { syncItemListedStatus } from '@listora/operations';
import type { Selectable } from 'kysely';

import { AnswerRefusedError, type ImportAnswer } from './answers.ts';
import { insertListing, listingNotShown, lockImportConnection, recount, settle } from './apply.ts';
import { answerDoubleQuestion } from './doubles.ts';
import { endSoldElsewhere } from './end-sold-elsewhere.ts';
import { listedListing } from './read-entry.ts';

type EntryRow = Selectable<ListingImportEntryTable>;

/** The statuses of an item that sold. */
const SOLD = ['sold_pending_delist', 'sold', 'shipped'];

export { AnswerRefusedError } from './answers.ts';
export type { AnswerRefusal, ImportAnswer } from './answers.ts';

/** Applies the seller's answer to the entry's question. */
export async function answerImportQuestion(
  executor: DbExecutor,
  question: { accountId: string; userId: string; importId: string; entryId: string },
  answer: ImportAnswer,
): Promise<void> {
  await inTransaction(executor, async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`listing_import:${question.accountId}`}, 0))`.execute(
      trx,
    );
    await lockImportConnection(trx, question.accountId, question.importId);
    const entry = await trx
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('account_id', '=', question.accountId)
      .where('import_id', '=', question.importId)
      .where('id', '=', question.entryId)
      .forUpdate()
      .executeTakeFirst();
    if (entry === undefined)
      throw new AnswerRefusedError(
        'not_found',
        'This question is no longer here. Pull down to see the ones that are left.',
      );
    if (entry.outcome !== 'needs_you') {
      throw new AnswerRefusedError(
        'answered',
        'This question was already answered. Pull down to see the ones that are left.',
      );
    }
    if (entry.sale_event_id !== null) {
      await answerSaleQuestion(trx, entry, entry.sale_event_id, answer);
      return;
    }
    // A question about a second copy: both items are in Listora already (doubles.ts).
    if (entry.double_item_id !== null) {
      await answerDoubleQuestion(trx, entry, entry.double_item_id, question.userId, answer);
      return;
    }
    switch (answer.answer) {
      case 'skip':
        await settle(trx, entry, 'skipped');
        return;
      case 'new_item': {
        // Back to the worker, which imports it as an item of its own, with its photos.
        await trx
          .updateTable('listing_import_entry')
          .set({ outcome: 'pending', settled_at: null, new_item: true, candidates: jsonb([]) })
          .where('account_id', '=', entry.account_id)
          .where('id', '=', entry.id)
          .execute();
        await trx
          .updateTable('listing_import')
          .set({ status: 'importing', finished_at: null })
          .where('account_id', '=', entry.account_id)
          .where('id', '=', entry.import_id)
          .where('status', '=', 'finished')
          .execute();
        await queueImportApply(trx, { accountId: entry.account_id, importId: entry.import_id });
        await recount(trx, entry);
        return;
      }
      case 'same_item': {
        const candidates = (entry.candidates as { itemId?: unknown }[]).map(
          (candidate) => candidate.itemId,
        );
        if (!candidates.includes(answer.itemId)) {
          throw new AnswerRefusedError(
            'not_a_candidate',
            'Tap one of the items shown under this listing.',
          );
        }
        const listing = listedListing(entry.listing);
        if (listing === null) {
          await settle(trx, entry, 'failed', {
            error: "Listora couldn't read this listing's details.",
          });
          return;
        }
        const item = await trx
          .selectFrom('inventory_item')
          .select(['id', 'status'])
          .where('account_id', '=', entry.account_id)
          .where('id', '=', answer.itemId)
          .executeTakeFirst();
        if (item === undefined) {
          throw new AnswerRefusedError(
            'not_a_candidate',
            "That item is no longer in Listora. Tap another one, or tap It's a different item.",
          );
        }
        const name = MARKETPLACE_NAMES[entry.marketplace];
        const listedThere = new AnswerRefusedError(
          'listed_there',
          `That item already has a ${name} listing that is still for sale, and an item can have only one ${name} listing. If this is a second listing of the same garment, tap Don't import. If it is another garment, tap It's a different item.`,
        );
        // The item has a listing there: still up, or not shown by the read and not read as gone
        // yet. Either way the listing cannot join it now.
        const live = await trx
          .selectFrom('marketplace_listing')
          .select('id')
          .where('account_id', '=', entry.account_id)
          .where('item_id', '=', item.id)
          .where('marketplace', '=', entry.marketplace)
          .where('status', 'not in', ['ended', 'sold'])
          .executeTakeFirst();
        if (live !== undefined) {
          if (await listingNotShown(trx, entry, live.id)) {
            throw new AnswerRefusedError(
              'listed_there',
              `Listora is still checking whether that item's earlier ${name} listing is gone. Tap Sync now in a few minutes, then answer again.`,
            );
          }
          throw listedThere;
        }
        const listingId = await insertListing(trx, entry, listing, item.id);
        if (listingId === null) throw listedThere;
        await syncItemListedStatus(trx, entry.account_id, item.id);
        await trx
          .insertInto('audit_log')
          .values({
            account_id: entry.account_id,
            item_id: item.id,
            actor_kind: 'user',
            actor_user_id: question.userId,
            action: 'listing.imported',
            changes: jsonb({
              marketplace: entry.marketplace,
              externalListingId: entry.external_listing_id,
              importId: entry.import_id,
              match: 'seller',
            }),
          })
          .execute();
        if (SOLD.includes(item.status)) {
          await endSoldElsewhere(trx, {
            accountId: entry.account_id,
            entryId: entry.id,
            itemId: item.id,
            listingId,
            userId: question.userId,
          });
        }
        await settle(trx, entry, 'merged', {
          itemId: answer.itemId,
          listingId,
          match: 'seller',
        });
        return;
      }
    }
  });
}

/**
 * The answer to a question about a sold listing: recorded on its entry, and the order's sale
 * job is asked for again, which does what the answer says (sold.ts). `same_item`: the sale is
 * recorded on that item. `new_item`: the sale gets a sold item of its own, as a sale of a
 * listing Listora never had. `skip`: the sale is left out.
 */
async function answerSaleQuestion(
  trx: DbTransaction,
  entry: EntryRow,
  saleEventId: string,
  answer: ImportAnswer,
): Promise<void> {
  switch (answer.answer) {
    case 'skip':
      await settle(trx, entry, 'skipped');
      break;
    case 'new_item':
      await trx
        .updateTable('listing_import_entry')
        .set({ outcome: 'imported', settled_at: sql<Date>`now()`, new_item: true })
        .where('account_id', '=', entry.account_id)
        .where('id', '=', entry.id)
        .execute();
      await recount(trx, entry);
      break;
    case 'same_item': {
      const candidates = (entry.candidates as { itemId?: unknown }[]).map(
        (candidate) => candidate.itemId,
      );
      if (!candidates.includes(answer.itemId)) {
        throw new AnswerRefusedError(
          'not_a_candidate',
          'Tap one of the items shown under this listing.',
        );
      }
      await settle(trx, entry, 'merged', { itemId: answer.itemId, match: 'seller' });
      break;
    }
  }
  await requeueSaleOrder(trx, { accountId: entry.account_id, inboundEventId: saleEventId });
}
