/**
 * Whether a listing's SKU says it is the garment that sold (docs/features/shop-removal.md, "The
 * same SKU"). The seller's rule: after a sale, a listing with exactly the SKU of the one that
 * sold, on the same inventory item, is ended without asking her. A SKU that is missing proves
 * nothing either way. One that differs, or that another of her items has too, speaks against the
 * two being one garment, so she is asked even where Listora would be certain without it.
 *
 * A listing's SKU is what it shows: the reference it was posted with or its shop shows
 * (`external_sku`), and the code she writes into its text (`listingClientCodes`). Two different
 * ones on one listing name no garment. Nothing else counts here, ever: not the title's words, the
 * photos, the brand, the size, or the description.
 */
import { sql } from 'kysely';

import { listingClientCodes, type DbTransaction } from '@listora/db';

/** What the two SKUs say (`garmentEvidence` in shop-removal.ts decides by it). */
export const SKU_RESULTS = [
  /** Each shows exactly one SKU, the same one, and no other item has it. */
  'match',
  /** One of the two, or both, shows none. */
  'missing',
  /** They differ, but every one is the item's own: its client code and its system code. */
  'own_codes',
  'different',
  /** Another of the seller's items has one of them too. */
  'duplicated',
] as const;
export type SkuResult = (typeof SKU_RESULTS)[number];

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- kept as jsonb, which an interface is not assignable to
export type SkuCheck = {
  result: SkuResult;
  /** The SKU of what sold: its listing's, or its item's when the sale names no listing. */
  sold: string | null;
  /** The SKU of the listing that may have to be ended. */
  listed: string | null;
  /** The SKU another item has too, when the result is `duplicated`. */
  duplicate?: string;
};

/** The check as a record keeps it (jsonb), or `undefined` for anything else. */
export function skuCheckOf(value: unknown): SkuCheck | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const { result, sold, listed, duplicate } = value as Record<string, unknown>;
  const known = SKU_RESULTS.find((name) => name === result);
  if (known === undefined) return undefined;
  return {
    result: known,
    sold: typeof sold === 'string' ? sold : null,
    listed: typeof listed === 'string' ? listed : null,
    ...(typeof duplicate === 'string' ? { duplicate } : {}),
  };
}

/** A listing's columns that carry its SKU. */
export interface SkuColumns {
  external_sku: string | null;
  title: string | null;
  description: string | null;
}

/** The different SKUs a listing shows, in the form Listora stores a client code (`JR044`). */
export function listingSkus(listing: SkuColumns): string[] {
  const reference = listing.external_sku?.trim() ?? '';
  // A reference in the shape of a client code is read as one, so its case never matters.
  const [asCode] = listingClientCodes({ title: null, description: null, sku: reference });
  const written = listingClientCodes({
    title: listing.title,
    description: listing.description,
    sku: null,
  });
  return [
    ...new Set([
      ...(reference === '' ? [] : [asCode?.code ?? reference]),
      ...written.map(({ code }) => code),
    ]),
  ];
}

/**
 * Compares what sold with a listing, by their SKUs alone; whether another item has one of them
 * too is the caller's to look up. `sold` is what the listing that sold shows, or `null` when the
 * sale names no listing: then the item sold, under any of its `own` codes (its client code
 * first, then its system code).
 */
export function compareSkus(
  sold: readonly string[] | null,
  listed: readonly string[],
  own: readonly string[],
): SkuCheck {
  const [only] = listed;
  const says = (result: SkuResult, soldSku: string | null): SkuCheck => ({
    result,
    sold: soldSku,
    listed: listed.length === 0 ? null : listed.join(' and '),
  });
  const matches =
    listed.length === 1 &&
    only !== undefined &&
    (sold === null ? own.includes(only) : sold.length === 1 && sold[0] === only);
  if (matches) return says('match', only);
  const soldSku = sold === null ? (own[0] ?? null) : sold.length === 0 ? null : sold.join(' and ');
  if (soldSku === null || listed.length === 0) return says('missing', soldSku);
  const allOwn = [...(sold ?? []), ...listed].every((sku) => own.includes(sku));
  return says(allOwn ? 'own_codes' : 'different', soldSku);
}

/**
 * The check for one listing after a sale of its item, in the transaction that decides: both
 * SKUs, and whether another of the seller's items has one that either listing shows.
 */
export async function checkSku(
  trx: DbTransaction,
  pair: { accountId: string; itemId: string; listing: SkuColumns; sold: SkuColumns | null },
): Promise<SkuCheck> {
  const listed = listingSkus(pair.listing);
  const sold = pair.sold === null ? null : listingSkus(pair.sold);
  const check = compareSkus(sold, listed, await itemSkus(trx, pair));
  if (check.result === 'different') return check;
  for (const sku of new Set([...listed, ...(sold ?? [])])) {
    if (await anotherItemHas(trx, { ...pair, sku })) {
      return { ...check, result: 'duplicated', duplicate: sku };
    }
  }
  return check;
}

/** What the item goes by: its client code first, and its system code. */
async function itemSkus(
  trx: DbTransaction,
  of: { accountId: string; itemId: string },
): Promise<string[]> {
  const item = await trx
    .selectFrom('inventory_item')
    .select(['client_code', 'sku'])
    .where('account_id', '=', of.accountId)
    .where('id', '=', of.itemId)
    .executeTakeFirst();
  if (item === undefined) return [];
  return [...(item.client_code === null ? [] : [item.client_code]), item.sku];
}

/**
 * Whether any other item of the account goes by the SKU, or has a listing that shows it, whatever
 * became of that item: a code used twice cannot say which garment sold.
 */
async function anotherItemHas(
  trx: DbTransaction,
  of: { accountId: string; itemId: string; sku: string },
): Promise<boolean> {
  const item = await trx
    .selectFrom('inventory_item')
    .select('id')
    .where('account_id', '=', of.accountId)
    .where('id', '<>', of.itemId)
    .where((eb) => eb.or([eb('client_code', '=', of.sku), eb('sku', '=', of.sku)]))
    .limit(1)
    .executeTakeFirst();
  if (item !== undefined) return true;
  // The text only narrows the rows down; the same reader as everywhere says what each shows.
  const listings = await trx
    .selectFrom('marketplace_listing')
    .select(['external_sku', 'title', 'description'])
    .where('account_id', '=', of.accountId)
    .where('item_id', '<>', of.itemId)
    .where(
      sql<boolean>`strpos(lower(concat_ws(chr(10), external_sku, title, description)), lower(${of.sku})) > 0`,
    )
    .execute();
  return listings.some((listing) => listingSkus(listing).includes(of.sku));
}
