/**
 * Client codes on imported listings, end to end as processes (real Postgres, the fake Depop
 * site, a real headless Chromium, docs/features/imports.md "Client codes"): the worker starts,
 * sorts the items an earlier import left under "To sort" by itself, and the browser runner
 * reads the seller's Depop listings a page at a time through the seller's session; the worker
 * then makes each listing an item of the client whose code its text carries, or the seller's
 * own. Importing again makes no second item. Nothing is written to the fake Depop.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  automationProfile,
  browserRunnerAlive,
  FakeDepopSite,
  linkAutomationSession,
  standInProfile,
} from '@listora/automation';
import { LocalTokenVault, SessionVault } from '@listora/connections';
import { createInventoryItem, nextClientCodes } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import { startListingImport } from '@listora/imports';
import { createLogger } from '@listora/shared';
import { startNodeProcess, type StartedProcess } from '@listora/testing';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerEntry = fileURLToPath(new URL('main.ts', import.meta.url));
const SELLER = 'invented_seller';

describe('importing listings with client codes (processes, the fake Depop site)', () => {
  let database: MigratedDatabase;
  let site: FakeDepopSite;
  let storageDir: string;
  let accountId: string;
  let worker: StartedProcess | undefined;
  const tokenKey = randomBytes(32);
  const vault = new SessionVault({
    vault: new LocalTokenVault(tokenKey),
    logger: createLogger({ service: 'test', level: 'silent' }),
  });

  beforeAll(async () => {
    database = await createMigratedDatabase('import_codes_process', { jobQueue: true });
    site = await FakeDepopSite.start(0, { pageSize: 2 });
    storageDir = await mkdtemp(join(tmpdir(), 'listora-import-codes-'));
    accountId = await insertAccount(database.db, 'IMP');
  });

  afterAll(async () => {
    await worker?.stop('SIGTERM');
    await waitFor(
      () => browserRunnerAlive(database.db),
      (alive) => !alive,
      'the runner to exit',
    );
    await site.close();
    await database.close();
    await rm(storageDir, { recursive: true, force: true });
  });

  const items = () =>
    database.db
      .selectFrom('inventory_item as item')
      .leftJoin('client', (join) =>
        join
          .onRef('client.account_id', '=', 'item.account_id')
          .onRef('client.id', '=', 'item.client_id'),
      )
      .select([
        'item.title',
        'item.ownership',
        'item.client_code',
        'client.code_letters as letters',
      ])
      .where('item.account_id', '=', accountId)
      .orderBy('item.title')
      .execute();

  const latestImport = () =>
    database.db
      .selectFrom('listing_import')
      .selectAll()
      .where('account_id', '=', accountId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirstOrThrow();

  it('sorts earlier items at start, then imports each listing to the client its code names', async () => {
    // What the seller listed on Depop by hand: four listings over two pages.
    site.seed({
      seller: SELLER,
      description: 'Denim jacket\nLight wash, barely worn.\n\nJR001\n\n#denim #jacket #vintage',
      priceCents: 4500,
      photos: ['jacket.jpg'],
    });
    site.seed({
      seller: SELLER,
      description: 'Wool scarf\nSoft and warm.\n\n#wool #scarf #winter\n\ntw014',
      priceCents: 1800,
      photos: ['scarf.jpg'],
    });
    site.seed({
      seller: SELLER,
      description: 'Linen shirt\nNever worn, tags on. Style GZ5896, size XL2.\n\n#linen #shirt',
      priceCents: 2200,
      photos: ['shirt.jpg'],
    });
    site.seed({
      seller: SELLER,
      description: 'Leather boots\nResoled once.\n\nJR002',
      priceCents: 6000,
      photos: ['boots.jpg'],
    });

    const profile = standInProfile(automationProfile('depop'), site.url);
    const { connectionId } = await linkAutomationSession(
      database.db,
      { vault, profile },
      { accountId, marketplace: 'depop', cookies: [site.issueSession(SELLER)], runsOn: 'cloud' },
    );
    // Not part of this test: the first sale check after linking.
    await sql`delete from graphile_worker._private_jobs`.execute(database.db);
    await sql`update sale_check_schedule set next_check_at = now() + interval '1 day'`.execute(
      database.db,
    );

    // Two items an import left under "To sort" before client codes were read, as the migration
    // found them: one whose Depop listing carries a code, one without.
    for (const [title, description] of [
      ['Earlier coat', 'Camel coat\n\nJR003'],
      ['Earlier tee', 'Plain tee'],
    ] as const) {
      const item = await createInventoryItem(database.db, accountId, { title, status: 'listed' });
      await database.db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: item.id,
          marketplace: 'depop',
          connection_id: connectionId,
          status: 'active',
          external_listing_id: `${SELLER}-earlier-${title.toLowerCase().replaceAll(' ', '-')}`,
          description,
          price_cents: 3000,
        })
        .execute();
    }
    await database.db.insertInto('imported_item_sort').values({ account_id: accountId }).execute();
    // And the one look for second copies, which the same start owes the account.
    await database.db.insertInto('import_double_pass').values({ account_id: accountId }).execute();

    worker = startNodeProcess(workerEntry, {
      PATH: process.env['PATH'],
      DATABASE_URL: database.scratch.url,
      FAKE_DEPOP_SITE_URL: site.url,
      TOKEN_ENCRYPTION_KEY: tokenKey.toString('base64'),
      STORAGE_LOCAL_DIR: storageDir,
      AI_PROVIDER: 'fake',
      LOG_LEVEL: 'info',
      BROWSER_RUNNER_LAUNCH: 'process',
      AUTOMATION_DEPOP_CLOUD_ALLOWED: 'true',
      AUTOMATION_DEPOP_RUNS_ON: 'cloud',
      // The floors: as quick as configuration allows.
      AUTOMATION_DEPOP_PACE_MS: '300-300',
      AUTOMATION_DEPOP_SESSION_GAP_MS: '2000-2000',
      RUNNER_IDLE_EXIT_SECONDS: '3',
    });
    await worker.waitForLog((line) => line['msg'] === 'worker ready', 30_000);

    // The worker sorted the earlier items by itself, once, and logged counts only.
    const sorted = await worker.waitForLog(
      (line) => line['event'] === 'imported_items_sorted',
      30_000,
    );
    expect(sorted).toMatchObject({
      accountId,
      clientsMade: 1,
      toClients: 1,
      codesTaken: 0,
      toOwn: 1,
      leftUnsorted: 0,
    });
    expect(await items()).toEqual([
      { title: 'Earlier coat', ownership: 'client', client_code: 'JR003', letters: 'JR' },
      { title: 'Earlier tee', ownership: 'own', client_code: null, letters: null },
    ]);
    // It looked for second copies too, once: neither earlier item is one an import made, so
    // none is looked at and nothing is asked. Counts only.
    const looked = await worker.waitForLog(
      (line) => line['event'] === 'import_doubles_found',
      30_000,
    );
    expect(looked).toMatchObject({ accountId, itemsChecked: 0, itemsAsked: 0, pairsAsked: 0 });

    // The import: the runner reads the shop in Chromium, the worker settles each page.
    await startListingImport(database.db, { accountId, marketplace: 'depop' });
    const first = await waitFor(latestImport, (row) => row.status === 'finished', 'the import');
    expect(first).toMatchObject({
      listings_read: 4,
      imported: 4,
      merged: 0,
      needs_you: 0,
      failed: 0,
      error_message: null,
    });
    expect(first.pages_read).toBeGreaterThan(1);
    expect(await items()).toEqual([
      { title: 'Denim jacket', ownership: 'client', client_code: 'JR001', letters: 'JR' },
      { title: 'Earlier coat', ownership: 'client', client_code: 'JR003', letters: 'JR' },
      { title: 'Earlier tee', ownership: 'own', client_code: null, letters: null },
      { title: 'Leather boots', ownership: 'client', client_code: 'JR002', letters: 'JR' },
      // A style number and a size in its text are not a code.
      { title: 'Linen shirt', ownership: 'own', client_code: null, letters: null },
      { title: 'Wool scarf', ownership: 'client', client_code: 'TW014', letters: 'TW' },
    ]);
    const clients = await database.db
      .selectFrom('client')
      .select(['id', 'number', 'name', 'code_letters', 'details_needed'])
      .where('account_id', '=', accountId)
      .orderBy('number')
      .execute();
    // JR came from the earlier item, TW from the import.
    expect(clients).toMatchObject([
      { number: 1, name: 'JR', code_letters: 'JR', details_needed: true },
      { number: 2, name: 'TW', code_letters: 'TW', details_needed: true },
    ]);
    expect(clients).toHaveLength(2);
    // Each client's next code is the one after its highest code.
    const next = await nextClientCodes(database.db, accountId, clients);
    expect(clients.map((client) => next.get(client.id))).toEqual(['JR004', 'TW015']);
    // Every listing came in with its photo, fetched from the fake Depop's image CDN.
    const photos = await database.db
      .selectFrom('photo')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('account_id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(Number(photos.count)).toBe(4);

    // Importing again: every listing is one Listora has, and nothing changes hands.
    const before = await items();
    await startListingImport(database.db, { accountId, marketplace: 'depop' });
    const second = await waitFor(
      latestImport,
      (row) => row.id !== first.id && row.status === 'finished',
      'the second import',
    );
    expect(second).toMatchObject({ listings_read: 4, imported: 0, merged: 0, already_listed: 4 });
    expect(await items()).toEqual(before);
    // Read only: the fake Depop's listings are as the seller left them.
    expect(site.products().map((product) => product.status)).toEqual([
      'ONSALE',
      'ONSALE',
      'ONSALE',
      'ONSALE',
    ]);
  }, 180_000);
});

async function waitFor<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  what: string,
  timeoutMs = 90_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
