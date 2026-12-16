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

/**
 * Whether the listing `alias` names is sold on its marketplace without having sold there, as a
 * SQL expression: a read found it sold with no sale (`sold_unrecorded_at`), and no sale that
 * stands went through this listing. The seller marked it as sold by hand because the garment
 * sold somewhere else (docs/features/sales.md, "Sold outside the marketplace"), so its row
 * says "Marked as sold on Depop", never "Sold on Depop". It stays so once she says where it
 * sold: a sale on another marketplace does not make this listing one a buyer bought.
 */
export function listingMarkedSold(alias: string): RawBuilder<boolean> {
  const listing = (column: string) => sql.ref(`${alias}.${column}`);
  return sql<boolean>`(
    ${listing('status')} = 'sold'
    and ${listing('sold_unrecorded_at')} is not null
    and not exists (
      select 1 from sale_item as sold_through
      join sale as through_sale
        on through_sale.account_id = sold_through.account_id
        and through_sale.id = sold_through.sale_id
      where sold_through.account_id = ${listing('account_id')}
        and sold_through.listing_id = ${listing('id')}
        and through_sale.status not in ('canceled', 'returned')
    )
  )`;
}
