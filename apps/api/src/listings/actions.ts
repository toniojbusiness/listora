/**
 * An item's listings Listora writes, and the actions on them (docs/features/marketplaces.md):
 * draft listings (`createListing`, `replaceListingDraft`), and publish, price change, revise,
 * end, relist, and verify. Every action that reaches a marketplace queues an operation with the
 * operation engine (`enqueueOperation`, in the request's transaction) and answers `202` with the
 * listing and that operation; the listing shows the change as done only once the engine has
 * verified it ("Active (confirmed by eBay)").
 */
import type { AiClient } from '@listora/ai';
import type { KnownListingAction, ListingEndReason, ListingVariant } from '@listora/api-contract';
import {
  isPrefillMarketplace,
  marketplaceCategories,
  type PrefillOption,
} from '@listora/automation';
import { accountConnections } from '@listora/connections';
import {
  inTransaction,
  type DbExecutor,
  type DbTransaction,
  type InventoryItem,
  type Marketplace,
  type OperationKind,
} from '@listora/db';
import { AnswerRefusedError, undoSameItemAnswer } from '@listora/imports';
import type { ConnectionRef, DesiredListingState, ListingContent } from '@listora/marketplaces';
import {
  enqueueOperation,
  isRemovalKind,
  isReadOnlyMarketplace,
  isWriteKind,
  readOnlyItemMessage,
  readOnlyMessage,
  readOnlySource,
  type NewOperation,
} from '@listora/operations';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { writeAudit } from '../audit.ts';
import type { ConnectionsDependencies } from '../connections/routes.ts';
import { confirmRemoval, endListingSays } from '../confirm.ts';
import { contractRoute, type RouteDependencies } from '../contract/routes.ts';
import { isPgError, PG_ERROR } from '../db-errors.ts';
import { ITEM_STANDS } from '../item-words.ts';
import { ApiError, notFound, validationFailed } from '../errors.ts';
import { findItem, lockItem } from '../items/repository.ts';
import { engineCommand } from '../operations/routes.ts';
import { operationView } from '../operations/views.ts';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor } from '../pagination.ts';
import type { PublicUrls } from '../photos/mapping.ts';
import { loadPrefill } from '../prefill/service.ts';
import type { Tenant } from '../tenancy.ts';
import { listingContent } from './content.ts';
import {
  answerSoldUnrecorded,
  findListing,
  hasLiveListingOn,
  insertDraftListing,
  itemListingRows,
  listListingRows,
  lockListing,
  mayBeOnShop,
  soldUnrecordedListings,
  updateVariant,
  updateVariantPrice,
  type ListingRow,
} from './repository.ts';
import {
  ACTION_KIND,
  actionsForState,
  LISTABLE_ITEM_STATUSES,
  listingStates,
  listingView,
  listingViews,
  marketplaceName,
  variantView,
  type ListingViewContext,
} from './views.ts';

export interface ListingActionDependencies extends RouteDependencies {
  /** The AI client: the pre-fill's category asks it once for a question Listora can't settle. */
  ai: AiClient;
  /** Listing photo URLs for the content a publish sends. */
  storage: PublicUrls;
  /** Each marketplace's adapter: its capabilities, and the validation a publish runs first. */
  connections: Pick<ConnectionsDependencies, 'adapters'>;
}

