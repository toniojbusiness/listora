/**
 * The account import on real Postgres and local storage (docs/features/account-import.md): a
 * staged copy is checked, loaded whole into an empty account, and checked against the copy
 * before it is kept; its photos go through the app's own processing job; a second run changes
 * nothing; and linking a marketplace afterwards finds every loaded listing and sale as one
 * Listora already has. The copy is invented at test time.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AutoDelistDependencies } from '@listora/auto-delist';
import { automationProfile, linkAutomationSession } from '@listora/automation';
import { LocalTokenVault, SessionVault } from '@listora/connections';
import { createInventoryItem, jsonb, type Db, type JsonObject } from '@listora/db';
import { createMigratedDatabase, type MigratedDatabase } from '@listora/db/testing';
import { applyListingImport, HttpImportPhotoFetcher } from '@listora/imports';
import {
  DERIVATIVE_KINDS,
  parsePhotoDerivatives,
  processPhoto,
  storageKeys,
  type PhotoJobPayload,
  type PhotoJobQueue,
} from '@listora/photos';
import { recordSale } from '@listora/sales';
import { createLogger } from '@listora/shared';
import { LocalDiskStorage } from '@listora/storage';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  accountImportJobKey,
  importStatus,
  queueAccountImport,
  runAccountImport,
  type AccountImportPayload,
  type ImportOutcome,
} from './job.ts';
import { accountNumbers, IMPORT_ACTIONS } from './load.ts';
import { stagingPrefix } from './source.ts';
import {
  createEmptyAccount,
  inventCopy,
  inventRunId,
  stageCopy,
  type InventedCopy,
} from './testing.ts';

const logger = createLogger({ service: 'account-import-test', level: 'silent' });

describe('the account import (real Postgres and local storage)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let rootDir: string;
  let storage: LocalDiskStorage;
  let photoJobs: PhotoJobPayload[];
  let jobs: PhotoJobQueue;

  beforeAll(async () => {
    database = await createMigratedDatabase('account_import', { jobQueue: true, max: 8 });
    db = database.db;
    rootDir = await mkdtemp(join(tmpdir(), 'listora-account-import-'));
    storage = new LocalDiskStorage({
      rootDir,
      baseUrl: 'http://127.0.0.1:3000',
      signingSecret: 'account-import-test-secret-0123456789ab',
    });
  });

  afterAll(async () => {
    await database.close();
    if (rootDir) await rm(rootDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    photoJobs = [];
    jobs = {
      enqueue: (_executor, job) => {
        photoJobs.push(job);
        return Promise.resolve();
      },
    };
  });

  /** An invented copy staged for a run, and an empty account to load it into. */
  async function staged(): Promise<{ invented: InventedCopy; runId: string; accountId: string }> {
    const invented = await inventCopy();
    const runId = inventRunId();
    await stageCopy(storage, runId, invented.files);
    const { accountId } = await createEmptyAccount(db);
    return { invented, runId, accountId };
  }

  function run(payload: AccountImportPayload): Promise<ImportOutcome> {
    return runAccountImport({ db, storage, logger, photoJobs: jobs }, payload);
  }

  async function count(
    table: 'inventory_item' | 'photo' | 'marketplace_listing' | 'sale',
    accountId: string,
  ): Promise<number> {
    const row = await db
      .selectFrom(table)
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('account_id', '=', accountId)
      .executeTakeFirstOrThrow();
    return Number(row.count);
  }

  async function outcomes(accountId: string) {
    return db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('account_id', '=', accountId)
      .where('action', 'in', Object.values(IMPORT_ACTIONS))
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  }

  it('a check reports the counts next to the manifest and loads nothing', async () => {
    const { runId, accountId, invented } = await staged();
    const outcome = await run({ runId, accountId, mode: 'check' });
    expect(outcome.result).toBe('checked');
    expect(await count('inventory_item', accountId)).toBe(0);
    expect(photoJobs).toEqual([]);
    // The staged copy is still there for the load.
    expect(await storage.list(stagingPrefix(runId))).not.toHaveLength(0);
    const [recorded] = await outcomes(accountId);
    expect(recorded).toMatchObject({
      action: IMPORT_ACTIONS.checked,
      changes: {
        run: runId,
        mode: 'check',
        manifestSha256: invented.manifestSha256,
        counts: { items: 8, photos: 6, listings: 6, sales: 4 },
        problems: [],
        switchedOff: { listingRefresh: true, priceDropRules: 1 },
      },
    });
    expect((recorded?.changes['countChecks'] as unknown[]).length).toBe(9);
    // A count of sales, never what they came to.
    expect(recorded?.changes['standing']).toEqual({ salesCount: 3, itemsSold: 4 });
    expect(JSON.stringify(recorded?.changes)).not.toMatch(/Cents|Invented|Northwind/);
  });

  describe('a load', () => {
    let invented: InventedCopy;
    let runId: string;
    let accountId: string;
    let outcome: ImportOutcome;
    let loadJobs: PhotoJobPayload[];

    beforeAll(async () => {
      photoJobs = [];
      jobs = {
        enqueue: (_executor, job) => {
          photoJobs.push(job);
          return Promise.resolve();
        },
      };
      ({ invented, runId, accountId } = await staged());
      outcome = await run({
        runId,
        accountId,
        mode: 'load',
        manifestSha256: invented.manifestSha256,
      });
      loadJobs = [...photoJobs];
    });

    it('loads every kind, and the account adds up to the copy to the cent', async () => {
      expect(outcome.result).toBe('loaded');
      if (outcome.result !== 'loaded') return;
      expect(await accountNumbers(db, accountId)).toEqual(outcome.plan.numbers);
      expect(outcome.plan.numbers.counts).toMatchObject({ items: 8, photos: 6, sales: 4 });
    });

    it('keeps each item whole: its id, code, details, times, bin, and haul', async () => {
      const item = await db
        .selectFrom('inventory_item')
        .selectAll()
        .where('id', '=', invented.fullItemId)
        .executeTakeFirstOrThrow();
      expect(item).toMatchObject({
        account_id: accountId,
        sku: 'IV-000001',
        status: 'listed',
        title: 'Invented wool coat',
        brand: 'Northwind',
        upc: '012345678905',
        colors: ['navy', 'cream'],
        measurements: { chest: { value: 21.5, unit: 'in' }, length: { value: 30, unit: 'in' } },
        // The accepted analysis is not loaded, so that detail has no source either.
        field_provenance: { title: 'ai', brand: 'ocr', listPrice: 'user' },
        list_price_cents: 48_00,
        floor_price_cents: 30_00,
        cost_cents: 6_00,
        purchase_date: '2026-09-20',
        storage_location_id: invented.binId,
        accepted_analysis_id: null,
        version: 1,
      });
      // The times the old server had, the last change included.
      expect(item.created_at.toISOString()).toBe('2026-10-01T01:00:00.000Z');
      expect(item.updated_at.toISOString()).toBe('2026-10-04T01:00:00.000Z');

      const hauled = await db
        .selectFrom('inventory_item')
        .select(['id', 'cost_cents', 'haul_id'])
        .where('haul_id', '=', invented.haulId)
        .orderBy('haul_joined_at')
        .execute();
      expect(hauled.map((row) => row.id)).toEqual(invented.haulItemIds);
      expect(hauled.map((row) => row.cost_cents)).toEqual([2_51, 2_50, 2_50]);
    });

    it('puts every item in To sort: unsorted, no client, no code, and invents no client', async () => {
      const owners = await db
        .selectFrom('inventory_item')
        .select(['ownership', 'client_id', 'client_code', 'pickup_id', 'returned_on'])
        .where('account_id', '=', accountId)
        .execute();
      expect(owners).toHaveLength(8);
      for (const owner of owners) {
        expect(owner).toEqual({
          ownership: 'unsorted',
          client_id: null,
          client_code: null,
          pickup_id: null,
          returned_on: null,
        });
      }
      const status = await importStatus(db, accountId, runId);
      expect(status).toMatchObject({ itemsToSort: 8, clients: 0, pickups: 0 });
      const terms = await db
        .selectFrom('consignment_terms')
        .select('id')
        .where('account_id', '=', accountId)
        .execute();
      expect(terms).toEqual([]);
    });

    it('takes the code prefix, the code counter, and the profile from the copy', async () => {
      const account = await db
        .selectFrom('account')
        .select(['sku_prefix', 'business_name'])
        .where('id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(account).toEqual({ sku_prefix: 'IV', business_name: 'Invented Closet' });
      const sequence = await db
        .selectFrom('sku_sequence')
        .select('next_number')
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(sequence.next_number).toBe(invented.highestSkuNumber + 1);
      const user = await db
        .selectFrom('app_user')
        .innerJoin('membership', 'membership.user_id', 'app_user.id')
        .select('app_user.display_name')
        .where('membership.account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(user.display_name).toBe('Invented Seller');
    });

    it('loads listings on no connection and unmarked, with their marketplace ids', async () => {
      const listings = await db
        .selectFrom('marketplace_listing')
        .selectAll()
        .where('account_id', '=', accountId)
        .execute();
      expect(listings).toHaveLength(6);
      expect(listings.every((row) => row.connection_id === null)).toBe(true);
      expect(listings.every((row) => row.shop_unlinked_at === null)).toBe(true);
      expect(listings.find((row) => row.id === invented.liveListing.id)).toMatchObject({
        marketplace: 'depop',
        status: 'active',
        external_listing_id: invented.liveListing.externalListingId,
        title: 'Invented wool coat, size M',
        price_cents: 48_00,
      });
    });

    it('loads each sale with its items and fee lines, estimated fees still estimated', async () => {
      const sale = await db
        .selectFrom('sale')
        .selectAll()
        .where('id', '=', invented.shippedOrder.saleId)
        .executeTakeFirstOrThrow();
      expect(sale).toMatchObject({
        external_order_id: invented.shippedOrder.externalOrderId,
        status: 'shipped',
        detection_source: 'poll',
        shipping_charged_cents: 5_25,
        shipping_cost_cents: 4_10,
      });
      const fees = await db
        .selectFrom('fee_line')
        .select(['source', 'amount_cents', 'fee_table_version', 'sale_item_id'])
        .where('account_id', '=', accountId)
        .orderBy('amount_cents')
        .execute();
      expect(fees).toEqual([
        { source: 'actual', amount_cents: 3_45, fee_table_version: null, sale_item_id: null },
        {
          source: 'estimated',
          amount_cents: 4_40,
          fee_table_version: 'invented-2026-10',
          sale_item_id: null,
        },
      ]);
      const bundle = await db
        .selectFrom('sale_item')
        .innerJoin('sale', 'sale.id', 'sale_item.sale_id')
        .select(['sale_item.sale_price_cents'])
        .where('sale.account_id', '=', accountId)
        .where('sale.detection_source', '=', 'history')
        .orderBy('sale_item.sale_price_cents')
        .execute();
      expect(bundle.map((row) => row.sale_price_cents)).toEqual([9_50, 18_00]);
    });

    it('loads the settings, with everything that changes live listings switched off', async () => {
      const refresh = await db
        .selectFrom('listing_refresh_setting')
        .selectAll()
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(refresh).toMatchObject({
        cadence: 'off',
        custom_hours: null,
        relist_to_refresh: false,
        quiet_start: 1320,
        quiet_end: 420,
        time_zone: 'America/New_York',
      });
      const rules = await db
        .selectFrom('price_drop_rule')
        .select(['scope', 'enabled', 'brand_key'])
        .where('account_id', '=', accountId)
        .orderBy('scope')
        .execute();
      expect(rules).toEqual([
        { scope: 'brand', enabled: false, brand_key: 'northwind' },
        { scope: 'item', enabled: false, brand_key: null },
      ]);
      const cadences = await db
        .selectFrom('inventory_item')
        .select('refresh_cadence')
        .where('account_id', '=', accountId)
        .where('refresh_cadence', 'is not', null)
        .execute();
      expect(cadences).toEqual([{ refresh_cadence: 'off' }]);

      const today = await db
        .selectFrom('today_summary_setting')
        .select(['enabled', 'local_time', 'time_zone'])
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(today).toEqual({
        enabled: true,
        local_time: '07:30:00',
        time_zone: 'America/New_York',
      });
      const style = await db
        .selectFrom('description_style')
        .select('depop')
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(style.depop).toBe('Write three short invented sentences, then the size.');
      const pack = await db
        .selectFrom('pack_check_setting')
        .select('enabled')
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(pack.enabled).toBe(true);
      const sourcing = await db
        .selectFrom('sourcing_cost')
        .select(['mode', 'bins_price_per_pound_cents', 'store_item_cents'])
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      expect(sourcing).toEqual({
        mode: 'store',
        bins_price_per_pound_cents: 1_99,
        store_item_cents: 4_00,
      });
      const rates = await db
        .selectFrom('mileage_rate')
        .select(['year', 'tenth_cents_per_mile'])
        .where('account_id', '=', accountId)
        .execute();
      expect(rates).toEqual([{ year: 2026, tenth_cents_per_mile: 655 }]);
    });

    it('loads no history and no working state of the old server', async () => {
      for (const table of [
        'marketplace_operation',
        'user_task',
        'delist_run',
        'ai_analysis',
        'marketplace_connection',
        'marketplace_offer',
      ] as const) {
        const rows = await db
          .selectFrom(table)
          .select('id')
          .where('account_id', '=', accountId)
          .execute();
        expect(rows, table).toEqual([]);
      }
      const history = await db
        .selectFrom('audit_log')
        .select('action')
        .where('account_id', '=', accountId)
        .execute();
      expect(history).toEqual([{ action: IMPORT_ACTIONS.loaded }]);
    });

    it('records the load on the account and deletes the staged copy', async () => {
      expect(await outcomes(accountId)).toMatchObject([
        {
          action: IMPORT_ACTIONS.loaded,
          changes: {
            run: runId,
            manifestSha256: invented.manifestSha256,
            counts: { items: 8, photos: 6, listings: 6, sales: 4, saleItems: 5, feeLines: 2 },
          },
        },
      ]);
      expect(await storage.list(stagingPrefix(runId))).toEqual([]);
    });

    it("sends each photo through the app's own processing job, in order and whole", async () => {
      expect(loadJobs).toHaveLength(6);
      const before = await importStatus(db, accountId, runId);
      expect(before.photosByStatus).toEqual({ processing: 6 });
      for (const job of loadJobs) {
        expect(await processPhoto({ db, storage, logger }, job)).toBe('ready');
      }
      const after = await importStatus(db, accountId, runId);
      expect(after.photosByStatus).toEqual({ ready: 6 });

      const rows = await db
        .selectFrom('photo')
        .selectAll()
        .where('account_id', '=', accountId)
        .execute();
      for (const photo of invented.photos) {
        const row = rows.find((candidate) => candidate.id === photo.id);
        // The pixel size the copy recorded, 1,600 px on its long edge at most.
        expect(row).toMatchObject({
          item_id: photo.itemId,
          position: photo.position,
          status: 'ready',
          width: photo.file.width,
          height: photo.file.height,
        });
        const derivatives = parsePhotoDerivatives(row?.derivatives ?? {});
        expect(derivatives).toBeDefined();
        for (const kind of DERIVATIVE_KINDS) {
          expect(await storage.head(derivatives?.[kind].key ?? '')).toBeDefined();
        }
        // The upload has done its work.
        expect(await storage.head(storageKeys.upload(accountId, photo.id))).toBeUndefined();
      }
      const tag = rows.find((row) => row.role === 'tag');
      expect(tag?.ocr_lines).toEqual([{ text: 'INVENTED LABEL', confidence: 0.9 }]);
      const cover = rows.find((row) => row.item_id === invented.fullItemId && row.position === 0);
      expect(cover).toMatchObject({ role: 'front', width: 1600, height: 1200 });
    });

    it('changes nothing when the same copy is run again', async () => {
      const snapshot = async () => ({
        numbers: await accountNumbers(db, accountId),
        changed: await db
          .selectFrom('inventory_item')
          .select((eb) => eb.fn.max('updated_at').as('at'))
          .where('account_id', '=', accountId)
          .executeTakeFirstOrThrow(),
        records: (await outcomes(accountId)).length,
      });
      const before = await snapshot();
      await stageCopy(storage, runId, invented.files);
      const again = await run({ runId, accountId, mode: 'load' });
      expect(again.result).toBe('already_loaded');
      expect(await snapshot()).toEqual(before);
      expect(photoJobs).toEqual([]);
      // The copy staged again is deleted again.
      expect(await storage.list(stagingPrefix(runId))).toEqual([]);
    });

    it('is refused for another account: an id belongs to one account', async () => {
      const other = await createEmptyAccount(db);
      await stageCopy(storage, runId, invented.files);
      const refused = await run({ runId, accountId: other.accountId, mode: 'load' });
      expect(refused).toMatchObject({ result: 'refused', refusal: 'copy_loaded_elsewhere' });
      expect(await count('inventory_item', other.accountId)).toBe(0);
      await rm(join(rootDir, stagingPrefix(runId)), { recursive: true, force: true });
    });

    it('lets linking take the listings, and the read of the shop find each as already there', async () => {
      const vault = new SessionVault({ vault: new LocalTokenVault(randomBytes(32)), logger });
      const profile = automationProfile('depop');
      const { connectionId } = await linkAutomationSession(
        db,
        { vault, profile },
        {
          accountId,
          marketplace: 'depop',
          runsOn: 'cloud',
          cookies: [
            {
              name: 'session',
              value: 'signed-in',
              domain: profile.cookieDomains[0] ?? '.example.com',
              path: '/',
              expires: -1,
              httpOnly: true,
              secure: true,
              sameSite: 'Lax',
            },
          ],
        },
      );
      // The link takes every Depop listing of the account, and no other marketplace's.
      const held = await db
        .selectFrom('marketplace_listing')
        .select(['marketplace', 'connection_id'])
        .where('account_id', '=', accountId)
        .execute();
      for (const row of held) {
        expect(row.connection_id).toBe(row.marketplace === 'depop' ? connectionId : null);
      }

      // The shop's read shows the live listing, by the marketplace's own id for it.
      const read = {
        found: true,
        externalListingId: invented.liveListing.externalListingId,
        externalUrl: `https://depop.example/products/${invented.liveListing.externalListingId}`,
        status: 'active',
        title: 'Invented wool coat, size M',
        description: 'An invented coat for a test.',
        priceCents: 48_00,
        currency: 'USD',
        revision: 1_761_000_000_000,
        refreshedAt: null,
        details: {
          photoUrls: [],
          brand: 'Northwind',
          size: 'M',
          condition: 'pre_owned_good',
          categoryRef: null,
          categoryPath: [],
          colors: [],
          originalPriceCents: null,
          sku: null,
        },
      };
      const { id: importId } = await db
        .insertInto('listing_import')
        .values({
          account_id: accountId,
          connection_id: connectionId,
          marketplace: 'depop',
          host: 'runner',
          status: 'importing',
          read_at: new Date(),
          pages_read: 1,
          listings_read: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('listing_import_entry')
        .values({
          account_id: accountId,
          import_id: importId,
          marketplace: 'depop',
          external_listing_id: read.externalListingId,
          listing: jsonb(read as JsonObject),
        })
        .execute();
      await applyListingImport(
        {
          db,
          storage,
          photos: new HttpImportPhotoFetcher({ allowLocalHttp: true }),
          photoJobs: jobs,
          logger,
        },
        { accountId, importId },
      );
      const settled = await db
        .selectFrom('listing_import')
        .select(['status', 'imported', 'already_listed'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow();
      expect(settled).toEqual({ status: 'finished', imported: 0, already_listed: 1 });
      const entry = await db
        .selectFrom('listing_import_entry')
        .select(['outcome', 'item_id', 'listing_id'])
        .where('import_id', '=', importId)
        .executeTakeFirstOrThrow();
      expect(entry).toEqual({
        outcome: 'already_listed',
        item_id: invented.fullItemId,
        listing_id: invented.liveListing.id,
      });
      // No new item, and the loaded listing is still the one row for it, still live.
      expect(await count('inventory_item', accountId)).toBe(8);
      expect(await count('marketplace_listing', accountId)).toBe(6);
      const live = await db
        .selectFrom('marketplace_listing')
        .select(['status', 'connection_id'])
        .where('id', '=', invented.liveListing.id)
        .executeTakeFirstOrThrow();
      expect(live).toEqual({ status: 'active', connection_id: connectionId });
    });

    it('lets a sale check that sees a loaded order again record no second sale', async () => {
      const stop: AutoDelistDependencies['adapters'] = () => {
        throw new Error('a sale Listora already has starts no delist');
      };
      const seen = await recordSale(
        db,
        {
          accountId,
          marketplace: 'depop',
          externalOrderId: invented.shippedOrder.externalOrderId,
          soldAt: new Date('2026-10-05T12:00:00Z'),
          currency: 'USD',
          shippingChargedCents: 5_25,
          detectionSource: 'poll',
          inboundEventId: null,
          shipBy: null,
          lines: [],
        },
        { adapters: stop },
      );
      expect(seen).toEqual({ type: 'duplicate', saleId: invented.shippedOrder.saleId });
      expect(await count('sale', accountId)).toBe(4);
    });
  });

  describe('is refused, and loads nothing,', () => {
    it('for an account that is not empty', async () => {
      const { runId, accountId } = await staged();
      await createInventoryItem(db, accountId);
      const outcome = await run({ runId, accountId, mode: 'load' });
      expect(outcome).toEqual({
        result: 'refused',
        refusal: 'account_not_empty',
        details: ['the account already has rows in inventory_item'],
      });
      expect(await count('inventory_item', accountId)).toBe(1);
      expect(await count('sale', accountId)).toBe(0);
      expect(photoJobs).toEqual([]);
      // Recorded on the account, and the staged copy is kept for another try.
      expect(await outcomes(accountId)).toMatchObject([
        { action: IMPORT_ACTIONS.refused, changes: { run: runId, refusal: 'account_not_empty' } },
      ]);
      expect(await storage.list(stagingPrefix(runId))).not.toHaveLength(0);
    });

    it('for a copy with a wrong checksum', async () => {
      const { runId, accountId, invented } = await staged();
      const [photo] = [...invented.files.keys()].filter((path) => path.startsWith('photos/'));
      await storage.put(`${stagingPrefix(runId)}${photo ?? ''}`, Buffer.from('changed'), {
        contentType: 'image/jpeg',
      });
      const outcome = await run({ runId, accountId, mode: 'load' });
      expect(outcome).toMatchObject({ result: 'refused', refusal: 'copy_not_whole' });
      expect(await count('inventory_item', accountId)).toBe(0);
      expect(await storage.list(`uploads/${accountId}/`)).toEqual([]);
    });

    it('for a copy that is not the one the operator named', async () => {
      const { runId, accountId } = await staged();
      const outcome = await run({ runId, accountId, mode: 'load', manifestSha256: 'f'.repeat(64) });
      expect(outcome).toMatchObject({ result: 'refused', refusal: 'copy_not_whole' });
      expect(await count('inventory_item', accountId)).toBe(0);
    });

    it('for a run with nothing staged, and for an account that does not exist', async () => {
      const { accountId } = await createEmptyAccount(db);
      const nothing = await run({ runId: inventRunId(), accountId, mode: 'load' });
      expect(nothing).toMatchObject({ result: 'refused', refusal: 'copy_not_whole' });

      const { runId } = await staged();
      const nobody = await run({
        runId,
        accountId: '0190a000-0000-7000-8000-00000000dead',
        mode: 'load',
      });
      expect(nobody).toMatchObject({ result: 'refused', refusal: 'no_such_account' });
    });

    it('for a row the database will not take, naming the rule and no value', async () => {
      const invented = await inventCopy({
        alter: (files) => {
          for (const [path, bytes] of files) {
            if (!path.startsWith('api/items/detail/')) continue;
            const item = JSON.parse(Buffer.from(bytes).toString('utf8')) as {
              details: { floorPrice?: { amountCents: number } };
            };
            // A floor above the list price: the schema refuses it, and the plan cannot know.
            if (item.details.floorPrice) item.details.floorPrice.amountCents = 99_999_00;
            files.set(path, Buffer.from(JSON.stringify(item)));
          }
        },
      });
      const runId = inventRunId();
      await stageCopy(storage, runId, invented.files);
      const { accountId } = await createEmptyAccount(db);
      const outcome = await run({ runId, accountId, mode: 'load' });
      expect(outcome).toEqual({
        result: 'refused',
        refusal: 'does_not_fit',
        details: [
          'the database refused a row (23514, inventory_item, inventory_item_floor_within_list_price); nothing was loaded',
        ],
      });
      expect(await count('inventory_item', accountId)).toBe(0);
      expect(await count('sale', accountId)).toBe(0);
      expect(JSON.stringify(await outcomes(accountId))).not.toMatch(/99999|Invented/);
    });

    it('for a copy whose counts differ from its manifest', async () => {
      const invented = await inventCopy({
        alter: (files) => {
          const page = 'api/sales/list/page-0002.json';
          files.set(page, Buffer.from(JSON.stringify({ data: [] })));
        },
      });
      const runId = inventRunId();
      await stageCopy(storage, runId, invented.files);
      const { accountId } = await createEmptyAccount(db);
      const outcome = await run({ runId, accountId, mode: 'load' });
      expect(outcome).toMatchObject({ result: 'refused', refusal: 'copy_has_problems' });
      if (outcome.result !== 'refused') return;
      expect(outcome.details).toContain('sales: the manifest counts 4, the copy holds 3');
      expect(await count('inventory_item', accountId)).toBe(0);
    });
  });

  it('keeps all of the copy or none: an outage half way leaves the account empty', async () => {
    const { runId, accountId } = await staged();
    let queued = 0;
    const failing: PhotoJobQueue = {
      enqueue: () => {
        queued += 1;
        return queued === 3 ? Promise.reject(new Error('the queue is down')) : Promise.resolve();
      },
    };
    await expect(
      runAccountImport(
        { db, storage, logger, photoJobs: failing },
        { runId, accountId, mode: 'load' },
      ),
    ).rejects.toThrow('the queue is down');
    for (const table of ['inventory_item', 'photo', 'marketplace_listing', 'sale'] as const) {
      expect(await count(table, accountId)).toBe(0);
    }
    expect(await outcomes(accountId)).toEqual([]);
    // The staged copy is still whole, so the queue's next try loads it.
    const retried = await run({ runId, accountId, mode: 'load' });
    expect(retried.result).toBe('loaded');
    expect(await count('inventory_item', accountId)).toBe(8);
    // The next item the seller adds takes the code after the copy's highest.
    expect((await createInventoryItem(db, accountId)).sku).toBe('IV-000009');
  });

  it('is queued as one job per run, which the status shows until it has run', async () => {
    const { runId, accountId } = await staged();
    await queueAccountImport(db, { runId, accountId, mode: 'check' });
    await queueAccountImport(db, { runId, accountId, mode: 'load' });
    const waiting = await importStatus(db, accountId, runId);
    expect(waiting.job).toEqual({ attempts: 0, lastError: null, running: false });
    expect(waiting.outcomes).toEqual([]);
    expect(waiting.numbers.counts.items).toBe(0);
    await db
      .deleteFrom('graphile_worker._private_jobs' as never)
      .where('key' as never, '=', accountImportJobKey(runId) as never)
      .execute();
    expect((await importStatus(db, accountId, runId)).job).toBeUndefined();
    await expect(
      queueAccountImport(db, { runId: '../x', accountId, mode: 'load' }),
    ).rejects.toThrow(RangeError);
  });
});
