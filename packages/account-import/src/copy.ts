/**
 * A private copy of one account, as the copy script wrote it: the old API's JSON answers by
 * route under `api/`, each item's listing images under `photos/`, and `manifest.json` with the
 * copy's own counts (docs/features/account-import.md, The copy). `parseCopy` reads the checked
 * files into typed records. Nothing here writes, and no error names a value.
 */
import {
  FEE_KINDS,
  FEE_SOURCES,
  ITEM_STATUSES,
  LISTING_STATUSES,
  MARKETPLACES,
  PHOTO_ROLES,
  PRICE_DROP_RULE_SCOPES,
  REFRESH_CADENCES,
  RELIST_DECISIONS,
  SALE_DETECTION_SOURCES,
  SALE_STATUSES,
} from '@listora/db';
import type {
  FeeKind,
  FeeSource,
  ItemStatus,
  ListingStatus,
  Marketplace,
  PhotoRole,
  PriceDropRuleScope,
  RefreshCadence,
  RelistDecision,
  SaleDetectionSource,
  SaleStatus,
} from '@listora/db';

import { CopyFormatError, CopyRecord, isObject } from './json.ts';
import type { Json } from './json.ts';
import type { ImageSize, VerifiedCopy } from './source.ts';

/** The counts `manifest.json` states; the ones the import is checked against. */
export interface ManifestCounts {
  items: number;
  photos: number;
  sales: number;
  saleItems: number;
  saleFeeLines: number;
  listings: number;
  hauls: number;
  storageLocations: number;
  expenses: number;
  itemActivityEntries: number;
  /** Kinds the import does not load, for the report of what was skipped. */
  tasks: number;
  operations: number;
  offers: number;
  sourcingRuns: number;
  analyses: number;
  packagePhotos: number;
}

export interface CopyManifest {
  counts: ManifestCounts;
  /** Bytes of the photo files on disk. */
  photoBytes: number;
  /** Whether every check the copy script ran on its own copy passed. */
  allChecksPass: boolean;
}

export interface CopiedPhoto {
  id: string;
  position: number;
  role: PhotoRole;
  /** The upright size the old server recorded for the photo as it was uploaded. */
  width: number;
  height: number;
  ocrLines: unknown[];
  barcodes: unknown[];
  createdAt: Date;
  /** Its listing image in the copy, or undefined when the old server had no image for it. */
  file: string | undefined;
}

export interface CopiedItem {
  id: string;
  sku: string;
  status: ItemStatus;
  createdAt: Date;
  updatedAt: Date;
  details: CopyRecord;
  fieldProvenance: Json;
  haulId: string | undefined;
  storageLocationId: string | undefined;
  /** The item's own refresh cadence, over the account's. */
  refresh: { cadence: RefreshCadence; customHours: number | undefined } | undefined;
  photos: CopiedPhoto[];
}

export interface CopiedListing {
  id: string;
  itemId: string;
  marketplace: Marketplace;
  status: ListingStatus;
  externalListingId: string | undefined;
  externalSku: string | undefined;
  externalUrl: string | undefined;
  variant:
    | {
        title: string;
        description: string;
        priceCents: number;
        categoryRef: string | undefined;
        condition: string | undefined;
        aspects: unknown[];
        hashtags: string[];
      }
    | undefined;
  listedAt: Date | undefined;
  endedAt: Date | undefined;
  lastVerifiedAt: Date | undefined;
  /** When the seller confirmed its state by hand (an assisted listing). */
  userConfirmedAt: Date | undefined;
  createdAt: Date;
  updatedAt: Date;
}

export interface CopiedSaleItem {
  itemId: string;
  listingId: string | undefined;
  salePriceCents: number;
  relistDecision: RelistDecision | undefined;
  relistDecidedAt: Date | undefined;
}

export interface CopiedFee {
  kind: FeeKind;
  source: FeeSource;
  amountCents: number;
  description: string | undefined;
  feeTableVersion: string | undefined;
}