export function registerListingActionRoutes(
  app: FastifyInstance,
  deps: ListingActionDependencies,
): void {
  const views: ListingViewContext = { adapters: deps.connections.adapters };

  contractRoute(app, deps, 'listItemListings', async ({ tenant, db, params }) => {
    const item = await findItem(db, tenant, params.itemId);
    if (!item) throw notFound('Item');
    const rows = (await itemListingRows(db, tenant, [item.id])).get(item.id) ?? [];
    return { status: 200, body: { data: await listingViews(db, tenant, rows, views) } };
  });

  contractRoute(
    app,
    deps,
    'getItemMarketplaceCategories',
    async ({ tenant, db, params, request }) => {
      const item = await findItem(db, tenant, params.itemId);
      if (!item) throw notFound('Item');
      const categories = marketplaceCategories(params.marketplace, item);
      if (categories === null || !isPrefillMarketplace(params.marketplace)) {
        throw notFound('The categories of that shop');
      }
      // The pre-fill's category: the seller's answer on the review, the AI's sure pick, or
      // Listora's mapping; while it is a question, its ranked short list is the likely ones.
      const { prefill } = await loadPrefill(
        db,
        tenant,
        item,
        {},
        {
          ai: deps.ai,
          aiFor: new Set([params.marketplace]),
          onAiFailure: (error) => {
            request.log.warn({ err: error, event: 'prefill_ai_failed' }, 'pre-fill AI call failed');
          },
        },
      );
      const field = prefill.marketplaces
        .find((entry) => entry.marketplace === params.marketplace)
        ?.fields.find((entry) => entry.key === 'category');
      const choice = (option: PrefillOption) => ({
        ref: option.value,
        path: [...(option.path ?? [])],
      });
      const suggested =
        field?.value === null || field?.value === undefined ? null : choice(field.value);
      return {
        status: 200,
        body: {
          ...(suggested === null ? {} : { suggested }),
          likely:
            field === undefined || field.options.length === 0
              ? categories.likely
              : field.options.map(choice),
          choices: categories.choices,
        },
      };
    },
  );

  contractRoute(app, deps, 'listListings', async ({ tenant, db, query }) => {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const rows = await listListingRows(db, tenant, {
      marketplace: query.marketplace,
      statuses: query.status,
      beforeId: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
      limit,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      status: 200,
      body: {
        data: await listingViews(db, tenant, page, views),
        ...(rows.length > limit && last ? { nextCursor: encodeCursor(last.id) } : {}),
      },
    };
  });

  contractRoute(app, deps, 'getListing', async ({ tenant, db, params }) => {
    const row = await findListing(db, tenant, params.listingId);
    if (!row) throw notFound('Listing');
    const [listing] = await listingViews(db, tenant, [row], views);
    if (!listing) throw notFound('Listing');
    return { status: 200, body: listing };
  });

  contractRoute(app, deps, 'createListing', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const item = await lockItem(trx, tenant, params.itemId);
      if (!item) throw notFound('Item');
      assertListable(item, 'listed');
      await assertSaleExplained(trx, tenant, item, 'listed');
      const { marketplace } = body;
      const name = marketplaceName(marketplace);
      await assertNotFromReadOnly(trx, tenant, item.id, marketplace);
      if (await hasLiveListingOn(trx, tenant, item.id, marketplace)) {
        throw new ApiError(
          'already_exists',
          `${item.client_code ?? 'This item'} already has a ${name} listing.`,
        );
      }
      const connectionId = await listingConnection(trx, tenant, marketplace, deps);
      const variant = await withPrefill(
        trx,
        tenant,
        item,
        marketplace,
        checkedVariant(body.variant),
      );
      let row: ListingRow;
      try {
        row = await insertDraftListing(trx, tenant, {
          itemId: item.id,
          marketplace,
          connectionId,
          variant,
        });
      } catch (error) {
        // A concurrent create on the same item and marketplace won the race.
        if (isPgError(error, PG_ERROR.uniqueViolation)) {
          throw new ApiError(
            'already_exists',
            `${item.client_code ?? 'This item'} already has a ${name} listing.`,
            {
              cause: error,
            },
          );
        }
        throw error;
      }
      await writeAudit(trx, tenant, {
        itemId: item.id,
        action: 'listing.created',
        changes: { listingId: row.id, marketplace },
      });
      return { status: 201 as const, body: listingView({ row, operation: undefined }, views) };
    }),
  );

  contractRoute(app, deps, 'replaceListingDraft', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const row = await lockListing(trx, tenant, params.listingId);
      if (!row) throw notFound('Listing');
      // A draft whose listing failed stays hers to change while nothing of it is on the shop.
      if (row.status !== 'draft' || (await mayBeOnShop(trx, tenant, row.id))) {
        throw new ApiError(
          'invalid_state_transition',
          'This listing is already on the shop. To change it, change its price or update it.',
        );
      }
      const item = await findItem(trx, tenant, row.item_id);
      if (!item) throw notFound('Item');
      const variant = await withPrefill(
        trx,
        tenant,
        item,
        row.marketplace,
        checkedVariant(body.variant),
      );
      const updated = await updateVariant(trx, tenant, row.id, variant);
      await writeAudit(trx, tenant, {
        itemId: row.item_id,
        action: 'listing.draft_updated',
        changes: { listingId: row.id },
      });
      return {
        status: 200 as const,
        body: listingView({ row: updated, operation: undefined }, views),
      };
    }),
  );

  // Each action below: lock the listing, check that its state allows the action under the
  // marketplace's capabilities, record Listora's version of the change, and queue the
  // operation. The response is the listing as it is now (the change in progress) and the
  // operation to follow.

  contractRoute(app, deps, 'publishListing', async ({ tenant, db, params, request }) => {
    const { trx, row, item } = await prepareAction(db, tenant, params.listingId, 'publish', views);
    assertListable(item, 'listed');
    await assertSaleExplained(trx, tenant, item, 'listed');
    await assertNotFromReadOnly(trx, tenant, item.id, row.marketplace);
    const variant = variantView(row);
    if (variant === undefined)
      throw new ApiError('invalid_state_transition', 'Add a title and a price first.');
    const content = await listingContent(trx, tenant, item, variant, deps.storage);
    assertValidContent(row, content, deps);
    return queue(
      trx,
      tenant,
      row,
      requestKey(request),
      views,
      { kind: 'create', content },
      'listing.publish_requested',
    );
  });

  contractRoute(app, deps, 'reviseListing', async ({ tenant, db, params, body, request }) => {
    const { trx, row, item } = await prepareAction(db, tenant, params.listingId, 'revise', views);
    const variant = checkedVariant(body.variant);
    const content = await listingContent(trx, tenant, item, variant, deps.storage);
    assertValidContent(row, content, deps);
    const updated = await updateVariant(trx, tenant, row.id, variant);
    return queue(
      trx,
      tenant,
      updated,
      requestKey(request),
      views,
      { kind: 'revise', content },
      'listing.revise_requested',
    );
  });

  contractRoute(app, deps, 'changeListingPrice', async ({ tenant, db, params, body, request }) => {
    const { trx, row } = await prepareAction(db, tenant, params.listingId, 'change_price', views);
    const { amountCents, currency } = body.price;
    if (amountCents <= 0) {
      throw validationFailed(
        [{ field: 'price', message: 'must be more than zero' }],
        'Enter a price above $0.',
      );
    }
    await updateVariantPrice(trx, tenant, row.id, amountCents);
    const desired: DesiredListingState = { priceCents: amountCents, currency };
    const updated = await reread(trx, tenant, row.id);
    return queue(
      trx,
      tenant,
      updated,
      requestKey(request),
      views,
      { kind: 'price', desired },
      'listing.price_change_requested',
      {
        priceCents: amountCents,
      },
    );
  });

  contractRoute(app, deps, 'endListing', async ({ tenant, db, params, body, request }) =>
    endListing(db, tenant, params.listingId, requestKey(request), views, body.reason, (row) =>
      // The first tap only says what ending does; the same tap again does it (confirm.ts).
      confirmRemoval(deps, tenant, request, {
        action: 'end_listing',
        target: row.id,
        says: endListingSays(marketplaceName(row.marketplace)),
      }),
    ),
  );

  contractRoute(app, deps, 'relistListing', async ({ tenant, db, params, request }) => {
    if (!db.isTransaction) throw new Error("relist must run in the request's transaction");
    return relistListing(db as DbTransaction, tenant, params.listingId, requestKey(request), deps);
  });

  // Her "same item" answer was wrong: only Listora's records change, and nothing on the shop.
  contractRoute(app, deps, 'undoSameItemAnswer', async ({ tenant, db, params }) => {
    try {
      const own = await undoSameItemAnswer(db, {
        accountId: tenant.accountId,
        userId: tenant.userId,
        listingId: params.listingId,
      });
      return { status: 200, body: own };
    } catch (error) {
      if (!(error instanceof AnswerRefusedError)) throw error;
      throw new ApiError(
        error.code === 'not_found' || error.code === 'not_a_candidate'
          ? 'not_found'
          : 'invalid_state_transition',
        error.message,
      );
    }
  });

  contractRoute(app, deps, 'verifyListing', async ({ tenant, db, params, request }) => {
    const { trx, row } = await prepareAction(db, tenant, params.listingId, 'verify', views);
    // A check reads back the state Listora recorded; nothing is sent to the marketplace.
    const status = row.status === 'ended' ? 'ended' : 'active';
    return queue(
      trx,
      tenant,
      row,
      requestKey(request),
      views,
      { kind: 'verify', desired: { status } },
      'listing.check_requested',
    );
  });
}

