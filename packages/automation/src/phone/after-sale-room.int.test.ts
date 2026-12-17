/**
 * Room for the delist after a sale on the seller's device (docs/features/sync.md, "Room for the
 * delist after a sale"), on real Postgres, the fake Depop site, and the phone runtime in
 * headless Chromium: who may use the last runs of a full hour, and what the device is handed
 * first.
 */
import { randomBytes } from 'node:crypto';

import { sql } from 'kysely';
import type { Browser, BrowserContext } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LocalTokenVault, SessionVault } from '@listora/connections';
import { createInventoryItem, type Db } from '@listora/db';
import {
  createMigratedDatabase,
  insertAccount,
  insertMember,
  type MigratedDatabase,
} from '@listora/db/testing';
import { createMarketplaceAdapters, type AdapterLookup } from '@listora/marketplaces';
import { sampleListingContent } from '@listora/marketplaces/testing';
import {
  enqueueOperation,
  PHONE_AFTER_SALE_PRIORITY,
  runOperationStep,
  type OperationRow,
  type StepDependencies,
} from '@listora/operations';
import { recordSale } from '@listora/sales';

import { reservedRuns } from '../adapter/run-budget.ts';
import { NoBrowserSessions } from '../adapter/sessions.ts';
import { createAutomationAdapters } from '../adapters.ts';
import { FakeDepopSite } from '../depop/fake/fake-depop-site.ts';
import { queueImportPage } from '../imports/schedule.ts';
import { linkAutomationSession } from '../link.ts';
import { queueOfferCheck } from '../offers/schedule.ts';
import { loadChromium } from '../runner/playwright.ts';
import { enqueueSaleCheck, requestSaleCheck } from '../sale-checks/schedule.ts';
import { requestSessionCheck } from '../session-checks/schedule.ts';
import { loadAutomationSettings, type AutomationSettings } from '../settings.ts';
import { QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { phoneWorkAdapters } from './adapters.ts';
import { PHONE_RUNTIME_VERSION, runPhoneCall, type PhoneCallInput } from './runtime.ts';
import { PlaywrightPhoneHost } from './test-host.ts';
import { answerPhoneCall, claimPhoneRun, type PhoneWorkDependencies } from './work.ts';

const FAST_POLICY = { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 };
/** Depop's runs an hour here: its last two are kept from background work. */
const LIMIT = 20;
const BACKGROUND_CEILING = LIMIT - reservedRuns(LIMIT);

describe('room for the delist after a sale on the device (real Postgres, the phone runtime in headless Chromium)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let site: FakeDepopSite;
  let browser: Browser;
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let worker: StepDependencies;
  let accountId: string;
  let deviceId: string;
  let connectionId: string;
  let webData: BrowserContext;
  const vault = new SessionVault({
    vault: new LocalTokenVault(randomBytes(32)),
    logger: silentLogger,
  });

  beforeAll(async () => {
    database = await createMigratedDatabase('after_sale_room', { jobQueue: true, max: 8 });
    db = database.db;
    site = await FakeDepopSite.start();
    browser = await (await loadChromium()).launch({ headless: true });
    const loaded = loadAutomationSettings({
      FAKE_DEPOP_SITE_URL: site.url,
      AUTOMATION_DEPOP_RUNS_PER_HOUR: String(LIMIT),
    });
    settings = {
      ...loaded,
      profiles: {
        ...loaded.profiles,
        depop: { ...loaded.profiles.depop, pacing: QUICK_PACING, readOnlyPacing: QUICK_PACING },
      },
    };
    const marketplaces = { fakeMarketplaceUrl: undefined, ebay: undefined, depop: undefined };
    const adapters: AdapterLookup = createMarketplaceAdapters({
      ...marketplaces,
      automation: createAutomationAdapters({
        settings,
        sessions: NoBrowserSessions,
        photos: stubPhotos,
        logger: silentLogger,
      }),
    }).lookup;
    worker = {
      db,
      adapters,
      logger: silentLogger,
      policy: FAST_POLICY,
      callTimeoutMs: 30_000,
      blockedRecheckMs: 60_000,
    };
    phone = {
      db,
      adapters: phoneWorkAdapters(settings, marketplaces, silentLogger),
      profiles: settings.profiles,
      vault,
      policy: FAST_POLICY,
      saleChecks: settings.saleChecks,
      logger: silentLogger,
      stepTimeoutMs: 4_000,
      callTimeoutMs: 60_000,
      blockedRecheckMs: 60_000,
    };
  });

  afterAll(async () => {
    await browser.close();
    await site.close();
    await database.close();
  }, 60_000);

  beforeEach(async () => {
    accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `after-sale-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    ({ id: deviceId } = await db
      .insertInto('app_device')
      .values({
        account_id: accountId,
        installation_id: crypto.randomUUID(),
        user_id: userId,
        name: "Sam's iPad",
        platform: 'ios',
        runtime_version: PHONE_RUNTIME_VERSION,
      })
      .returning('id')
      .executeTakeFirstOrThrow());
    const seller = `seller_${accountId.replaceAll('-', '').slice(-12)}`;
    const cookie = site.issueSession(seller);
    site.seed({ seller, description: 'Wool scarf.', priceCents: 1500 });
    ({ connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles.depop },
      { accountId, marketplace: 'depop', cookies: [cookie], deviceId },
    ));
    webData = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: { cookies: [{ ...cookie }], origins: [] },
    });
  });

  const device = () => ({ accountId, deviceId, runtimeVersion: PHONE_RUNTIME_VERSION });

  /** The device's loop: claims what waits, runs each call, answers, until nothing waits. */
  async function runPhone(): Promise<void> {
    for (;;) {
      let run = await claimPhoneRun(phone, db, device());
      if (run === null) return;
      while (run.call !== null) {
        const host = new PlaywrightPhoneHost(await webData.newPage());
        const input = JSON.parse(JSON.stringify(run.call.input)) as PhoneCallInput;
        const output = await runPhoneCall(input, host, { pacing: { random: () => 0 } });
        await host.page.close();
        run = await answerPhoneCall(phone, {
          accountId,
          deviceId,
          runId: run.id,
          index: run.call.index,
          answer: output,
        });
      }
    }
  }

  const step = (op: { id: string }) =>
    runOperationStep(worker, { accountId, operationId: op.id }, AbortSignal.timeout(30_000));
  const operation = (id: string) =>
    db
      .selectFrom('marketplace_operation')
      .select(['status', 'error_code', 'success_evidence'])
      .where('account_id', '=', accountId)
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  async function newListing(): Promise<{ itemId: string; listingId: string }> {
    const item = await createInventoryItem(db, accountId, { title: 'Trucker jacket' });
    const listing = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: item.id,
        marketplace: 'depop',
        connection_id: connectionId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { itemId: item.id, listingId: listing.id };
  }

  /** A change the seller asks for herself. */
  async function sellerAsks(listingId: string, kind: 'create' | 'end'): Promise<OperationRow> {
    const base = {
      accountId,
      listingId,
      idempotencyKey: crypto.randomUUID(),
      origin: 'user' as const,
      delistRunId: null,
    };
    const { operation: queued } = await enqueueOperation(
      db,
      kind === 'create'
        ? { ...base, kind, content: sampleListingContent() }
        : {
            ...base,
            kind,
            desired: { status: 'ended' },
            cause: { type: 'seller_tap', userId: await insertMember(db, accountId) },
          },
    );
    return queued;
  }

  /** An item of hers that is for sale on Depop, published there by the device. */
  async function forSaleOnDepop(): Promise<{ itemId: string; listingId: string; slug: string }> {
    const listing = await newListing();
    const create = await sellerAsks(listing.listingId, 'create');
    await step(create);
    await runPhone();
    expect(await operation(create.id)).toMatchObject({ status: 'succeeded' });
    const row = await db
      .selectFrom('marketplace_listing')
      .select('external_listing_id')
      .where('id', '=', listing.listingId)
      .executeTakeFirstOrThrow();
    const slug = row.external_listing_id ?? '';
    expect(site.product(slug)?.status).toBe('ONSALE');
    return { ...listing, slug };
  }

  /** The item sells on Poshmark: the sale is recorded, which starts its delist on Depop. */
  async function sellsElsewhere(item: { itemId: string; listingId: string }) {
    const recorded = await recordSale(
      db,
      {
        accountId,
        marketplace: 'poshmark',
        externalOrderId: null,
        soldAt: new Date(),
        currency: 'USD',
        shippingChargedCents: 0,
        detectionSource: 'manual',
        inboundEventId: null,
        shipBy: null,
        lines: [{ itemId: item.itemId, listingId: null, quantity: 1, priceCents: 4000 }],
      },
      { adapters: worker.adapters },
    );
    expect(recorded.type).toBe('recorded');
    return db
      .selectFrom('marketplace_operation')
      .select(['id', 'kind', 'origin'])
      .where('account_id', '=', accountId)
      .where('listing_id', '=', item.listingId)
      .where('origin', '=', 'auto_delist')
      .executeTakeFirstOrThrow();
  }

  /** The connection's runs of the last hour that count against its limit, oldest first. */
  const counted = () =>
    db
      .selectFrom('automation_run')
      .select(['purpose', 'operation_id'])
      .where('account_id', '=', accountId)
      .where('connection_id', '=', connectionId)
      .where('continues_session', '=', false)
      .where('started_at', '>', sql<Date>`now() - interval '1 hour'`)
      .orderBy('started_at')
      .orderBy('id')
      .execute();

  /** Everything so far was earlier today. */
  async function aNewHour(): Promise<void> {
    await sql`
      update automation_run
      set started_at = started_at - interval '2 hours', finished_at = finished_at - interval '2 hours'
      where account_id = ${accountId}
    `.execute(db);
  }

  /** Reads of her listings fill the hour up to `runs`. */
  async function readsFillTheHourTo(runs: number): Promise<void> {
    const have = (await counted()).length;
    for (let run = have; run < runs; run += 1) {
      await db
        .insertInto('automation_run')
        .values({
          account_id: accountId,
          connection_id: connectionId,
          marketplace: 'depop',
          purpose: 'import',
          script: 'list listings',
          host: 'phone',
          finished_at: sql<Date>`now()`,
          outcome: 'succeeded',
        })
        .execute();
    }
  }

  async function startImport(): Promise<string> {
    const { id } = await db
      .insertInto('listing_import')
      .values({
        account_id: accountId,
        connection_id: connectionId,
        marketplace: 'depop',
        host: 'phone',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await queueImportPage(db, { accountId, importId: id, connectionId, marketplace: 'depop' });
    return id;
  }

  const lastSaleCheck = () =>
    db
      .selectFrom('sale_check_run')
      .select(['reason', 'outcome', 'error_code'])
      .where('account_id', '=', accountId)
      .orderBy('started_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();
  const target = () => ({ accountId, connectionId, marketplace: 'depop' as const });

  it('keeps the last runs of a full hour from the timer and from listing reads, and gives them to her own Sync now and to the delist after a sale', async () => {
    await runPhone();
    const jacket = await forSaleOnDepop();
    const coat = await forSaleOnDepop();
    const boots = await forSaleOnDepop();
    await aNewHour();

    // Background work may fill the hour up to the reserve: the timer's sale check takes the
    // last run before it.
    await readsFillTheHourTo(BACKGROUND_CEILING - 1);
    expect(await enqueueSaleCheck(db, target())).toBe(true);
    await runPhone();
    expect(await lastSaleCheck()).toEqual({
      reason: 'scheduled',
      outcome: 'succeeded',
      error_code: null,
    });
    expect(await counted()).toHaveLength(BACKGROUND_CEILING);

    // From there a page of a listing read is put off, without a run...
    const importId = await startImport();
    await runPhone();
    expect(await counted()).toHaveLength(BACKGROUND_CEILING);
    expect(
      await db
        .selectFrom('phone_work')
        .select(['purpose', sql<boolean>`due_at > now()`.as('later')])
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([{ purpose: 'listing_import', later: true }]);
    expect(
      await db
        .selectFrom('listing_import')
        .select(['status', 'error_code'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'reading', error_code: null });

    // ...while the sale check of her own Sync now reads, as it always has.
    expect(await requestSaleCheck(db, { accountId, marketplace: 'depop', reason: 'sync' })).toBe(
      true,
    );
    await runPhone();
    expect(await lastSaleCheck()).toEqual({
      reason: 'sync',
      outcome: 'succeeded',
      error_code: null,
    });
    expect(await counted()).toHaveLength(BACKGROUND_CEILING + 1);

    // The timer's next sale check is held back: the one run left is not its to take.
    expect(await enqueueSaleCheck(db, target())).toBe(true);
    await runPhone();
    expect(await lastSaleCheck()).toEqual({
      reason: 'scheduled',
      outcome: 'failed',
      error_code: 'automation_paced',
    });
    expect(await counted()).toHaveLength(BACKGROUND_CEILING + 1);

    // The jacket sells on Poshmark. Its Depop listing is ended with the hour's last run.
    const delist = await sellsElsewhere(jacket);
    await step(delist);
    await runPhone();
    expect(await operation(delist.id)).toMatchObject({
      status: 'succeeded',
      success_evidence: 'read_back',
    });
    expect(site.product(jacket.slug)?.status).toBe('DELETED');
    const full = await counted();
    expect(full).toHaveLength(LIMIT);
    expect(full.at(-1)).toEqual({ purpose: 'operation', operation_id: delist.id });

    // The limit itself is what it was: with the hour used up, a second delist waits for a run
    // to age out, as does a change of her own, and nothing more reaches Depop.
    const second = await sellsElsewhere(coat);
    await step(second);
    const ending = await sellerAsks(boots.listingId, 'end');
    await step(ending);
    await runPhone();
    for (const held of [second, ending]) {
      expect(await operation(held.id)).toMatchObject({
        status: 'retrying',
        error_code: 'automation_paced',
      });
    }
    expect(site.product(coat.slug)?.status).toBe('ONSALE');
    expect(site.product(boots.slug)?.status).toBe('ONSALE');
    expect(await counted()).toHaveLength(LIMIT);
  }, 120_000);

  it('hands the device the delist after a sale before everything else that waits for it', async () => {
    await runPhone();
    const jacket = await forSaleOnDepop();
    await aNewHour();

    // Work of every kind waits for the device, each asked for before the sale: a read of her
    // listings, a read of her offers, a listing she is publishing, a sale check, and the check
    // of a session she just linked again.
    await startImport();
    expect(await queueOfferCheck(db, target())).toBe(true);
    const publish = await sellerAsks((await newListing()).listingId, 'create');
    await step(publish);
    expect(await enqueueSaleCheck(db, target())).toBe(true);
    await requestSessionCheck(db, target());
    // Then the jacket sells on Poshmark.
    const delist = await sellsElsewhere(jacket);
    await step(delist);

    const waiting = await db
      .selectFrom('phone_work')
      .select(['purpose', 'operation_id', 'priority'])
      .where('account_id', '=', accountId)
      .orderBy('priority')
      .execute();
    expect(waiting.map((work) => work.purpose)).toEqual([
      'operation',
      'session_check',
      'sale_check',
      'operation',
      'offer_check',
      'listing_import',
    ]);
    expect(waiting[0]).toEqual({
      purpose: 'operation',
      operation_id: delist.id,
      priority: PHONE_AFTER_SALE_PRIORITY,
    });

    // The device's first run is the delist: Depop no longer sells the jacket before anything
    // else is read or changed there. The rest follows in its order.
    await runPhone();
    expect(await operation(delist.id)).toMatchObject({ status: 'succeeded' });
    expect(site.product(jacket.slug)?.status).toBe('DELETED');
    const order = (await counted()).map((run) => run.operation_id ?? run.purpose);
    expect(order).toEqual([delist.id, 'health', 'sale_check', publish.id, 'offer_check', 'import']);
  }, 120_000);

  it('never reads the listings she marked as sold in the runs kept for the delist after a sale: that one read rides a check with room, and takes no run of its own', async () => {
    await runPhone();
    // A shop linked before the read existed (docs/features/sales.md, "Sold outside the
    // marketplace"): it is owed once, and rides on a sale check.
    const owed = () =>
      db
        .selectFrom('sale_check_schedule')
        .select(['sold_elsewhere_read_at', 'sold_elsewhere_found'])
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
    await db
      .updateTable('sale_check_schedule')
      .set({ sold_elsewhere_read_at: null, sold_elsewhere_found: null })
      .where('account_id', '=', accountId)
      .execute();
    const seller = `seller_${accountId.replaceAll('-', '').slice(-12)}`;
    const skirt = site.seed({ seller, description: 'Plaid skirt.\n\nJR003', priceCents: 2800 });
    site.markAsSold(skirt, new Date(Date.now() - 86_400_000));
    const handedOver = () =>
      db
        .selectFrom('inbound_event')
        .select('provider_event_id')
        .where('account_id', '=', accountId)
        .where('provider_event_id', 'like', 'sold-elsewhere:%')
        .execute();
    await aNewHour();

    // The hour's background share is used up. Her own Sync now still checks her sales, in the
    // share kept for what cannot wait, and that check reads her sales alone.
    await readsFillTheHourTo(BACKGROUND_CEILING);
    expect(await requestSaleCheck(db, { accountId, marketplace: 'depop', reason: 'sync' })).toBe(
      true,
    );
    await runPhone();
    expect(await lastSaleCheck()).toEqual({
      reason: 'sync',
      outcome: 'succeeded',
      error_code: null,
    });
    expect(await counted()).toHaveLength(BACKGROUND_CEILING + 1);
    expect(await owed()).toEqual({ sold_elsewhere_read_at: null, sold_elsewhere_found: null });
    expect(await handedOver()).toEqual([]);

    // In an hour with room, the next check carries the read, in its own visit: one run, as a
    // check always is.
    await aNewHour();
    expect(await requestSaleCheck(db, { accountId, marketplace: 'depop', reason: 'sync' })).toBe(
      true,
    );
    await runPhone();
    expect(await lastSaleCheck()).toEqual({
      reason: 'sync',
      outcome: 'succeeded',
      error_code: null,
    });
    expect(await counted()).toEqual([{ purpose: 'sale_check', operation_id: null }]);
    expect(await owed()).toMatchObject({ sold_elsewhere_found: 1 });
    expect((await owed()).sold_elsewhere_read_at).toBeInstanceOf(Date);
    expect(await handedOver()).toEqual([{ provider_event_id: `sold-elsewhere:${skirt}` }]);

    // Once: the checks after it read her sales alone, and hand nothing over again.
    const read = await owed();
    await aNewHour();
    expect(await requestSaleCheck(db, { accountId, marketplace: 'depop', reason: 'sync' })).toBe(
      true,
    );
    await runPhone();
    expect(await owed()).toEqual(read);
    expect(await handedOver()).toHaveLength(1);
  }, 120_000);
});