export interface CopiedSale {
  id: string;
  marketplace: Marketplace;
  externalOrderId: string | undefined;
  soldAt: Date;
  status: SaleStatus;
  detectionSource: SaleDetectionSource;
  shippingChargedCents: number;
  shippingCostCents: number | undefined;
  shipBy: Date | undefined;
  confirmedAt: Date | undefined;
  shippedAt: Date | undefined;
  canceledAt: Date | undefined;
  returnedAt: Date | undefined;
  createdAt: Date;
  updatedAt: Date;
  items: CopiedSaleItem[];
  fees: CopiedFee[];
  /** Auto-delist runs the old server kept for the sale; counted, not loaded. */
  delistRuns: number;
}

export interface CopiedHaul {
  id: string;
  totalCents: number;
  itemCount: number;
  purchaseDate: string | undefined;
  purchaseSource: string | undefined;
  createdAt: Date;
  updatedAt: Date;
}

export interface CopiedStorageLocation {
  id: string;
  code: string;
  label: string | undefined;
  createdAt: Date;
  updatedAt: Date;
}

export interface CopiedExpense {
  id: string;
  incurredOn: string;
  category: string;
  description: string | undefined;
  amountCents: number | undefined;
  miles: number | undefined;
  createdAt: Date;
}

export interface CopiedPriceDropRule {
  id: string;
  scope: PriceDropRuleScope;
  itemId: string | undefined;
  brand: string | undefined;
  percent: number;
  afterDays: number;
  floorCents: number;
  enabled: boolean;
  armedAt: Date;
}

export interface CopiedSettings {
  todaySummary: { enabled: boolean; time: string; timeZone: string | undefined } | undefined;
  listingRefresh:
    | {
        cadence: RefreshCadence;
        customHours: number | undefined;
        quietWindow: { start: string; end: string } | undefined;
        timeZone: string | undefined;
        relistToRefresh: boolean;
      }
    | undefined;
  packCheck: { enabled: boolean } | undefined;
  sourcingCost:
    | { mode: 'bins' | 'store'; binsPricePerPoundCents: number; storeItemCents: number | undefined }
    | undefined;
  mileageRates: { year: number; tenthCentsPerMile: number }[];
}

/** The old server's own totals of the sales that stand, which the import is checked against. */
export interface CopiedSalesSummary {
  salesCount: number;
  itemsSold: number;
  revenueCents: number;
}

export interface AccountCopy {
  /** SHA-256 of `manifest.json`: what names this copy in the record of a finished import. */
  manifestSha256: string;
  manifest: CopyManifest;
  /** Each file's SHA-256 and size by its path in the copy. */
  sha256ByPath: ReadonlyMap<string, string>;
  bytesByPath: ReadonlyMap<string, number>;
  imageSizeByPath: ReadonlyMap<string, ImageSize>;
  profile: {
    email: string | undefined;
    displayName: string | undefined;
    businessName: string | undefined;
  };
  /** The seller's own description style; undefined while they use Listora's default. */
  descriptionStyle: string | undefined;
  items: CopiedItem[];
  listings: CopiedListing[];
  sales: CopiedSale[];
  hauls: CopiedHaul[];
  storageLocations: CopiedStorageLocation[];
  expenses: CopiedExpense[];
  priceDropRules: CopiedPriceDropRule[];
  settings: CopiedSettings;
  salesSummary: CopiedSalesSummary | undefined;
}

const CLOCK = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Where the copy script puts a photo's listing image (`photoFile` in copy.mjs). */
export function photoFile(itemId: string, photoId: string, position: number): string {
  return `photos/${itemId}/${String(position).padStart(2, '0')}-${photoId}.jpg`;
}

/** The checked JSON files, parsed on demand. */
class Files {
  private readonly json: ReadonlyMap<string, Uint8Array>;

  constructor(json: ReadonlyMap<string, Uint8Array>) {
    this.json = json;
  }