/**
 * Locks the listing, then its item, and refuses the action unless the listing's state and
 * the marketplace's capabilities allow it now (the same rule as `availableActions`).
 */
async function prepareAction(
  db: DbExecutor,
  tenant: Tenant,
  listingId: string,
  action: KnownListingAction,
  views: ListingViewContext,
): Promise<{ trx: DbTransaction; row: ListingRow; item: InventoryItem }> {
  // Every action is an idempotent POST, which runs in the request's transaction.
  if (!db.isTransaction) throw new Error(`${action} must run in the request's transaction`);
  const trx = db as DbTransaction;
  const row = await lockListing(trx, tenant, listingId);
  if (!row) throw notFound('Listing');
  // Listora never changes a read-only account (docs/features/read-only.md); say so, not that
  // the action is unavailable.
  if (row.read_only && isWriteKind(ACTION_KIND[action])) {
    throw new ApiError('connection_read_only', readOnlyMessage(row.marketplace));
  }
  const [state] = await listingStates(trx, tenant, [row]);
  if (state === undefined) throw notFound('Listing');
  const view = listingView(state, views);
  if (!view.availableActions.some((available) => available.action === action)) {
    throw unavailable(row, action, actionsForState(state).includes(action));
  }
  const item = await lockItem(trx, tenant, row.item_id);
  if (!item) throw notFound('Item');
  return { trx, row, item };
}

