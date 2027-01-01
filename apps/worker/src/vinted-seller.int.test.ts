/**
 * Vinted for a seller, with only what passed for sellers switched on
 * (docs/features/verified-features.md, "Vinted's reads"): real Postgres, the fake Depop and the
 * fake Vinted sites, a real worker process on the verified features (as every deployment
 * runs), an account that is not in Test mode, and the device as the installed app is, running
 * the runtime script the server hands it at the installed build's runtime version.
 *
 * The switch turns on linking Vinted and its three reads: the listings for sale, the sales
 * history, and the sale checks. This holds what that means, and what it does not:
 *
 * - **The reads run** for a seller: her wardrobe joins the items she has, and a sale found on
 *   Vinted is recorded.
 * - **Nothing writes to Vinted.** A price change she asks for, and the delist of an item that
 *   sold on Depop, are tasks for her to do in Vinted. Vinted gets no request that could change
 *   it, no offer is read or answered, and no label is read.
 * - **What comes with a sale check**: a sale found on Vinted ends the item's Depop listing,
 *   through her device, only where the two listings are certainly one garment (they joined by
 *   her code). Where they joined by their looks, the Depop listing stays for sale and a task
 *   asks her (docs/features/shop-removal.md).
 *
 * Every listing, code, and client is invented.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  answerPhoneCall,
  claimPhoneRun,
  enqueueSaleCheck,
  FakeDepopSite,
  FakeVintedSite,
  linkAutomationSession,
  loadAutomationSettings,
  phoneWorkAdapters,
  readPhoneBundle,
  type AutomationSettings,
  type FakeVintedItem,
  type PhoneWorkDependencies,
} from '@listora/automation';
import { TestPhone } from '@listora/automation/testing';
import { LocalTokenVault, SessionVault, type SessionCookie } from '@listora/connections';
import type { Db } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import { ImportRefusedError, startListingImport } from '@listora/imports';
import {
  isLinkingOn,
  isListingAutomationOn,
  SELLER_FEATURES,
  useMarketplaceFeatures,
} from '@listora/marketplaces';
import { enqueueOperation } from '@listora/operations';
import { createLogger } from '@listora/shared';
import { startNodeProcess, type StartedProcess } from '@listora/testing';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerEntry = fileURLToPath(new URL('main.ts', import.meta.url));
const logger = createLogger({ service: 'test', level: 'silent' });
/** The runtime version of the app installed on the seller's iPad (commit a4e732bd). */
const INSTALLED_RUNTIME = 3;
type Shop = 'depop' | 'vinted';