  /** The file at `path` as a record; undefined when the copy has no such file. */
  record(path: string, what: string): CopyRecord | undefined {
    const bytes = this.json.get(path);
    if (bytes === undefined) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
    } catch {
      throw new CopyFormatError(`${what} is not JSON`);
    }
    return new CopyRecord(what, parsed);
  }

  /** The paths under `dir` whose name matches `name`, in order. */
  under(dir: string, name: RegExp): string[] {
    return [...this.json.keys()]
      .filter((path) => path.startsWith(`${dir}/`) && name.test(path.slice(dir.length + 1)))
      .sort();
  }

  /** Every row of a cursor-paged list saved as `page-0001.json`, `page-0002.json`, ... */
  pages(dir: string, what: string): CopyRecord[] {
    const rows: CopyRecord[] = [];
    for (const path of this.under(dir, /^page-\d+\.json$/)) {
      const page = this.record(path, `a page of ${what}`);
      for (const row of page?.rawList('data') ?? []) {
        rows.push(new CopyRecord(`${what} ${String(rows.length + 1)}`, row));
      }
    }
    return rows;
  }
}

function parseManifest(files: Files): CopyManifest {
  const manifest = files.record('manifest.json', 'the manifest');
  if (manifest === undefined) {
    throw new CopyFormatError('no manifest.json: this is not a finished copy');
  }
  const counts = manifest.obj('counts');
  return {
    counts: {
      items: counts.int('items'),
      photos: counts.int('photos'),
      sales: counts.int('sales'),
      saleItems: counts.int('saleItems'),
      saleFeeLines: counts.int('saleFeeLines'),
      listings: counts.int('listings'),
      hauls: counts.int('hauls'),
      storageLocations: counts.int('storageLocations'),
      expenses: counts.int('expenses'),
      itemActivityEntries: counts.optInt('itemActivityEntries') ?? 0,
      tasks: counts.optInt('tasks') ?? 0,
      operations: counts.optInt('operations') ?? 0,
      offers: counts.optInt('offers') ?? 0,
      sourcingRuns: counts.optInt('sourcingRuns') ?? 0,
      analyses: counts.optInt('analyses') ?? 0,
      packagePhotos: counts.optInt('packagePhotos') ?? 0,
    },
    photoBytes: manifest.obj('photos').int('bytes'),
    allChecksPass: manifest.bool('allChecksPass'),
  };
}

function parsePhoto(photo: CopyRecord, itemId: string): CopiedPhoto {
  const id = photo.id('id');
  const position = photo.int('position');
  const urls = photo.optObj('urls');
  return {
    id,
    position,
    role: photo.oneOf('role', PHOTO_ROLES),
    width: photo.int('width'),
    height: photo.int('height'),
    ocrLines: photo.rawList('ocrLines'),
    barcodes: photo.rawList('barcodes'),
    createdAt: photo.time('createdAt'),
    file: urls?.has('listing') === true ? photoFile(itemId, id, position) : undefined,
  };
}

function parseItems(files: Files): CopiedItem[] {
  // The account's items as of the copy's second look (the first list when there was none).
  const second = files.pages('recheck/items', 'item');
  const listed = second.length > 0 ? second : files.pages('api/items/list', 'item');
  return listed.map((row) => {
    const id = row.id('id');
    const item = files.record(`api/items/detail/${id}.json`, row.where);
    if (item === undefined)
      throw new CopyFormatError(`${row.where} has no full record in the copy`);
    const own = files.record(`api/items/refresh/${id}.json`, `${row.where} refresh`);
    const cadence = own?.optOneOf('cadence', REFRESH_CADENCES);
    const provenance = item.value['fieldProvenance'];
    return {
      id,
      sku: item.str('sku'),
      status: item.oneOf('status', ITEM_STATUSES),
      createdAt: item.time('createdAt'),
      updatedAt: item.time('updatedAt'),
      details: item.obj('details'),
      fieldProvenance: isObject(provenance) ? provenance : {},
      haulId: item.optObj('haul')?.id('id'),
      storageLocationId: item.optObj('storageLocation')?.id('id'),
      refresh:
        cadence === undefined ? undefined : { cadence, customHours: own?.optInt('customHours') },
      photos: item.list('photos').map((photo) => parsePhoto(photo, id)),
    };
  });
}

