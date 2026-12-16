/**
 * A listing its marketplace shows as sold with no sale to explain it
 * (docs/features/imports.md, "Listings that left the shop"). A read of the listing's own page
 * found it sold while Listora had no sale of its item (`sold_unrecorded_at`): the seller marked
 * it as sold there by hand, because it sold somewhere else. Until they say where (Mark as sold,
 * which records the sale) or relist it (it did not sell), Today asks, and the item is not put on
 * another marketplace.
 */
import { sql, type RawBuilder } from 'kysely';

/**
 * Whether the listing `alias` names (a `marketplace_listing` in the query) is sold with no sale
 * to explain it, as a SQL expression: it still says sold since the read that found it so, and no
 * sale of its item was recorded since (one canceled or returned since counts: that sale's own
 * "Relist it?" then asks).
 */
export function listingSoldUnrecorded(alias: string): RawBuilder<boolean> {
  const listing = (column: string) => sql.ref(`${alias}.${column}`);
  return sql<boolean>`(
    ${listing('status')} = 'sold'
    and ${listing('sold_unrecorded_at')} is not null
    and ${listing('ended_at')} is not null
    and ${listing('sold_unrecorded_at')} >= ${listing('ended_at')}
    and not exists (
      select 1 from sale_item as explaining_item
      join sale as explaining_sale
        on explaining_sale.account_id = explaining_item.account_id
        and explaining_sale.id = explaining_item.sale_id
      where explaining_item.account_id = ${listing('account_id')}
        and explaining_item.item_id = ${listing('item_id')}
        and explaining_sale.created_at >= ${listing('sold_unrecorded_at')}
    )
  )`;
}
