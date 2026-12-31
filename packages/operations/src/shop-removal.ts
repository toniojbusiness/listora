/**
 * Taking a listing off its shop (docs/features/shop-removal.md). An `end` or a `mark_sold`
 * ends a listing on the seller's real shop (Poshmark then shows it "Not for sale"), so one is
 * queued for two causes only, and the one place every operation is queued checks it
 * (`enqueueOperation`):
 *
 * - **A sale Listora recorded as it happened** (`recorded_sale`): the delist of the same item
 *   on another shop (@listora/auto-delist), and only where the listing that sold and the one to
 *   end are certainly one garment (`garmentEvidence`): by exactly the same SKU that no other
 *   item has (listing-sku.ts), or by how the two joined their item where no SKU speaks against
 *   it. Never for a sale from the seller's sales history: that sale is old, and what is for sale
 *   now is hers to decide.
 * - **The seller's own tap** (`seller_tap`) on a button whose words say that the listing is
 *   ended on that shop: End listing, a task that asks whether to end it, an item given back to
 *   its client.
 *
 * Anything else is refused and nothing is queued: an import, an answer to "Is this the same
 * item?", a join of a second copy, archiving, a catch-up read, a listing check, a job. Each of
 * those leaves a task for her instead (still-for-sale.ts). A refusal is a fault in Listora, so
 * it is reported for the owner (`onShopRemovalRefused`) and thrown.
 */
import type { DbTransaction, JsonObject, OperationKind, OperationOrigin } from '@listora/db';

import { checkSku, type SkuCheck } from './listing-sku.ts';

/** The operation kinds that take a listing off its shop. */
export const REMOVAL_KINDS = ['end', 'mark_sold'] as const satisfies readonly OperationKind[];
export type RemovalKind = (typeof REMOVAL_KINDS)[number];

export function isRemovalKind(kind: OperationKind): kind is RemovalKind {
  return (REMOVAL_KINDS as readonly OperationKind[]).includes(kind);
}

/** Why a listing is taken off its shop: the only two causes that may queue it. */
export type RemovalCause =
  /** The sale, recorded as it happened, whose delist run the operation belongs to. */
  | { type: 'recorded_sale'; saleId: string }
  /** The member of the account who tapped. */
  | { type: 'seller_tap'; userId: string };

/** The cause as it was given, when it is one of the two and nothing else; checked at run time. */
function parseCause(given: unknown): RemovalCause | null {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return null;
  const { type, ...rest } = given as Record<string, unknown>;
  const [[key, id] = [], ...more] = Object.entries(rest);
  if (more.length > 0 || typeof id !== 'string' || id === '') return null;
  if (type === 'recorded_sale' && key === 'saleId') return { type, saleId: id };
  if (type === 'seller_tap' && key === 'userId') return { type, userId: id };
  return null;
}

/** Why a removal was refused, for the owner's log. */
export type RemovalRefusal =
  /** No cause, or one that is not on the list. */
  | 'no_cause'
  /** The cause does not fit the operation: its origin, its delist run, or its sale. */
  | 'cause_mismatch'
  /** The sale is from the seller's sales history. */
  | 'history_sale'
  /** The listing that sold and the one to end are not certainly one garment. */
  | 'not_certainly_one_garment'
  /** The one who tapped is not a member of the account. */
  | 'not_a_member';

/** What a refusal says, for the owner: ids, kinds, and Listora's own reason word. */
export interface RefusedRemoval {
  accountId: string;
  listingId: string;
  kind: RemovalKind;
  origin: OperationOrigin;
  /** The cause's type as it was given, when it had one. */
  cause: string | null;
  refusal: RemovalRefusal;
}

/** A removal that is on no list was asked for; nothing was queued. */
export class ShopRemovalRefusedError extends Error {
  readonly refused: RefusedRemoval;

  constructor(refused: RefusedRemoval) {
    super(
      `Refused to queue ${refused.kind} for listing ${refused.listingId}: ${refused.refusal} (cause ${refused.cause ?? 'none'}, origin ${refused.origin})`,
    );
    this.name = 'ShopRemovalRefusedError';
    this.refused = refused;
  }
}

type RefusalListener = (refused: RefusedRemoval) => void;

/** Until a process registers its logger, a refusal is written as one JSON line on stderr. */
const toStderr: RefusalListener = (refused) => {
  process.stderr.write(
    `${JSON.stringify({ level: 'error', event: 'shop_removal_refused', ...refused })}\n`,
  );
};
let report: RefusalListener = toStderr;

/**
 * Where a refusal is reported for the owner: each process registers its logger at start. Returns
 * the listener it replaced, so a test can put it back.
 */
export function onShopRemovalRefused(listener: RefusalListener | null): RefusalListener {
  const before = report;
  report = listener ?? toStderr;
  return before;
}

/**
 * How a listing is tied to its item (`marketplace_listing.joined_by`): certain for one Listora
 * posted, one its item was made from, and one that joined by Listora's own SKU or the seller's
 * code; for one that joined on her "same item" answer or by its looks, only once she looked at
 * the pair again and said so (`join_confirmed_at`).
 */
export function certainJoin(listing: {
  joined_by: string | null;
  join_confirmed_at: Date | null;
}): boolean {
  return (
    listing.joined_by === null ||
    listing.joined_by === 'sku' ||
    listing.joined_by === 'code' ||
    listing.join_confirmed_at !== null
  );
}

