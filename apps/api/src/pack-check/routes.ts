import { queueLabelReads } from '@listora/automation';
import { inTransaction, type DbExecutor } from '@listora/db';
import {
  checkPull,
  checkScan,
  LabelChangedError,
  LabelOrderClosedError,
  loadPackCheckSettings,
  loadPackOrders,
  loadPackOrdersById,
  loadPullList,
  loadStickerSettings,
  packOrder,
  PackOrderClosedError,
  PackOrderNotFoundError,
  PackOrderPackedError,
  packPhotoKey,
  packPhotoUrls,
  PackRefusedError,
  pullItem,
  PullNotFoundError,
  PullOrderPackedError,
  putBackItem,
  recordLabelPrint,
  removePackPhoto,
  savePackCheckSettings,
  savePackPhoto,
  saveStickerSettings,
  unpackOrder,
  verdictWords,
  type PackItemRecord,
  type PackOrderRecord,
  type PullVerdict,
} from '@listora/pack-check';
import { processImage, UnusableImageError } from '@listora/photos';
import { isTimeZone } from '@listora/shared';
import { PRIVATE_CACHE_CONTROL, type ObjectStorage } from '@listora/storage';
import { loadSummarySettings } from '@listora/today';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';

import { contractRoute, type RouteDependencies } from '../contract/routes.ts';
import { ApiError, notFound, validationFailed } from '../errors.ts';
import { coverPhotoRows } from '../items/repository.ts';
import type { PhotoUploads } from '../photos/uploads.ts';
import type { Tenant } from '../tenancy.ts';

import {
  packOrderView,
  packScanView,
  pullListView,
  pullScanView,
  type PackViewContext,
} from './views.ts';

export interface PackCheckRouteDependencies extends RouteDependencies {
  /** Item photo URLs, and where package photos are kept. */
  storage: ObjectStorage;
  /** Where package photos come from. */
  uploads: PhotoUploads;
  now: () => Date;
}

/**
 * Pack check (docs/features/pack-check.md): the setting, the to-ship list, label reads, scans,
 * packing, label prints, the package photo, and pulling sold items from the shelves before
 * packing. Nothing here changes anything on a marketplace:
 * label reads only read the marketplaces' order pages, on the seller's iPhone, which also
 * downloads a label to print it (Listora's server never sees the file).
 */
