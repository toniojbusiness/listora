/**
 * The app installed on the seller's iPad (built from main 19b410cd, before the failed listing's
 * details existed) gets the same answers as before (docs/features/failed-posts.md; real
 * Postgres). Every call that build makes about a listing that did not go through is made here,
 * as it makes them, and the answers are held to `__golden__/installed-app-failed-post.json`,
 * which this same file recorded on main 19b410cd, before any of the change (ids, times, and
 * storage tokens replaced by their order of appearance, nothing else).
 *
 * The listing here failed in a way that names nothing she can change (Depop kept changing a
 * field), so its sentence is the one that build always got. The one answer that is meant to
 * differ, a sentence that names a field the item's Edit screen changes, has its own test below.
 *
 * One key is added to those answers and named where it is checked: the retry's history entry
 * says in its open `detail` that the listing went again as it is now.
 *
 * To record again (only on the commit the installed app was built from):
 * `LISTORA_RECORD_GOLDEN=1 npx vitest run --project integration <this file>`.
 */
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { jsonb, type JsonObject } from '@listora/db';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const SELLER = 'installed-failed-post@example.com';
const GOLDEN = fileURLToPath(new URL('__golden__/installed-app-failed-post.json', import.meta.url));
const NOW_SECONDS = Math.floor(Date.now() / 1000);

const depopCookie = {
  name: 'access_token',
  value: 'depop-session-secret',
  domain: '.depop.com',
  path: '/',
  expires: NOW_SECONDS + 86_400,
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
} as const;

/** An invented pair of jeans, complete enough for Depop's form. */
const DETAILS = {
  title: 'High waisted straight leg jeans',
  description: 'Straight leg jeans in a medium wash.',
  brand: 'Northfield',
  department: 'women',
  category: 'clothing/bottoms/jeans',
  sizeLabel: '28',
  sizeSystem: 'us',
  colors: ['blue'],
  materials: ['cotton'],
  condition: 'pre_owned_good',
  listPrice: { amountCents: 2400, currency: 'USD' },
} as const;

const VARIANT = {
  title: 'High waisted straight leg jeans',
  description: 'Straight leg jeans in a medium wash. Worn a handful of times.',
  price: { amountCents: 2400, currency: 'USD' },
  hashtags: ['vintage'],
} as const;

const KEPT_CHANGING =
  'Depop kept changing the category after Listora filled it in, so this listing is not on Depop. Tap Retry to try again.';
const MARKED_BRAND =
  "Depop didn't take the listing: it marked the brand as needing a fix, without saying why. Check the brand in Listora, then tap Retry.";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
/** A storage token in a photo's address. */
const TOKEN = /[0-9a-f]{32,}/g;

/** The answers with every id, time, and storage token replaced by its order of appearance. */
function normalised(answers: unknown): unknown {
  const ids = new Map<string, string>();
  const named = (id: string) => {
    const known = ids.get(id);
    if (known !== undefined) return known;
    const name = `<id ${String(ids.size + 1)}>`;
    ids.set(id, name);
    return name;
  };
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (TIME.test(value)) return '<time>';
      return value.replace(UUID, named).replace(TOKEN, '<token>');
    }
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, walk(each)]));
    }
    return value;
  };
  return walk(answers);
}

