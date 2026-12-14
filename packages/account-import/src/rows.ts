/**
 * A copied record → the row the schema keeps it as. Pure: no database, no files, so each rule
 * is tested on its own. Every row keeps the id it had on the old server, which is what makes a
 * second run change nothing (docs/features/account-import.md, Ids).
 */
import { jsonb } from '@listora/db';
import type {
  ExpenseTable,
  FeeLineTable,
  HaulTable,
  InventoryItemTable,
  JsonArray,
  JsonObject,
  ListingRefreshSettingTable,
  ListingStatus,
  MarketplaceListingTable,
  PriceDropRuleTable,
  SaleItemTable,
  SaleTable,
  StorageLocationTable,
} from '@listora/db';
import { brandKey } from '@listora/sourcing';
import type { Insertable } from 'kysely';

import type {
  CopiedExpense,
  CopiedHaul,
  CopiedItem,
  CopiedListing,
  CopiedPriceDropRule,
  CopiedSale,
  CopiedSettings,
  CopiedStorageLocation,
} from './copy.ts';
import { CopyFormatError } from './json.ts';
import type { CopyRecord } from './json.ts';

/** The item details the schema has a column for, by the name the copy gives them. */
const TEXT_DETAILS = {
  title: 'title',
  description: 'description',
  brand: 'brand',
  productName: 'product_name',
  styleNumber: 'style_number',
  rnNumber: 'rn_number',
  upc: 'upc',
  department: 'department',
  category: 'category',
  sizeLabel: 'size_label',
  sizeSystem: 'size_system',
  pattern: 'pattern',
  condition: 'condition',
  conditionNotes: 'condition_notes',
  purchaseSource: 'purchase_source',
} as const;
const LIST_DETAILS = ['colors', 'materials', 'flaws', 'keywords'] as const;
/** Details kept another way than a column of the same meaning (see `itemRow`). */
const OTHER_DETAILS = [
  'purchaseDate',
  'listPrice',
  'floorPrice',
  'cost',
  'measurements',
  'quantity',
  'storageLocationId',
  'acceptedAnalysisId',
] as const;
const KNOWN_DETAILS = new Set<string>([
  ...Object.keys(TEXT_DETAILS),
  ...LIST_DETAILS,
  ...OTHER_DETAILS,
]);

/** Item details the copy holds that the schema has no place for: a decision, never a guess. */
export function unknownDetails(details: CopyRecord): string[] {
  return Object.keys(details.value).filter((key) => !KNOWN_DETAILS.has(key));
}

export interface ItemPlacement {
  accountId: string;
  /** When the item joined its haul: its place for the haul's leftover cents. */
  haulJoinedAt: Date | undefined;
}

/**
 * An item as it arrives: every detail the schema keeps, its old code as the hidden system code,
 * whose it is `unsorted` (it waits in To sort), no client and no client code.
 */
export function itemRow(item: CopiedItem, place: ItemPlacement): Insertable<InventoryItemTable> {
  if (item.status === 'archived') {
    // The copy does not say what an archived item was before (inventory_item.pre_archive_status).
    throw new CopyFormatError(
      'an archived item cannot be loaded: the copy does not hold inventory_item.pre_archive_status',
    );
  }
  const details = item.details;
  const text = (key: keyof typeof TEXT_DETAILS): string | null => details.optStr(key) ?? null;
  const measurements: JsonObject = {};
  for (const measurement of details.optList('measurements')) {
    const value = measurement.value['value'];
    if (typeof value !== 'number') {
      throw new CopyFormatError(`${measurement.where}: value is missing or not a number`);
    }
    measurements[measurement.str('name')] = { value, unit: measurement.str('unit') };
  }
  // A source says where a detail's value came from; the accepted analysis is not loaded, so
  // that detail has no value and therefore no source.
  const provenance: JsonObject = {};
  for (const [key, source] of Object.entries(item.fieldProvenance)) {
    if (key !== 'acceptedAnalysisId' && typeof source === 'string') provenance[key] = source;
  }
  return {
    id: item.id,
    account_id: place.accountId,
    sku: item.sku,
    status: item.status,
    title: text('title'),
    description: text('description'),
    brand: text('brand'),
    product_name: text('productName'),
    style_number: text('styleNumber'),
    rn_number: text('rnNumber'),
    upc: text('upc'),
    department: text('department'),
    category: text('category'),
    size_label: text('sizeLabel'),
    size_system: text('sizeSystem'),
    pattern: text('pattern'),
    condition: text('condition'),
    condition_notes: text('conditionNotes'),
    purchase_source: text('purchaseSource'),
    purchase_date: details.optDay('purchaseDate') ?? null,
    colors: details.optTexts('colors'),
    materials: details.optTexts('materials'),
    flaws: details.optTexts('flaws'),
    keywords: details.optTexts('keywords'),
    measurements: jsonb(measurements),
    field_provenance: jsonb(provenance),
    currency: 'USD',
    list_price_cents: details.optCents('listPrice') ?? null,
    floor_price_cents: details.optCents('floorPrice') ?? null,
    cost_cents: details.optCents('cost') ?? null,
    quantity: details.optInt('quantity') ?? 1,
    storage_location_id: item.storageLocationId ?? null,
    accepted_analysis_id: null,
    // Automation arrives switched off: an item that was never refreshed stays so, and any other
    // cadence of its own is left to the account's setting, which arrives off too.
    refresh_cadence: item.refresh?.cadence === 'off' ? 'off' : null,
    refresh_custom_hours: null,
    haul_id: item.haulId ?? null,
    haul_joined_at: item.haulId === undefined ? null : (place.haulJoinedAt ?? item.createdAt),
    ownership: 'unsorted',
    client_id: null,
    client_code: null,
    pickup_id: null,
    returned_on: null,
    created_at: item.createdAt,
  };
}