/**
 * Ends an active listing (the item's screen, and an item given back to its client,
 * docs/features/pickups.md): the same checks as every action, then an `end` operation keyed by
 * `key`. `confirm` runs once the checks have passed and before anything is queued: the End
 * listing tap's own "are you sure" (confirm.ts); a caller that asked her already passes none.
 */
export async function endListing(
  db: DbExecutor,
  tenant: Tenant,
  listingId: string,
  key: string,
  views: ListingViewContext,
  reason: ListingEndReason,
  confirm?: (row: ListingRow) => Promise<void>,
) {
  const { trx, row } = await prepareAction(db, tenant, listingId, 'end', views);
  await confirm?.(row);
  return queue(
    trx,
    tenant,
    row,
    key,
    views,
    { kind: 'end', desired: { status: 'ended' } },
    'listing.end_requested',
    { reason },
  );
}

/**
 * Relists an ended or sold listing (the item's screen, and the seller's answer to "Relist it?"
 * after a canceled or returned sale): the same checks as every action, then a `relist`
 * operation with the listing's content, keyed by `key`. A listing whose marketplace listing is
 * gone is posted again as a new listing (the executor sends its relist as a create). Relisting a
 * listing its marketplace shows as sold with no sale is the seller's answer that it did not
 * sell, so nothing asks where it sold from then on.
 */
