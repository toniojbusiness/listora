/**
 * A listing the seller said is an item that sold (docs/features/imports.md, "One garment, one
 * item"): it is still for sale for a garment that is gone. Listora ends nothing on her answer.
 * It leaves her a task that says where the listing is for sale and where and when the garment
 * sold, and asks whether to end it; only her tap on that task ends it
 * (docs/features/shop-removal.md, `askToEndListing`). Nothing is asked about a listing on a
 * read-only connection, or of an item from one: Listora never changes that account
 * (docs/features/read-only.md).
 */
import { sql } from 'kysely';

import type { DbTransaction } from '@listora/db';
import { askToEndListing, readOnlySource } from '@listora/operations';

export async function askAboutSoldItemsListing(
  trx: DbTransaction,
  still: { accountId: string; itemId: string; listingId: string },
): Promise<void> {
  const { accountId, itemId, listingId } = still;
  if ((await readOnlySource(trx, { accountId, itemId })) !== undefined) return;
  // The sale that says the garment is gone: the newest one of the item that still stands.
  const sale = await trx
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .select(['sale.id', 'sale.marketplace', 'sale.sold_at'])
    .where('sale_item.account_id', '=', accountId)
    .where('sale_item.item_id', '=', itemId)
    .where('sale.status', 'not in', ['canceled', 'returned'])
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale.id', 'desc')
    .executeTakeFirst();
  // With no sale: a listing of the item that its shop shows as sold (she marked it as sold
  // there by hand, or it sold before Listora read the shop's sales).
  const sold =
    sale === undefined
      ? await trx
          .selectFrom('marketplace_listing')
          .select(['marketplace', sql<Date | null>`coalesce(marked_sold_at, ended_at)`.as('at')])
          .where('account_id', '=', accountId)
          .where('item_id', '=', itemId)
          .where('id', '<>', listingId)
          .where('status', '=', 'sold')
          .orderBy(sql`coalesce(marked_sold_at, ended_at) desc nulls last`)
          .orderBy('id', 'desc')
          .executeTakeFirst()
      : undefined;
  await askToEndListing(trx, {
    accountId,
    itemId,
    listingId,
    saleId: sale?.id ?? null,
    soldOn: sale?.marketplace ?? sold?.marketplace ?? null,
    soldAt: sale?.sold_at ?? sold?.at ?? null,
  });
}
