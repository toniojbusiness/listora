/**
 * Settling an import's listings on real Postgres (docs/features/imports.md): each listing becomes
 * an item listed there with its photos (fetched from a local stand-in for the marketplace's image
 * CDN), or is added to the item it is the same as, by its SKU line or its title and photos, or
 * becomes a question the seller answers; a listing Listora has is left as it is (one from an
 * unlinked shop rejoins the shop that shows it), and one whose photos can't be fetched fails
 * visibly. After the owner unlinks the marketplace and links it again, an import brings its
 * listings in afresh. Two imports settling at once never make two items of one.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  automationProfile,
  FAKE_MEDIA_PATH,
  fakeMediaPhoto,
  linkAutomationSession,
  type AutomatedMarketplace,
} from '@listora/automation';
import { LocalTokenVault, SessionVault, startConnectionDeletion } from '@listora/connections';
import {
  clientCodeHolders,
  CORRECT_CODE_LINE,
  createInventoryItem,
  inTransaction,
  jsonb,
  nextClientCodes,
  type Db,
  type JsonObject,
} from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import type { ListedListing } from '@listora/marketplaces';
import type { PhotoJobPayload, PhotoJobQueue } from '@listora/photos';
import { createLogger } from '@listora/shared';
import { LocalDiskStorage } from '@listora/storage';

import { applyListingImport, type ImportApplyDependencies } from './apply.ts';
import { HttpImportPhotoFetcher } from './photos.ts';
import { questionFacts, questionWords } from './question-words.ts';
import { answerImportQuestion } from './resolve.ts';
import { importWords } from './summary.ts';
import { halfTheWords, nearlySameWords, sameWords } from './words.ts';

const logger = createLogger({ service: 'imports-test', level: 'silent' });

describe('settling an import (real Postgres, a local image CDN)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let server: Server;
  let cdn: string;
  let rootDir: string;
  let deps: ImportApplyDependencies;
  let photoJobs: PhotoJobPayload[];
  let accountId: string;
  let userId: string;
  const vault = new SessionVault({ vault: new LocalTokenVault(randomBytes(32)), logger });

  beforeAll(async () => {
    database = await createMigratedDatabase('imports', { jobQueue: true, max: 8 });
    db = database.db;
    server = createServer((request, response) => {
      const name = FAKE_MEDIA_PATH.exec(new URL(request.url ?? '/', 'http://x').pathname)?.[1];
      if (name === undefined) {
        response.writeHead(404).end();
        return;
      }
      void fakeMediaPhoto(name).then((photo) => {
        response.writeHead(200, { 'content-type': 'image/jpeg' });
        response.end(photo);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cdn = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await database.close();
    if (rootDir) await rm(rootDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    if (rootDir) await rm(rootDir, { recursive: true, force: true });
    rootDir = await mkdtemp(join(tmpdir(), 'listora-imports-'));
    photoJobs = [];
    const jobs: PhotoJobQueue = {
      enqueue: (_executor, job) => {
        photoJobs.push(job);
        return Promise.resolve();
      },
    };
    deps = {
      db,
      storage: new LocalDiskStorage({
        rootDir,
        baseUrl: 'http://127.0.0.1:3000',
        signingSecret: 'imports-test-secret-0123456789abcdefgh',
      }),
      photos: new HttpImportPhotoFetcher({ allowLocalHttp: true }),
      photoJobs: jobs,
      logger,
    };
    accountId = await insertAccount(db);
    ({ id: userId } = await db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `imports-${accountId}` })
      .returning('id')
      .executeTakeFirstOrThrow());
  });

  async function link(marketplace: AutomatedMarketplace): Promise<string> {
    const profile = automationProfile(marketplace);
    const domain = profile.cookieDomains[0] ?? '.example.com';
    const { connectionId } = await linkAutomationSession(
      db,
      { vault, profile },
      {
        accountId,
        marketplace,
        runsOn: 'cloud',
        cookies: [
          {
            name: 'session',
            value: 'signed-in',
            domain,
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
        ],
      },
    );
    return connectionId;
  }

  function listing(
    id: string,
    overrides: Partial<ListedListing> = {},
    details: Partial<ListedListing['details']> = {},
  ): ListedListing {
    return {
      found: true,
      externalListingId: id,
      externalUrl: `https://marketplace.test/${id}`,
      status: 'active',
      title: 'Floral maxi dress',
      description: 'Worn once. Fits like a small.',
      priceCents: 3400,
      currency: 'USD',
      revision: 1_761_000_000_000,
      refreshedAt: null,
      ...overrides,
      details: {
        photoUrls: [`${cdn}/media/${id}-front.jpg`, `${cdn}/media/${id}-back.jpg`],
        brand: 'Free People',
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
  }

  /** An import of `listings` on `marketplace` whose pages are all read. */
  async function imported(
    marketplace: AutomatedMarketplace,
    listings: ListedListing[],
  ): Promise<string> {
    const connectionId = await link(marketplace);
    const { id } = await db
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
      await db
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
  }

  async function settled(importId: string) {
    await applyListingImport(deps, { accountId, importId });
    const row = await db
      .selectFrom('listing_import')
      .selectAll()
      .where('id', '=', importId)
      .executeTakeFirstOrThrow();
    const entries = await db
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('import_id', '=', importId)
      .orderBy('external_listing_id')
      .execute();
    return { row, entries };
  }

  async function items() {
    return db
      .selectFrom('inventory_item')
      .selectAll()
      .where('account_id', '=', accountId)
      .execute();
  }

  async function listingsOf(itemId: string) {
    return db
      .selectFrom('marketplace_listing')
      .selectAll()
      .where('account_id', '=', accountId)
      .where('item_id', '=', itemId)
      .orderBy('marketplace')
      .execute();
  }

  it('imports each listing as an item already listed there, with its photos and details', async () => {
    const importId = await imported('depop', [
      listing(
        'dress-1',
        // Marked down on Depop from $40.00.
        { title: null, description: 'Floral maxi dress, worn once.\nFits like a small.' },
        {
          categoryRef: 'Women > Dresses > Casual dresses',
          categoryPath: ['Women', 'Dresses', 'Casual dresses'],
          colors: ['pink', 'cream'],
          originalPriceCents: 4000,
        },
      ),
    ]);
    const { row, entries } = await settled(importId);
    expect(row).toMatchObject({
      status: 'finished',
      imported: 1,
      merged: 0,
      needs_you: 0,
      failed: 0,
    });
    expect(importWords(row)).toEqual({ progress: 'Done', summary: 'From Depop: 1 new item' });
    const [item] = await items();
    expect(item).toMatchObject({
      status: 'listed',
      title: 'Floral maxi dress, worn once.',
      description: 'Floral maxi dress, worn once.\nFits like a small.',
      brand: 'Free People',
      category: 'clothing/dresses/dresses',
      department: 'women',
      size_label: 'S',
      size_system: 'letter',
      condition: 'pre_owned_excellent',
      colors: ['pink', 'cream'],
      // Never a sale price: the item lists elsewhere at the price before the markdown.
      list_price_cents: 4000,
    });
    expect(item?.field_provenance).toMatchObject({
      title: 'marketplace',
      colors: 'marketplace',
      listPrice: 'marketplace',
    });
    expect(entries).toMatchObject([{ outcome: 'imported', item_id: item?.id }]);
    const photos = await db
      .selectFrom('photo')
      .selectAll()
      .where('item_id', '=', item?.id ?? '')
      .orderBy('position')
      .execute();
    expect(photos.map((photo) => [photo.position, photo.role, photo.status])).toEqual([
      [0, 'front', 'processing'],
      [1, 'detail', 'processing'],
    ]);
    expect(photos.every((photo) => photo.width === 256 && photo.phash !== null)).toBe(true);
    expect(photoJobs.map((job) => job.photoId).sort()).toEqual(
      photos.map((photo) => photo.id).sort(),
    );
    expect(await deps.storage.get(photos[0]?.storage_key ?? '')).toBeDefined();
    const [listed] = await listingsOf(item?.id ?? '');
    expect(listed).toMatchObject({
      marketplace: 'depop',
      status: 'active',
      external_listing_id: 'dress-1',
      external_url: 'https://marketplace.test/dress-1',
      // The price the listing shows on Depop now.
      price_cents: 3400,
      category_ref: 'Women > Dresses > Casual dresses',
      remote_revision: 1_761_000_000_000,
    });
    // The import's read is the listing's read-back.
    expect(listed?.last_verified_at).toBeInstanceOf(Date);
    expect(listed?.remote_snapshot).toMatchObject({
      externalListingId: 'dress-1',
      status: 'active',
    });
    const audit = await db
      .selectFrom('audit_log')
      .selectAll()
      .where('item_id', '=', item?.id ?? '')
      .execute();
    expect(audit).toMatchObject([{ actor_kind: 'marketplace', action: 'item.imported' }]);
  });

  it('adds the same item on another marketplace to it, by its SKU line or its title and photos', async () => {
    await settled(
      await imported('depop', [listing('dress-1'), listing('scarf-1', { title: 'Wool scarf' })]),
    );
    const [dress] = (await items()).filter((item) => item.title === 'Floral maxi dress');
    // On Poshmark: the dress's own photo with a title that adds words, and a listing whose SKU
    // line names the scarf.
    const scarf = (await items()).find((item) => item.title === 'Wool scarf');
    const { row, entries } = await settled(
      await imported('poshmark', [
        listing(
          'posh-dress',
          { title: 'Free People floral maxi dress S' },
          {
            photoUrls: [`${cdn}/media/dress-1-front.jpg`],
          },
        ),
        listing(
          'posh-scarf',
          { title: 'Cozy knit' },
          { sku: scarf?.sku ?? '', photoUrls: [`${cdn}/media/other.jpg`] },
        ),
      ]),
    );
    expect(row).toMatchObject({ status: 'finished', imported: 0, merged: 2 });
    expect(importWords(row).summary).toBe('From Poshmark: 2 matched to items you already have');
    expect(entries.map((entry) => [entry.external_listing_id, entry.outcome, entry.match])).toEqual(
      [
        ['posh-dress', 'merged', 'title_photos'],
        ['posh-scarf', 'merged', 'sku'],
      ],
    );
    expect(await items()).toHaveLength(2);
    expect((await listingsOf(dress?.id ?? '')).map((found) => found.marketplace)).toEqual([
      'depop',
      'poshmark',
    ]);
    // Merging adds the listing; the item keeps its own details and photos.
    const [after] = (await items()).filter((item) => item.id === dress?.id);
    expect(after?.title).toBe('Floral maxi dress');
  });

  it("asks when unsure, and settles each question by the seller's answer", async () => {
    await settled(
      await imported('depop', [
        listing('dress-1'),
        listing('dress-2', { title: 'Linen shirt dress' }),
      ]),
    );
    const [dress] = (await items()).filter((item) => item.title === 'Floral maxi dress');
    const importId = await imported('mercari', [
      // The dress's photo, another title: maybe the dress.
      listing(
        'm-1',
        { title: 'Summer sundress' },
        { photoUrls: [`${cdn}/media/dress-1-front.jpg`] },
      ),
      listing('m-2', { title: 'Beach cover up' }, { photoUrls: [`${cdn}/media/dress-1-back.jpg`] }),
      listing(
        'm-3',
        { title: 'Garden party frock' },
        { photoUrls: [`${cdn}/media/dress-1-front.jpg`] },
      ),
    ]);
    const first = await settled(importId);
    expect(first.row).toMatchObject({ status: 'finished', needs_you: 3 });
    expect(importWords(first.row).summary).toBe('From Mercari: 3 need your answer');
    const [same, different, skipped] = first.entries;
    expect(same?.candidates).toEqual([{ itemId: dress?.id, reason: 'photo' }]);

    const question = (entryId: string) => ({ accountId, userId, importId, entryId });
    await answerImportQuestion(db, question(same?.id ?? ''), {
      answer: 'same_item',
      itemId: dress?.id ?? '',
    });
    await answerImportQuestion(db, question(skipped?.id ?? ''), { answer: 'skip' });
    await answerImportQuestion(db, question(different?.id ?? ''), { answer: 'new_item' });
    await expect(
      answerImportQuestion(db, question(skipped?.id ?? ''), { answer: 'skip' }),
    ).rejects.toThrow('already answered');
    // The new item is imported by the worker, with its photos.
    const second = await settled(importId);
    expect(second.row).toMatchObject({ status: 'finished', imported: 1, merged: 1, needs_you: 0 });
    expect(
      second.entries.map((entry) => [entry.external_listing_id, entry.outcome, entry.match]),
    ).toEqual([
      ['m-1', 'merged', 'seller'],
      ['m-2', 'imported', null],
      ['m-3', 'skipped', null],
    ]);
    expect((await listingsOf(dress?.id ?? '')).map((found) => found.marketplace)).toEqual([
      'depop',
      'mercari',
    ]);
    expect(await items()).toHaveLength(3);
  });

  it('leaves a listing Listora already has as it is, so importing again changes nothing', async () => {
    const listings = [listing('dress-1')];
    await settled(await imported('depop', listings));
    const before = await items();
    const { row, entries } = await settled(await imported('depop', listings));
    expect(row).toMatchObject({ status: 'finished', imported: 0, already_listed: 1 });
    expect(importWords(row).summary).toBe('From Depop: 1 already in Listora');
    expect(entries[0]?.item_id).toBe(before[0]?.id);
    expect(await items()).toHaveLength(1);
  });

  it('settles a listing read from the list alone as already listed, and never imports one Listora no longer has', async () => {
    await settled(await imported('depop', [listing('dress-1')]));
    // Read from the list because Listora held both when the page was read; dress-2 is gone
    // from Listora by the time it settles.
    const fromList = (id: string) =>
      listing(id, { description: null, fromList: true }, { photoUrls: [], brand: null });
    const { row, entries } = await settled(
      await imported('depop', [fromList('dress-1'), fromList('dress-2')]),
    );
    expect(row).toMatchObject({ status: 'finished', imported: 0, already_listed: 1, failed: 1 });
    expect(entries.map((entry) => [entry.external_listing_id, entry.outcome])).toEqual([
      ['dress-1', 'already_listed'],
      ['dress-2', 'failed'],
    ]);
    expect(entries[1]?.error_message).toBe(
      'This listing left Listora while it was read. Import again to bring it back.',
    );
    expect(await items()).toHaveLength(1);
  });

  it('takes the title, text, and code line she changed on the shop into the listing Listora holds, and nothing of the item', async () => {
    // A coat she listed on Depop by hand under JR015; Listora read it and made the item.
    const coat = (overrides: Partial<ListedListing> = {}, sku: string | null = 'JR015') =>
      listing(
        'coat-1',
        { title: 'Wool coat', description: 'Camel wool coat.\n\nSKU: JR015', ...overrides },
        { sku },
      );
    await settled(await imported('depop', [coat()]));
    const [item] = await items();
    if (item === undefined) throw new Error('no item');
    expect(item.client_code).toBe('JR015');
    // She gave the item the code on its tag, JR014; the posted listing keeps its line.
    await db
      .updateTable('inventory_item')
      .set({ client_code: 'JR014' })
      .where('id', '=', item.id)
      .execute();
    const client = await db
      .selectFrom('client')
      .select(['id', 'code_letters'])
      .where('account_id', '=', accountId)
      .executeTakeFirstOrThrow();
    const nextCode = async () => (await nextClientCodes(db, accountId, [client])).get(client.id);
    const held = async () => (await listingsOf(item.id))[0];
    /** Everything she set up: her items and clients, whole. */
    const setup = async () => ({
      items: await db.selectFrom('inventory_item').selectAll().orderBy('id').execute(),
      clients: await db.selectFrom('client').selectAll().orderBy('id').execute(),
    });
    const hers = await setup();
    // The old line holds JR015, so the next code passes over it.
    expect(await nextCode()).toBe('JR016');

    // Her task about that line, as the code change left it (`followItemCodeChanges`).
    const heldListing = await held();
    const task = await db
      .insertInto('user_task')
      .values({
        account_id: accountId,
        kind: 'edit_manually',
        item_id: item.id,
        listing_id: heldListing?.id ?? '',
        payload: jsonb({ ask: CORRECT_CODE_LINE, shows: 'JR015', code: 'JR014' }),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const taskStatus = async () =>
      (
        await db
          .selectFrom('user_task')
          .select(['status', 'completed_at'])
          .where('id', '=', task.id)
          .executeTakeFirstOrThrow()
      ).status;

    // Read again as it was: the listing's words stay, and so does the task.
    await settled(await imported('depop', [coat({ fromList: true })]));
    expect(await taskStatus()).toBe('open');
    expect(await held()).toMatchObject({
      title: 'Wool coat',
      description: 'Camel wool coat.',
      external_sku: 'JR015',
    });
    expect(await nextCode()).toBe('JR016');

    // She corrects the listing in the Depop app: a new title, new text, and the code line.
    const corrected = coat(
      {
        fromList: true,
        title: 'Camel wool coat',
        description: 'Camel wool coat, lined.\n\nSKU: JR014',
        revision: 1_762_000_000_000,
      },
      'JR014',
    );
    const { row } = await settled(await imported('depop', [corrected]));
    expect(row).toMatchObject({ status: 'finished', imported: 0, already_listed: 1 });
    expect(await held()).toMatchObject({
      status: 'active',
      title: 'Camel wool coat',
      description: 'Camel wool coat, lined.',
      external_sku: 'JR014',
    });
    // Her items and clients are the rows they were, and JR015 is free again.
    expect(await setup()).toEqual(hers);
    expect(await nextCode()).toBe('JR015');
    // The shop no longer shows the old code, so her task closed by itself.
    expect(await taskStatus()).toBe('done');
    const history = await db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('account_id', '=', accountId)
      .where('item_id', '=', item.id)
      .where('action', '=', 'listing.changed_on_shop')
      .execute();
    expect(history).toEqual([
      {
        action: 'listing.changed_on_shop',
        changes: expect.objectContaining({
          marketplace: 'depop',
          changed: ['title', 'description', 'codeLine'],
        }) as unknown,
      },
    ]);

    // A title Listora keeps of its own (the one it posts the listing with) is not the shop's:
    // it stays, while the text, which is the shop's, follows.
    await db
      .updateTable('marketplace_listing')
      .set({ title: 'The title Listora posts' })
      .where('item_id', '=', item.id)
      .execute();
    const again = coat(
      {
        fromList: true,
        title: 'Camel coat, wool',
        description: 'Camel wool coat, fully lined.\n\nSKU: JR014',
        revision: 1_763_000_000_000,
      },
      'JR014',
    );
    await settled(await imported('depop', [again]));
    expect(await held()).toMatchObject({
      title: 'The title Listora posts',
      description: 'Camel wool coat, fully lined.',
      external_sku: 'JR014',
    });

    // A change she made in Listora that has not reached the shop is not replaced.
    await db
      .updateTable('marketplace_listing')
      .set({ desired_version: sql<number>`applied_version + 1` })
      .where('item_id', '=', item.id)
      .execute();
    await settled(
      await imported('depop', [
        coat({ fromList: true, description: 'Another text.', revision: 1_764_000_000_000 }, null),
      ]),
    );
    expect((await held())?.description).toBe('Camel wool coat, fully lined.');
    expect((await held())?.external_sku).toBe('JR014');
    await db
      .updateTable('marketplace_listing')
      .set({ desired_version: sql<number>`applied_version` })
      .where('item_id', '=', item.id)
      .execute();

    // A list that shows no text says nothing of the text or its code line: both stay.
    await settled(
      await imported('depop', [
        coat({ fromList: true, description: null, revision: 1_765_000_000_000 }, null),
      ]),
    );
    expect(await held()).toMatchObject({
      description: 'Camel wool coat, fully lined.',
      external_sku: 'JR014',
    });

    // She takes the code line out of the Depop text: the listing holds no code any more.
    await settled(
      await imported('depop', [
        coat(
          {
            fromList: true,
            description: 'Camel wool coat, fully lined.',
            revision: 1_766_000_000_000,
          },
          null,
        ),
      ]),
    );
    expect((await held())?.external_sku).toBeNull();
    expect(await setup()).toEqual(hers);
  });

  it("keeps the code Listora holds in Poshmark's own SKU field, which a listing's text never shows", async () => {
    // A blouse Listora posted on Poshmark: its code is in Poshmark's SKU field, not in its text.
    const blouse = (description: string, revision: number, fromList = true) =>
      listing('blouse-1', { title: 'Silk blouse', description, revision, fromList });
    await settled(
      await imported('poshmark', [blouse('Ivory silk blouse.', 1_761_000_000_000, false)]),
    );
    const [item] = await items();
    if (item === undefined) throw new Error('no item');
    await db
      .updateTable('marketplace_listing')
      .set({ external_sku: 'JR020' })
      .where('item_id', '=', item.id)
      .execute();
    // She changes the text on Poshmark: the text follows, and the code stays.
    await settled(
      await imported('poshmark', [blouse('Ivory silk blouse, worn once.', 1_762_000_000_000)]),
    );
    expect((await listingsOf(item.id))[0]).toMatchObject({
      description: 'Ivory silk blouse, worn once.',
      external_sku: 'JR020',
    });
    // A code line she writes into the text herself is the listing's line from then on, and
    // when she takes it out again the listing holds none.
    await settled(
      await imported('poshmark', [
        listing(
          'blouse-1',
          {
            title: 'Silk blouse',
            description: 'Ivory silk blouse, worn once.\n\nSKU: JR019',
            revision: 1_763_000_000_000,
            fromList: true,
          },
          { sku: 'JR019' },
        ),
      ]),
    );
    expect((await listingsOf(item.id))[0]?.external_sku).toBe('JR019');
    await settled(
      await imported('poshmark', [blouse('Ivory silk blouse, worn once.', 1_764_000_000_000)]),
    );
    expect((await listingsOf(item.id))[0]?.external_sku).toBeNull();
  });

  it("recognises a listing Listora holds without its id on the shop by its code line or its item's code: it takes the shop's id, never a second item, and several are hers to tell apart", async () => {
    // Her client and four garments Listora holds as listed on Depop, copied from an earlier
    // server with no id on the shop. Each listing was posted under a code six higher than the
    // code its item has now.
    const client = await db
      .insertInto('client')
      .values({
        account_id: accountId,
        number: 1,
        name: 'Invented',
        code_letters: 'TW',
        color: 'teal',
      })
      .returning(['id', 'code_letters'])
      .executeTakeFirstOrThrow();
    const garment = async (code: string, line: string) => {
      const item = await createInventoryItem(db, accountId, {
        title: `Invented garment ${code}`,
        status: 'listed',
        ownership: 'client',
        client_id: client.id,
        client_code: code,
      });
      const row = await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: item.id,
          marketplace: 'depop',
          status: 'active',
          external_sku: line,
          title: `Invented garment ${code}`,
          description: 'The text Listora posted it with.',
          price_cents: 3000,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { itemId: item.id, listingId: row.id };
    };
    const ten = await garment('TW010', 'TW016');
    const eleven = await garment('TW011', 'TW017');
    const twelve = await garment('TW012', 'TW018');
    const thirteen = await garment('TW013', 'TW018');
    const setup = async () => ({
      items: await db.selectFrom('inventory_item').selectAll().orderBy('id').execute(),
      clients: await db.selectFrom('client').selectAll().orderBy('id').execute(),
    });
    const hers = await setup();
    const row = (listingId: string) =>
      db
        .selectFrom('marketplace_listing')
        .select([
          'external_listing_id',
          'external_sku',
          'status',
          'connection_id',
          'price_cents',
          'description',
        ])
        .where('id', '=', listingId)
        .executeTakeFirstOrThrow();
    const shown = (id: string, description: string, sku: string | null) =>
      listing(id, { title: null, description, priceCents: 3200 }, { sku });
    const nextCode = async () => (await nextClientCodes(db, accountId, [client])).get(client.id);
    // Her items have TW010 to TW013; the old lines hold TW016 to TW018 besides.
    expect(await nextCode()).toBe('TW014');
    const heldOnly = async () =>
      (await clientCodeHolders(db, accountId, client))
        .filter((holder) => holder.held === 'listing')
        .map((holder) => holder.number);
    expect(await heldOnly()).toEqual([16, 17, 18, 18]);

    const importId = await imported('depop', [
      // Still as posted: its line is the held listing's own.
      shown('d-ten', 'Shirt.\n\nSKU: TW016', 'TW016'),
      // She corrected the line already: it now reads her item's code.
      shown('d-eleven', 'Skirt.\n\nSKU: TW011', 'TW011'),
      // Its line is on two held listings: Listora cannot tell which, and asks.
      shown('d-twelve', 'Coat.\n\nSKU: TW018', 'TW018'),
    ]);
    const first = await settled(importId);
    expect(
      first.entries.map((entry) => [entry.external_listing_id, entry.outcome, entry.item_id]),
    ).toEqual([
      ['d-eleven', 'already_listed', eleven.itemId],
      ['d-ten', 'already_listed', ten.itemId],
      ['d-twelve', 'needs_you', null],
    ]);
    // Each recognised listing has the shop's id, its price, and the line its text shows now;
    // the words Listora posted it with stay.
    expect(await row(ten.listingId)).toMatchObject({
      external_listing_id: 'd-ten',
      external_sku: 'TW016',
      status: 'active',
      price_cents: 3200,
      description: 'The text Listora posted it with.',
    });
    expect((await row(ten.listingId)).connection_id).not.toBeNull();
    expect(await row(eleven.listingId)).toMatchObject({
      external_listing_id: 'd-eleven',
      external_sku: 'TW011',
    });
    // No second item and no second listing, and her items and client are the rows they were.
    expect(await setup()).toEqual(hers);
    expect(
      await db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('account_id', '=', accountId)
        .execute(),
    ).toHaveLength(4);
    // The one she is asked about names both items.
    const asked = first.entries.find((entry) => entry.external_listing_id === 'd-twelve');
    expect(
      (asked?.candidates as { itemId: string }[]).map((candidate) => candidate.itemId).sort(),
    ).toEqual([twelve.itemId, thirteen.itemId].sort());

    // "It is that item": the held listing of the item she names takes the shop's id.
    await answerImportQuestion(
      db,
      { accountId, userId, importId, entryId: asked?.id ?? '' },
      { answer: 'same_item', itemId: thirteen.itemId },
    );
    expect(await row(thirteen.listingId)).toMatchObject({
      external_listing_id: 'd-twelve',
      external_sku: 'TW018',
    });
    expect((await row(twelve.listingId)).external_listing_id).toBeNull();
    expect(await setup()).toEqual(hers);
    const history = await db
      .selectFrom('audit_log')
      .select(['item_id', 'actor_kind', 'changes'])
      .where('account_id', '=', accountId)
      .where('action', '=', 'listing.recognised')
      .orderBy('id')
      .execute();
    expect(
      history.map((line) => [line.item_id, line.actor_kind, (line.changes as { by: string }).by]),
    ).toEqual(
      expect.arrayContaining([
        [ten.itemId, 'marketplace', 'code_line'],
        [eleven.itemId, 'marketplace', 'item_code'],
        [thirteen.itemId, 'user', 'seller'],
      ]),
    );
    // The corrected line freed TW017.
    expect(await heldOnly()).toEqual([16, 18, 18]);
    // The next sync reads the recognised listings by their id, and a line she corrects then
    // is taken too.
    const again = await settled(
      await imported('depop', [
        { ...shown('d-ten', 'Shirt.\n\nSKU: TW010', 'TW010'), fromList: true },
        { ...shown('d-eleven', 'Skirt.\n\nSKU: TW011', 'TW011'), fromList: true },
      ]),
    );
    expect(again.entries.map((entry) => entry.outcome)).toEqual([
      'already_listed',
      'already_listed',
    ]);
    expect((await row(ten.listingId)).external_sku).toBe('TW010');
    expect(await heldOnly()).toEqual([18, 18]);
    expect(await setup()).toEqual(hers);
  });

  it('her sequence: a shop listing that shows the code its held listing went up under settles onto that listing, however the shop writes the code, and no second item is made', async () => {
    // Two garments she renumbered after posting them on Depop by hand: the items have TW010
    // and TW011, their Depop listings (no shop id) still store TW016 and TW017, and the text
    // on Depop shows those codes on a line of their own, not as a `SKU:` line.
    const client = await db
      .insertInto('client')
      .values({
        account_id: accountId,
        number: 1,
        name: 'Invented',
        code_letters: 'TW',
        color: 'teal',
      })
      .returning(['id', 'code_letters'])
      .executeTakeFirstOrThrow();
    const garment = async (code: string, depopLine: string, poshmarkLine: string) => {
      const item = await createInventoryItem(db, accountId, {
        title: `Invented garment ${code}`,
        status: 'listed',
        ownership: 'client',
        client_id: client.id,
        client_code: code,
      });
      for (const [marketplace, line, id] of [
        ['depop', depopLine, null],
        ['poshmark', poshmarkLine, `p-${code}`],
      ] as const) {
        await db
          .insertInto('marketplace_listing')
          .values({
            account_id: accountId,
            item_id: item.id,
            marketplace,
            status: 'active',
            external_listing_id: id,
            external_sku: line,
            title: `Invented garment ${code}`,
            description: 'The text Listora posted it with.',
            price_cents: 3000,
          })
          .execute();
      }
      return item.id;
    };
    // One whose Poshmark listing stores the item's code, one whose Poshmark listing still
    // stores the old one: it made a second item either way.
    const ten = await garment('TW010', 'TW016', 'TW010');
    const eleven = await garment('TW011', 'TW017', 'TW017');
    const setup = async () => ({
      items: await db.selectFrom('inventory_item').selectAll().orderBy('id').execute(),
      clients: await db.selectFrom('client').selectAll().orderBy('id').execute(),
    });
    const hers = await setup();
    const shown = (id: string, description: string) =>
      listing(id, { title: null, description, priceCents: 3200 }, { sku: null });
    const { entries } = await settled(
      await imported('depop', [
        shown('d-ten', 'Shirt, worn twice.\n\nTW016'),
        shown('d-eleven', 'Skirt, lined.\n\nTW017'),
      ]),
    );
    // Each is the listing Listora already holds: no new item, no question.
    expect(
      entries.map((entry) => [entry.external_listing_id, entry.outcome, entry.item_id]),
    ).toEqual([
      ['d-eleven', 'already_listed', eleven],
      ['d-ten', 'already_listed', ten],
    ]);
    expect(await setup()).toEqual(hers);
    const depop = await db
      .selectFrom('marketplace_listing')
      .select(['item_id', 'external_listing_id', 'status'])
      .where('account_id', '=', accountId)
      .where('marketplace', '=', 'depop')
      .orderBy('external_listing_id')
      .execute();
    expect(depop).toEqual([
      { item_id: eleven, external_listing_id: 'd-eleven', status: 'active' },
      { item_id: ten, external_listing_id: 'd-ten', status: 'active' },
    ]);
  });

  it("her account today: two held listings store one code. The shop's text says which a listing is, else she is asked; the old ones heal when their descriptions show their items' codes; and she is never offered a pair for an item she made herself", async () => {
    // The item coded TW010 still holds a Depop listing (no shop id) that stores TW016, the code
    // it went up under. Since then she made a new garment, typed TW016 on it, and posted it on
    // Depop by hand: its own held listing stores TW016 too. The same for TW011 and TW017.
    const client = await db
      .insertInto('client')
      .values({
        account_id: accountId,
        number: 1,
        name: 'Invented',
        code_letters: 'TW',
        color: 'teal',
      })
      .returning(['id', 'code_letters'])
      .executeTakeFirstOrThrow();
    const garment = async (code: string, stored: string, text: string, at: string) => {
      const item = await createInventoryItem(db, accountId, {
        title: `Invented garment ${code}`,
        status: 'listed',
        ownership: 'client',
        client_id: client.id,
        client_code: code,
        created_at: new Date(at),
      });
      // She made it herself.
      await db
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          item_id: item.id,
          actor_kind: 'user',
          action: 'item.created',
          changes: jsonb({ ownership: 'client', clientNumber: 1 }),
        })
        .execute();
      await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: item.id,
          marketplace: 'depop',
          status: 'active',
          external_sku: stored,
          title: `Invented garment ${code}`,
          description: text,
          price_cents: 3000,
        })
        .execute();
      return item.id;
    };
    const ten = await garment('TW010', 'TW016', 'Shirt, worn twice.', '2026-12-16T22:37:00Z');
    const eleven = await garment('TW011', 'TW017', 'Skirt, lined.', '2026-12-16T22:37:01Z');
    const sixteen = await garment('TW016', 'TW016', 'Coat, wool.', '2026-12-17T17:15:00Z');
    const seventeen = await garment('TW017', 'TW017', 'Hat, felt.', '2026-12-17T17:15:01Z');
    const hers = await db.selectFrom('inventory_item').selectAll().orderBy('id').execute();
    const shown = (id: string, description: string) =>
      listing(id, { title: null, description, priceCents: 3200 }, { sku: null });
    const depop = async () =>
      new Map(
        (
          await db
            .selectFrom('marketplace_listing')
            .select(['item_id', 'external_listing_id', 'external_sku'])
            .where('account_id', '=', accountId)
            .execute()
        ).map((row) => [row.item_id, [row.external_listing_id, row.external_sku]]),
      );

    // Both Depop listings that show TW016, the older garment's first: each is the held listing
    // whose text it has, whatever order they are read in. No question, no new item.
    const first = await settled(
      await imported('depop', [
        shown('d-shirt', 'Shirt, worn twice.\n\nTW016'),
        shown('d-coat', 'Coat,  wool.\n\nSKU TW016'),
      ]),
    );
    expect(
      first.entries.map((entry) => [entry.external_listing_id, entry.outcome, entry.item_id]),
    ).toEqual([
      ['d-coat', 'already_listed', sixteen],
      ['d-shirt', 'already_listed', ten],
    ]);
    // Each took its shop's id; on Depop a text with no `SKU:` line holds no code any more, so
    // TW016 is no listing's and blocks nothing.
    expect((await depop()).get(ten)).toEqual(['d-shirt', null]);
    expect((await depop()).get(sixteen)).toEqual(['d-coat', null]);

    // A Depop listing that shows TW017 with words neither held listing has: Listora cannot
    // tell which garment it is, so she is asked, with both items; nothing is attached.
    const second = await settled(
      await imported('depop', [shown('d-unknown', 'Rewritten by hand on the shop.\n\nTW017')]),
    );
    const asked = second.entries[0];
    expect(asked?.outcome).toBe('needs_you');
    expect(
      (asked?.candidates as { itemId: string }[]).map((candidate) => candidate.itemId).sort(),
    ).toEqual([eleven, seventeen].sort());
    expect((await depop()).get(eleven)).toEqual([null, 'TW017']);
    expect((await depop()).get(seventeen)).toEqual([null, 'TW017']);

    // She corrects the older garment's description on Depop to its item's code: the next read
    // settles it onto that item's held listing, which no longer stores TW017.
    const third = await settled(
      await imported('depop', [shown('d-skirt', 'Skirt, lined.\n\nTW011')]),
    );
    expect(third.entries.map((entry) => [entry.outcome, entry.item_id])).toEqual([
      ['already_listed', eleven],
    ]);
    expect((await depop()).get(eleven)).toEqual(['d-skirt', null]);
    // Then the listing that shows TW017 can only be the new garment's.
    const fourth = await settled(
      await imported('depop', [shown('d-hat', 'Rewritten by hand on the shop.\n\nTW017')]),
    );
    expect(fourth.entries.map((entry) => [entry.outcome, entry.item_id])).toEqual([
      ['already_listed', seventeen],
    ]);

    // Read again by their ids: these are four garments she made, so she is never asked whether
    // two of them are one, and her items are the rows they were.
    const again = await settled(
      await imported(
        'depop',
        ['d-shirt', 'd-coat', 'd-skirt', 'd-hat'].map((id) => ({
          ...shown(id, 'As it was.'),
          fromList: true,
        })),
      ),
    );
    expect(again.entries.map((entry) => entry.outcome)).toEqual([
      'already_listed',
      'already_listed',
      'already_listed',
      'already_listed',
    ]);
    expect(
      await db
        .selectFrom('import_double')
        .select('id')
        .where('account_id', '=', accountId)
        .execute(),
    ).toEqual([]);
    expect(await db.selectFrom('inventory_item').selectAll().orderBy('id').execute()).toEqual(hers);
  });

  describe('a listing she posted on Depop by hand, whose text shows no code', () => {
    const WORDS = 'Cropped denim jacket in a light wash, with brass buttons and two chest pockets.';

    async function tw() {
      return db
        .insertInto('client')
        .values({
          account_id: accountId,
          number: 1,
          name: 'Invented',
          code_letters: 'TW',
          color: 'teal',
        })
        .returning(['id', 'code_letters'])
        .executeTakeFirstOrThrow();
    }

    /** An item she made for the client, with the Depop listing she posted by hand: no shop id. */
    async function hers(clientId: string, code: string, words: string, at: string) {
      const item = await createInventoryItem(db, accountId, {
        title: `Invented garment ${code}`,
        status: 'listed',
        ownership: 'client',
        client_id: clientId,
        client_code: code,
        created_at: new Date(at),
      });
      await db
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          item_id: item.id,
          actor_kind: 'user',
          action: 'item.created',
          changes: jsonb({ ownership: 'client', clientNumber: 1 }),
        })
        .execute();
      const held = await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: item.id,
          marketplace: 'depop',
          status: 'active',
          external_sku: code,
          title: `Invented garment ${code}`,
          description: words,
          price_cents: 3000,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { itemId: item.id, heldId: held.id };
    }

    const everyItem = () => db.selectFrom('inventory_item').selectAll().orderBy('id').execute();
    const shown = (id: string, description: string) =>
      listing(id, { title: null, description, priceCents: 3200 }, { sku: null });

    /** She confirmed then that she posted the held listing by hand. */
    const confirmed = async (heldId: string, at: string) =>
      db
        .updateTable('marketplace_listing')
        .set({ user_confirmed_at: new Date(at) })
        .where('id', '=', heldId)
        .execute();

    /** A second copy an import made of a shop listing, which came into Listora then. */
    async function copyOn(depop: string, shopId: string, words: string, cameIn: string) {
      const copy = await createInventoryItem(db, accountId, {
        title: 'Invented copy',
        status: 'listed',
        ownership: 'own',
        created_at: new Date(cameIn),
      });
      await db
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          item_id: copy.id,
          actor_kind: 'marketplace',
          action: 'item.imported',
          changes: jsonb({ marketplace: 'depop' }),
        })
        .execute();
      await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: copy.id,
          marketplace: 'depop',
          connection_id: depop,
          status: 'active',
          external_listing_id: shopId,
          title: null,
          description: words,
          price_cents: 2600,
          listed_at: new Date(cameIn),
        })
        .execute();
      return copy.id;
    }

    /** An import reads the shop listing, with those words: how its entry settles. */
    const read = async (shopId: string, words: string) => {
      const importId = await imported('depop', [{ ...shown(shopId, words), fromList: true }]);
      return (await settled(importId)).entries[0];
    };

    /** The server's sentence under an item of a question, as the app shows it. */
    const wordsUnder = async (
      entry: Parameters<typeof questionWords>[0] & { import_id: string },
      candidate: Parameters<typeof questionWords>[1],
    ) =>
      questionWords(
        entry,
        candidate,
        await questionFacts(db, { accountId, importId: entry.import_id }, [candidate.itemId]),
      );

    const pairs = () =>
      db
        .selectFrom('import_double')
        .select(['item_id', 'candidate_item_id', 'reason', 'answer'])
        .where('account_id', '=', accountId)
        .orderBy('created_at')
        .orderBy('id')
        .execute();

    it('settles onto the one listing Listora holds with the same words, and makes no second item; with two such, or words only nearly the same, she is asked and nothing is guessed', async () => {
      const client = await tw();
      const jacket = await hers(client.id, 'TW021', WORDS, '2026-12-17T17:15:00Z');
      const twinA = await hers(
        client.id,
        'TW022',
        'Black cotton tee, size M, worn once.',
        '2026-12-17T17:15:01Z',
      );
      const twinB = await hers(
        client.id,
        'TW023',
        'Black cotton tee, size M, worn once.',
        '2026-12-17T17:15:02Z',
      );
      const skirt = await hers(
        client.id,
        'TW024',
        'Pleated plaid wool skirt with a side zip, fully lined, knee length.',
        '2026-12-17T17:15:03Z',
      );
      const before = await everyItem();

      const { entries } = await settled(
        await imported('depop', [
          // The very words, spaced and cased as Depop shows them.
          shown('d-jacket', `  ${WORDS.toUpperCase()}\n`),
          // Two held listings have these words.
          shown('d-tee', 'Black cotton tee, size M, worn once.'),
          // Nearly the words of one held listing: she added a sentence on the shop.
          shown(
            'd-skirt',
            'Pleated plaid wool skirt with a side zip, fully lined, knee length. Ships tomorrow!',
          ),
        ]),
      );
      const outcome = new Map(
        entries.map((entry) => [
          entry.external_listing_id,
          [
            entry.outcome,
            entry.item_id,
            (entry.candidates as { itemId: string; reason: string }[])
              .map((candidate) => `${candidate.itemId} ${candidate.reason}`)
              .sort(),
          ],
        ]),
      );
      expect(outcome.get('d-jacket')).toEqual(['already_listed', jacket.itemId, []]);
      expect(outcome.get('d-tee')).toEqual([
        'needs_you',
        null,
        [`${twinA.itemId} title`, `${twinB.itemId} title`].sort(),
      ]);
      expect(outcome.get('d-skirt')).toEqual(['needs_you', null, [`${skirt.itemId} title`]]);
      // Under the item, the question says that this may be the listing she posted herself,
      // never that the item has a listing for sale there already: choosing it is the answer.
      const skirtQuestion = entries.find((entry) => entry.external_listing_id === 'd-skirt');
      expect(skirtQuestion).toBeDefined();
      if (skirtQuestion !== undefined) {
        expect(await wordsUnder(skirtQuestion, { itemId: skirt.itemId, reason: 'title' })).toBe(
          'The title is the same or nearly. You posted this item on Depop yourself, and this may be that listing. Tap it if it is: no second listing is made. Nothing changes on Depop.',
        );
      }
      // No second item was made, and the items she made are the rows they were.
      expect(await everyItem()).toEqual(before);
      // Only the jacket's held listing took a shop id.
      const ids = await db
        .selectFrom('marketplace_listing')
        .select(['id', 'external_listing_id'])
        .where('account_id', '=', accountId)
        .execute();
      expect(ids.filter((row) => row.external_listing_id !== null)).toEqual([
        { id: jacket.heldId, external_listing_id: 'd-jacket' },
      ]);
    });

    it('offers a second copy already made to her as a question, changes nothing until she taps, and her "same item" keeps the item she made, moves a sale recorded on the copy to it, and sends nothing to a shop', async () => {
      const client = await tw();
      const first = await hers(client.id, 'TW021', WORDS, '2026-12-17T17:15:00Z');
      // Her item is also for sale on Poshmark.
      const poshmark = await link('poshmark');
      const onPoshmark = await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: first.itemId,
          marketplace: 'poshmark',
          connection_id: poshmark,
          status: 'active',
          external_listing_id: 'p-jacket',
          external_sku: 'TW021',
          title: 'Invented garment TW021',
          description: WORDS,
          price_cents: 3000,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // The second copy an import made of her Depop listing: her own, with no code, and since
      // then sold on Depop, with the sale recorded on it.
      const depop = await link('depop');
      const copy = await createInventoryItem(db, accountId, {
        title: 'Cropped denim jacket',
        status: 'sold',
        ownership: 'own',
        created_at: new Date('2026-12-17T17:55:00Z'),
      });
      await db
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          item_id: copy.id,
          actor_kind: 'marketplace',
          action: 'item.imported',
          changes: jsonb({ marketplace: 'depop' }),
        })
        .execute();
      const real = await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: copy.id,
          marketplace: 'depop',
          connection_id: depop,
          status: 'sold',
          external_listing_id: 'd-jacket',
          title: null,
          description: WORDS,
          price_cents: 3200,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const sale = await db
        .insertInto('sale')
        .values({
          account_id: accountId,
          marketplace: 'depop',
          external_order_id: 'invented-order-1',
          sold_at: new Date('2026-12-17T20:00:00Z'),
          shipping_charged_cents: 0,
          detection_source: 'poll',
          status: 'confirmed',
          confirmed_at: new Date('2026-12-17T20:00:00Z'),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const saleItem = await db
        .insertInto('sale_item')
        .values({
          account_id: accountId,
          sale_id: sale.id,
          marketplace: 'depop',
          item_id: copy.id,
          listing_id: real.id,
          sale_price_cents: 3200,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const firstRow = () =>
        db
          .selectFrom('inventory_item')
          .selectAll()
          .where('id', '=', first.itemId)
          .executeTakeFirstOrThrow();
      const before = await firstRow();
      const operations = () =>
        db
          .selectFrom('marketplace_operation')
          .select('id')
          .where('account_id', '=', accountId)
          .execute();

      // The sold listing is no longer in the shop's list of listings for sale; the question is
      // raised where its item's listing is read, so here by a read of it by its id.
      const importId = await imported('depop', [{ ...shown('d-jacket', WORDS), fromList: true }]);
      const { entries } = await settled(importId);
      const asked = entries[0];
      expect(asked).toMatchObject({
        outcome: 'needs_you',
        double_item_id: copy.id,
        candidates: [{ itemId: first.itemId, reason: 'title' }],
      });
      // Under her item, the question says to tap it if this is the listing she posted herself:
      // the record Listora holds without a shop id is no listing of its own to keep apart.
      if (asked !== undefined) {
        const why = await wordsUnder(asked, { itemId: first.itemId, reason: 'title' });
        expect(why).toBe(
          'The title is the same or nearly. You posted this item on Depop yourself, and this may be that listing. Tap it if it is, and Listora makes the two one item. Nothing changes on Depop.',
        );
        expect(why).not.toMatch(/different item/);
      }
      // Asked, and nothing else: her item, the copy, the sale, and every listing are as they were.
      expect(await firstRow()).toEqual(before);
      expect(
        await db
          .selectFrom('inventory_item')
          .select(['status', 'ownership'])
          .where('id', '=', copy.id)
          .executeTakeFirstOrThrow(),
      ).toEqual({ status: 'sold', ownership: 'own' });
      expect(
        (
          await db
            .selectFrom('sale_item')
            .select('item_id')
            .where('id', '=', saleItem.id)
            .executeTakeFirstOrThrow()
        ).item_id,
      ).toBe(copy.id);

      // "It is that item."
      await answerImportQuestion(
        db,
        { accountId, userId, importId, entryId: asked?.id ?? '' },
        { answer: 'same_item', itemId: first.itemId },
        0,
      );
      // The item she made stays, with its client, code, price, title, and text; it is sold now,
      // as the garment is.
      const after = await firstRow();
      expect({ ...after, status: null, version: 0, updated_at: null }).toEqual({
        ...before,
        status: null,
        version: 0,
        updated_at: null,
      });
      expect(after.status).toBe('sold');
      // The sale is her item's, so it counts for that item's client.
      const counted = await db
        .selectFrom('sale_item')
        .innerJoin('inventory_item as item', 'item.id', 'sale_item.item_id')
        .select(['sale_item.item_id', 'item.client_id', 'item.client_code'])
        .where('sale_item.id', '=', saleItem.id)
        .executeTakeFirstOrThrow();
      expect(counted).toEqual({
        item_id: first.itemId,
        client_id: client.id,
        client_code: 'TW021',
      });
      // The copy is out of her stock; the listing with the shop's id is her item's, and the
      // record Listora held with no id gave way to it.
      expect(
        await db
          .selectFrom('inventory_item')
          .select(['status', 'pre_archive_status'])
          .where('id', '=', copy.id)
          .executeTakeFirstOrThrow(),
      ).toEqual({ status: 'archived', pre_archive_status: 'sold' });
      const rows = await db
        .selectFrom('marketplace_listing')
        .select(['id', 'item_id', 'status', 'external_listing_id'])
        .where('account_id', '=', accountId)
        .orderBy('marketplace')
        .orderBy('status')
        .execute();
      expect(rows).toEqual([
        { id: first.heldId, item_id: first.itemId, status: 'ended', external_listing_id: null },
        { id: real.id, item_id: first.itemId, status: 'sold', external_listing_id: 'd-jacket' },
        {
          id: onPoshmark.id,
          item_id: first.itemId,
          status: 'active',
          external_listing_id: 'p-jacket',
        },
      ]);
      // Nothing was sent to Depop or Poshmark: no change of any kind was queued. The Poshmark
      // listing, still for sale for a garment that sold, is a task for her to decide.
      expect(await operations()).toEqual([]);
      const tasks = await db
        .selectFrom('user_task')
        .select(['kind', 'listing_id', 'operation_id', 'status'])
        .where('account_id', '=', accountId)
        .execute();
      expect(tasks).toEqual([
        { kind: 'delist_manually', listing_id: onPoshmark.id, operation_id: null, status: 'open' },
      ]);
    });

    it('asks about a second copy she reworded on the shop only when one held listing is left over: the one no shop listing has the words of, confirmed by her around when the copy came in', async () => {
      const SKIRT = 'Pleated wool skirt in forest green, with a side zip and a satin lining.';
      const REWORDED =
        'Forest green pleated wool skirt, side zip, lovely for autumn walks and crisp mornings';
      const CARDIGAN = 'Chunky cable knit cardigan in oatmeal, horn toggles, deep patch pockets.';
      // Half the skirt's words, not nearly all of them: no tie by itself.
      expect(halfTheWords(SKIRT, REWORDED)).toBe(true);
      expect(nearlySameWords(SKIRT, REWORDED) || sameWords(SKIRT, REWORDED)).toBe(false);
      expect(halfTheWords(CARDIGAN, REWORDED)).toBe(false);

      const client = await tw();
      const depop = await link('depop');
      // Three listings she posted by hand, each confirmed a quarter of an hour later.
      const jacket = await hers(client.id, 'TW021', WORDS, '2026-12-17T17:15:00Z');
      // (The skirt is an item she has had for a week.)
      const skirt = await hers(client.id, 'TW022', SKIRT, '2026-12-10T09:00:00Z');
      const cardigan = await hers(client.id, 'TW023', CARDIGAN, '2026-12-17T17:17:00Z');
      for (const first of [jacket, skirt, cardigan]) {
        await confirmed(first.heldId, '2026-12-17T17:30:00Z');
      }
      const copyOf = (shopId: string, words: string, cameIn: string) =>
        copyOn(depop, shopId, words, cameIn);

      // The jacket's copy has its words, so the jacket's held listing is named. The skirt's
      // copy was reworded. Two held listings are left over (the skirt's and the cardigan's):
      // half the words says nothing between two, so nobody is asked.
      const jacketCopy = await copyOf('d-jacket', WORDS, '2026-12-17T17:55:00Z');
      const skirtCopy = await copyOf('d-skirt', REWORDED, '2026-12-17T17:56:00Z');
      expect((await read('d-skirt', REWORDED))?.outcome).toBe('already_listed');
      expect(await pairs()).toEqual([]);

      // The cardigan's copy comes in with its words: only the skirt's held listing is left
      // over now, and the reworded copy is asked about it. The others are asked by their words.
      const cardiganCopy = await copyOf('d-cardigan', CARDIGAN, '2026-12-17T17:57:00Z');
      expect(await read('d-skirt', REWORDED)).toMatchObject({
        outcome: 'needs_you',
        double_item_id: skirtCopy,
        candidates: [{ itemId: skirt.itemId, reason: 'near' }],
      });
      expect(await read('d-jacket', WORDS)).toMatchObject({
        outcome: 'needs_you',
        double_item_id: jacketCopy,
        candidates: [{ itemId: jacket.itemId, reason: 'title' }],
      });
      expect(await read('d-cardigan', CARDIGAN)).toMatchObject({
        outcome: 'needs_you',
        double_item_id: cardiganCopy,
        candidates: [{ itemId: cardigan.itemId, reason: 'title' }],
      });

      // A listing with half the skirt's words that Listora had two days before she confirmed
      // posting the skirt is not the skirt she posted: it is never asked about.
      const older = await copyOf(
        'd-older',
        'Pleated wool skirt in forest green tartan, a vintage find',
        '2026-12-15T12:00:00Z',
      );
      expect(
        (await read('d-older', 'Pleated wool skirt in forest green tartan, a vintage find'))
          ?.outcome,
      ).toBe('already_listed');
      expect((await pairs()).filter((pair) => pair.item_id === older)).toEqual([]);
      // Nor is one that comes into Listora weeks after she confirmed.
      const later = await copyOf(
        'd-later',
        'Pleated wool skirt in forest green corduroy trim, brand new',
        '2026-12-30T12:00:00Z',
      );
      expect(
        (await read('d-later', 'Pleated wool skirt in forest green corduroy trim, brand new'))
          ?.outcome,
      ).toBe('already_listed');
      expect((await pairs()).filter((pair) => pair.item_id === later)).toEqual([]);
      // Asked, and nothing else: three open pairs, three items of hers and five copies as before.
      expect(await pairs()).toHaveLength(3);
      const mine = (await everyItem()).filter((row) => row.account_id === accountId);
      expect(mine).toHaveLength(8);
      expect(mine.filter((row) => row.status === 'archived')).toEqual([]);
    });

    it('never asks again about a listing she said is an item of its own, once it is one', async () => {
      const client = await tw();
      await link('depop');
      const skirt = await hers(
        client.id,
        'TW022',
        'Pleated plaid wool skirt with a side zip, fully lined, knee length.',
        '2026-12-17T17:15:00Z',
      );
      const NEARLY =
        'Pleated plaid wool skirt with a side zip, fully lined, knee length. Ships tomorrow!';
      const importId = await imported('depop', [shown('d-skirt', NEARLY)]);
      const asked = (await settled(importId)).entries[0];
      expect(asked).toMatchObject({
        outcome: 'needs_you',
        candidates: [{ itemId: skirt.itemId, reason: 'title' }],
      });
      // "It's a different item": the listing becomes an item of its own.
      await answerImportQuestion(
        db,
        { accountId, userId, importId, entryId: asked?.id ?? '' },
        { answer: 'new_item' },
        0,
      );
      expect((await settled(importId)).entries[0]?.outcome).toBe('imported');
      // Read again, it is the listing Listora has: its nearly same words open no question.
      expect((await read('d-skirt', NEARLY))?.outcome).toBe('already_listed');
      expect(await pairs()).toEqual([]);
    });

    describe('a held listing that is left over is asked about for one copy only', () => {
      const SKIRT = 'Pleated wool skirt in forest green, with a side zip and a satin lining.';
      const REWORDED =
        'Forest green pleated wool skirt, side zip, lovely for autumn walks and crisp mornings';
      // Another garment, with half the skirt's words, as a seller's listings often have.
      const KILT = 'Pleated wool kilt in forest green tartan, side zip, leather buckle straps';

      /**
       * The skirt she posted by hand and confirmed, the copy of it she reworded on the shop,
       * which came in 26 minutes later, and a kilt she listed on the shop two and a half days
       * after: no words tie either to the skirt's held listing, the only one left over.
       */
      async function shop(kiltCameIn = '2026-12-20T04:15:00Z') {
        for (const words of [REWORDED, KILT]) {
          expect(halfTheWords(SKIRT, words)).toBe(true);
          expect(nearlySameWords(SKIRT, words) || sameWords(SKIRT, words)).toBe(false);
        }
        const client = await tw();
        const depop = await link('depop');
        const skirt = await hers(client.id, 'TW022', SKIRT, '2026-12-10T09:00:00Z');
        await confirmed(skirt.heldId, '2026-12-17T17:30:00Z');
        // Posted through Listora, so the held listing is on her linked shop.
        await db
          .updateTable('marketplace_listing')
          .set({ connection_id: depop })
          .where('id', '=', skirt.heldId)
          .execute();
        const skirtCopy = await copyOn(depop, 'd-skirt', REWORDED, '2026-12-17T17:56:00Z');
        const kilt = await copyOn(depop, 'd-kilt', KILT, kiltCameIn);
        return { skirt, skirtCopy, kilt };
      }
      /** Her item and the listing she holds for it, whole. */
      const herSetup = async (first: { itemId: string; heldId: string }) => ({
        item: await db
          .selectFrom('inventory_item')
          .selectAll()
          .where('id', '=', first.itemId)
          .executeTakeFirstOrThrow(),
        held: await db
          .selectFrom('marketplace_listing')
          .selectAll()
          .where('id', '=', first.heldId)
          .executeTakeFirstOrThrow(),
      });
      const asked = (copyId: string, firstId: string) => ({
        outcome: 'needs_you',
        double_item_id: copyId,
        candidates: [{ itemId: firstId, reason: 'near' }],
      });
      const sayDifferent = async (entry: { id: string; import_id: string } | undefined) =>
        answerImportQuestion(
          db,
          { accountId, userId, importId: entry?.import_id ?? '', entryId: entry?.id ?? '' },
          { answer: 'new_item' },
        );

      it('the copy that came in nearest her confirming: a garment she listed on the shop days later is not asked about it, whichever is read first, and nothing of hers changes', async () => {
        const { skirt, skirtCopy, kilt } = await shop();
        const before = await herSetup(skirt);
        const items = await everyItem();

        // The kilt's page is read first: the skirt's copy came in nearer, so it is not asked.
        expect((await read('d-kilt', KILT))?.outcome).toBe('already_listed');
        expect(await pairs()).toEqual([]);
        expect(await read('d-skirt', REWORDED)).toMatchObject(asked(skirtCopy, skirt.itemId));
        // Nor at any later read, while the skirt's copy is asked about.
        expect((await read('d-kilt', KILT))?.outcome).toBe('already_listed');
        expect(await pairs()).toEqual([
          { item_id: skirtCopy, candidate_item_id: skirt.itemId, reason: 'near', answer: null },
        ]);
        expect((await pairs()).filter((pair) => pair.item_id === kilt)).toEqual([]);
        // Asked, and nothing else: her item and its held listing are as they were, and so is
        // every other item.
        expect(await herSetup(skirt)).toEqual(before);
        expect(await everyItem()).toEqual(items);
      });

      it('a question that was already open stays until she answers it, and is not asked again after', async () => {
        const { skirt, skirtCopy, kilt } = await shop();
        // Both were asked about before a held listing was asked about for one copy only.
        await db
          .insertInto('import_double')
          .values(
            [skirtCopy, kilt].map((copyId) => ({
              account_id: accountId,
              item_id: copyId,
              candidate_item_id: skirt.itemId,
              reason: 'near' as const,
              position: 0,
            })),
          )
          .execute();
        const before = await herSetup(skirt);

        const kiltQuestion = await read('d-kilt', KILT);
        expect(kiltQuestion).toMatchObject(asked(kilt, skirt.itemId));
        expect(await read('d-skirt', REWORDED)).toMatchObject(asked(skirtCopy, skirt.itemId));
        expect((await pairs()).map((pair) => pair.answer)).toEqual([null, null]);

        // "It's a different item" for the kilt: never asked again, and the copy still is.
        await sayDifferent(kiltQuestion);
        expect((await read('d-kilt', KILT))?.outcome).toBe('already_listed');
        expect(await read('d-skirt', REWORDED)).toMatchObject(asked(skirtCopy, skirt.itemId));
        expect(
          Object.fromEntries((await pairs()).map((pair) => [pair.item_id, pair.answer])),
        ).toEqual({ [skirtCopy]: null, [kilt]: 'different' });
        expect(await herSetup(skirt)).toEqual(before);
      });

      it('when she says the nearest is a different item, the next nearest is asked about it', async () => {
        const { skirt, skirtCopy, kilt } = await shop();
        const first = await read('d-skirt', REWORDED);
        expect(first).toMatchObject(asked(skirtCopy, skirt.itemId));
        expect((await read('d-kilt', KILT))?.outcome).toBe('already_listed');

        await sayDifferent(first);
        expect(await read('d-kilt', KILT)).toMatchObject(asked(kilt, skirt.itemId));
        expect((await read('d-skirt', REWORDED))?.outcome).toBe('already_listed');
      });

      it('two that came in equally near her confirming: neither is asked', async () => {
        const { skirt } = await shop('2026-12-17T17:56:00Z');
        const before = await herSetup(skirt);
        expect((await read('d-skirt', REWORDED))?.outcome).toBe('already_listed');
        expect((await read('d-kilt', KILT))?.outcome).toBe('already_listed');
        expect(await pairs()).toEqual([]);
        expect(await herSetup(skirt)).toEqual(before);
      });
    });

    describe('a post that did not go up: the listing she then posted herself', () => {
      const TROUSERS = 'Corduroy trousers in rust, high waist, wide leg, deep pockets.';
      // Her own words on the shop: nothing of the item's.
      const ON_SHOP = 'Rust cords, so comfy, wide leg, barely worn';
      const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);

      /**
       * An item she made, with the record its post to Depop left: a draft, and the post that
       * failed (or went to her to post by hand, with its task) two days ago.
       */
      async function notUp(
        depop: string,
        code: string,
        how: 'failed' | 'by_hand' = 'failed',
        lastTriedHoursAgo = 48,
      ) {
        const client = await db
          .selectFrom('client')
          .select('id')
          .where('account_id', '=', accountId)
          .executeTakeFirst();
        const item = await createInventoryItem(db, accountId, {
          title: `Invented garment ${code}`,
          description: TROUSERS,
          status: 'ready',
          ownership: 'client',
          client_id: (client ?? (await tw())).id,
          client_code: code,
          created_at: new Date('2026-12-10T09:00:00Z'),
        });
        await db
          .insertInto('audit_log')
          .values({
            account_id: accountId,
            item_id: item.id,
            actor_kind: 'user',
            action: 'item.created',
            changes: jsonb({ ownership: 'client', clientNumber: 1 }),
          })
          .execute();
        const record = await db
          .insertInto('marketplace_listing')
          .values({
            account_id: accountId,
            item_id: item.id,
            marketplace: 'depop',
            connection_id: depop,
            status: 'draft',
            title: `Invented garment ${code}`,
            description: TROUSERS,
            price_cents: 3400,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        const status = how === 'failed' ? ('failed' as const) : ('needs_user_action' as const);
        const post = await db
          .insertInto('marketplace_operation')
          .values({
            account_id: accountId,
            listing_id: record.id,
            kind: 'create',
            idempotency_key: `invented-post-${record.id}`,
            desired: jsonb({ status: 'active' }),
            content: jsonb({}),
            status,
            origin: 'user',
            ...(how === 'failed'
              ? { error_code: 'form_not_kept', error_message: 'Invented failure.' }
              : {}),
            created_at: ago(lastTriedHoursAgo + 1),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await db
          .insertInto('operation_event')
          .values({
            account_id: accountId,
            operation_id: post.id,
            from_status: 'running',
            to_status: status,
            attempt: 1,
            error_code: how === 'failed' ? 'form_not_kept' : null,
            detail: jsonb({}),
            created_at: ago(lastTriedHoursAgo),
          })
          .execute();
        if (how === 'by_hand') {
          await db
            .insertInto('user_task')
            .values({
              account_id: accountId,
              kind: 'list_manually',
              item_id: item.id,
              listing_id: record.id,
              operation_id: post.id,
            })
            .execute();
        }
        return { itemId: item.id, recordId: record.id, postId: post.id };
      }
      /** Her item, its record on the shop, its post and the post's task, whole. */
      const herSetup = async (first: { itemId: string; recordId: string; postId: string }) => ({
        item: await db
          .selectFrom('inventory_item')
          .selectAll()
          .where('id', '=', first.itemId)
          .executeTakeFirstOrThrow(),
        record: await db
          .selectFrom('marketplace_listing')
          .selectAll()
          .where('id', '=', first.recordId)
          .executeTakeFirstOrThrow(),
        post: await db
          .selectFrom('marketplace_operation')
          .selectAll()
          .where('id', '=', first.postId)
          .executeTakeFirstOrThrow(),
        tasks: await db
          .selectFrom('user_task')
          .selectAll()
          .where('account_id', '=', accountId)
          .orderBy('id')
          .execute(),
      });
      const depopListings = (itemId: string) =>
        db
          .selectFrom('marketplace_listing')
          .select(['status', 'external_listing_id'])
          .where('account_id', '=', accountId)
          .where('item_id', '=', itemId)
          .where('marketplace', '=', 'depop')
          .orderBy('status')
          .execute();
      const nothingWaits = async () =>
        db
          .selectFrom('marketplace_operation')
          .select(['status'])
          .where('account_id', '=', accountId)
          .where('status', 'not in', ['canceled', 'succeeded', 'failed'])
          .execute();

      it('asks at its first read instead of making a second item, changes nothing until she taps, and her "same item" makes the listing the item\'s: the post is withdrawn for good and nothing goes to the shop', async () => {
        const trousers = await notUp(await link('depop'), 'TW031');
        const before = await herSetup(trousers);
        const items = await everyItem();

        const importId = await imported('depop', [shown('d-cords', ON_SHOP)]);
        const { entries } = await settled(importId);
        const asked = entries[0];
        expect(asked).toMatchObject({
          outcome: 'needs_you',
          item_id: null,
          double_item_id: null,
          candidates: [{ itemId: trousers.itemId, reason: 'post' }],
        });
        // No second item, and her item, its record, and its post are the rows they were.
        expect(await everyItem()).toEqual(items);
        expect(await herSetup(trousers)).toEqual(before);
        if (asked !== undefined) {
          expect(await wordsUnder(asked, { itemId: trousers.itemId, reason: 'post' })).toBe(
            "This Depop listing came in after Listora's post of this item did not go up. Tap it if you posted it yourself and this is it: no second item is made. Nothing changes on Depop.",
          );
        }

        await answerImportQuestion(
          db,
          { accountId, userId, importId, entryId: asked?.id ?? '' },
          { answer: 'same_item', itemId: trousers.itemId },
          0,
        );
        // The shop's listing is the item's listing; the record of the post is closed.
        expect(await depopListings(trousers.itemId)).toEqual([
          { status: 'active', external_listing_id: 'd-cords' },
          { status: 'ended', external_listing_id: null },
        ]);
        // The post can never be retried, and nothing waits to run or to be done by her.
        const after = await herSetup(trousers);
        expect(after.post.status).toBe('canceled');
        expect(await nothingWaits()).toEqual([]);
        // The item is the row it was, but listed now.
        expect({ ...after.item, status: null, version: 0, updated_at: null }).toEqual({
          ...before.item,
          status: null,
          version: 0,
          updated_at: null,
        });
        expect(after.item.status).toBe('listed');
        expect(await everyItem()).toHaveLength(items.length);
      });

      it('her "It\'s a different item" makes it an item of its own, leaves the post as it was, and is never asked again', async () => {
        const trousers = await notUp(await link('depop'), 'TW031');
        const before = await herSetup(trousers);
        const importId = await imported('depop', [shown('d-cords', ON_SHOP)]);
        const first = await settled(importId);
        await answerImportQuestion(
          db,
          { accountId, userId, importId, entryId: first.entries[0]?.id ?? '' },
          { answer: 'new_item' },
          0,
        );
        const made = (await settled(importId)).entries[0];
        expect(made?.outcome).toBe('imported');
        expect(await herSetup(trousers)).toEqual(before);
        // Read again: the listing Listora has, and no question about it.
        expect((await read('d-cords', ON_SHOP))?.outcome).toBe('already_listed');
        expect(await pairs()).toEqual([]);
        expect(await herSetup(trousers)).toEqual(before);
      });

      it('asks about a second copy that already came in, at its next read, and her "same item" joins it: the copy is archived, the listing is her item\'s, and the task of a post that waited for her is closed', async () => {
        const depop = await link('depop');
        const trousers = await notUp(depop, 'TW031', 'by_hand');
        // The copy an import made a day ago, before anything asked.
        const copy = await copyOn(depop, 'd-cords', ON_SHOP, ago(24).toISOString());
        const before = await herSetup(trousers);
        expect(before.tasks.map((task) => task.status)).toEqual(['open']);

        const asked = await read('d-cords', ON_SHOP);
        expect(asked).toMatchObject({
          outcome: 'needs_you',
          double_item_id: copy,
          candidates: [{ itemId: trousers.itemId, reason: 'post' }],
        });
        expect(await pairs()).toEqual([
          { item_id: copy, candidate_item_id: trousers.itemId, reason: 'post', answer: null },
        ]);
        // Asked, and nothing else.
        expect(await herSetup(trousers)).toEqual(before);
        if (asked !== undefined) {
          expect(await wordsUnder(asked, { itemId: trousers.itemId, reason: 'post' })).toBe(
            "This Depop listing came in after Listora's post of this item did not go up. Tap it if you posted it yourself and this is it: they become one item. Nothing changes on Depop.",
          );
        }

        await answerImportQuestion(
          db,
          { accountId, userId, importId: asked?.import_id ?? '', entryId: asked?.id ?? '' },
          { answer: 'same_item', itemId: trousers.itemId },
          0,
        );
        expect(await depopListings(trousers.itemId)).toEqual([
          { status: 'active', external_listing_id: 'd-cords' },
          { status: 'ended', external_listing_id: null },
        ]);
        const after = await herSetup(trousers);
        expect(after.post.status).toBe('canceled');
        expect(after.tasks.map((task) => task.status)).toEqual(['dismissed']);
        expect(await nothingWaits()).toEqual([]);
        expect(
          await db
            .selectFrom('inventory_item')
            .select('status')
            .where('id', '=', copy)
            .executeTakeFirstOrThrow(),
        ).toEqual({ status: 'archived' });
        expect({ ...after.item, status: null, version: 0, updated_at: null }).toEqual({
          ...before.item,
          status: null,
          version: 0,
          updated_at: null,
        });
      });

      it('never offers an item whose post is long past, whose record got its listing some other way, or whose code is another than the listing shows', async () => {
        const depop = await link('depop');
        // Last tried nine days ago: more than a week before the listing comes in.
        const old = await notUp(depop, 'TW031', 'failed', 9 * 24);
        // Its record took a shop id since (she linked it): a listing of its own.
        const linked = await notUp(depop, 'TW032');
        await db
          .updateTable('marketplace_listing')
          .set({ status: 'active', external_listing_id: 'd-linked', connection_id: depop })
          .where('id', '=', linked.recordId)
          .execute();
        // The listing shows another code than this item's.
        const coded = await notUp(depop, 'TW033');
        const items = await everyItem();

        const { entries } = await settled(
          await imported('depop', [shown('d-other', `${ON_SHOP}\n\nTW034`)]),
        );
        // A new item, as before: nobody is asked.
        expect(entries[0]).toMatchObject({ outcome: 'imported', candidates: [] });
        expect(await pairs()).toEqual([]);
        expect(await everyItem()).toHaveLength(items.length + 1);
        for (const first of [old, linked, coded]) {
          expect(
            (
              await db
                .selectFrom('marketplace_operation')
                .select('status')
                .where('id', '=', first.postId)
                .executeTakeFirstOrThrow()
            ).status,
          ).toBe('failed');
        }
      });
    });
  });

  it('asks her about a second copy that was already made of a held listing, and her "same item" makes them one: the item she had keeps everything, and the held record gives way to the listing with the shop\'s id', async () => {
    const client = await db
      .insertInto('client')
      .values({
        account_id: accountId,
        number: 1,
        name: 'Invented',
        code_letters: 'TW',
        color: 'teal',
      })
      .returning(['id', 'code_letters'])
      .executeTakeFirstOrThrow();
    const item = async (code: string, at: string) =>
      createInventoryItem(db, accountId, {
        title: `Invented garment ${code}`,
        status: 'listed',
        ownership: 'client',
        client_id: client.id,
        client_code: code,
        created_at: new Date(at),
      });
    const depop = await link('depop');
    const listed = (itemId: string, shopId: string | null, stored: string | null) =>
      db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: itemId,
          marketplace: 'depop',
          connection_id: depop,
          status: 'active',
          external_listing_id: shopId,
          external_sku: stored,
          title: 'Invented garment',
          description: 'Invented text.',
          price_cents: 3000,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    // The garment she has as TW010, whose Depop listing (posted by hand under TW016) Listora
    // holds without its shop id; and the second item an import made of that same Depop
    // listing, coded TW016. A third garment, TW012, has nothing to do with either.
    const first = await item('TW010', '2026-12-16T22:37:00Z');
    const held = await listed(first.id, null, 'TW016');
    const second = await item('TW016', '2026-12-17T17:55:00Z');
    // An import made it, of the Depop listing it read.
    await db
      .insertInto('audit_log')
      .values({
        account_id: accountId,
        item_id: second.id,
        actor_kind: 'marketplace',
        action: 'item.imported',
        changes: jsonb({ marketplace: 'depop' }),
      })
      .execute();
    const real = await listed(second.id, 'd-ten', null);
    const other = await item('TW012', '2026-12-16T22:38:00Z');
    await listed(other.id, 'd-twelve', null);
    const before = await db
      .selectFrom('inventory_item')
      .selectAll()
      .where('id', 'in', [first.id, other.id])
      .orderBy('id')
      .execute();

    // Her next sync reads both Depop listings Listora holds by their id.
    const fromList = (id: string) =>
      listing(
        id,
        { title: null, description: 'Invented text.', fromList: true },
        { photoUrls: [] },
      );
    const importId = await imported('depop', [fromList('d-ten'), fromList('d-twelve')]);
    const { row, entries } = await settled(importId);
    // One question, about the pair; the other listing is simply already in Listora.
    expect(row).toMatchObject({ needs_you: 1, already_listed: 1, imported: 0 });
    const asked = entries.find((entry) => entry.outcome === 'needs_you');
    expect(asked).toMatchObject({
      external_listing_id: 'd-ten',
      item_id: second.id,
      double_item_id: second.id,
      candidates: [{ itemId: first.id, reason: 'sku' }],
    });
    // Nothing changed yet: asking writes the open pair only.
    expect((await items()).map((found) => [found.client_code, found.status]).sort()).toEqual([
      ['TW010', 'listed'],
      ['TW012', 'listed'],
      ['TW016', 'listed'],
    ]);

    // "It is that item."
    await answerImportQuestion(
      db,
      { accountId, userId, importId, entryId: asked?.id ?? '' },
      { answer: 'same_item', itemId: first.id },
      0,
    );
    // The item she had is the row it was, and so is the unrelated one.
    expect(
      await db
        .selectFrom('inventory_item')
        .selectAll()
        .where('id', 'in', [first.id, other.id])
        .orderBy('id')
        .execute(),
    ).toEqual(before);
    // The second copy is out of her stock, without its code.
    expect(
      await db
        .selectFrom('inventory_item')
        .select(['status', 'client_code'])
        .where('id', '=', second.id)
        .executeTakeFirstOrThrow(),
    ).toEqual({ status: 'archived', client_code: null });
    // Her item has one Depop listing for sale: the one with the shop's id. The held record
    // without an id gave way to it.
    const rows = await db
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id', 'status', 'external_listing_id'])
      .where('account_id', '=', accountId)
      .where('id', 'in', [held.id, real.id])
      .orderBy('external_listing_id')
      .execute();
    expect(rows).toEqual([
      { id: real.id, item_id: first.id, status: 'active', external_listing_id: 'd-ten' },
      { id: held.id, item_id: first.id, status: 'ended', external_listing_id: null },
    ]);
    // She is not asked again.
    const again = await settled(await imported('depop', [fromList('d-ten')]));
    expect(again.entries.map((entry) => entry.outcome)).toEqual(['already_listed']);
  });

  it('takes the price a listing Listora has shows now, unless a newer read or Listora ended it', async () => {
    await settled(
      await imported('depop', [listing('dress-1'), listing('dress-2'), listing('dress-3')]),
    );
    const byId = async () =>
      new Map(
        (
          await db
            .selectFrom('marketplace_listing')
            .select([
              'external_listing_id',
              'status',
              'price_cents',
              'last_verified_at',
              'remote_snapshot',
            ])
            .where('account_id', '=', accountId)
            .execute()
        ).map((row) => [row.external_listing_id, row]),
      );
    // Listora ended dress-2; an operation's read-back verified dress-3 after the next page's read.
    await db
      .updateTable('marketplace_listing')
      .set({ status: 'ended', ended_at: new Date() })
      .where('account_id', '=', accountId)
      .where('external_listing_id', '=', 'dress-2')
      .execute();
    await db
      .updateTable('marketplace_listing')
      .set({ last_verified_at: sql<Date>`now() + interval '1 hour'` })
      .where('account_id', '=', accountId)
      .where('external_listing_id', '=', 'dress-3')
      .execute();
    // The seller lowered every price on Depop; a sync's import reads them from the list.
    const lowered = (id: string) =>
      listing(
        id,
        { description: null, fromList: true, priceCents: 2800, revision: 1_762_000_000_000 },
        { photoUrls: [], brand: null },
      );
    const { row } = await settled(
      await imported('depop', [lowered('dress-1'), lowered('dress-2'), lowered('dress-3')]),
    );
    expect(row).toMatchObject({ status: 'finished', imported: 0, already_listed: 3 });
    const after = await byId();
    expect(after.get('dress-1')).toMatchObject({
      status: 'active',
      price_cents: 2800,
      remote_snapshot: expect.objectContaining({ priceCents: 2800 }) as unknown,
    });
    expect(after.get('dress-2')).toMatchObject({ status: 'ended', price_cents: 3400 });
    expect(after.get('dress-3')).toMatchObject({ status: 'active', price_cents: 3400 });
    expect(await items()).toHaveLength(3);
  });

  it('imports afresh after an unlink and a relink: the listings come back as new items', async () => {
    const first = await settled(await imported('depop', [listing('dress-1'), listing('dress-2')]));
    expect(first.row).toMatchObject({ status: 'finished', imported: 2 });
    const before = await items();
    await inTransaction(db, (trx) =>
      startConnectionDeletion(trx, {
        accountId,
        connectionId: first.row.connection_id,
        reason: 'unlinked',
      }),
    );
    // The unlink took the items only Depop's import brought in.
    expect(await items()).toEqual([]);

    const second = await settled(await imported('depop', [listing('dress-1'), listing('dress-2')]));
    expect(second.row).toMatchObject({ status: 'finished', imported: 2, already_listed: 0 });
    expect(second.row.connection_id).not.toBe(first.row.connection_id);
    const after = await items();
    expect(after).toHaveLength(2);
    expect(after.map((row) => row.id)).not.toContain(before[0]?.id);
    for (const row of after) {
      expect(await listingsOf(row.id)).toMatchObject([
        { marketplace: 'depop', connection_id: second.row.connection_id, status: 'active' },
      ]);
    }
  });

  it('puts a listing from an unlinked shop back only when the linked shop shows it', async () => {
    const first = await settled(await imported('depop', [listing('dress-1'), listing('dress-2')]));
    expect(first.row).toMatchObject({ status: 'finished', imported: 2 });
    const previous = first.row.connection_id;
    // A connection deleted while its listings stay (access revoked past retention); the owner's
    // unlink removes them instead (above).
    await inTransaction(db, (trx) =>
      startConnectionDeletion(trx, { accountId, connectionId: previous, reason: 'revoked' }),
    );
    // The shop linked next shows only dress-1: it is that shop's; dress-2 stays the previous one's.
    const second = await settled(await imported('depop', [listing('dress-1')]));
    expect(second.row).toMatchObject({ status: 'finished', imported: 0, already_listed: 1 });
    const rows = await db
      .selectFrom('marketplace_listing')
      .select(['external_listing_id', 'connection_id', 'shop_unlinked_at'])
      .where('account_id', '=', accountId)
      .orderBy('external_listing_id')
      .execute();
    expect(rows[0]).toEqual({
      external_listing_id: 'dress-1',
      connection_id: second.row.connection_id,
      shop_unlinked_at: null,
    });
    expect(rows[1]).toMatchObject({ external_listing_id: 'dress-2', connection_id: null });
    expect(rows[1]?.shop_unlinked_at).toBeInstanceOf(Date);
    expect(second.row.connection_id).not.toBe(previous);
  });

  it("fails a listing whose photos can't be fetched, visibly, and imports the rest", async () => {
    const { row, entries } = await settled(
      await imported('depop', [
        listing('broken', {}, { photoUrls: [`${cdn}/missing/photo.jpg`] }),
        listing('fine', { title: 'Wool scarf' }),
      ]),
    );
    expect(row).toMatchObject({ status: 'finished', imported: 1, failed: 1 });
    expect(importWords(row).summary).toBe("From Depop: 1 new item, 1 couldn't be imported");
    expect(entries[0]).toMatchObject({
      outcome: 'failed',
      error_message:
        "Listora couldn't get this listing's photos from Depop. Import again to try again.",
    });
  });

  it('never makes two items of one item when two imports settle at once', async () => {
    const depop = await imported('depop', [listing('dress-1')]);
    const poshmark = await imported('poshmark', [
      listing('posh-dress', {}, { photoUrls: [`${cdn}/media/dress-1-front.jpg`] }),
    ]);
    await Promise.all([
      applyListingImport(deps, { accountId, importId: depop }),
      applyListingImport(deps, { accountId, importId: poshmark }),
    ]);
    const all = await items();
    expect(all).toHaveLength(1);
    expect((await listingsOf(all[0]?.id ?? '')).map((found) => found.marketplace).sort()).toEqual([
      'depop',
      'poshmark',
    ]);
    const counts = await sql<{ outcome: string }>`
      select outcome from listing_import_entry where account_id = ${accountId} order by outcome
    `.execute(db);
    expect(counts.rows.map((entry) => entry.outcome)).toEqual(['imported', 'merged']);
  });
});