export async function relistListing(
  trx: DbTransaction,
  tenant: Tenant,
  listingId: string,
  key: string,
  deps: ListingActionDependencies,
) {
  const views: ListingViewContext = { adapters: deps.connections.adapters };
  const { row, item } = await prepareAction(trx, tenant, listingId, 'relist', views);
  assertListable(item, 'put back for sale');
  // Relisting a listing that shows as sold is the seller's answer that it did not sell.
  await assertSaleExplained(trx, tenant, item, 'put back for sale', row.id);
  const variant = variantView(row);
  if (variant === undefined) {
    throw new ApiError(
      'marketplace_action_unavailable',
      `Listora didn't write this ${marketplaceName(row.marketplace)} listing, so it can't put it back for sale. Put it back for sale in the ${marketplaceName(row.marketplace)} app.`,
    );
  }
  const content = await listingContent(trx, tenant, item, variant, deps.storage);
  assertValidContent(row, content, deps);
  await answerSoldUnrecorded(trx, tenant, row.id);
  return queue(
    trx,
    tenant,
    row,
    key,
    views,
    { kind: 'relist', content },
    'listing.relist_requested',
  );
}

/**
 * The listing's content as its item and its own text are now, for a retry that sends a failed
 * listing or relist again once nothing of it is on the shop (`RetryOptions.currentContent`,
 * docs/features/failed-posts.md): what a publish of the listing would send this moment, checked
 * as a publish is, so a correction that breaks the shop's rules is refused before it is queued.
 * `null` for a listing Listora never wrote, whose retry keeps what it was queued with.
 */
export async function currentListingContent(
  db: DbExecutor,
  tenant: Tenant,
  listingId: string,
  verb: 'listed' | 'put back for sale',
  deps: Pick<ListingActionDependencies, 'storage' | 'connections'>,
): Promise<ListingContent | null> {
  const row = await findListing(db, tenant, listingId);
  if (!row) return null;
  const variant = variantView(row);
  if (variant === undefined) return null;
  const item = await findItem(db, tenant, row.item_id);
  if (!item) return null;
  // Sent as the item is now, so an item that sold or was given back since is not sent at all.
  assertListable(item, verb);
  const content = await listingContent(db, tenant, item, variant, deps.storage);
  assertValidContent(row, content, deps);
  return content;
}

/**
 * Refuses a listing on `marketplace` for an item from a read-only account, and any listing on a
 * read-only marketplace (docs/features/read-only.md): Listora never crosses such an item to the
 * account's other marketplaces, nor lists anything on a read-only one.
 */
async function assertNotFromReadOnly(
  trx: DbTransaction,
  tenant: Tenant,
  itemId: string,
  marketplace: Marketplace,
): Promise<void> {
  if (await isReadOnlyMarketplace(trx, { accountId: tenant.accountId, marketplace })) {
    throw new ApiError('connection_read_only', readOnlyMessage(marketplace));
  }
  const source = await readOnlySource(trx, { accountId: tenant.accountId, itemId });
  if (source !== undefined && source !== marketplace) {
    throw new ApiError('connection_read_only', readOnlyItemMessage(source));
  }
}

/**
 * Refuses putting the item on a marketplace while one of its listings shows as sold there with
 * no sale to explain it (docs/features/imports.md, "Listings that left the shop"): it most
 * likely sold, so it goes nowhere else until the seller says where it sold (Mark as sold) or,
 * if it did not, relists that listing (`relistingId`: the listing a relist is for).
 */
async function assertSaleExplained(
  trx: DbTransaction,
  tenant: Tenant,
  item: InventoryItem,
  verb: string,
  relistingId: string | null = null,
): Promise<void> {
  const listings = await soldUnrecordedListings(trx, tenant, item.id);
  const sold = listings[0];
  if (sold === undefined || listings.some((listing) => listing.id === relistingId)) return;
  const name = marketplaceName(sold.marketplace);
  throw new ApiError(
    'invalid_state_transition',
    `${name} shows ${item.client_code ?? 'this item'} as sold, so it can't be ${verb} yet. Tap Mark as sold to say where it sold. If it didn't sell, tap Relist to put it back for sale on ${name}.`,
  );
}

/** The request's Idempotency-Key, which `contractRoute` requires on every POST. */
function requestKey(request: FastifyRequest): string {
  return String(request.headers['idempotency-key']);
}