function parseListing(listing: CopyRecord): CopiedListing {
  const variant = listing.optObj('variant');
  const verification = listing.optObj('verification');
  return {
    id: listing.id('id'),
    itemId: listing.id('itemId'),
    marketplace: listing.oneOf('marketplace', MARKETPLACES),
    status: listing.oneOf('status', LISTING_STATUSES),
    externalListingId: listing.optStr('externalListingId'),
    externalSku: listing.optStr('externalSku'),
    externalUrl: listing.optStr('externalUrl'),
    variant:
      variant === undefined
        ? undefined
        : {
            title: variant.str('title'),
            description: variant.str('description'),
            priceCents: variant.cents('price'),
            categoryRef: variant.optStr('categoryRef'),
            condition: variant.optStr('condition'),
            aspects: variant.has('aspects') ? variant.rawList('aspects') : [],
            hashtags: variant.optTexts('hashtags'),
          },
    listedAt: listing.optTime('listedAt'),
    endedAt: listing.optTime('endedAt'),
    lastVerifiedAt: listing.optTime('lastVerifiedAt'),
    userConfirmedAt:
      verification?.str('method') === 'user_confirmation'
        ? verification.time('verifiedAt')
        : undefined,
    createdAt: listing.time('createdAt'),
    updatedAt: listing.time('updatedAt'),
  };
}

function parseSale(sale: CopyRecord): CopiedSale {
  return {
    id: sale.id('id'),
    marketplace: sale.oneOf('marketplace', MARKETPLACES),
    externalOrderId: sale.optStr('externalOrderId'),
    soldAt: sale.time('soldAt'),
    status: sale.oneOf('status', SALE_STATUSES),
    detectionSource: sale.oneOf('detectionSource', SALE_DETECTION_SOURCES),
    shippingChargedCents: sale.cents('shippingCharged'),
    shippingCostCents: sale.optCents('shippingCost'),
    shipBy: sale.optTime('shipBy'),
    confirmedAt: sale.optTime('confirmedAt'),
    shippedAt: sale.optTime('shippedAt'),
    canceledAt: sale.optTime('canceledAt'),
    returnedAt: sale.optTime('returnedAt'),
    createdAt: sale.time('createdAt'),
    updatedAt: sale.time('updatedAt'),
    items: sale.list('items').map((item) => {
      const relist = item.optObj('relist');
      return {
        itemId: item.id('itemId'),
        listingId: item.optId('listingId'),
        salePriceCents: item.cents('salePrice'),
        relistDecision: relist?.oneOf('decision', RELIST_DECISIONS),
        relistDecidedAt: relist?.optTime('decidedAt'),
      };
    }),
    fees: sale.optList('fees').map((fee) => ({
      kind: fee.oneOf('type', FEE_KINDS),
      source: fee.oneOf('source', FEE_SOURCES),
      amountCents: fee.signedCents('amount'),
      description: fee.optStr('description'),
      feeTableVersion: fee.optStr('feeTableVersion'),
    })),
    delistRuns: sale.optList('delistRuns').length,
  };
}

function parseExpenses(files: Files): CopiedExpense[] {
  const expenses: CopiedExpense[] = [];
  for (const path of files.under('api/expenses', /^\d{4}\.json$/)) {
    const year = files.record(path, 'a year of expenses');
    for (const expense of year?.optList('expenses') ?? []) {
      expenses.push({
        id: expense.id('id'),
        incurredOn: expense.day('incurredOn'),
        category: expense.str('category'),
        description: expense.optStr('description'),
        amountCents: expense.optCents('amount'),
        miles: expense.optInt('miles'),
        createdAt: expense.time('createdAt'),
      });
    }
  }
  return expenses;
}

