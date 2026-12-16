/**
 * Whose a sale of an item is, and what the item cost the seller, as every read of a sale's money
 * says it (docs/features/consignment.md): the sale, the Sales list and its order by profit,
 * Today's money, the profit dashboard, Reports, and a client's statements. Each is for a query
 * that names the sale `sale`, the sold `inventory_item` `item`, and the item's client, left
 * joined, `client`.
 */
import { sql } from 'kysely';

/**
 * Whether a sale of a client's item is that client's: only when it sold at or after the moment
 * the client's sales count from. For a client the seller adds that is the moment it was added
 * (`created_at`); `client.sales_count_from` holds another moment when one was set: the first of
 * the month for a client an import made from a code (docs/features/imports.md), or the day an
 * operator moved it to (`setClientSalesFrom` in @listora/db). An item that sold before, sorted
 * to a client since, stays the seller's own sale: its money was hers when it sold, so sorting
 * old stock never makes a past sale owed to anyone. It is not true for an item with no client.
 */
export const SOLD_FOR_CLIENT = sql<boolean>`coalesce(client.sales_count_from, client.created_at) <= sale.sold_at`;

/**
 * The client a sold item's sale is for, or null for the seller's own sale (`SOLD_FOR_CLIENT`).
 * Every query that says whose a sale is selects this, never the item's `client_id` alone, so
 * statements and the dashboards agree.
 */
export const SALE_CLIENT_ID = sql<
  string | null
>`case when ${SOLD_FOR_CLIENT} then item.client_id end`;

/**
 * What the sold item cost the seller. An item sold for a client cost the seller nothing, so it
 * is sold at a cost of zero, never at a missing one, whatever its row holds. A sale from before
 * the item's client was added is the seller's own and keeps its cost.
 */
export const SOLD_ITEM_COST = sql<
  number | null
>`case when ${SOLD_FOR_CLIENT} then 0 else item.cost_cents end`;