/**
 * When each of a haul's items joined it. The copy does not say, and the order decides who gets
 * the haul's leftover cents, so the items that cost a cent more come first: the shares the app
 * works out again are the costs the items already have.
 */
export function haulJoinTimes(
  hauls: readonly CopiedHaul[],
  items: readonly CopiedItem[],
): Map<string, Date> {
  const joined = new Map<string, Date>();
  for (const haul of hauls) {
    const members = items
      .filter((item) => item.haulId === haul.id)
      .map((item) => ({ item, cost: item.details.optCents('cost') ?? 0 }))
      .sort(
        (a, b) =>
          b.cost - a.cost ||
          a.item.createdAt.getTime() - b.item.createdAt.getTime() ||
          a.item.id.localeCompare(b.item.id),
      );
    members.forEach(({ item }, place) => {
      joined.set(item.id, new Date(haul.createdAt.getTime() + place));
    });
  }
  return joined;
}

/** Listing states an operation was moving the listing through; that operation is not loaded. */
const MID_OPERATION: readonly ListingStatus[] = ['queued', 'publishing', 'ending'];

/** Whether a listing arrives as `unknown` because the operation that was changing it did not. */
export function isMidOperation(listing: CopiedListing): boolean {
  return MID_OPERATION.includes(listing.status);
}

/**
 * A listing as it arrives: on no connection, since no marketplace sign-in is loaded, and not
 * marked as from an unlinked shop, so linking its marketplace takes it and the read that
 * follows finds it by its id there as one Listora already has
 * (docs/features/account-import.md, Listings and linking).
 */
export function listingRow(
  listing: CopiedListing,
  accountId: string,
): Insertable<MarketplaceListingTable> {
  const variant = listing.variant;
  return {
    id: listing.id,
    account_id: accountId,
    item_id: listing.itemId,
    marketplace: listing.marketplace,
    connection_id: null,
    // Never a state nothing can finish: what the old operation did to it is not known here.
    status: isMidOperation(listing) ? 'unknown' : listing.status,
    external_listing_id: listing.externalListingId ?? null,
    external_sku: listing.externalSku ?? null,
    external_url: listing.externalUrl ?? null,
    title: variant?.title ?? null,
    description: variant?.description ?? null,
    currency: 'USD',
    price_cents: variant?.priceCents ?? null,
    category_ref: variant?.categoryRef ?? null,
    condition: variant?.condition ?? null,
    aspects: jsonb((variant?.aspects ?? []) as JsonArray),
    hashtags: variant?.hashtags ?? [],
    listed_at: listing.listedAt ?? null,
    ended_at: listing.endedAt ?? null,
    last_verified_at: listing.lastVerifiedAt ?? null,
    user_confirmed_at: listing.userConfirmedAt ?? null,
    shop_unlinked_at: null,
    created_at: listing.createdAt,
  };
}

export function saleRow(sale: CopiedSale, accountId: string): Insertable<SaleTable> {
  return {
    id: sale.id,
    account_id: accountId,
    marketplace: sale.marketplace,
    external_order_id: sale.externalOrderId ?? null,
    sold_at: sale.soldAt,
    currency: 'USD',
    shipping_charged_cents: sale.shippingChargedCents,
    shipping_cost_cents: sale.shippingCostCents ?? null,
    detection_source: sale.detectionSource,
    status: sale.status,
    ship_by: sale.shipBy ?? null,
    confirmed_at: sale.confirmedAt ?? null,
    shipped_at: sale.shippedAt ?? null,
    canceled_at: sale.canceledAt ?? null,
    returned_at: sale.returnedAt ?? null,
    // The old server's order event and sale check are its own records; neither is loaded.
    inbound_event_id: null,
    sale_check_run_id: null,
    created_at: sale.createdAt,
  };
}