/** Why an action cannot run now: the listing's state, or the marketplace (assisted). */
function unavailable(row: ListingRow, action: KnownListingAction, stateAllows: boolean): ApiError {
  const name = marketplaceName(row.marketplace);
  if (stateAllows) {
    return new ApiError(
      'marketplace_action_unavailable',
      `Listora can't do this on ${name} for you yet. You can do it in the ${name} app.`,
    );
  }
  return new ApiError('invalid_state_transition', STATE_REFUSAL[action]);
}

const STATE_REFUSAL = {
  publish: "This listing was already sent to the shop. If it didn't go through, tap Retry.",
  revise:
    'A listing can be updated only while it is for sale, and once Listora has finished its last change. Wait a moment, then try again.',
  change_price:
    'A price can be changed only while the listing is for sale, and once Listora has finished its last change. Wait a moment, then try again.',
  end: 'A listing can be ended only while it is for sale, and once Listora has finished its last change. Wait a moment, then try again.',
  relist:
    'Only a listing that was ended can be put back for sale, and once Listora has finished its last change. Wait a moment, then try again.',
  verify: 'Listora is still working on this listing. Check it once that is done.',
} as const satisfies Record<KnownListingAction, string>;

function assertListable(item: InventoryItem, verb: string): void {
  // An item given back to its client is no longer the seller's to sell (docs/features/pickups.md).
  if (item.returned_on !== null) {
    throw new ApiError(
      'invalid_state_transition',
      `${item.client_code ?? 'This item'} was given back to its client, so it can't be ${verb}.`,
    );
  }
  if (!LISTABLE_ITEM_STATUSES.has(item.status)) {
    throw new ApiError(
      'invalid_state_transition',
      `${item.client_code ?? 'This item'} is ${ITEM_STANDS[item.status]}, so it can't be ${verb}.`,
    );
  }
}

/** The variant with blank text refused, which the schema alone allows. */
/**
 * The variant with what the pre-fill settled on the review and the payload's own mapping would
 * not give (docs/features/marketplace-prefill.md): the category the seller picked or the AI chose
 * when the variant names none, and the marketplace's size when it names no `Size` aspect. Only
 * stored answers and picks are read; nothing calls the AI here.
 */
async function withPrefill(
  db: DbExecutor,
  tenant: Tenant,
  item: InventoryItem,
  marketplace: Marketplace,
  variant: ListingVariant,
): Promise<ListingVariant> {
  if (!isPrefillMarketplace(marketplace)) return variant;
  const { prefill } = await loadPrefill(db, tenant, item, {}, { ai: null, aiFor: new Set() });
  const entry = prefill.marketplaces.find((candidate) => candidate.marketplace === marketplace);
  if (entry === undefined) return variant;
  const { listing } = entry;
  const category = entry.fields.find((field) => field.key === 'category')?.value?.value;
  const aspects = variant.aspects ?? [];
  const namesSize = aspects.some((aspect) => aspect.name.toLowerCase() === 'size');
  // The size goes with the category it was picked for.
  const sameCategory = variant.categoryRef === undefined || variant.categoryRef === category;
  return {
    ...variant,
    ...(variant.categoryRef === undefined && listing.categoryRef !== null
      ? { categoryRef: listing.categoryRef }
      : {}),
    ...(!namesSize && listing.size !== null && sameCategory
      ? { aspects: [...aspects, { name: 'Size', values: [listing.size] }] }
      : {}),
  };
}

function checkedVariant(variant: ListingVariant): ListingVariant {
  if (variant.title.trim() === '') {
    throw validationFailed(
      [{ field: 'variant.title', message: 'must not be blank' }],
      'Add a title.',
    );
  }
  if (variant.price.amountCents <= 0) {
    throw validationFailed(
      [{ field: 'variant.price', message: 'must be more than zero' }],
      'Enter a price above $0.',
    );
  }
  return { ...variant, title: variant.title.trim() };
}

function connectionRef(row: ListingRow): ConnectionRef | null {
  return row.connection_id === null ||
    row.connection_mode === null ||
    row.connection_status === null
    ? null
    : { id: row.connection_id, mode: row.connection_mode, status: row.connection_status };
}

