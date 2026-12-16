/**
 * What the import's integration tests share: a migrated scratch database, a local stand-in for
 * a marketplace's image CDN, an account per test, and listings as an import reads them. Every
 * listing, code, and client here is invented.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach } from 'vitest';

import {
  automationProfile,
  FAKE_MEDIA_PATH,
  fakeMediaPhoto,
  linkAutomationSession,
  type AutomatedMarketplace,
} from '@listora/automation';
import { LocalTokenVault, SessionVault } from '@listora/connections';
import {
  createInventoryItem,
  jsonb,
  type Db,
  type ItemOwnership,
  type JsonObject,
  type ListingStatus,
} from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import type { ListedListing } from '@listora/marketplaces';
import type { PhotoJobQueue } from '@listora/photos';
import { createLogger } from '@listora/shared';
import { LocalDiskStorage } from '@listora/storage';

import { applyListingImport, type ImportApplyDependencies } from './apply.ts';
import { HttpImportPhotoFetcher } from './photos.ts';

/** A listing of an item Listora already has, as an import stored it. */
export interface HeldListing {
  marketplace: AutomatedMarketplace;
  /** The listing's text. */
  description: string;
  title?: string | null;
  /** The SKU its SKU line names. */
  sku?: string | null;
  status?: ListingStatus;
  /** Its id on the marketplace (made up when left out). */
  externalListingId?: string;
}

export interface ImportHarness {
  readonly db: Db;
  readonly deps: ImportApplyDependencies;
  /** This test's account. */
  readonly accountId: string;
  /** The seller's user, for answers to an import's questions. */
  readonly userId: string;
  /** The clock a client the import makes is added by; a test moves it. */
  clock: Date;
  /** Another account, with nothing in it. */
  otherAccount(): Promise<string>;
  /** Links `marketplace` for `account` (this test's by default) and answers its connection. */
  link(marketplace: AutomatedMarketplace, account?: string): Promise<string>;
  /** A listing for sale as an import reads it; `photos` names its pictures (its id by default). */
  listing(
    id: string,
    overrides?: Partial<ListedListing>,
    details?: Partial<ListedListing['details']>,
    photos?: string,
  ): ListedListing;
  /** An import of `listings` on `marketplace` whose pages are all read; its id. */
  imported(marketplace: AutomatedMarketplace, listings: ListedListing[]): Promise<string>;
  /** Settles the import and answers it with its entries, by listing id. */
  settled(importId: string): Promise<{
    row: { imported: number; merged: number; already_listed: number; needs_you: number };
    entries: {
      external_listing_id: string;
      outcome: string;
      match: string | null;
      item_id: string | null;
    }[];
  }>;
  /** `imported` then `settled`. */
  run(
    marketplace: AutomatedMarketplace,
    listings: ListedListing[],
  ): ReturnType<ImportHarness['settled']>;
  /**
   * An item Listora already has, with its listings, as an import from before client codes left
   * it (under "To sort") or as the seller has sorted it since (`owner`); its id.
   */
  held(
    listings: HeldListing[],
    owner?: { ownership: ItemOwnership; client_id?: string; client_code?: string },
    more?: { account?: string; title?: string },
  ): Promise<string>;
}

