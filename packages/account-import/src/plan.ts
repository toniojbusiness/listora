/**
 * What a copy would load, counted and checked before anything is written: the counts next to
 * the manifest's, the money totals, and every reason the copy cannot be loaded as it is. A plan
 * with a problem is never loaded (docs/features/account-import.md, Checks).
 */
import { MAX_SKU_NUMBER } from '@listora/db';
import type { ItemStatus } from '@listora/db';

import type { AccountCopy, CopiedPhoto } from './copy.ts';
import { isMidOperation, unknownDetails } from './rows.ts';

/** How many rows of each kind the copy loads. */
export interface ImportCounts {
  items: number;
  photos: number;
  listings: number;
  sales: number;
  saleItems: number;
  feeLines: number;
  hauls: number;
  storageLocations: number;
  expenses: number;
  priceDropRules: number;
}

/** Sums of every money column the copy loads, in cents (miles as they are). */
export interface MoneyTotals {
  itemListPriceCents: number;
  itemFloorPriceCents: number;
  itemCostCents: number;
  listingPriceCents: number;
  salePriceCents: number;
  shippingChargedCents: number;
  shippingCostCents: number;
  feeCents: number;
  haulTotalCents: number;
  expenseCents: number;
  expenseMiles: number;
}

/** The sales that stand (detected, confirmed, shipped), as the sales summary counts them. */
export interface StandingSales {
  salesCount: number;
  itemsSold: number;
  /** Sale prices plus the shipping the buyers paid. */
  revenueCents: number;
}

/** What the acceptance check reads, from the copy here and from the database after the load. */
export interface ImportNumbers {
  counts: ImportCounts;
  totals: MoneyTotals;
  standing: StandingSales;
  itemsByStatus: Partial<Record<ItemStatus, number>>;
  listingsWithMarketplaceId: number;
  itemsWithCost: number;
  itemsInHauls: number;
}

/** One line of the count comparison with the manifest. */
export interface CountCheck {
  kind: string;
  manifest: number;
  copy: number;
}

export interface NotLoaded {
  kind: string;
  count: number;
  why: string;
}

export interface ImportPlan {
  numbers: ImportNumbers;
  /** The copy's counts next to the manifest's; a line that differs is also a problem. */
  countChecks: CountCheck[];
  /** The prefix every code of the copy shares, and the number the next new code takes. */
  skuPrefix: string | undefined;
  nextSkuNumber: number;
  /** Automation that was on and arrives switched off. */
  switchedOff: {
    listingRefresh: boolean;
    relistToRefresh: boolean;
    priceDropRules: number;
    itemRefreshCadences: number;
  };
  /** Listings an operation was changing; they arrive as `unknown`. */
  listingsMidOperation: number;
  notLoaded: NotLoaded[];
  /** Why the copy cannot be loaded; empty for one that can. Never holds a value of the copy. */
  problems: string[];
}

const SKU = /^([A-Z]{2,4})-([0-9]{6})$/;
const STANDING = new Set(['detected', 'confirmed', 'shipped']);
/** The listing image is the upright photo with its long edge at most this. */
const LISTING_EDGE = 1600;

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0);

function duplicates(values: readonly string[]): number {
  return values.length - new Set(values).size;
}

/** The size the copied listing image of a photo has: the recorded size, 1,600 px at most. */
export function listingImageSize(photo: Pick<CopiedPhoto, 'width' | 'height'>): {
  width: number;
  height: number;
} {
  const scale = Math.min(1, LISTING_EDGE / Math.max(photo.width, photo.height));
  return { width: photo.width * scale, height: photo.height * scale };
}