/**
 * What the marketplace would refuse, before anything is queued, so the user fixes it on the
 * review screen (the engine checks again before every send).
 */
function assertValidContent(
  row: ListingRow,
  content: ListingContent,
  deps: Pick<ListingActionDependencies, 'connections'>,
): void {
  const adapter = deps.connections.adapters.get(row.marketplace);
  if (adapter === undefined) return;
  const connection = connectionRef(row);
  const issues = adapter.validate(
    adapter.buildPayload(content.item, content.variant, connection),
    connection,
  );
  const [first] = issues;
  if (first !== undefined) {
    throw validationFailed(
      issues.map((issue) => ({ field: issue.field, message: issue.message })),
      first.message,
    );
  }
}

/**
 * The connection a new listing on the marketplace works through. A marketplace Listora reaches
 * only through its API (eBay) needs the account's connection, and a usable one; the assisted
 * marketplaces need none.
 */
async function listingConnection(
  db: DbExecutor,
  tenant: Tenant,
  marketplace: Marketplace,
  deps: ListingActionDependencies,
): Promise<string | null> {
  const name = marketplaceName(marketplace);
  const connection = (await accountConnections(db, tenant.accountId)).get(marketplace);
  const withoutConnection = deps.connections.adapters.capabilities(marketplace, null);
  const needsConnection = withoutConnection?.create === 'api';
  if (connection === undefined) {
    if (needsConnection) {
      throw new ApiError(
        'marketplace_not_connected',
        `Link ${name} first: open Marketplaces in Settings.`,
      );
    }
    return null;
  }
  if (connection.mode === 'api') {
    if (connection.status === 'reauth_required' || connection.status === 'revoked') {
      throw new ApiError(
        'marketplace_reauth_required',
        `Listora is signed out of ${name}. Open Marketplaces in Settings, link ${name} again, then try once more.`,
      );
    }
  }
  return connection.id;
}

async function reread(trx: DbTransaction, tenant: Tenant, listingId: string): Promise<ListingRow> {
  const row = await findListing(trx, tenant, listingId);
  if (!row) throw new Error(`listing ${listingId} vanished inside its own transaction`);
  return row;
}

/**
 * Queues the operation in the request's transaction, records the request in the item's history,
 * and answers with the listing and its new operation. The operation's key comes from the
 * request's own Idempotency-Key, so a replay can never queue a second one.
 */
async function queue(
  trx: DbTransaction,
  tenant: Tenant,
  row: ListingRow,
  requestKey: string,
  views: ListingViewContext,
  operation: Pick<NewOperation, 'kind'> &
    ({ content: ListingContent } | { desired: DesiredListingState }),
  auditAction: string,
  auditChanges: Record<string, string | number> = {},
) {
  const { operation: queued } = await engineCommand(() =>
    enqueueOperation(trx, {
      ...(operation as NewOperation),
      accountId: tenant.accountId,
      listingId: row.id,
      idempotencyKey: `${ACTION_PREFIX[operation.kind]}:${requestKey}`,
      origin: 'user',
      // Every action here is the seller's own tap: what lets an end take a listing off its
      // shop (docs/features/shop-removal.md).
      ...(isRemovalKind(operation.kind)
        ? { cause: { type: 'seller_tap' as const, userId: tenant.userId } }
        : {}),
    }),
  );
  await writeAudit(trx, tenant, {
    itemId: row.item_id,
    action: auditAction,
    changes: { listingId: row.id, operationId: queued.id, ...auditChanges },
  });
  return {
    status: 202 as const,
    body: {
      listing: listingView({ row, operation: queued }, views),
      operation: operationView(queued, row),
    },
  };
}

/** Operation keys name the action, so one request's key can never queue two kinds. */
const ACTION_PREFIX = {
  create: 'listing.publish',
  revise: 'listing.revise',
  price: 'listing.change_price',
  end: 'listing.end',
  relist: 'listing.relist',
  verify: 'listing.verify',
  mark_sold: 'listing.mark_sold',
  refresh: 'listing.refresh',
} as const satisfies Record<OperationKind, string>;