/** Why the listing to end is, or is not, certainly the garment that sold. */
export interface GarmentEvidence {
  /** Listora may end the listing by itself, by what the two below say together. */
  certain: boolean;
  /** Both listings are certainly their item's by how they came to be on it (`certainJoin`). */
  joined: boolean;
  /** What the two SKUs say (listing-sku.ts). */
  sku: SkuCheck;
}

/**
 * Whether the listing to end and the listing that sold (when the sale names one) are certainly
 * one garment: both are listings of the item that sold, and either both show exactly the same
 * SKU and no other item has it, however the two were joined; or both are certainly that item's
 * (`certainJoin`) and their SKUs do not speak against it: one shows none, or they are the item's
 * own two codes. Two different SKUs, or one that another item has too, are never certain (the
 * seller's rule, 2026-12-31). A listing that is gone, or that is another item's, counts as not certain.
 */
export async function garmentEvidence(
  trx: DbTransaction,
  pair: { accountId: string; itemId: string; listingId: string; soldListingId: string | null },
): Promise<GarmentEvidence> {
  const ids = [pair.listingId, ...(pair.soldListingId === null ? [] : [pair.soldListingId])];
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select(['id', 'joined_by', 'join_confirmed_at', 'external_sku', 'title', 'description'])
    .where('account_id', '=', pair.accountId)
    .where('item_id', '=', pair.itemId)
    .where('id', 'in', ids)
    .execute();
  const byId = new Map(listings.map((listing) => [listing.id, listing]));
  const listing = byId.get(pair.listingId);
  const sold = pair.soldListingId === null ? null : byId.get(pair.soldListingId);
  if (listing === undefined || sold === undefined) {
    return { certain: false, joined: false, sku: { result: 'missing', sold: null, listed: null } };
  }
  const joined = certainJoin(listing) && (sold === null || certainJoin(sold));
  const sku = await checkSku(trx, {
    accountId: pair.accountId,
    itemId: pair.itemId,
    listing,
    sold,
  });
  const byJoin = joined && (sku.result === 'missing' || sku.result === 'own_codes');
  return { certain: sku.result === 'match' || byJoin, joined, sku };
}

/** The evidence as an operation's history keeps it (`operation_event.detail.garment`). */
export function garmentToJson(evidence: GarmentEvidence): JsonObject {
  return { joined: evidence.joined, sku: { ...evidence.sku } };
}

/** What `enqueueOperation` is asked for, as far as the guard reads it. */
export interface RemovalRequest {
  accountId: string;
  listingId: string;
  kind: OperationKind;
  origin: OperationOrigin;
  delistRunId: string | null;
  cause: unknown;
}

/**
 * Refuses an `end` or a `mark_sold` whose cause is not one of the two (see the module comment),
 * in the transaction that would queue it. Any other kind passes: it takes nothing off a shop.
 * For a recorded sale, returns why the listing is certainly the garment that sold, which the
 * operation's history keeps.
 */
export async function assertRemovalAllowed(
  trx: DbTransaction,
  request: RemovalRequest,
): Promise<GarmentEvidence | null> {
  const { kind } = request;
  if (!isRemovalKind(kind)) return null;
  const cause = parseCause(request.cause);
  const given: unknown =
    typeof request.cause === 'object' && request.cause !== null
      ? (request.cause as { type?: unknown }).type
      : null;
  const refuse = (refusal: RemovalRefusal): never => {
    const refused: RefusedRemoval = {
      accountId: request.accountId,
      listingId: request.listingId,
      kind,
      origin: request.origin,
      cause: typeof given === 'string' ? given : null,
      refusal,
    };
    report(refused);
    throw new ShopRemovalRefusedError(refused);
  };
  if (cause === null) return refuse('no_cause');

  if (cause.type === 'seller_tap') {
    if (request.origin !== 'user') return refuse('cause_mismatch');
    const member = await trx
      .selectFrom('membership')
      .select('user_id')
      .where('account_id', '=', request.accountId)
      .where('user_id', '=', cause.userId)
      .executeTakeFirst();
    if (member === undefined) return refuse('not_a_member');
    return null;
  }

  if (request.origin !== 'auto_delist' || request.delistRunId === null) {
    return refuse('cause_mismatch');
  }
  const sale = await trx
    .selectFrom('delist_run as run')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'run.account_id').onRef('sale.id', '=', 'run.sale_id'),
    )
    .leftJoin('sale_item as sold', (join) =>
      join
        .onRef('sold.account_id', '=', 'run.account_id')
        .onRef('sold.sale_id', '=', 'run.sale_id')
        .onRef('sold.item_id', '=', 'run.item_id'),
    )
    .select([
      'sale.id',
      'sale.detection_source',
      'run.item_id',
      'sold.listing_id as sold_listing_id',
    ])
    .where('run.account_id', '=', request.accountId)
    .where('run.id', '=', request.delistRunId)
    .executeTakeFirst();
  if (sale?.id !== cause.saleId) return refuse('cause_mismatch');
  if (sale.detection_source === 'history') return refuse('history_sale');
  const evidence = await garmentEvidence(trx, {
    accountId: request.accountId,
    itemId: sale.item_id,
    listingId: request.listingId,
    soldListingId: sale.sold_listing_id,
  });
  return evidence.certain ? evidence : refuse('not_certainly_one_garment');
}
