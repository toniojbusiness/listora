/**
 * When she is asked about two sold items that look alike (docs/features/imports.md, "Two sold
 * items, one garment"; sold-pairs.ts says which two). These questions can wait, so they stay out
 * of her way: three at most are open at a time, and none while an import has any other question
 * for her.
 *
 * They are put when an import has finished and left her none (`offerLookAlikes`), with the newest
 * import of the shop, where the app shows them. As soon as another question comes up, from any
 * shop, they are taken back (`withdrawLookAlikes`), and put again once she has answered it and a
 * later import finishes. Each is an open pair in `import_double` (`look_alike`) and the import's
 * own question; nothing else is written, and no item, listing, or sale changes.
 */
import type { DbTransaction } from '@listora/db';

import { recount } from './apply.ts';
import { putSoldQuestions } from './doubles.ts';
import { loadSoldItems, soldPairs } from './sold-pairs.ts';

/** The most questions about look-alikes that are open at a time. */
export const MAX_LOOK_ALIKES = 3;

/** The open questions about look-alikes: each one's entry, its import, and the item it is about. */
async function openQuestions(trx: DbTransaction, accountId: string) {
  return trx
    .selectFrom('listing_import_entry as entry')
    .select(['entry.id', 'entry.import_id', 'entry.double_item_id'])
    .where('entry.account_id', '=', accountId)
    .where('entry.outcome', '=', 'needs_you')
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('import_double as pair')
          .select('pair.id')
          .whereRef('pair.account_id', '=', 'entry.account_id')
          .whereRef('pair.item_id', '=', 'entry.double_item_id')
          .where('pair.look_alike', '=', true)
          .where('pair.answer', 'is', null),
      ),
    )
    .execute();
}

/** Takes the questions about look-alikes back: another one goes first. Their pairs stay open. */
export async function withdrawLookAlikes(trx: DbTransaction, accountId: string): Promise<void> {
  await takeBack(trx, accountId, await openQuestions(trx, accountId));
}

async function takeBack(
  trx: DbTransaction,
  accountId: string,
  questions: readonly { id: string; import_id: string }[],
): Promise<void> {
  if (questions.length === 0) return;
  await trx
    .deleteFrom('listing_import_entry')
    .where('account_id', '=', accountId)
    .where(
      'id',
      'in',
      questions.map((question) => question.id),
    )
    .execute();
  for (const importId of new Set(questions.map((question) => question.import_id))) {
    await recount(trx, { account_id: accountId, import_id: importId });
  }
}

/**
 * Asks about look-alikes when nothing else is asked (see the module comment), once every shop's
 * newest import has finished: until then another question may still come. The ones already open
 * stay, and others fill the places she has answered. Called with the account's import lock held.
 */
export async function offerLookAlikes(trx: DbTransaction, accountId: string): Promise<void> {
  const newest = await trx
    .selectFrom('listing_import')
    .select(['id', 'marketplace', 'status'])
    .distinctOn('connection_id')
    .where('account_id', '=', accountId)
    .orderBy('connection_id')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  if (newest.length === 0 || newest.some((each) => each.status !== 'finished')) return;
  const shown = await openQuestions(trx, accountId);
  const mine = new Set(shown.map((question) => question.id));
  const asked = await trx
    .selectFrom('listing_import_entry')
    .select('id')
    .where('account_id', '=', accountId)
    .where(
      'import_id',
      'in',
      newest.map((each) => each.id),
    )
    .where('outcome', '=', 'needs_you')
    .execute();
  if (asked.some((question) => !mine.has(question.id))) {
    await takeBack(trx, accountId, shown);
    return;
  }

  const pairs = await trx
    .selectFrom('import_double')
    .select(['item_id', 'candidate_item_id', 'answer', 'look_alike'])
    .where('account_id', '=', accountId)
    .execute();
  const waiting = pairs.filter((pair) => pair.look_alike && pair.answer === null);
  const settled = new Set(
    pairs
      .filter((pair) => !waiting.includes(pair))
      .map((pair) => `${pair.item_id}:${pair.candidate_item_id}`),
  );
  const items = await loadSoldItems(trx, accountId);
  const found = newest.flatMap((each) =>
    soldPairs(items, each.marketplace, settled).map((pair) => ({ ...pair, home: each })),
  );
  const open = new Set(waiting.map((pair) => pair.item_id));
  const chosen = [...new Map(found.map((pair) => [pair.itemId, pair])).values()]
    // The ones she may have seen already first.
    .sort((a, b) => Number(open.has(b.itemId)) - Number(open.has(a.itemId)))
    .slice(0, MAX_LOOK_ALIKES);
  const homeOf = new Map(chosen.map((pair) => [pair.itemId, pair.home.id]));
  await takeBack(
    trx,
    accountId,
    shown.filter((question) => homeOf.get(question.double_item_id ?? '') !== question.import_id),
  );
  await trx
    .deleteFrom('import_double')
    .where('account_id', '=', accountId)
    .where('look_alike', '=', true)
    .where('answer', 'is', null)
    .$if(chosen.length > 0, (query) => query.where('item_id', 'not in', [...homeOf.keys()]))
    .execute();
  for (const pair of chosen) {
    for (const [position, candidate] of pair.candidates.entries()) {
      await trx
        .insertInto('import_double')
        .values({
          account_id: accountId,
          item_id: pair.itemId,
          candidate_item_id: candidate.itemId,
          reason: candidate.reason,
          position,
          look_alike: true,
        })
        .onConflict((conflict) =>
          conflict.columns(['account_id', 'item_id', 'candidate_item_id']).doNothing(),
        )
        .execute();
    }
  }
  for (const home of new Set(chosen.map((pair) => pair.home))) {
    await putSoldQuestions(
      trx,
      { accountId, importId: home.id, marketplace: home.marketplace },
      true,
    );
  }
}
