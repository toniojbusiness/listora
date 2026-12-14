/**
 * Loading a checked copy into one empty account: each photo's file becomes an upload, then
 * every row and every photo's processing job is written in one transaction that is checked
 * against the copy before it commits, so the account holds all of the copy or none of it
 * (docs/features/account-import.md, The load).
 */
import { jsonb } from '@listora/db';
import type { Db, DbExecutor, DbTransaction, ItemStatus, JsonArray } from '@listora/db';
import { storageKeys } from '@listora/photos';
import type { PhotoJobQueue } from '@listora/photos';
import type { ObjectStorage } from '@listora/storage';
import { sql } from 'kysely';

import type { AccountCopy, CopiedItem, CopiedPhoto } from './copy.ts';
import type { ImportNumbers, ImportPlan } from './plan.ts';
import {
  expenseRow,
  feeLineRows,
  haulJoinTimes,
  haulRow,
  itemRow,
  listingRefreshRow,
  listingRow,
  priceDropRuleRow,
  saleItemRows,
  saleRow,
  storageLocationRow,
} from './rows.ts';
import { sha256Hex } from './source.ts';
import type { CopySource } from './source.ts';

/** Why a load was refused. Each is a state of the copy or the account, never a value of either. */
export const REFUSALS = [
  'copy_not_whole',
  'copy_has_problems',
  'no_such_account',
  'account_not_empty',
  'copy_loaded_elsewhere',
  'does_not_fit',
  'does_not_add_up',
] as const;
export type Refusal = (typeof REFUSALS)[number];

/** A load that cannot go ahead as things are; trying again changes nothing until they change. */
export class ImportRefused extends Error {
  readonly refusal: Refusal;
  /** What to tell the operator: counts and kinds only. */
  readonly details: readonly string[];

  constructor(refusal: Refusal, details: readonly string[]) {
    super(`import refused (${refusal}): ${details.join('; ')}`);
    this.name = 'ImportRefused';
    this.refusal = refusal;
    this.details = details;
  }
}

/**
 * A row the database would not take (a constraint, a value out of range), as a refusal that
 * names the table and the rule and nothing else. Postgres puts the row's own values in such an
 * error's detail, which must never reach a log, and trying again would fail the same way.
 */
function refusedByDatabase(error: unknown): ImportRefused | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, table, constraint, column } = error as Record<string, unknown>;
  // SQLSTATE classes 22 (data exception) and 23 (integrity constraint violation).
  if (typeof code !== 'string' || !/^2[23]/.test(code)) return undefined;
  const named = [table, constraint, column].filter((name) => typeof name === 'string');
  return new ImportRefused('does_not_fit', [
    `the database refused a row (${[code, ...named].join(', ')}); nothing was loaded`,
  ]);
}

/** The audit actions the import records its outcomes under, on the account it was run for. */
export const IMPORT_ACTIONS = {
  loaded: 'account.import_loaded',
  checked: 'account.import_checked',
  refused: 'account.import_refused',
} as const;

export interface LoadDependencies {
  db: Db;
  storage: ObjectStorage;
  /** Where each photo's processing job goes, in the load's transaction. */
  photoJobs: PhotoJobQueue;
}

export interface LoadInput {
  accountId: string;
  runId: string;
  copy: AccountCopy;
  plan: ImportPlan;
  /** Where the photo files are read from. */
  source: CopySource;
}

const STANDING: readonly string[] = ['detected', 'confirmed', 'shipped'];
/** Rows per insert statement: far below Postgres's limit of parameters for the widest table. */
const CHUNK = 100;
const UPLOADS_AT_ONCE = 4;

function chunks<T>(rows: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let at = 0; at < rows.length; at += CHUNK) result.push(rows.slice(at, at + CHUNK));
  return result;
}

/**
 * A row that keeps the time its record last changed. `updated_at` is the database's own column
 * (a trigger sets it on every update), so the table types leave it out of an insert; a loaded
 * row is the one place it is written, with the time the old server had.
 */
function lastChanged<Row extends object>(row: Row, updatedAt: Date): Row {
  const stamped: object = { ...row, updated_at: updatedAt };
  return stamped as Row;
}

