/**
 * The open pairs of a second copy (docs/features/imports.md, "Second copies"): the items the
 * seller is asked whether it is, as the import's question lists them.
 */
import type { DbExecutor, ImportDoubleReason } from '@listora/db';

import { MAX_CANDIDATES } from './match.ts';

export interface DoubleCandidate {
  itemId: string;
  reason: ImportDoubleReason;
}

/**
 * The items `itemId` may be, the closest first: its pairs the seller has not answered, whose
 * first item is still in Listora. None when it is no second copy, or every pair is answered.
 */
export async function openDoubleCandidates(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
): Promise<DoubleCandidate[]> {
  const rows = await executor
    .selectFrom('import_double as pair')
    .innerJoin('inventory_item as first', (join) =>
      join
        .onRef('first.account_id', '=', 'pair.account_id')
        .onRef('first.id', '=', 'pair.candidate_item_id'),
    )
    .select(['pair.candidate_item_id', 'pair.reason'])
    .where('pair.account_id', '=', accountId)
    .where('pair.item_id', '=', itemId)
    .where('pair.answer', 'is', null)
    .where('first.status', '<>', 'archived')
    .orderBy('pair.position')
    .orderBy('pair.candidate_item_id')
    .limit(MAX_CANDIDATES)
    .execute();
  return rows.map((row) => ({ itemId: row.candidate_item_id, reason: row.reason }));
}
