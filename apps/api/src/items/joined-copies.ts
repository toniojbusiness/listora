/**
 * A second copy the seller joined to the item she had first (docs/features/imports.md, "Second
 * copies") is hidden in Listora: archived, with its listing moved to that item. An app shows
 * the stored status as "Archived", which read to her as "taken down" while the listing was
 * still for sale. So the status such a copy is sent with says what it is and where its listing
 * is now, in words: the contract lets a status be one a client does not know, and a client
 * shows that one as it is sent (`ItemStatus`, at most 64 characters).
 */
import type { ItemStatus } from '@listora/api-contract';
import type { DbExecutor } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { Tenant } from '../tenancy.ts';

/** The longest status the contract takes. */
const STATUS_MAX_LENGTH = 64;

/** What a hidden copy says instead of "Archived", by the copy's id; no entry for any other item. */
export async function joinedCopyStatuses(
  db: DbExecutor,
  tenant: Tenant,
  itemIds: readonly string[],
): Promise<Map<string, ItemStatus>> {
  if (itemIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as copy', (join) =>
      join
        .onRef('copy.account_id', '=', 'listing.account_id')
        .onRef('copy.id', '=', 'listing.joined_from_item_id'),
    )
    .innerJoin('inventory_item as first', (join) =>
      join
        .onRef('first.account_id', '=', 'listing.account_id')
        .onRef('first.id', '=', 'listing.item_id'),
    )
    .select([
      'copy.id as copyId',
      'listing.marketplace',
      'listing.status',
      'first.client_code as code',
    ])
    .where('listing.account_id', '=', tenant.accountId)
    .where('listing.joined_from_item_id', 'in', [...itemIds])
    .where('copy.status', '=', 'archived')
    .orderBy('listing.id')
    .execute();
  return new Map(
    rows.map((row) => [
      row.copyId,
      // The server's own type lists the statuses it stores; this one is words, as the wire
      // contract allows.
      joinedCopyWords(row) as ItemStatus,
    ]),
  );
}

/** "Second copy of JR044. Its Poshmark listing is still for sale." */
export function joinedCopyWords(joined: {
  marketplace: keyof typeof MARKETPLACE_NAMES;
  status: string;
  code: string | null;
}): string {
  const name = MARKETPLACE_NAMES[joined.marketplace];
  const copy = joined.code === null ? 'Second copy' : `Second copy of ${joined.code}`;
  const where =
    joined.status === 'sold'
      ? [`Its ${name} listing is sold.`, `Sold on ${name}.`]
      : joined.status === 'ended'
        ? [`Its ${name} listing is ended.`, `Ended on ${name}.`]
        : [`Its ${name} listing is still for sale.`, `Still for sale on ${name}.`];
  const words = where.map((part) => `${copy}. ${part}`);
  return (
    words.find((sentence) => sentence.length <= STATUS_MAX_LENGTH) ??
    `Second copy. ${where[1] ?? ''}`.slice(0, STATUS_MAX_LENGTH)
  );
}
