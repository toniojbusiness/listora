import type { Item, ItemSaleSummary, ItemStatus, ItemSummary } from '@listora/api-contract';
import { loadDelistRuns, type DelistRunView } from '@listora/auto-delist';
import type { DbExecutor, InventoryItem } from '@listora/db';
import { undoableAnswers } from '@listora/imports';
import { loadFulfillments } from '@listora/pack-check';

import { itemListingRows } from '../listings/repository.ts';
import {
  listingStates,
  listingSummaryView,
  listingView,
  type ListingState,
  type ListingViewContext,
} from '../listings/views.ts';
import { photoFromRow, type PhotoRow, type PublicUrls } from '../photos/mapping.ts';
import { listPhotoRows } from '../photos/repository.ts';
import {
  doubleSaleRows,
  feeLineRows,
  findSale,
  pendingRelistSale,
  saleItemRows,
} from '../sales/repository.ts';
import { delistRunView, doubleSaleView, fulfillmentView, moneyOfSale } from '../sales/views.ts';
import { listingRefreshes } from '../listing-refresh/views.ts';
import { itemHaulView } from '../hauls/views.ts';
import { itemOwnerViews, type ItemOwnerView } from '../clients/views.ts';
import type { Tenant } from '../tenancy.ts';
import { standingSaleId } from './sold.ts';
import { joinedCopyStatuses } from './joined-copies.ts';
import { detailsFromRow, provenanceFromRow } from './details.ts';
import { storageLocationSummary } from './repository.ts';

/** What item views need besides the rows: photo URLs and each marketplace's capabilities. */
export interface ItemViewContext {
  storage: PublicUrls;
  connections: ListingViewContext;
}

/**
 * The status an item view reports. A sold item reads `sold` whether or not it shipped: apps word
 * the status they are sent, and "Shipped" on an item read as not sold on every list and on the
 * item's own screen (docs/features/items.md, "Item status"). Whether it shipped is the sale's
 * fact (`saleSummary.saleStatus`, the sale's `shippedAt`). Nothing stored changes, so the
 * filter by status still goes by `shipped`.
 */
export function shownItemStatus(status: InventoryItem['status']): ItemStatus {
  return status === 'shipped' ? 'sold' : status;
}

/**
 * The full `Item` for a row: details, provenance, photos, storage location, its haul, whose it
 * is (its client, code, and pickup, docs/features/clients.md), its newest
 * listing on each marketplace with its honest `statusDisplay` and the actions it allows, and,
 * once it sold, its sale, the delist run of that sale (the "Sold" banner and delist results),
 * and any open double sale; after a canceled or returned sale, the relist question.
 */