/** What the account holds, counted the way `planImport` counts the copy. */
export async function accountNumbers(db: DbExecutor, accountId: string): Promise<ImportNumbers> {
  const one = async <Row>(query: ReturnType<typeof sql<Row>>): Promise<Row> => {
    const row = (await query.execute(db)).rows[0];
    if (row === undefined) throw new Error('an aggregate query returned no row');
    return row;
  };
  const [items, statuses, photos, listings, sales, saleItems, fees, hauls, bins, expenses, rules] =
    await Promise.all([
      one(sql<{
        count: number;
        list: number;
        floor: number;
        cost: number;
        with_cost: number;
        in_hauls: number;
      }>`
        select count(*)::bigint as count,
          coalesce(sum(list_price_cents), 0)::bigint as list,
          coalesce(sum(floor_price_cents), 0)::bigint as floor,
          coalesce(sum(cost_cents), 0)::bigint as cost,
          count(cost_cents)::bigint as with_cost,
          count(haul_id)::bigint as in_hauls
        from inventory_item where account_id = ${accountId}`),
      sql<{ status: ItemStatus; count: number }>`
        select status, count(*)::bigint as count
        from inventory_item where account_id = ${accountId} group by status`.execute(db),
      one(sql<{ count: number }>`
        select count(*)::bigint as count from photo where account_id = ${accountId}`),
      one(sql<{ count: number; price: number; on_marketplace: number }>`
        select count(*)::bigint as count,
          coalesce(sum(price_cents), 0)::bigint as price,
          count(external_listing_id)::bigint as on_marketplace
        from marketplace_listing where account_id = ${accountId}`),
      one(sql<{
        count: number;
        charged: number;
        cost: number;
        standing: number;
        standing_charged: number;
      }>`
        select count(*)::bigint as count,
          coalesce(sum(shipping_charged_cents), 0)::bigint as charged,
          coalesce(sum(shipping_cost_cents), 0)::bigint as cost,
          count(*) filter (where status = any(${STANDING}))::bigint as standing,
          coalesce(sum(shipping_charged_cents) filter (where status = any(${STANDING})), 0)::bigint
            as standing_charged
        from sale where account_id = ${accountId}`),
      one(sql<{ count: number; price: number; standing: number; standing_price: number }>`
        select count(*)::bigint as count,
          coalesce(sum(sale_item.sale_price_cents), 0)::bigint as price,
          count(*) filter (where sale.status = any(${STANDING}))::bigint as standing,
          coalesce(
            sum(sale_item.sale_price_cents) filter (where sale.status = any(${STANDING})), 0
          )::bigint as standing_price
        from sale_item
        join sale on sale.account_id = sale_item.account_id and sale.id = sale_item.sale_id
        where sale_item.account_id = ${accountId}`),
      one(sql<{ count: number; amount: number }>`
        select count(*)::bigint as count, coalesce(sum(amount_cents), 0)::bigint as amount
        from fee_line where account_id = ${accountId}`),
      one(sql<{ count: number; total: number }>`
        select count(*)::bigint as count, coalesce(sum(total_cents), 0)::bigint as total
        from haul where account_id = ${accountId}`),
      one(sql<{ count: number }>`
        select count(*)::bigint as count from storage_location where account_id = ${accountId}`),
      one(sql<{ count: number; amount: number; miles: number }>`
        select count(*)::bigint as count,
          coalesce(sum(amount_cents), 0)::bigint as amount,
          coalesce(sum(miles), 0)::bigint as miles
        from expense where account_id = ${accountId}`),
      one(sql<{ count: number }>`
        select count(*)::bigint as count from price_drop_rule where account_id = ${accountId}`),
    ]);
  const itemsByStatus: Partial<Record<ItemStatus, number>> = {};
  for (const row of statuses.rows) itemsByStatus[row.status] = row.count;
  return {
    counts: {
      items: items.count,
      photos: photos.count,
      listings: listings.count,
      sales: sales.count,
      saleItems: saleItems.count,
      feeLines: fees.count,
      hauls: hauls.count,
      storageLocations: bins.count,
      expenses: expenses.count,
      priceDropRules: rules.count,
    },
    totals: {
      itemListPriceCents: items.list,
      itemFloorPriceCents: items.floor,
      itemCostCents: items.cost,
      listingPriceCents: listings.price,
      salePriceCents: saleItems.price,
      shippingChargedCents: sales.charged,
      shippingCostCents: sales.cost,
      feeCents: fees.amount,
      haulTotalCents: hauls.total,
      expenseCents: expenses.amount,
      expenseMiles: expenses.miles,
    },
    standing: {
      salesCount: sales.standing,
      itemsSold: saleItems.standing,
      revenueCents: saleItems.standing_price + sales.standing_charged,
    },
    itemsByStatus,
    listingsWithMarketplaceId: listings.on_marketplace,
    itemsWithCost: items.with_cost,
    itemsInHauls: items.in_hauls,
  };
}