export function registerPackCheckRoutes(
  app: FastifyInstance,
  deps: PackCheckRouteDependencies,
): void {
  contractRoute(app, deps, 'getPackCheckSettings', async ({ tenant, db }) => ({
    status: 200,
    body: await loadPackCheckSettings(db, tenant.accountId),
  }));

  contractRoute(app, deps, 'replacePackCheckSettings', async ({ tenant, db, body }) => {
    const saved = await savePackCheckSettings(db, tenant.accountId, { enabled: body.enabled });
    // Turned on: the labels of the orders that wait now are read at once.
    if (saved.enabled) await queueLabelReads(db, { accountId: tenant.accountId, now: deps.now() });
    return { status: 200, body: saved };
  });

  // The one size stickers are made in, whichever of the app and the website makes them.
  contractRoute(app, deps, 'getStickerSettings', async ({ tenant, db }) => ({
    status: 200,
    body: await loadStickerSettings(db, tenant.accountId),
  }));

  contractRoute(app, deps, 'replaceStickerSettings', async ({ tenant, db, body }) => ({
    status: 200,
    body: await saveStickerSettings(db, tenant.accountId, body.format),
  }));

  contractRoute(app, deps, 'listPackOrders', async ({ tenant, db }) => {
    const now = deps.now();
    const orders = await loadPackOrders(db, tenant.accountId, now);
    return {
      status: 200,
      body: {
        data: await views(db, tenant, deps, orders, now),
        generatedAt: now.toISOString(),
      },
    };
  });

  // One sale's package, for the sale's own screen: packed or not, also once off the list.
  contractRoute(app, deps, 'getPackOrder', async ({ tenant, db, params }) => ({
    status: 200,
    body: await oneView(db, tenant, deps, params.saleId, deps.now()),
  }));

  contractRoute(app, deps, 'refreshPackLabels', async ({ tenant, db }) => {
    const queued = await queueLabelReads(db, { accountId: tenant.accountId, now: deps.now() });
    const reading = queued.filter((read) => read.where === 'phone');
    return {
      status: 200,
      body: {
        orders: reading.reduce((sum, read) => sum + read.orders, 0),
        marketplaces: reading.map((read) => read.marketplace),
      },
    };
  });

  contractRoute(app, deps, 'checkPackScan', async ({ tenant, db, query }) => {
    if (query.label === undefined && query.sticker === undefined) {
      throw validationFailed([{ field: 'label', message: 'scan a label or a sticker' }]);
    }
    const now = deps.now();
    try {
      const checked = await checkScan(db, tenant.accountId, {
        label: query.label,
        sticker: query.sticker,
        saleId: query.saleId,
        usePulls: query.usePulls,
      });
      const context = await viewContext(db, tenant, deps, [...checked.orders.values()], now);
      return { status: 200, body: packScanView(checked, context) };
    } catch (error) {
      if (error instanceof PackOrderNotFoundError) throw notFound('Order');
      throw error;
    }
  });

  contractRoute(app, deps, 'packOrder', async ({ tenant, db, params, body }) => {
    const now = deps.now();
    try {
      await inTransaction(db, (trx) =>
        packOrder(trx, tenant.accountId, {
          saleId: params.saleId,
          label: body.label,
          sticker: body.sticker,
          photoCheck: body.photoCheck,
          usePulls: body.usePulls,
          userId: tenant.userId,
        }),
      );
    } catch (error) {
      if (error instanceof PackOrderNotFoundError) throw notFound('Order');
      if (error instanceof PackOrderClosedError || error instanceof PackOrderPackedError) {
        throw new ApiError('invalid_state_transition', error.message, { cause: error });
      }
      if (error instanceof PackRefusedError) {
        const words = verdictWords(error.verdict, now);
        throw new ApiError('pack_refused', `${words.headline} ${words.detail}`, { cause: error });
      }
      throw error;
    }
    return { status: 200, body: await oneView(db, tenant, deps, params.saleId, now) };
  });

  contractRoute(app, deps, 'recordLabelPrint', async ({ tenant, db, params, body }) => {
    const now = deps.now();
    try {
      await inTransaction(db, (trx) =>
        recordLabelPrint(trx, tenant.accountId, {
          saleId: params.saleId,
          trackingNumber: body.trackingNumber,
          now,
        }),
      );
    } catch (error) {
      if (error instanceof PackOrderNotFoundError) throw notFound('Order');
      if (error instanceof LabelChangedError || error instanceof LabelOrderClosedError) {
        throw new ApiError('invalid_state_transition', error.message, { cause: error });
      }
      throw error;
    }
    return { status: 200, body: await oneView(db, tenant, deps, params.saleId, now) };
  });

  contractRoute(app, deps, 'unpackOrder', async ({ tenant, db, params, request }) => {
    const removed = await inTransaction(db, (trx) =>
      unpackOrder(trx, tenant.accountId, params.saleId),
    );
    if (removed === undefined) throw notFound('Packed order');
    if (removed.photoKey !== null) await deletePhoto(deps.storage, removed.photoKey, request.log);
    return { status: 200, body: await oneView(db, tenant, deps, params.saleId, deps.now()) };
  });

  contractRoute(app, deps, 'addPackPhoto', async ({ tenant, db, params, body }) => {
    const now = deps.now();
    await inTransaction(db, async (trx) => {
      const packed = await trx
        .selectFrom('sale_pack')
        .select(['photo_key'])
        .where('account_id', '=', tenant.accountId)
        .where('sale_id', '=', params.saleId)
        .forUpdate()
        .executeTakeFirst();
      if (packed === undefined) {
        const sale = await trx
          .selectFrom('sale')
          .select('id')
          .where('account_id', '=', tenant.accountId)
          .where('id', '=', params.saleId)
          .executeTakeFirst();
        if (sale === undefined) throw notFound('Order');
        throw new ApiError('invalid_state_transition', 'Pack this order before adding its photo.');
      }
      if (packed.photo_key !== null) {
        throw new ApiError(
          'invalid_state_transition',
          'This package has a photo. Remove it first to take another.',
        );
      }
      const claim = await deps.uploads.claim(trx, tenant, body.uploadFileId);
      switch (claim.status) {
        case 'not_found':
          throw notFound('Uploaded photo');
        case 'incomplete':
          throw new ApiError(
            'upload_incomplete',
            'This photo has not finished uploading. Upload it again.',
          );
        case 'expired':
          throw new ApiError('upload_expired', 'This upload has expired. Take the photo again.');
        case 'attached':
          throw new ApiError('already_exists', 'This uploaded file is already used.');
        case 'ready':
          break;
      }
      const bytes = await deps.storage.get(claim.file.storageKey);
      if (bytes === undefined) {
        throw new ApiError(
          'upload_incomplete',
          'This photo has not finished uploading. Upload it again.',
        );
      }
      let image;
      try {
        image = await processImage(bytes);
      } catch (error) {
        if (error instanceof UnusableImageError) throw validationFailed([], error.message);
        throw error;
      }
      // The listing-size image: upright, at most 1600 px, without any metadata (no location).
      const key = packPhotoKey();
      // Private: it shows the buyer's name and address (`packPhotoUrls` signs its reads).
      await deps.storage.put(key, image.derivatives.listing.bytes, {
        contentType: 'image/jpeg',
        cacheControl: PRIVATE_CACHE_CONTROL,
      });
      const saved = await savePackPhoto(trx, tenant.accountId, params.saleId, key);
      if (saved !== 'saved') throw new Error(`the package photo was not saved: ${saved}`);
      // The upload may carry the photo's location; only the stripped copy is kept. A failure
      // leaves it to the uploads' own expiry and the account's deletion.
      await deps.storage.delete(claim.file.storageKey).catch(() => undefined);
    });
    return { status: 200, body: await oneView(db, tenant, deps, params.saleId, now) };
  });

  contractRoute(app, deps, 'removePackPhoto', async ({ tenant, db, params, request }) => {
    const key = await removePackPhoto(db, tenant.accountId, params.saleId);
    if (key === undefined) throw notFound('Package photo');
    await deletePhoto(deps.storage, key, request.log);
    return { status: 200, body: await oneView(db, tenant, deps, params.saleId, deps.now()) };
  });

  // Pulling (docs/features/pack-check.md, "Pulling"): sold items gathered from the shelves
  // before packing. Nothing here changes an item, a listing, a sale, or anything on a shop.
  contractRoute(app, deps, 'listPullItems', async ({ tenant, db, query }) => {
    const now = deps.now();
    const timeZone = await sellerTimeZone(db, tenant, query.timeZone);
    const list = await loadPullList(db, tenant.accountId, now);
    const orders = [...list.bins.flatMap((bin) => bin.items), ...list.pulledItems].map(
      ({ order }) => order,
    );
    const context = await viewContext(db, tenant, deps, orders, now);
    return { status: 200, body: pullListView(list, context, timeZone) };
  });

  contractRoute(app, deps, 'checkPull', async ({ tenant, db, query }) => {
    const timeZone = await sellerTimeZone(db, tenant, query.timeZone);
    const verdict = await checkPull(db, tenant.accountId, query.code);
    return { status: 200, body: await pullView(db, tenant, deps, verdict, timeZone) };
  });

  contractRoute(app, deps, 'pullItem', async ({ tenant, db, query, body }) => {
    const timeZone = await sellerTimeZone(db, tenant, query.timeZone);
    const verdict = await inTransaction(db, (trx) =>
      pullItem(trx, tenant.accountId, { code: body.code, userId: tenant.userId, now: deps.now() }),
    );
    return { status: 200, body: await pullView(db, tenant, deps, verdict, timeZone) };
  });

  contractRoute(app, deps, 'putBackItem', async ({ tenant, db, params, query }) => {
    const timeZone = await sellerTimeZone(db, tenant, query.timeZone);
    let verdict: PullVerdict;
    try {
      verdict = await inTransaction(db, (trx) =>
        putBackItem(trx, tenant.accountId, {
          saleId: params.saleId,
          itemId: params.itemId,
          userId: tenant.userId,
          now: deps.now(),
        }),
      );
    } catch (error) {
      if (error instanceof PullNotFoundError) throw notFound('Pulled item');
      if (error instanceof PullOrderPackedError) {
        throw new ApiError('invalid_state_transition', error.message, { cause: error });
      }
      throw error;
    }
    return { status: 200, body: await pullView(db, tenant, deps, verdict, timeZone) };
  });
}