function parseSettings(files: Files): CopiedSettings {
  const file = (name: string): CopyRecord | undefined =>
    files.record(`api/settings/${name}.json`, `the ${name} setting`);
  const clock = (record: CopyRecord, key: string): string => {
    const value = record.str(key);
    if (!CLOCK.test(value)) throw new CopyFormatError(`${record.where}: ${key} is not a time`);
    return value;
  };
  const today = file('today-settings');
  const refresh = file('listing-refresh-settings');
  const quiet = refresh?.optObj('quietWindow');
  const pack = file('pack-check-settings');
  const sourcing = file('sourcing-cost');

  const mileageRates: CopiedSettings['mileageRates'] = [];
  for (const path of files.under('api/reports', /^mileage-rate-\d{4}\.json$/)) {
    const rate = files.record(path, 'a mileage rate');
    // Only a rate the seller set is a row; the others are the year's standard rate.
    if (rate?.bool('setBySeller') === true) {
      mileageRates.push({
        year: rate.int('year'),
        tenthCentsPerMile: rate.int('tenthCentsPerMile'),
      });
    }
  }

  return {
    todaySummary:
      today === undefined
        ? undefined
        : {
            enabled: today.bool('enabled'),
            time: clock(today, 'time'),
            timeZone: today.optStr('timeZone'),
          },
    listingRefresh:
      refresh === undefined
        ? undefined
        : {
            cadence: refresh.oneOf('cadence', REFRESH_CADENCES),
            customHours: refresh.optInt('customHours'),
            quietWindow:
              quiet === undefined
                ? undefined
                : { start: clock(quiet, 'start'), end: clock(quiet, 'end') },
            timeZone: refresh.optStr('timeZone'),
            relistToRefresh: refresh.bool('relistToRefresh'),
          },
    packCheck: pack === undefined ? undefined : { enabled: pack.bool('enabled') },
    sourcingCost:
      sourcing === undefined || sourcing.bool('isDefault')
        ? undefined
        : {
            mode: sourcing.oneOf('mode', ['bins', 'store'] as const),
            binsPricePerPoundCents: sourcing.cents('binsPricePerPound'),
            storeItemCents: sourcing.optCents('storeItemPrice'),
          },
    mileageRates,
  };
}

/** The checked copy as typed records. Throws `CopyFormatError` for one that is not a copy. */
export function parseCopy(verified: VerifiedCopy): AccountCopy {
  const files = new Files(verified.json);
  const profile = files.record('api/profile.json', 'the profile');
  const style = files.record('api/description-style.json', 'the description style');
  const total = files
    .record('api/reports/sales-summary.json', 'the sales summary')
    ?.optObj('total');

  return {
    manifestSha256: verified.manifestSha256,
    manifest: parseManifest(files),
    sha256ByPath: verified.sha256ByPath,
    bytesByPath: verified.bytesByPath,
    imageSizeByPath: verified.imageSizeByPath,
    profile: {
      email: profile?.optStr('email'),
      displayName: profile?.optStr('displayName'),
      businessName: profile?.optStr('businessName'),
    },
    descriptionStyle:
      style === undefined || style.bool('depopIsDefault') ? undefined : style.str('depop'),
    items: parseItems(files),
    listings: files.pages('api/listings/list', 'listing').map(parseListing),
    sales: files.pages('api/sales/list', 'sale').map(parseSale),
    hauls: files.pages('api/hauls/list', 'haul').map((haul) => ({
      id: haul.id('id'),
      totalCents: haul.cents('total'),
      itemCount: haul.int('itemCount'),
      purchaseDate: haul.optDay('purchaseDate'),
      purchaseSource: haul.optStr('purchaseSource'),
      createdAt: haul.time('createdAt'),
      updatedAt: haul.time('updatedAt'),
    })),
    storageLocations: (
      files.record('api/storage-locations/list.json', 'the storage locations')?.list('data') ?? []
    ).map((bin) => ({
      id: bin.id('id'),
      code: bin.str('code'),
      label: bin.optStr('label'),
      createdAt: bin.time('createdAt'),
      updatedAt: bin.time('updatedAt'),
    })),
    expenses: parseExpenses(files),
    priceDropRules: (
      files.record('api/settings/price-drops.json', 'the price drops')?.optList('rules') ?? []
    ).map((rule) => ({
      id: rule.id('id'),
      scope: rule.oneOf('scope', PRICE_DROP_RULE_SCOPES),
      itemId: rule.optId('itemId'),
      brand: rule.optStr('brand'),
      percent: rule.int('percent'),
      afterDays: rule.int('afterDays'),
      floorCents: rule.cents('floor'),
      enabled: rule.bool('enabled'),
      armedAt: rule.time('armedAt'),
    })),
    settings: parseSettings(files),
    salesSummary:
      total === undefined
        ? undefined
        : {
            salesCount: total.int('salesCount'),
            itemsSold: total.int('itemsSold'),
            revenueCents: total.cents('revenue'),
          },
  };
}