/** The numbers that differ between the copy and the account, by name; empty when none does. */
export function numbersThatDiffer(copy: ImportNumbers, account: ImportNumbers): string[] {
  const differ: string[] = [];
  const compare = (group: string, a: object, b: object): void => {
    const [left, right] = [a as Record<string, number>, b as Record<string, number>];
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if ((left[key] ?? 0) !== (right[key] ?? 0)) differ.push(`${group} ${key}`);
    }
  };
  compare('count of', copy.counts, account.counts);
  compare('total', copy.totals, account.totals);
  compare('sales that stand', copy.standing, account.standing);
  compare('items with status', copy.itemsByStatus, account.itemsByStatus);
  const { listingsWithMarketplaceId, itemsWithCost, itemsInHauls } = copy;
  compare(
    'count of',
    { listingsWithMarketplaceId, itemsWithCost, itemsInHauls },
    {
      listingsWithMarketplaceId: account.listingsWithMarketplaceId,
      itemsWithCost: account.itemsWithCost,
      itemsInHauls: account.itemsInHauls,
    },
  );
  return differ;
}

/** The tables an account that was never used has no row in. */
const EMPTY_TABLES = [
  'inventory_item',
  'photo',
  'marketplace_listing',
  'sale',
  'haul',
  'expense',
  'storage_location',
  'price_drop_rule',
  'client',
] as const;

async function tablesWithRows(db: DbExecutor, accountId: string): Promise<string[]> {
  const held: string[] = [];
  for (const table of EMPTY_TABLES) {
    const row = await db
      .selectFrom(table)
      .select(sql<number>`1`.as('one'))
      .where('account_id', '=', accountId)
      .limit(1)
      .executeTakeFirst();
    if (row !== undefined) held.push(table);
  }
  return held;
}

/** Whether this copy was already loaded into the account: its record says so. */
export async function alreadyLoaded(
  db: DbExecutor,
  accountId: string,
  manifestSha256: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('audit_log')
    .select('id')
    .where('account_id', '=', accountId)
    .where('action', '=', IMPORT_ACTIONS.loaded)
    .where(sql<string>`changes->>'manifestSha256'`, '=', manifestSha256)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** Each photo's file as an upload of the account, the way the app's own uploads arrive. */
async function uploadPhotos(
  deps: LoadDependencies,
  input: LoadInput,
  photos: readonly CopiedPhoto[],
): Promise<void> {
  let next = 0;
  let failed = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const photo = photos[next];
      next += 1;
      if (photo?.file === undefined) return;
      const bytes = await input.source.read(photo.file);
      if (bytes === undefined || sha256Hex(bytes) !== input.copy.sha256ByPath.get(photo.file)) {
        failed += 1;
        continue;
      }
      await deps.storage.put(storageKeys.upload(input.accountId, photo.id), bytes, {
        contentType: 'image/jpeg',
      });
    }
  };
  await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, worker));
  if (failed > 0) {
    throw new ImportRefused('copy_not_whole', [
      `${String(failed)} photo files changed or went missing after they were checked`,
    ]);
  }
}