describe('Vinted for a seller, on the verified features (processes, the fake Depop and Vinted, the installed runtime)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let depop: FakeDepopSite;
  let vinted: FakeVintedSite;
  let settings: AutomationSettings;
  let phone: PhoneWorkDependencies;
  let storageDir: string;
  let worker: StartedProcess | undefined;
  let device: TestPhone | undefined;
  let accountId: string;
  let deviceId: string;
  const connections: Partial<Record<Shop, string>> = {};
  let sessions: Record<Shop, SessionCookie>;
  const name = 'invented_seller';
  const tokenKey = randomBytes(32);
  const vault = new SessionVault({ vault: new LocalTokenVault(tokenKey), logger });

  beforeAll(async () => {
    // What every deployment runs: only what is on for sellers.
    useMarketplaceFeatures('verified');
    database = await createMigratedDatabase('vinted_seller', { jobQueue: true, max: 8 });
    db = database.db;
    depop = await FakeDepopSite.start();
    vinted = await FakeVintedSite.start();
    storageDir = await mkdtemp(join(tmpdir(), 'listora-vinted-seller-'));
    const sites = { FAKE_DEPOP_SITE_URL: depop.url, FAKE_VINTED_SITE_URL: vinted.url };
    settings = loadAutomationSettings(sites);
    phone = {
      db,
      adapters: phoneWorkAdapters(
        settings,
        { fakeMarketplaceUrl: undefined, ebay: undefined, depop: undefined },
        logger,
      ),
      profiles: settings.profiles,
      vault,
      policy: { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 },
      saleChecks: settings.saleChecks,
      logger,
      stepTimeoutMs: 8_000,
      callTimeoutMs: 60_000,
      blockedRecheckMs: 60_000,
    };
    // No MARKETPLACE_FEATURES: the worker runs the verified features, as in a deployment.
    worker = startNodeProcess(workerEntry, {
      PATH: process.env['PATH'],
      DATABASE_URL: database.scratch.url,
      ...sites,
      TOKEN_ENCRYPTION_KEY: tokenKey.toString('base64'),
      STORAGE_LOCAL_DIR: storageDir,
      AI_PROVIDER: 'fake',
      LOG_LEVEL: 'info',
    });
    await worker.waitForLog((line) => line['msg'] === 'worker ready', 30_000);

    // An account like any seller's: not in Test mode.
    accountId = await insertAccount(db);
    const { id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `vinted-seller-${accountId}` })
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
        runtime_version: INSTALLED_RUNTIME,
      })
      .returning('id')
      .executeTakeFirstOrThrow());
    sessions = { depop: depop.issueSession(name), vinted: vinted.issueSession(name) };
    device = await TestPhone.start([sessions.depop, sessions.vinted], {
      runtime: (await readPhoneBundle()).source,
    });
  }, 120_000);

  afterAll(async () => {
    useMarketplaceFeatures('all');
    await worker?.stop('SIGTERM');
    await device?.close();
    await depop.close();
    await vinted.close();
    await database.close();
    await rm(storageDir, { recursive: true, force: true });
  }, 60_000);

  async function link(marketplace: Shop): Promise<string> {
    const { connectionId } = await linkAutomationSession(
      db,
      { vault, profile: settings.profiles[marketplace] },
      { accountId, marketplace, cookies: [sessions[marketplace]], deviceId },
    );
    connections[marketplace] = connectionId;
    return connectionId;
  }

  /** The device's loop, until nothing waits for it. */
  async function runPhone(): Promise<void> {
    for (;;) {
      let run = await claimPhoneRun(phone, db, {
        accountId,
        deviceId,
        runtimeVersion: INSTALLED_RUNTIME,
      });
      if (run === null) return;
      while (run.call !== null) {
        const output = await device?.run(run.call.input);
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

  /** Runs the device while the worker works, until `done` holds. */
  async function until<T>(
    read: () => Promise<T>,
    done: (value: T) => boolean,
    what: string,
    timeoutMs = 120_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await runPhone();
      const value = await read();
      if (done(value)) return value;
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for ${what}: ${JSON.stringify(value)}\n${worker?.output(40) ?? ''}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  const newestImport = (marketplace: Shop) =>
    db
      .selectFrom('listing_import')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('marketplace', '=', marketplace)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();

  /** Whether nothing of hers is still being read, recorded, or carried out. */
  async function quiet(): Promise<boolean> {
    const [work, imports, events, operations] = await Promise.all([
      db.selectFrom('phone_work').select('id').where('account_id', '=', accountId).execute(),
      db
        .selectFrom('listing_import')
        .select('id')
        .where('account_id', '=', accountId)
        .where('status', '<>', 'finished')
        .execute(),
      db
        .selectFrom('inbound_event')
        .select('id')
        .where('account_id', '=', accountId)
        .where('processed_at', 'is', null)
        .execute(),
      // A change still on its way; one that waits for her is settled as far as Listora goes.
      db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', accountId)
        .where('status', 'in', ['queued', 'running', 'retrying', 'verifying'])
        .execute(),
    ]);
    return work.length + imports.length + events.length + operations.length === 0;
  }

  /** A sync of one shop, as the app asks for one: its sales, then its listings. */
  async function sync(marketplace: Shop) {
    const connectionId = connections[marketplace] ?? '';
    const before = await newestImport(marketplace);
    await enqueueSaleCheck(db, { accountId, connectionId, marketplace });
    try {
      await startListingImport(db, { accountId, marketplace });
    } catch (error) {
      if (!(error instanceof ImportRefusedError)) throw error;
    }
    await until(
      async () => ({ row: await newestImport(marketplace), quiet: await quiet() }),
      (state) => state.row?.id !== before?.id && state.row?.status === 'finished' && state.quiet,
      `the ${marketplace} import`,
    );
    const row = await newestImport(marketplace);
    if (row === undefined) throw new Error('no import');
    return row;
  }

  /** Her items with what she set on each, by title. */
  const setup = () =>
    db
      .selectFrom('inventory_item as item')
      .leftJoin('client', (on) =>
        on
          .onRef('client.account_id', '=', 'item.account_id')
          .onRef('client.id', '=', 'item.client_id'),
      )
      .select((eb) => [
        'item.title',
        'item.ownership',
        'client.code_letters as client',
        'item.client_code',
        'item.list_price_cents',
        'item.description',
        eb
          .selectFrom('photo')
          .select((photo) => photo.fn.agg<string[]>('array_agg', ['photo.sha256']).as('photos'))
          .whereRef('photo.account_id', '=', 'item.account_id')
          .whereRef('photo.item_id', '=', 'item.id')
          .as('photos'),
      ])
      .where('item.account_id', '=', accountId)
      .orderBy('item.title')
      .execute();

  const listingOf = (title: string, marketplace: Shop) =>
    db
      .selectFrom('marketplace_listing as listing')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select(['listing.id', 'listing.status'])
      .where('listing.account_id', '=', accountId)
      .where('listing.marketplace', '=', marketplace)
      .where('item.title', '=', title)
      .executeTakeFirstOrThrow();

  const operations = () =>
    db
      .selectFrom('marketplace_operation as operation')
      .innerJoin('marketplace_listing as listing', 'listing.id', 'operation.listing_id')
      .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
      .select([
        'item.title',
        'listing.marketplace',
        'operation.kind',
        'operation.origin',
        'operation.status',
      ])
      .where('operation.account_id', '=', accountId)
      .orderBy('item.title')
      .orderBy('listing.marketplace')
      .orderBy('operation.kind')
      .execute();

  const sales = () =>
    db
      .selectFrom('sale')
      .innerJoin('sale_item', 'sale_item.sale_id', 'sale.id')
      .innerJoin('inventory_item as item', 'item.id', 'sale_item.item_id')
      .select(['item.title', 'sale.marketplace', 'sale.detection_source'])
      .where('sale.account_id', '=', accountId)
      .orderBy('item.title')
      .execute();

  /** Every request a shop got that could change something there. */
  const writes = (requests: readonly { method: string; path: string }[], from = 0) =>
    requests
      .slice(from)
      .filter((request) => request.method !== 'GET' && request.method !== 'HEAD')
      .map((request) => `${request.method} ${request.path}`);

  const onVinted = (
    id: string,
    title: string,
    description: string,
    priceCents: number,
    photos: string[],
  ): FakeVintedItem => ({
    id,
    title,
    description,
    priceCents,
    state: 'active',
    brand: null,
    size: 'M',
    condition: 'Very good',
    catalogId: 257,
    colors: ['Blue'],
    photos,
  });

  it('reads her Vinted, never writes to it, and after a Vinted sale ends a Depop listing by itself only where the two are certainly one garment', async () => {
    // What is on for a seller, and what is not.
    expect(isLinkingOn('vinted', SELLER_FEATURES)).toBe(true);
    expect(isListingAutomationOn('vinted', SELLER_FEATURES)).toBe(false);

    // Her Depop shop: a jacket and a scarf with a client's codes, and boots of her own.
    const onDepop = (description: string, priceCents: number, photo: string) =>
      depop.seed({ seller: name, description, priceCents, photos: [photo] });
    const d = {
      jacket: onDepop('Denim jacket\nLight wash, barely worn.\n\nJR001\n\n#denim', 4500, 'j.jpg'),
      scarf: onDepop('Wool scarf\nSoft and warm.\n\nJR002', 1800, 's.jpg'),
      boots: onDepop('Leather boots\nResoled once.', 6000, 'b.jpg'),
    };
    await link('depop');
    await sync('depop');
    const before = await setup();
    expect(before.map((item) => [item.title, item.client, item.client_code])).toEqual([
      ['Denim jacket', 'JR', 'JR001'],
      ['Leather boots', null, null],
      ['Wool scarf', 'JR', 'JR002'],
    ]);

    // Her Vinted wardrobe: the jacket and the scarf under their codes, the boots with the same
    // title and photo, and a tote that is only there. Linked as she links it: Listora may
    // change it.
    vinted.items = [
      onVinted('8001', 'Jean jacket light blue', 'A wardrobe favorite.\n\nJR001', 4800, ['vj1']),
      onVinted('8002', 'Cozy knit wrap', 'Great for winter.\n\nJR002', 2000, ['vs1']),
      onVinted('8003', 'Leather boots', 'Resoled once.', 6200, ['b', 'vb2']),
      onVinted('8006', 'Canvas tote bag', 'Roomy, with a zip.', 1500, ['vt1', 'vt2']),
    ];
    const vintedId = await link('vinted');
    const first = await sync('vinted');
    // Read for a seller: three joined to the items she has, one new, with nothing asked.
    expect(first).toMatchObject({ imported: 1, merged: 3, needs_you: 0, failed: 0 });
    const made = 'Canvas tote bag';
    expect((await setup()).filter((item) => item.title !== made)).toEqual(before);

    const tasks = () =>
      db
        .selectFrom('user_task as task')
        .innerJoin('marketplace_listing as listing', 'listing.id', 'task.listing_id')
        .innerJoin('inventory_item as item', 'item.id', 'listing.item_id')
        .select([
          'item.title',
          'listing.marketplace',
          'task.kind',
          'task.urgency',
          'task.status',
          sql<boolean>`task.operation_id is not null`.as('of_a_change'),
          sql<string | null>`task.payload->>'ask'`.as('ask'),
        ])
        .where('task.account_id', '=', accountId)
        .orderBy('item.title')
        .orderBy('listing.marketplace')
        .execute();

    // A price change she asks for on Vinted is hers to make there: a task, never a request.
    const tote = await listingOf(made, 'vinted');
    await enqueueOperation(db, {
      accountId,
      listingId: tote.id,
      idempotencyKey: crypto.randomUUID(),
      origin: 'user',
      delistRunId: null,
      kind: 'price',
      desired: { priceCents: 1200 },
    });
    await until(
      operations,
      (all) => all.some((one) => one.kind === 'price' && one.status === 'needs_user_action'),
      'the price change to become her task',
    );

    // The scarf sells on Depop. Its Vinted listing cannot be hidden by Listora: an urgent task
    // asks her to, and the listing on Vinted stays exactly as it is.
    depop.sell(d.scarf, new Date());
    await sync('depop');
    await until(
      operations,
      (all) =>
        all.some(
          (one) =>
            one.marketplace === 'vinted' &&
            one.kind === 'end' &&
            one.origin === 'auto_delist' &&
            one.status === 'needs_user_action',
        ),
      'the Vinted delist to become her task',
    );
    expect(vinted.items.find((item) => item.id === '8002')).toMatchObject({
      state: 'active',
      priceCents: 2000,
    });

    // Two sales on Vinted, found by the next sync's check. The jacket's two listings are
    // certainly one garment (they joined by her code): its Depop listing is ended through her
    // device. The boots joined by their looks: their Depop listing stays for sale, and a task
    // asks her whether to end it.
    for (const id of ['8001', '8003']) {
      const sold = vinted.items.find((item) => item.id === id);
      if (sold !== undefined) sold.state = 'sold';
    }
    vinted.orders.unshift(
      {
        id: '9003',
        paidAt: new Date(),
        state: 'in_progress',
        itemIds: ['8001'],
        priceCents: 4700,
        title: 'Jean jacket light blue',
      },
      {
        id: '9004',
        paidAt: new Date(),
        state: 'in_progress',
        itemIds: ['8003'],
        priceCents: 6000,
        title: 'Leather boots',
      },
    );
    await sync('vinted');
    await until(
      async () => ({
        jacket: depop.product(d.jacket)?.status,
        sales: (await sales()).length,
        quiet: await quiet(),
      }),
      (state) => state.jacket !== 'ONSALE' && state.sales === 3 && state.quiet,
      'the Depop delist of the jacket',
    );
    expect(depop.product(d.boots)?.status).toBe('ONSALE');
    expect(await sales()).toEqual([
      { title: 'Denim jacket', marketplace: 'vinted', detection_source: 'poll' },
      { title: 'Leather boots', marketplace: 'vinted', detection_source: 'poll' },
      { title: 'Wool scarf', marketplace: 'depop', detection_source: 'poll' },
    ]);
    expect(await operations()).toEqual([
      // Her price change is hers to make in Vinted.
      {
        title: made,
        marketplace: 'vinted',
        kind: 'price',
        origin: 'user',
        status: 'needs_user_action',
      },
      // The one listing Listora took off a shop: for a sale it recorded, of a certain pair.
      {
        title: 'Denim jacket',
        marketplace: 'depop',
        kind: 'end',
        origin: 'auto_delist',
        status: 'succeeded',
      },
      // On Vinted, the end after a sale is hers to make too.
      {
        title: 'Wool scarf',
        marketplace: 'vinted',
        kind: 'end',
        origin: 'auto_delist',
        status: 'needs_user_action',
      },
    ]);
    expect(await tasks()).toEqual([
      {
        title: made,
        marketplace: 'vinted',
        kind: 'edit_manually',
        urgency: 'normal',
        status: 'open',
        of_a_change: true,
        ask: null,
      },
      // Not certainly one garment: asked, with nothing queued behind it.
      {
        title: 'Leather boots',
        marketplace: 'depop',
        kind: 'delist_manually',
        urgency: expect.any(String) as unknown,
        status: 'open',
        of_a_change: false,
        ask: 'end_still_for_sale',
      },
      {
        title: 'Wool scarf',
        marketplace: 'vinted',
        kind: 'delist_manually',
        urgency: 'urgent',
        status: 'open',
        of_a_change: true,
        ask: null,
      },
    ]);

    // Vinted was only ever read: no request that could change it, and no message sent.
    expect(writes(vinted.requests)).toEqual([]);
    expect(vinted.messages).toEqual([]);
    // Every visit there was a session check, a sale check, or an import's read: no offer was
    // read or answered, no label read, and no listing step run.
    const runs = await db
      .selectFrom('automation_run')
      .select(['purpose'])
      .distinct()
      .where('account_id', '=', accountId)
      .where('connection_id', '=', vintedId)
      .orderBy('purpose')
      .execute();
    expect(runs.map((run) => run.purpose)).toEqual(['health', 'import', 'sale_check']);
    // What she set on each item is as it was: its client, code, price, words, and photos.
    expect((await setup()).filter((item) => item.title !== made)).toEqual(before);
  }, 420_000);
});