/**
 * The time zone a pull's words name the sale's day in: the one the client sends (`422` when it
 * is not one), else the zone the morning summary's setting keeps, else UTC.
 */
async function sellerTimeZone(
  db: DbExecutor,
  tenant: Tenant,
  sent: string | undefined,
): Promise<string> {
  if (sent !== undefined) {
    if (isTimeZone(sent)) return sent;
    throw validationFailed([
      { field: 'timeZone', message: 'must be a time zone, for example America/New_York' },
    ]);
  }
  const saved = (await loadSummarySettings(db, tenant.accountId)).timeZone;
  return saved !== null && isTimeZone(saved) ? saved : 'UTC';
}

async function pullView(
  db: DbExecutor,
  tenant: Tenant,
  deps: PackCheckRouteDependencies,
  verdict: PullVerdict,
  timeZone: string,
) {
  const now = deps.now();
  const orders = 'order' in verdict ? [verdict.order] : [];
  const items = 'item' in verdict ? [verdict.item] : [];
  const context = await viewContext(db, tenant, deps, orders, now, items);
  return pullScanView(verdict, context, timeZone);
}

async function deletePhoto(
  storage: ObjectStorage,
  key: string,
  log: FastifyBaseLogger,
): Promise<void> {
  try {
    await storage.delete(key);
  } catch (error) {
    log.warn({ err: error }, 'could not delete a removed package photo');
  }
}