async function writeSettings(trx: DbTransaction, input: LoadInput): Promise<void> {
  const { copy, accountId } = input;
  const { settings } = copy;
  if (copy.descriptionStyle !== undefined) {
    const depop = copy.descriptionStyle;
    await trx
      .insertInto('description_style')
      .values({ account_id: accountId, depop })
      .onConflict((conflict) => conflict.column('account_id').doUpdateSet({ depop }))
      .execute();
  }
  if (settings.todaySummary !== undefined) {
    const row = {
      enabled: settings.todaySummary.enabled,
      local_time: `${settings.todaySummary.time}:00`,
      time_zone: settings.todaySummary.timeZone ?? null,
    };
    await trx
      .insertInto('today_summary_setting')
      .values({ account_id: accountId, ...row })
      .onConflict((conflict) => conflict.column('account_id').doUpdateSet(row))
      .execute();
  }
  if (settings.listingRefresh !== undefined) {
    const row = listingRefreshRow(settings.listingRefresh);
    await trx
      .insertInto('listing_refresh_setting')
      .values({ account_id: accountId, ...row })
      .onConflict((conflict) => conflict.column('account_id').doUpdateSet(row))
      .execute();
  }
  if (settings.packCheck !== undefined) {
    const row = { enabled: settings.packCheck.enabled };
    await trx
      .insertInto('pack_check_setting')
      .values({ account_id: accountId, ...row })
      .onConflict((conflict) => conflict.column('account_id').doUpdateSet(row))
      .execute();
  }
  if (settings.sourcingCost !== undefined) {
    const row = {
      mode: settings.sourcingCost.mode,
      bins_price_per_pound_cents: settings.sourcingCost.binsPricePerPoundCents,
      store_item_cents: settings.sourcingCost.storeItemCents ?? null,
    };
    await trx
      .insertInto('sourcing_cost')
      .values({ account_id: accountId, ...row })
      .onConflict((conflict) => conflict.column('account_id').doUpdateSet(row))
      .execute();
  }
  for (const rate of settings.mileageRates) {
    await trx
      .insertInto('mileage_rate')
      .values({
        account_id: accountId,
        year: rate.year,
        tenth_cents_per_mile: rate.tenthCentsPerMile,
      })
      .onConflict((conflict) =>
        conflict
          .columns(['account_id', 'year'])
          .doUpdateSet({ tenth_cents_per_mile: rate.tenthCentsPerMile }),
      )
      .execute();
  }
}

/** The account's own facts the copy carries: its code prefix and counter, and the profile. */
async function writeAccount(trx: DbTransaction, input: LoadInput): Promise<void> {
  const { copy, plan, accountId } = input;
  if (plan.skuPrefix !== undefined) {
    await trx
      .updateTable('account')
      .set({ sku_prefix: plan.skuPrefix })
      .where('id', '=', accountId)
      .execute();
    await trx
      .updateTable('sku_sequence')
      .set({ next_number: plan.nextSkuNumber })
      .where('account_id', '=', accountId)
      .execute();
  }
  // A name already typed in the new app is the newer one; only an empty one is filled.
  if (copy.profile.businessName !== undefined) {
    await trx
      .updateTable('account')
      .set({ business_name: copy.profile.businessName })
      .where('id', '=', accountId)
      .where('business_name', 'is', null)
      .execute();
  }
  if (copy.profile.displayName !== undefined) {
    await trx
      .updateTable('app_user')
      .set({ display_name: copy.profile.displayName })
      .where('display_name', 'is', null)
      .where(
        'id',
        'in',
        trx
          .selectFrom('membership')
          .select('user_id')
          .where('account_id', '=', accountId)
          .where('role', '=', 'owner'),
      )
      .execute();
  }
}

async function writePhotos(
  trx: DbTransaction,
  deps: LoadDependencies,
  input: LoadInput,
  items: readonly CopiedItem[],
): Promise<void> {
  const { copy, accountId } = input;
  const rows = items.flatMap((item) =>
    item.photos.flatMap((photo) => {
      if (photo.file === undefined) return [];
      const size = copy.imageSizeByPath.get(photo.file);
      const sha256 = copy.sha256ByPath.get(photo.file);
      if (size === undefined || sha256 === undefined) return [];
      return [
        {
          id: photo.id,
          account_id: accountId,
          item_id: item.id,
          position: photo.position,
          role: photo.role,
          // The upload the processing job reads, checks against `sha256`, and deletes.
          storage_key: storageKeys.upload(accountId, photo.id),
          width: size.width,
          height: size.height,
          sha256,
          ocr_lines: jsonb(photo.ocrLines as JsonArray),
          barcodes: jsonb(photo.barcodes as JsonArray),
          created_at: photo.createdAt,
        },
      ];
    }),
  );
  for (const chunk of chunks(rows)) await trx.insertInto('photo').values(chunk).execute();
  for (const row of rows) {
    await deps.photoJobs.enqueue(trx, { accountId, photoId: row.id });
  }
}

/**
 * Loads the copy into the account. Resolves `already_loaded` when this very copy was loaded
 * before (nothing is changed), and throws `ImportRefused` when it cannot be loaded as things
 * are; any other error is an outage, and trying again is right.
 */