/** Counts, totals, and every check that needs only the copy. */
export function planImport(copy: AccountCopy): ImportPlan {
  const problems: string[] = [];
  const problem = (count: number, text: string): void => {
    if (count > 0) problems.push(`${String(count)} ${text}`);
  };
  const { items, listings, sales, hauls, storageLocations, expenses, priceDropRules } = copy;
  const photos = items.flatMap((item) => item.photos);
  const loadedPhotos = photos.filter((photo) => photo.file !== undefined);
  const saleItems = sales.flatMap((sale) => sale.items.map((item) => ({ sale, item })));
  const fees = sales.flatMap((sale) => sale.fees);
  const cents = (key: 'listPrice' | 'floorPrice' | 'cost'): number =>
    sum(items.map((item) => item.details.optCents(key) ?? 0));

  const standingSales = sales.filter((sale) => STANDING.has(sale.status));
  const itemsByStatus: Partial<Record<ItemStatus, number>> = {};
  for (const item of items) itemsByStatus[item.status] = (itemsByStatus[item.status] ?? 0) + 1;
  const numbers: ImportNumbers = {
    counts: {
      items: items.length,
      photos: loadedPhotos.length,
      listings: listings.length,
      sales: sales.length,
      saleItems: saleItems.length,
      feeLines: fees.length,
      hauls: hauls.length,
      storageLocations: storageLocations.length,
      expenses: expenses.length,
      priceDropRules: priceDropRules.length,
    },
    totals: {
      itemListPriceCents: cents('listPrice'),
      itemFloorPriceCents: cents('floorPrice'),
      itemCostCents: cents('cost'),
      listingPriceCents: sum(listings.map((listing) => listing.variant?.priceCents ?? 0)),
      salePriceCents: sum(saleItems.map(({ item }) => item.salePriceCents)),
      shippingChargedCents: sum(sales.map((sale) => sale.shippingChargedCents)),
      shippingCostCents: sum(sales.map((sale) => sale.shippingCostCents ?? 0)),
      feeCents: sum(fees.map((fee) => fee.amountCents)),
      haulTotalCents: sum(hauls.map((haul) => haul.totalCents)),
      expenseCents: sum(expenses.map((expense) => expense.amountCents ?? 0)),
      expenseMiles: sum(expenses.map((expense) => expense.miles ?? 0)),
    },
    standing: {
      salesCount: standingSales.length,
      itemsSold: sum(standingSales.map((sale) => sale.items.length)),
      revenueCents: sum(
        standingSales.map(
          (sale) => sale.shippingChargedCents + sum(sale.items.map((item) => item.salePriceCents)),
        ),
      ),
    },
    itemsByStatus,
    listingsWithMarketplaceId: listings.filter((listing) => listing.externalListingId !== undefined)
      .length,
    itemsWithCost: items.filter((item) => item.details.has('cost')).length,
    itemsInHauls: items.filter((item) => item.haulId !== undefined).length,
  };

  // The copy against its own manifest and its own reports.
  if (!copy.manifest.allChecksPass) problems.push('the copy says its own checks did not all pass');
  const expected = copy.manifest.counts;
  const countChecks: CountCheck[] = [
    { kind: 'items', manifest: expected.items, copy: numbers.counts.items },
    { kind: 'photos', manifest: expected.photos, copy: numbers.counts.photos },
    { kind: 'listings', manifest: expected.listings, copy: numbers.counts.listings },
    { kind: 'sales', manifest: expected.sales, copy: numbers.counts.sales },
    { kind: 'sale items', manifest: expected.saleItems, copy: numbers.counts.saleItems },
    { kind: 'fee lines', manifest: expected.saleFeeLines, copy: numbers.counts.feeLines },
    { kind: 'hauls', manifest: expected.hauls, copy: numbers.counts.hauls },
    {
      kind: 'storage locations',
      manifest: expected.storageLocations,
      copy: numbers.counts.storageLocations,
    },
    { kind: 'expenses', manifest: expected.expenses, copy: numbers.counts.expenses },
  ];
  for (const check of countChecks) {
    if (check.manifest !== check.copy) {
      problems.push(
        `${check.kind}: the manifest counts ${String(check.manifest)}, the copy holds ${String(check.copy)}`,
      );
    }
  }
  const photoBytes = sum(loadedPhotos.map((photo) => copy.bytesByPath.get(photo.file ?? '') ?? 0));
  if (photoBytes !== copy.manifest.photoBytes) {
    problems.push('the photo files do not add up to the bytes the manifest counts');
  }
  const summary = copy.salesSummary;
  if (
    summary !== undefined &&
    (summary.salesCount !== numbers.standing.salesCount ||
      summary.itemsSold !== numbers.standing.itemsSold ||
      summary.revenueCents !== numbers.standing.revenueCents)
  ) {
    problems.push("the sales do not add up to the old server's own sales summary");
  }

  // Every record names records the copy holds, once.
  const itemIds = new Set(items.map((item) => item.id));
  const listingById = new Map(listings.map((listing) => [listing.id, listing]));
  const haulIds = new Set(hauls.map((haul) => haul.id));
  const binIds = new Set(storageLocations.map((bin) => bin.id));
  problem(duplicates(items.map((item) => item.id)), 'items share an id with another');
  problem(duplicates(items.map((item) => item.sku)), 'items share a code with another');
  problem(duplicates(photos.map((photo) => photo.id)), 'photos share an id with another');
  problem(duplicates(listings.map((listing) => listing.id)), 'listings share an id with another');
  problem(duplicates(sales.map((sale) => sale.id)), 'sales share an id with another');
  problem(
    duplicates(
      listings.flatMap((listing) =>
        listing.externalListingId === undefined
          ? []
          : [`${listing.marketplace} ${listing.externalListingId}`],
      ),
    ),
    'listings share a marketplace listing id with another',
  );
  problem(
    duplicates(
      sales.flatMap((sale) =>
        sale.externalOrderId === undefined ? [] : [`${sale.marketplace} ${sale.externalOrderId}`],
      ),
    ),
    'sales share an order number with another',
  );
  problem(
    sum(items.map((item) => duplicates(item.photos.map((photo) => String(photo.position))))),
    'photos share a position with another photo of their item',
  );
  problem(
    listings.filter((listing) => !itemIds.has(listing.itemId)).length,
    'listings name an item the copy does not hold',
  );
  problem(
    saleItems.filter(({ item }) => !itemIds.has(item.itemId)).length,
    'sold items name an item the copy does not hold',
  );
  problem(
    sum(sales.map((sale) => duplicates(sale.items.map((item) => item.itemId)))),
    'sales name one item twice',
  );
  problem(
    saleItems.filter(({ sale, item }) => {
      if (item.listingId === undefined) return false;
      const listing = listingById.get(item.listingId);
      return listing?.itemId !== item.itemId || listing.marketplace !== sale.marketplace;
    }).length,
    'sold items name a listing that is not their item on their marketplace',
  );
  problem(
    items.filter((item) => item.haulId !== undefined && !haulIds.has(item.haulId)).length,
    'items name a haul the copy does not hold',
  );
  problem(
    hauls.filter((haul) => items.filter((item) => item.haulId === haul.id).length > haul.itemCount)
      .length,
    'hauls hold more items than their item count',
  );
  problem(
    items.filter(
      (item) => item.storageLocationId !== undefined && !binIds.has(item.storageLocationId),
    ).length,
    'items name a storage location the copy does not hold',
  );
  problem(
    priceDropRules.filter((rule) => rule.itemId !== undefined && !itemIds.has(rule.itemId)).length,
    'price drop rules name an item the copy does not hold',
  );

  // Every record fits the schema as it is.
  problem(
    items.filter((item) => item.status === 'archived').length,
    'items are archived, and the copy does not hold inventory_item.pre_archive_status',
  );
  const unknown = new Set(items.flatMap((item) => unknownDetails(item.details)));
  if (unknown.size > 0) {
    problems.push(
      `the items hold details the schema has no place for: ${[...unknown].sort().join(', ')}`,
    );
  }
  const codes = items.map((item) => SKU.exec(item.sku));
  problem(
    codes.filter((code) => code === null).length,
    'items have a code that is not a system code',
  );
  const prefixes = new Set(codes.flatMap((code) => (code?.[1] === undefined ? [] : [code[1]])));
  if (prefixes.size > 1) problems.push('the items do not share one code prefix');
  const highest = Math.max(0, ...codes.map((code) => Number(code?.[2] ?? 0)));
  if (highest >= MAX_SKU_NUMBER) problems.push('the codes leave no number for a new item');

  // Every photo's file is the photo it says it is.
  problem(
    loadedPhotos.filter((photo) => !copy.sha256ByPath.has(photo.file ?? '')).length,
    'photos have no file in the copy',
  );
  problem(
    loadedPhotos.filter((photo) => {
      const size = copy.imageSizeByPath.get(photo.file ?? '');
      const want = listingImageSize(photo);
      return (
        size === undefined ||
        Math.abs(size.width - want.width) > 2 ||
        Math.abs(size.height - want.height) > 2
      );
    }).length,
    'photo files are not a whole JPEG of the size their record says',
  );

  const refresh = copy.settings.listingRefresh;
  const count = copy.manifest.counts;
  return {
    numbers,
    countChecks,
    skuPrefix: prefixes.size === 1 ? [...prefixes][0] : undefined,
    nextSkuNumber: highest + 1,
    switchedOff: {
      listingRefresh: refresh !== undefined && refresh.cadence !== 'off',
      relistToRefresh: refresh?.relistToRefresh === true,
      priceDropRules: priceDropRules.filter((rule) => rule.enabled).length,
      itemRefreshCadences: items.filter(
        (item) => item.refresh !== undefined && item.refresh.cadence !== 'off',
      ).length,
    },
    listingsMidOperation: listings.filter(isMidOperation).length,
    notLoaded: [
      {
        kind: 'photos the old server had no image for',
        count: photos.length - loadedPhotos.length,
        why: 'there is no file to load',
      },
      {
        kind: 'item history lines',
        count: count.itemActivityEntries,
        why: 'the new server writes its own; a sale shows on its item from the loaded sale',
      },
      {
        kind: 'marketplace actions',
        count: count.operations,
        why: 'they ran on the old sign-ins, and the copy does not hold what each was to publish',
      },
      {
        kind: 'delist runs',
        count: sum(sales.map((sale) => sale.delistRuns)),
        why: 'they are made of marketplace actions and tasks, which are not loaded',
      },
      {
        kind: 'tasks',
        count: count.tasks,
        why: 'they point at actions, offers, and sign-ins of the old server',
      },
      { kind: 'offers', count: count.offers, why: 'they were read on the old sign-ins and expire' },
      {
        kind: 'analyses',
        count: count.analyses,
        why: 'an analysis is keyed by the photos as uploaded, and the copied photos are other files',
      },
      { kind: 'package photos', count: count.packagePhotos, why: 'pack records are not loaded' },
      { kind: 'sourcing runs', count: count.sourcingRuns, why: 'scan history is not loaded' },
    ].filter((entry) => entry.count > 0),
    problems,
  };
}