describe('a listing that did not go through, for the installed app (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  const installationId = randomUUID();

  beforeAll(async () => {
    api = await createTestApi('installed_failed_post');
    token = await api.signIn(SELLER);
    ({ accountId } = await api.tenantOf(SELLER));
    const registered = await api.call('registerDevice', {
      token,
      params: { installationId },
      body: { name: "Sam's iPad", platform: 'ios', appVersion: '1.0', runtimeVersion: 3 },
    });
    expect(registered.status).toBe(200);
    const linked = await api.call('linkMarketplaceSession', {
      token,
      params: { marketplace: 'depop' },
      body: { cookies: [depopCookie], installationId },
    });
    expect(linked.status).toBe(201);
  });

  afterAll(async () => {
    await api.close();
  });

  /** An item with one processed photo and its Depop listing, sent. */
  async function sentListing(): Promise<{
    itemId: string;
    listingId: string;
    operationId: string;
    sent: unknown;
  }> {
    const tenant = await api.tenantOf(SELLER);
    const created = await api.call('createItem', { token, body: { details: DETAILS } });
    expect(created.status).toBe(201);
    const itemId = created.body.id;
    const bytes = new Uint8Array(
      await sharp({ create: { width: 640, height: 480, channels: 3, background: '#4a6a8a' } })
        .jpeg({ quality: 80 })
        .toBuffer(),
    );
    const uploadFileId = await api.uploads.add(tenant, { bytes });
    const added = await api.call('addItemPhoto', {
      token,
      params: { itemId },
      body: { uploadFileId, role: 'front', width: 640, height: 480 },
    });
    expect(added.status).toBe(201);
    await api.photoJobs.runAll();
    const draft = await api.call('createListing', {
      token,
      params: { itemId },
      body: { marketplace: 'depop', variant: VARIANT },
    });
    expect(draft.status).toBe(201);
    const sent = await api.call('publishListing', { token, params: { listingId: draft.body.id } });
    expect(sent.status).toBe(202);
    return {
      itemId,
      listingId: draft.body.id,
      operationId: sent.body.operation.id,
      sent: sent.body,
    };
  }

  /**
   * Fails the listing as the engine records a form Depop refused before anything was posted:
   * one send, on the phone, that the script ended with `code` and `message`.
   */
  async function failed(operationId: string, code: string, message: string): Promise<void> {
    const event = (from: 'queued' | 'running', to: 'running' | 'failed', detail: JsonObject) =>
      api.db
        .insertInto('operation_event')
        .values({
          account_id: accountId,
          operation_id: operationId,
          from_status: from,
          to_status: to,
          attempt: 1,
          error_code: to === 'failed' ? code : null,
          detail: jsonb(detail),
        })
        .execute();
    await event('queued', 'running', {
      step: 'send',
      precheck: false,
      mode: 'automation',
      host: 'phone',
    });
    await event('running', 'failed', {
      step: 'send',
      outcome: { type: 'rejected', code },
      excerpt: {
        script: 'create',
        steps: ['get the photos', 'fill in the listing'],
        mutated: false,
        result: 'rejected',
      },
      error: { code, message },
    });
    await api.db
      .updateTable('marketplace_operation')
      .set({
        status: 'failed',
        attempts: 1,
        error_code: code,
        error_message: message,
        next_attempt_at: null,
      })
      .where('account_id', '=', accountId)
      .where('id', '=', operationId)
      .execute();
  }

  it('answers every call that build makes about it as it did on main 19b410cd', async () => {
    const { itemId, listingId, operationId, sent } = await sentListing();
    await failed(operationId, 'form_not_kept', KEPT_CHANGING);

    const read = async () => ({
      getItem: (await api.call('getItem', { token, params: { itemId } })).body,
      listItemListings: (await api.call('listItemListings', { token, params: { itemId } })).body,
      getListing: (await api.call('getListing', { token, params: { listingId } })).body,
      listListings: (await api.call('listListings', { token, query: { marketplace: 'depop' } }))
        .body,
      listOperations: (await api.call('listOperations', { token, query: { listingId } })).body,
      getOperation: (await api.call('getOperation', { token, params: { operationId } })).body,
      listOperationEvents: (
        await api.call('listOperationEvents', { token, params: { operationId } })
      ).body,
    });
    const whileFailed = await read();
    // Its Retry, as that build taps it.
    const retried = await api.call('retryOperation', { token, params: { operationId } });
    expect(retried.status).toBe(202);
    const answers = normalised({
      publishListing: sent,
      whileFailed,
      retryOperation: retried.body,
      afterRetry: await read(),
    });

    if (process.env['LISTORA_RECORD_GOLDEN'] === '1') {
      await writeFile(GOLDEN, `${JSON.stringify(answers, null, 2)}\n`);
    }
    // The one thing added to these answers: the retry's entry in the change's history says the
    // listing went again as it is now, in `detail`, an open object that build keeps unread.
    const retryEntry = (
      answers as { afterRetry: { listOperationEvents: { data: { detail: object }[] } } }
    ).afterRetry.listOperationEvents.data.at(-1);
    if (process.env['LISTORA_RECORD_GOLDEN'] !== '1') {
      expect(retryEntry?.detail).toEqual({ action: 'retry', content: 'current' });
      if (retryEntry !== undefined) retryEntry.detail = { action: 'retry' };
    }
    expect(answers).toEqual(JSON.parse(await readFile(GOLDEN, 'utf8')));
  });

  it("adds where to check, after the failure's own sentence, when it names a field the item's Edit screen changes", async () => {
    const { itemId, listingId, operationId } = await sentListing();
    await failed(operationId, 'form_refused', MARKED_BRAND);

    // The sentence that build shows under the shop (`statusDisplay.detail`), whole, then where.
    const sentence = `${MARKED_BRAND} To change the brand, tap Edit on the item's screen.`;
    const item = await api.call('getItem', { token, params: { itemId } });
    expect(item.body.listings).toMatchObject([
      {
        statusDisplay: { tone: 'failed', label: "Couldn't list it. Tap Retry.", detail: sentence },
      },
    ]);
    const listing = await api.call('getListing', { token, params: { listingId } });
    expect(listing.body.latestOperation).toMatchObject({
      statusDisplay: { detail: sentence },
      error: { code: 'form_refused', message: sentence, retryable: true },
    });
    // What the record keeps is the script's own sentence: nothing stored was rewritten.
    const stored = await api.db
      .selectFrom('marketplace_operation')
      .select('error_message')
      .where('id', '=', operationId)
      .executeTakeFirstOrThrow();
    expect(stored.error_message).toBe(MARKED_BRAND);
  });
});
