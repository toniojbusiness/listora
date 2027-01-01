/**
 * The contract's `FailedPost` (docs/features/failed-posts.md): a listing that did not go
 * through, with the shop's own form as the next try sends it and what the failed try's record
 * says of each field. Everything is read from what the failed change, its run, the listing, and
 * the item already hold; nothing is stored for it and nothing is changed by reading it.
 */
import type { FailedPost, FailedPostField } from '@listora/api-contract';
import {
  formVerdicts,
  listingFormFields,
  type ListingFormField,
  type ListingFormFieldVerdict,
} from '@listora/automation';
import type { DbExecutor, InventoryItem } from '@listora/db';
import { MARKETPLACE_NAMES, parseListingContent, type ListingContent } from '@listora/marketplaces';
import { isRetryableFailure, operationsMaybeOnMarketplace } from '@listora/operations';

import { itemSnapshotOf, listingContentOf } from '../listings/content.ts';
import {
  itemListingRows,
  listingRowsByIds,
  type ListingRow,
  type OperationRow,
} from '../listings/repository.ts';
import { availableActions, variantView, type ListingViewContext } from '../listings/views.ts';
import { photoFromRow, type PhotoRow, type PublicUrls } from '../photos/mapping.ts';
import { photoRowsByItem } from '../photos/repository.ts';
import type { Tenant } from '../tenancy.ts';
import { itemsById, refusedByCheck, seenByScript } from './repository.ts';
import {
  alsoChangesNote,
  cannotChangeNote,
  failedPostTitle,
  failureSentence,
  type OtherListing,
} from './words.ts';

export interface FailedPostViewContext extends ListingViewContext {
  /** Listing photo URLs, for the photos the shop gets. */
  storage: PublicUrls;
}

/** The failed posts of `operations` (`failedPostRows`), in their order. */
export async function failedPostViews(
  db: DbExecutor,
  tenant: Tenant,
  operations: readonly OperationRow[],
  context: FailedPostViewContext,
): Promise<FailedPost[]> {
  if (operations.length === 0) return [];
  const operationIds = operations.map((operation) => operation.id);
  const listings = new Map(
    (
      await listingRowsByIds(
        db,
        tenant,
        operations.map((operation) => operation.listing_id),
      )
    ).map((row) => [row.id, row]),
  );
  const itemIds = [...new Set([...listings.values()].map((row) => row.item_id))];
  // Each read is of the whole page at once, so a page costs the same however long it is.
  const items = await itemsById(db, tenant, itemIds);
  const photos = await photoRowsByItem(db, tenant, itemIds);
  const siblings = await itemListingRows(db, tenant, itemIds);
  const issues = await refusedByCheck(db, tenant, operationIds);
  const seen = await seenByScript(db, tenant, operationIds);
  const maybeOnShop = await operationsMaybeOnMarketplace(db, tenant.accountId, operationIds);

  return operations.flatMap((operation) => {
    const row = listings.get(operation.listing_id);
    const item = row === undefined ? undefined : items.get(row.item_id);
    // Deleted between the two reads: no longer a listing to show.
    if (row === undefined || item === undefined) return [];
    return [
      failedPostView(context, {
        operation,
        row,
        item,
        photos: photos.get(item.id) ?? [],
        others: otherListings(row, siblings.get(item.id) ?? []),
        issues: issues.get(operation.id) ?? [],
        seen: seen.get(operation.id) ?? null,
        maybeOnShop: maybeOnShop.has(operation.id),
      }),
    ];
  });
}

/** The item's listings on other shops that a change to the item bears on. */
function otherListings(row: ListingRow, siblings: readonly ListingRow[]): OtherListing[] {
  return siblings.flatMap((sibling) => {
    if (sibling.marketplace === row.marketplace) return [];
    // An ended or sold listing is not sent again by itself.
    if (sibling.status === 'ended' || sibling.status === 'sold') return [];
    return [{ marketplace: sibling.marketplace, forSale: sibling.status === 'active' }];
  });
}