export async function loadCopy(
  deps: LoadDependencies,
  input: LoadInput,
): Promise<'loaded' | 'already_loaded'> {
  const { copy, plan, accountId } = input;
  if (plan.problems.length > 0) throw new ImportRefused('copy_has_problems', plan.problems);
  const account = await deps.db
    .selectFrom('account')
    .select('id')
    .where('id', '=', accountId)
    .executeTakeFirst();
  if (account === undefined) throw new ImportRefused('no_such_account', ['no account has this id']);
  if (await alreadyLoaded(deps.db, accountId, copy.manifestSha256)) return 'already_loaded';
  const held = await tablesWithRows(deps.db, accountId);
  if (held.length > 0) {
    throw new ImportRefused('account_not_empty', [
      `the account already has rows in ${held.join(', ')}`,
    ]);
  }
  // Ids are kept, and an id belongs to one account: a copy loaded elsewhere cannot be loaded twice.
  const taken = await deps.db
    .selectFrom('inventory_item')
    .select(sql<number>`count(*)::bigint`.as('count'))
    .where('id', 'in', copy.items.length === 0 ? [accountId] : copy.items.map((item) => item.id))
    .executeTakeFirstOrThrow();
  if (taken.count > 0) {
    throw new ImportRefused('copy_loaded_elsewhere', [
      `${String(taken.count)} of the copy's items are already in another account of this database`,
    ]);
  }

  const photos = copy.items.flatMap((item) => item.photos);
  await uploadPhotos(deps, input, photos);

  try {
    await deps.db.transaction().execute(async (trx) => {
      // Held to the end, so nothing is added to the account while it is being filled.
      await trx
        .selectFrom('account')
        .select('id')
        .where('id', '=', accountId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const heldNow = await tablesWithRows(trx, accountId);
      if (heldNow.length > 0) {
        throw new ImportRefused('account_not_empty', [
          `the account already has rows in ${heldNow.join(', ')}`,
        ]);
      }
      await writeAccount(trx, input);
      await writeSettings(trx, input);

      for (const chunk of chunks(copy.storageLocations)) {
        await trx
          .insertInto('storage_location')
          .values(
            chunk.map((bin) => lastChanged(storageLocationRow(bin, accountId), bin.updatedAt)),
          )
          .execute();
      }
      for (const chunk of chunks(copy.hauls)) {
        await trx
          .insertInto('haul')
          .values(chunk.map((haul) => lastChanged(haulRow(haul, accountId), haul.updatedAt)))
          .execute();
      }
      const joined = haulJoinTimes(copy.hauls, copy.items);
      for (const chunk of chunks(copy.items)) {
        await trx
          .insertInto('inventory_item')
          .values(
            chunk.map((item) =>
              lastChanged(
                itemRow(item, { accountId, haulJoinedAt: joined.get(item.id) }),
                item.updatedAt,
              ),
            ),
          )
          .execute();
      }
      await writePhotos(trx, deps, input, copy.items);
      for (const chunk of chunks(copy.listings)) {
        await trx
          .insertInto('marketplace_listing')
          .values(
            chunk.map((listing) => lastChanged(listingRow(listing, accountId), listing.updatedAt)),
          )
          .execute();
      }
      for (const chunk of chunks(copy.sales)) {
        await trx
          .insertInto('sale')
          .values(chunk.map((sale) => lastChanged(saleRow(sale, accountId), sale.updatedAt)))
          .execute();
        const sold = chunk.flatMap((sale) => saleItemRows(sale, accountId));
        if (sold.length > 0) await trx.insertInto('sale_item').values(sold).execute();
        const fees = chunk.flatMap((sale) => feeLineRows(sale, accountId));
        if (fees.length > 0) await trx.insertInto('fee_line').values(fees).execute();
      }
      for (const chunk of chunks(copy.expenses)) {
        await trx
          .insertInto('expense')
          .values(chunk.map((expense) => expenseRow(expense, accountId)))
          .execute();
      }
      for (const chunk of chunks(copy.priceDropRules)) {
        await trx
          .insertInto('price_drop_rule')
          .values(chunk.map((rule) => priceDropRuleRow(rule, accountId)))
          .execute();
      }

      // The account now against the copy, to the cent, before any of it is kept.
      const differ = numbersThatDiffer(plan.numbers, await accountNumbers(trx, accountId));
      if (differ.length > 0) {
        throw new ImportRefused('does_not_add_up', [
          `the loaded rows differ from the copy in: ${differ.join(', ')}`,
        ]);
      }
      await trx
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          actor_kind: 'system',
          action: IMPORT_ACTIONS.loaded,
          changes: jsonb({
            run: input.runId,
            manifestSha256: copy.manifestSha256,
            counts: { ...plan.numbers.counts },
          }),
        })
        .execute();
    });
  } catch (error) {
    throw refusedByDatabase(error) ?? error;
  }
  return 'loaded';
}