/** Sets the harness up for the tests of the `describe` it is called in. */
export function importHarness(name: string): ImportHarness {
  const logger = createLogger({ service: 'imports-test', level: 'silent' });
  const vault = new SessionVault({ vault: new LocalTokenVault(randomBytes(32)), logger });
  let database: MigratedDatabase;
  let server: Server;
  let cdn = '';
  let rootDir = '';
  let deps: ImportApplyDependencies | undefined;
  let accountId = '';
  let userId = '';
  const linked = new Map<string, string>();

  beforeAll(async () => {
    database = await createMigratedDatabase(name, { jobQueue: true, max: 8 });
    server = createServer((request, response) => {
      const photo = FAKE_MEDIA_PATH.exec(new URL(request.url ?? '/', 'http://x').pathname)?.[1];
      if (photo === undefined) {
        response.writeHead(404).end();
        return;
      }
      void fakeMediaPhoto(photo).then((jpeg) => {
        response.writeHead(200, { 'content-type': 'image/jpeg' });
        response.end(jpeg);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cdn = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await database.close();
    if (rootDir !== '') await rm(rootDir, { recursive: true, force: true });
  });

  const harness: ImportHarness = {
    get db() {
      return database.db;
    },
    get deps() {
      if (deps === undefined) throw new Error('the harness is set up before each test');
      return deps;
    },
    get accountId() {
      return accountId;
    },
    get userId() {
      return userId;
    },
    clock: new Date('2026-12-15T22:00:00Z'),
    otherAccount: () => insertAccount(database.db),
    async link(marketplace, account = accountId) {
      const key = `${account}:${marketplace}`;
      const known = linked.get(key);
      if (known !== undefined) return known;
      const profile = automationProfile(marketplace);
      const { connectionId } = await linkAutomationSession(
        database.db,
        { vault, profile },
        {
          accountId: account,
          marketplace,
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
      linked.set(key, connectionId);
      return connectionId;
    },
    listing(id, overrides = {}, details = {}, photos = id) {
      return {
        found: true,
        externalListingId: id,
        externalUrl: `https://marketplace.test/${id}`,
        status: 'active',
        title: `Invented item ${id}`,
        description: 'Worn once. Fits like a small.',
        priceCents: 3400,
        currency: 'USD',
        revision: 1_761_000_000_000,
        refreshedAt: null,
        ...overrides,
        details: {
          photoUrls: [`${cdn}/media/${photos}-front.jpg`],
          brand: null,
          size: 'S',
          condition: 'pre_owned_excellent',
          categoryRef: null,
          categoryPath: [],
          colors: [],
          originalPriceCents: null,
          sku: null,
          ...details,
        },
      };
    },
    async imported(marketplace, listings) {
      const connectionId = await harness.link(marketplace);
      const { id } = await database.db
        .insertInto('listing_import')
        .values({
          account_id: accountId,
          connection_id: connectionId,
          marketplace,
          host: 'runner',
          status: 'importing',
          read_at: new Date(),
          pages_read: 1,
          listings_read: listings.length,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      for (const read of listings) {
        await database.db
          .insertInto('listing_import_entry')
          .values({
            account_id: accountId,
            import_id: id,
            marketplace,
            external_listing_id: read.externalListingId,
            listing: jsonb(JSON.parse(JSON.stringify(read)) as JsonObject),
          })
          .execute();
      }
      return id;
    },
    async settled(importId) {
      await applyListingImport(harness.deps, { accountId, importId });
      const row = await database.db
        .selectFrom('listing_import')
        .select(['imported', 'merged', 'already_listed', 'needs_you'])
        .where('id', '=', importId)
        .executeTakeFirstOrThrow();
      const entries = await database.db
        .selectFrom('listing_import_entry')
        .select(['external_listing_id', 'outcome', 'match', 'item_id'])
        .where('import_id', '=', importId)
        .orderBy('external_listing_id')
        .execute();
      return { row, entries };
    },
    async run(marketplace, listings) {
      return harness.settled(await harness.imported(marketplace, listings));
    },
    async held(listings, owner = { ownership: 'unsorted' }, more = {}) {
      const account = more.account ?? accountId;
      const item = await createInventoryItem(database.db, account, {
        title: more.title ?? 'Invented item',
        status: 'listed',
        ...owner,
      });
      for (const [index, listing] of listings.entries()) {
        const status = listing.status ?? 'active';
        await database.db
          .insertInto('marketplace_listing')
          .values({
            account_id: account,
            item_id: item.id,
            marketplace: listing.marketplace,
            connection_id: await harness.link(listing.marketplace, account),
            status,
            external_listing_id:
              status === 'draft'
                ? null
                : (listing.externalListingId ??
                  `${item.id}-${listing.marketplace}-${String(index)}`),
            external_sku: listing.sku ?? null,
            title: listing.title ?? null,
            description: listing.description,
            price_cents: 3400,
          })
          .execute();
      }
      return item.id;
    },
  };

  beforeEach(async () => {
    if (rootDir !== '') await rm(rootDir, { recursive: true, force: true });
    rootDir = await mkdtemp(join(tmpdir(), 'listora-imports-'));
    // The photo pipeline is not part of these tests: its jobs are taken and dropped.
    const jobs: PhotoJobQueue = { enqueue: () => Promise.resolve() };
    harness.clock = new Date('2026-12-15T22:00:00Z');
    deps = {
      db: database.db,
      storage: new LocalDiskStorage({
        rootDir,
        baseUrl: 'http://127.0.0.1:3000',
        signingSecret: 'imports-test-secret-0123456789abcdefgh',
      }),
      photos: new HttpImportPhotoFetcher({ allowLocalHttp: true }),
      photoJobs: jobs,
      logger,
      now: () => harness.clock,
    };
    accountId = await insertAccount(database.db);
    linked.clear();
    ({ id: userId } = await database.db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `imports-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow());
  });

  return harness;
}