function failedPostView(
  context: FailedPostViewContext,
  input: {
    operation: OperationRow;
    row: ListingRow;
    item: InventoryItem;
    /** The item's photos, in display order. */
    photos: readonly PhotoRow[];
    others: OtherListing[];
    issues: Parameters<typeof formVerdicts>[1]['issues'];
    seen: Parameters<typeof formVerdicts>[1]['seen'];
    /** An earlier try may have left the listing on the shop (`mayBeOnMarketplace`). */
    maybeOnShop: boolean;
  },
): FailedPost {
  const { operation, row, item } = input;
  const name = MARKETPLACE_NAMES[row.marketplace];
  const reference = row.external_sku ?? row.id;
  const variant = variantView(row);
  const retryable = isRetryableFailure(operation.error_code, operation.kind);
  // A listing Listora's own check refused is sent anew, as it is then; a retry sends it as it
  // is now only while every earlier try is known to have left nothing on the shop.
  const canChange = variant !== undefined && !(retryable && input.maybeOnShop);

  const sent = sentContent(operation);
  const sentFields = sent === null ? null : listingFormFields(row.marketplace, sent, reference);
  const verdicts =
    sentFields === null
      ? null
      : formVerdicts(sentFields, {
          name,
          errorCode: operation.error_code,
          errorMessage: operation.error_message,
          issues: input.issues,
          seen: input.seen,
        });
  const current = canChange
    ? listingFormFields(
        row.marketplace,
        listingContentOf(itemSnapshotOf(item, input.photos, context.storage), variant),
        reference,
      )
    : null;

  // The cover is the item's first photo.
  const [cover] = input.photos;
  const thumbnail =
    cover === undefined ? undefined : photoFromRow(cover, context.storage).urls?.thumbnail;
  const tryAgain = tryAgainWay(operation, row, retryable, context);
  return {
    id: operation.id,
    listingId: row.id,
    marketplace: row.marketplace,
    shopName: name,
    item: {
      id: item.id,
      sku: item.client_code ?? item.sku,
      ...(item.title === null || item.title.trim() === '' ? {} : { title: item.title }),
      ...(thumbnail === undefined ? {} : { thumbnailUrl: thumbnail }),
    },
    failedAt: operation.updated_at.toISOString(),
    title: failedPostTitle(operation.kind, row.marketplace),
    message:
      failureSentence({
        marketplace: row.marketplace,
        kind: operation.kind,
        status: operation.status,
        errorCode: operation.error_code,
        errorMessage: operation.error_message,
      }) ?? 'Something went wrong.',
    ...(canChange ? {} : { note: cannotChangeNote(row.marketplace) }),
    canChange,
    ...(tryAgain === undefined ? {} : { tryAgain }),
    fields: fieldViews({
      sent: sentFields,
      verdicts,
      current,
      // The listing's own text is changed as a draft's is; a listing that was on the shop
      // before (a put back for sale) has no such screen.
      listingEditable: row.status === 'draft',
      also: alsoChangesNote(input.others),
    }),
  };
}

/** The content the failed try sent, or `null` when the operation keeps none that reads. */
function sentContent(operation: OperationRow): ListingContent | null {
  if (operation.content === null) return null;
  try {
    return parseListingContent(operation.content);
  } catch {
    return null;
  }
}

/** How trying again sends the listing, or nothing when it cannot be tried. */
function tryAgainWay(
  operation: OperationRow,
  row: ListingRow,
  retryable: boolean,
  context: ListingViewContext,
): FailedPost['tryAgain'] {
  // Listora never changes a read-only shop (docs/features/read-only.md).
  if (row.read_only) return undefined;
  if (retryable) return 'retry';
  const action = operation.kind === 'relist' ? 'relist' : 'publish';
  const offered = availableActions({ row, operation }, context).some(
    (available) => available.action === action,
  );
  return offered ? action : undefined;
}

/**
 * The form's fields as the next try sends them (`current`), or as the failed try sent them when
 * nothing can be changed, each with what the failed try's record says of it; a field whose value
 * differs from what was sent is `changed`, since no try has sent that value yet. The refused
 * ones come first, the rest in the form's own order.
 */
function fieldViews(input: {
  sent: ListingFormField[] | null;
  verdicts: ListingFormFieldVerdict[] | null;
  current: ListingFormField[] | null;
  listingEditable: boolean;
  also: string | undefined;
}): FailedPostField[] {
  const { sent, verdicts, current } = input;
  const shown = current ?? sent ?? [];
  const taken = new Set<number>();
  const views = shown.map((field): FailedPostField => {
    const index =
      sent?.findIndex(
        (candidate, at) =>
          !taken.has(at) && candidate.key === field.key && candidate.label === field.label,
      ) ?? -1;
    if (index >= 0) taken.add(index);
    const before = index < 0 ? undefined : sent?.[index];
    const verdict = index < 0 ? undefined : verdicts?.[index];
    const changed =
      current !== null && sent !== null && (before === undefined || !same(before, field));
    const editor =
      current === null
        ? undefined
        : field.owner === 'listing'
          ? input.listingEditable
            ? ('listing' as const)
            : undefined
          : field.owner;
    return {
      key: field.key,
      label: field.label,
      ...(field.value === null ? {} : { value: field.value }),
      ...(field.photos === undefined
        ? {}
        : { photos: field.photos.map((photo) => ({ id: photo.photoId, url: photo.url })) }),
      state: changed ? 'changed' : (verdict?.state ?? 'unknown'),
      ...(changed || verdict === undefined || verdict.reason === null || verdict.state !== 'refused'
        ? {}
        : { reason: verdict.reason }),
      ...(editor === undefined ? {} : { editor }),
      ...(editor === undefined || editor === 'listing' || input.also === undefined
        ? {}
        : { alsoChanges: input.also }),
    };
  });
  return [
    ...views.filter((view) => view.state === 'refused'),
    ...views.filter((view) => view.state !== 'refused'),
  ];
}

/** Whether two fields put the same thing in the form. */
function same(a: ListingFormField, b: ListingFormField): boolean {
  const photos = (field: ListingFormField) =>
    (field.photos ?? []).map((photo) => photo.photoId).join(' ');
  return a.value === b.value && photos(a) === photos(b);
}
