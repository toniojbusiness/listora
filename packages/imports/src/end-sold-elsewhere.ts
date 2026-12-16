/**
 * A listing the seller said is an item that sold (docs/features/imports.md, "One garment, one
 * item"): it is still up for a garment that is gone, so it is ended, as the seller's own End
 * listing with "sold elsewhere" ends one. Nothing is queued for a listing on a read-only
 * connection, or of an item from one: Listora never changes that account, and the seller takes
 * the listing down (docs/features/read-only.md).
 */
import { jsonb, type DbTransaction } from '@listora/db';
import { enqueueOperation, readOnlyListing, readOnlySource } from '@listora/operations';

export async function endSoldElsewhere(
  trx: DbTransaction,
  ended: {
    accountId: string;
    /** The question whose answer ends the listing: it is ended once, however often asked. */
    entryId: string;
    itemId: string;
    listingId: string;
    userId: string;
  },
): Promise<void> {
  const { accountId, itemId, listingId } = ended;
  const listing = await readOnlyListing(trx, { accountId, listingId });
  if (listing === undefined || listing.readOnly) return;
  if ((await readOnlySource(trx, { accountId, itemId })) !== undefined) return;
  const { operation } = await enqueueOperation(trx, {
    accountId,
    listingId,
    kind: 'end',
    desired: { status: 'ended' },
    idempotencyKey: `import.sold_elsewhere:${ended.entryId}`,
    origin: 'user',
  });
  await trx
    .insertInto('audit_log')
    .values({
      account_id: accountId,
      item_id: itemId,
      actor_kind: 'user',
      actor_user_id: ended.userId,
      action: 'listing.end_requested',
      changes: jsonb({ listingId, operationId: operation.id, reason: 'sold_elsewhere' }),
    })
    .execute();
}