export function saleItemRows(sale: CopiedSale, accountId: string): Insertable<SaleItemTable>[] {
  return sale.items.map((item) => ({
    account_id: accountId,
    sale_id: sale.id,
    marketplace: sale.marketplace,
    item_id: item.itemId,
    listing_id: item.listingId ?? null,
    currency: 'USD',
    sale_price_cents: item.salePriceCents,
    relist_decision: item.relistDecision ?? null,
    relist_decided_at: item.relistDecidedAt ?? null,
    created_at: sale.createdAt,
  }));
}

/** A sale's fee lines, on the order as the copy gives them (it names no item for a line). */
export function feeLineRows(sale: CopiedSale, accountId: string): Insertable<FeeLineTable>[] {
  return sale.fees.map((fee) => ({
    account_id: accountId,
    sale_id: sale.id,
    sale_item_id: null,
    kind: fee.kind,
    currency: 'USD',
    amount_cents: fee.amountCents,
    source: fee.source,
    description: fee.description ?? null,
    fee_table_version: fee.feeTableVersion ?? null,
    created_at: sale.createdAt,
  }));
}

export function haulRow(haul: CopiedHaul, accountId: string): Insertable<HaulTable> {
  return {
    id: haul.id,
    account_id: accountId,
    total_cents: haul.totalCents,
    currency: 'USD',
    item_count: haul.itemCount,
    purchase_date: haul.purchaseDate ?? null,
    purchase_source: haul.purchaseSource ?? null,
    created_at: haul.createdAt,
  };
}

export function storageLocationRow(
  bin: CopiedStorageLocation,
  accountId: string,
): Insertable<StorageLocationTable> {
  return {
    id: bin.id,
    account_id: accountId,
    code: bin.code,
    label: bin.label ?? null,
    created_at: bin.createdAt,
  };
}

/** An expense: miles driven, or money spent. The run it was entered at is not loaded. */
export function expenseRow(expense: CopiedExpense, accountId: string): Insertable<ExpenseTable> {
  const mileage = expense.miles !== undefined;
  if (!mileage && expense.amountCents === undefined) {
    throw new CopyFormatError('an expense has neither an amount nor miles');
  }
  return {
    id: expense.id,
    account_id: accountId,
    incurred_on: expense.incurredOn,
    category: expense.category,
    description: expense.description ?? null,
    currency: 'USD',
    kind: mileage ? 'mileage' : 'spend',
    miles: mileage ? (expense.miles ?? null) : null,
    amount_cents: mileage ? null : (expense.amountCents ?? null),
    sourcing_run_id: null,
    created_at: expense.createdAt,
  };
}

export function priceDropRuleRow(
  rule: CopiedPriceDropRule,
  accountId: string,
): Insertable<PriceDropRuleTable> {
  const brand = rule.scope === 'brand' ? rule.brand : undefined;
  const key = brandKey(brand);
  if (rule.scope === 'brand' && (brand === undefined || key === undefined)) {
    throw new CopyFormatError('a brand price drop rule names no brand');
  }
  if (rule.scope === 'item' && rule.itemId === undefined) {
    throw new CopyFormatError('an item price drop rule names no item');
  }
  return {
    id: rule.id,
    account_id: accountId,
    scope: rule.scope,
    item_id: rule.scope === 'item' ? (rule.itemId ?? null) : null,
    brand: brand ?? null,
    brand_key: key ?? null,
    percent: rule.percent,
    after_days: rule.afterDays,
    floor_cents: rule.floorCents,
    currency: 'USD',
    // Loaded switched off: a rule changes live listings, which the seller starts again herself.
    enabled: false,
    armed_at: rule.armedAt,
  };
}

/** `HH:MM` as minutes after midnight. */
function minutes(clock: string): number {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
}

export function listingRefreshRow(
  setting: NonNullable<CopiedSettings['listingRefresh']>,
): Omit<Insertable<ListingRefreshSettingTable>, 'account_id'> {
  return {
    // Loaded switched off, relisting too; the quiet window and time zone are kept for when
    // the seller turns refreshing back on.
    cadence: 'off',
    custom_hours: null,
    quiet_start: setting.quietWindow === undefined ? null : minutes(setting.quietWindow.start),
    quiet_end: setting.quietWindow === undefined ? null : minutes(setting.quietWindow.end),
    time_zone: setting.timeZone ?? null,
    relist_to_refresh: false,
  };
}