export async function itemView(
  db: DbExecutor,
  tenant: Tenant,
  row: InventoryItem,
  context: ItemViewContext,
): Promise<Item> {
  const [photos, listings, location, runs, doubleSales, relistSale, haul, owners, answers] =
    await Promise.all([
      listPhotoRows(db, tenant, row.id),
      itemListingRows(db, tenant, [row.id]).then(async (rows) => {
        const states = await listingStates(db, tenant, rows.get(row.id) ?? []);
        const refreshes = await listingRefreshes(
          db,
          tenant,
          states.map((state) => state.row.id),
          new Date(),
        );
        return states.map((state) => ({ ...state, refresh: refreshes.get(state.row.id) }));
      }),
      row.storage_location_id === null
        ? undefined
        : storageLocationSummary(db, tenant, row.storage_location_id),
      loadDelistRuns(db, tenant.accountId, { itemIds: [row.id] }),
      doubleSaleRows(db, tenant, { itemId: row.id, openOnly: true }),
      pendingRelistSale(db, tenant, row.id),
      itemHaulView(db, tenant, row.haul_id),
      itemOwnerViews(db, tenant, [row]),
      undoableAnswers(db, tenant.accountId, row.id),
    ]);
  const run = runs.at(-1);
  const sale = await saleSummary(db, tenant, row, run);
  const doubleSale = doubleSales.at(-1);
  const provenance = provenanceFromRow(row);
  // A hidden second copy says where its listing is now, not "Archived" (joined-copies.ts).
  const joinedCopy =
    row.status === 'archived'
      ? (await joinedCopyStatuses(db, tenant, [row.id])).get(row.id)
      : undefined;
  return {
    id: row.id,
    sku: row.sku,
    status: joinedCopy ?? shownItemStatus(row.status),
    version: row.version,
    details: detailsFromRow(row),
    ...(Object.keys(provenance).length > 0 ? { fieldProvenance: provenance } : {}),
    ...(location
      ? {
          // The contract requires a label; a location without one shows its code.
          storageLocation: {
            id: location.id,
            code: location.code,
            label: location.label ?? location.code,
          },
        }
      : {}),
    ...(haul ? { haul } : {}),
    ...(owners.get(row.id) ?? { ownership: row.ownership }),
    photos: photos.map((photo) => photoFromRow(photo, context.storage)),
    listings: listings.map((state) => listingView(state, context.connections)),
    ...(answers.length === 0
      ? {}
      : {
          sameItemAnswers: answers.map((answer) => ({
            listingId: answer.listingId,
            marketplace: answer.marketplace,
            words: answer.words,
            undoLabel: "It's a different item",
            undoExplanation: answer.explanation,
          })),
        }),
    ...(sale ? { saleSummary: sale } : {}),
    ...(run ? { delistRun: delistRunView(run) } : {}),
    ...(doubleSale ? { doubleSale: doubleSaleView(doubleSale) } : {}),
    ...(relistSale
      ? {
          relistPrompt: {
            saleId: relistSale.id,
            saleStatus: relistSale.status,
            soldOn: relistSale.marketplace,
          },
        }
      : {}),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * The item's part of its sale: its price, and its share of the payout, profit, and ROI (estimates
 * while `feesEstimated`). The sale is the one its latest delist run is for, unless that one was
 * undone; for a sold item with no such run (a sale from her sales history starts none), the
 * newest of its sales that stands. So a sold item without one truly has no sale in Listora.
 */
async function saleSummary(
  db: DbExecutor,
  tenant: Tenant,
  item: InventoryItem,
  run: DelistRunView | undefined,
): Promise<ItemSaleSummary | undefined> {
  const undone = run?.saleStatus === 'canceled' || run?.saleStatus === 'returned';
  const saleId = run !== undefined && !undone ? run.saleId : await standingSaleId(db, tenant, item);
  if (saleId === undefined) return undefined;
  const [sale, items, fees, fulfillments] = await Promise.all([
    findSale(db, tenant, saleId),
    saleItemRows(db, tenant, [saleId]).then((rows) => rows.get(saleId) ?? []),
    feeLineRows(db, tenant, [saleId]).then((rows) => rows.get(saleId) ?? []),
    loadFulfillments(db, tenant.accountId, [saleId], new Date()),
  ]);
  const line = items.find((sold) => sold.item_id === item.id);
  if (sale === undefined || line === undefined) return undefined;
  const money = moneyOfSale(sale, items, fees);
  const share = money.items.get(item.id);
  const fulfillment = fulfillments.get(saleId);
  const usd = (amountCents: number) => ({ amountCents, currency: sale.currency });
  return {
    saleId: sale.id,
    soldOn: sale.marketplace,
    saleStatus: sale.status,
    ...(sale.ship_by === null ? {} : { shipBy: sale.ship_by.toISOString() }),
    ...(fulfillment === undefined ? {} : { fulfillment: fulfillmentView(fulfillment) }),
    ...(fees.length === 0 ? {} : { feesEstimated: money.feesEstimated }),
    soldAt: sale.sold_at.toISOString(),
    salePrice: { amountCents: line.sale_price_cents, currency: line.currency },
    ...(share === undefined || share.netProceedsCents === null
      ? {}
      : { netProceeds: usd(share.netProceedsCents) }),
    ...(share === undefined || share.profitCents === null
      ? {}
      : { profit: usd(share.profitCents) }),
    ...(share === undefined || share.roiBasisPoints === null
      ? {}
      : { roiBasisPoints: share.roiBasisPoints }),
  };
}

export function itemSummaryView(
  row: InventoryItem,
  cover: PhotoRow | undefined,
  urls: PublicUrls,
  listings: readonly ListingState[] = [],
  owner: ItemOwnerView = { ownership: row.ownership },
  /** What a hidden second copy says instead of "Archived" (joined-copies.ts). */
  joinedCopy?: ItemStatus,
): ItemSummary {
  return {
    id: row.id,
    sku: row.sku,
    status: joinedCopy ?? shownItemStatus(row.status),
    ...(row.title === null || row.title === '' ? {} : { title: row.title }),
    ...(row.brand === null || row.brand === '' ? {} : { brand: row.brand }),
    ...(row.size_label === null || row.size_label === '' ? {} : { sizeLabel: row.size_label }),
    ...(row.list_price_cents === null
      ? {}
      : { listPrice: { amountCents: row.list_price_cents, currency: row.currency } }),
    ...(cover ? { coverPhoto: photoFromRow(cover, urls) } : {}),
    listings: listings.map(listingSummaryView),
    ...owner,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