async function viewContext(
  db: DbExecutor,
  tenant: Tenant,
  deps: PackCheckRouteDependencies,
  orders: readonly PackOrderRecord[],
  now: Date,
  /** Items shown outside an order (a scanned item that no order waits for). */
  items: readonly PackItemRecord[] = [],
): Promise<PackViewContext> {
  const itemIds = [
    ...new Set([
      ...orders.flatMap((order) => order.items.map((item) => item.itemId)),
      ...items.map((item) => item.itemId),
    ]),
  ];
  const photoKeys = orders.flatMap((order) => {
    const key = order.pack?.photoKey ?? null;
    return key === null ? [] : [key];
  });
  const [covers, reads, photoUrls] = await Promise.all([
    coverPhotoRows(db, tenant, itemIds),
    db
      .selectFrom('phone_work')
      .select('marketplace')
      .where('account_id', '=', tenant.accountId)
      .where('purpose', '=', 'label_read')
      .execute(),
    packPhotoUrls(deps.storage, photoKeys, now),
  ]);
  return {
    covers,
    storage: deps.storage,
    packPhotoUrls: photoUrls,
    reading: new Set(reads.map((read) => read.marketplace)),
    now,
  };
}

async function views(
  db: DbExecutor,
  tenant: Tenant,
  deps: PackCheckRouteDependencies,
  orders: readonly PackOrderRecord[],
  now: Date,
) {
  const context = await viewContext(db, tenant, deps, orders, now);
  return orders.map((order) => packOrderView(order, context));
}

async function oneView(
  db: DbExecutor,
  tenant: Tenant,
  deps: PackCheckRouteDependencies,
  saleId: string,
  now: Date,
) {
  const [order] = await loadPackOrdersById(db, tenant.accountId, [saleId]);
  if (order === undefined) throw notFound('Order');
  const [view] = await views(db, tenant, deps, [order], now);
  if (view === undefined) throw notFound('Order');
  return view;
}
