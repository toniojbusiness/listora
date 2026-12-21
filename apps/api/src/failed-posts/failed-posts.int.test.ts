/**
 * A listing that did not go through, end to end on the fake Depop (docs/features/failed-posts.md;
 * real Postgres, the API's own routes, the worker's step, and the seller's device running the
 * real scripts in headless Chromium against the fake Depop site): what `listFailedPosts` says of
 * the shop's form after each kind of failure, that reading it changes nothing of hers, that what
 * she corrects is what Try again sends, and that leaving it alone leaves it as it was.
 *
 * Every item, code, and wording here is invented.
 */
import {
  createAutomationAdapters,
  loadAutomationSettings,
  NoBrowserSessions,
  PHONE_RUNTIME_VERSION,
} from '@listora/automation';
import { silentLogger, stubPhotos } from '@listora/automation/testing';
import { createMarketplaceAdapters } from '@listora/marketplaces';
import { runOperationStep, type StepDependencies } from '@listora/operations';
import { jsonb, type JsonObject } from '@listora/db';
import { sql } from 'kysely';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { countStatements } from '../perf/statements.ts';
import { openShop, type Shop } from '../sync/open-app-test-support.ts';
import type { SuccessBody } from '../test-support.ts';

type FailedPost = SuccessBody<'listFailedPosts'>['data'][number];

/** An invented pair of jeans, complete enough for Depop's form. */
const DETAILS = {
  title: 'High waisted straight leg jeans',
  description: 'Straight leg jeans in a medium wash.',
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
} as const;

/**
 * Depop marks a field at both Posts of a run and never says why, on two forms in a row: the
 * first try ends as "not yet" and Listora tries once more by itself, and nothing is posted.
 */
const MARKS_DESCRIPTION = {
  action: 'form',
  fault: { type: 'marks_on_post', field: 'description', words: null, times: 2 },
  times: 2,
} as const;

const statements = countStatements();

/** A whole listing on the device takes seconds: the real scripts wait for Depop's form. */
const SLOW = 120_000;

describe('a listing that did not go through, on the fake Depop (real Postgres)', () => {
  let shop: Shop;
  let worker: StepDependencies;
  let seed = 0;

  beforeAll(async () => {
    shop = await openShop('failed_posts', {});
    // The worker's side of a change: its step hands the listing to the seller's device.
    const settings = loadAutomationSettings({ FAKE_DEPOP_SITE_URL: shop.site.url });
    worker = {
      db: shop.api.db,
      adapters: createMarketplaceAdapters({
        fakeMarketplaceUrl: undefined,
        ebay: undefined,
        depop: undefined,
        automation: createAutomationAdapters({
          settings,
          sessions: NoBrowserSessions,
          photos: stubPhotos,
          logger: silentLogger,
        }),
      }).lookup,
      logger: silentLogger,
      policy: { delaysMs: [10, 20, 30, 40, 50, 60], jitter: 0, random: () => 0.5 },
      callTimeoutMs: 30_000,
      blockedRecheckMs: 60_000,
    };
    // Linking's own work: the sign-in check, the first look for sales, the first import.
    await shop.settle();
  }, 120_000);

  afterAll(async () => {
    await shop.close();
  }, 60_000);

  beforeEach(() => {
    shop.site.clearFaults();
  });

  /** An item with one processed photo, and its Depop listing as a draft. */
  async function draft(details: object = {}, variant: object = {}) {
    const { api, token } = shop;
    const created = await api.call('createItem', {
      token,
      body: { details: { ...DETAILS, ...details } },
    });
    expect(created.status).toBe(201);
    seed += 1;
    const bytes = new Uint8Array(
      await sharp({
        create: { width: 640, height: 480, channels: 3, background: { r: seed, g: 90, b: 60 } },
      })
        .jpeg({ quality: 80 })
        .toBuffer(),
    );
    // The seller `openShop` signed in.
    const owner = await api.tenantOf('failed_posts@example.com');
    const uploadFileId = await api.uploads.add(owner, { bytes });
    const added = await api.call('addItemPhoto', {
      token,
      params: { itemId: created.body.id },
      body: { uploadFileId, role: 'front', width: 640, height: 480 },
    });
    expect(added.status).toBe(201);
    await api.photoJobs.runAll();
    const listing = await api.call('createListing', {
      token,
      params: { itemId: created.body.id },
      body: { marketplace: 'depop', variant: { ...VARIANT, ...variant } },
    });
    expect(listing.status).toBe(201);
    return { itemId: created.body.id, listingId: listing.body.id, sku: created.body.sku };
  }

  /** The change's status now. */
  const statusOf = async (operationId: string) =>
    await shop.api.db
      .selectFrom('marketplace_operation')
      .select(['status', 'error_code', 'error_message'])
      .where('id', '=', operationId)
      .executeTakeFirstOrThrow();

  /**
   * The seller's device: claims what waits and answers each call, as the app does. A listing's
   * own call (`create`) is answered with the next of `scripted`, the answer its script sends
   * for a form the fake Depop cannot be made to show; every other call, and every listing once
   * `scripted` is used up, runs the real script against the fake Depop.
   */
  async function device(scripted: object[]): Promise<void> {
    const { api, token } = shop;
    const { installation_id: installationId } = await api.db
      .selectFrom('app_device')
      .select('installation_id')
      .where('account_id', '=', shop.accountId)
      .executeTakeFirstOrThrow();
    const answer = (runId: string, index: number, value: unknown) =>
      api.call('answerPhoneCall', {
        token,
        params: { runId, index: String(index) },
        body: { installationId, answer: value },
      });
    for (;;) {
      const claimed = await api.call('claimPhoneRun', {
        token,
        body: { installationId, runtimeVersion: PHONE_RUNTIME_VERSION, appOpen: true },
      });
      expect(claimed.status).toBe(200);
      const given = claimed.body.run;
      if (given === undefined) return;
      let next = given.call;
      while (next !== undefined) {
        const script = (next.input as { call?: { script?: string } }).call?.script;
        const result = script === 'create' ? scripted.shift() : undefined;
        const answered: Awaited<ReturnType<typeof answer>> = await answer(
          given.id,
          next.index,
          result === undefined ? await shop.phone.run(next.input) : { type: 'ran', result },
        );
        expect(answered.status).toBe(200);
        next = answered.body.run?.call;
      }
    }
  }

  /** The worker's step and the seller's device, until the change has ended one way or the other. */
  async function run(operationId: string, scripted: object[] = []) {
    for (let round = 0; round < 12; round += 1) {
      await runOperationStep(
        worker,
        { accountId: shop.accountId, operationId },
        AbortSignal.timeout(30_000),
      );
      await device(scripted);
      const now = await statusOf(operationId);
      if (now.status === 'succeeded' || now.status === 'failed') return now;
      // A try waiting out its pause is due at once here.
      await sql`update marketplace_operation set next_attempt_at = now() where id = ${operationId} and next_attempt_at is not null`.execute(
        shop.api.db,
      );
    }
    throw new Error(
      `the change ${operationId} did not end: ${JSON.stringify(await statusOf(operationId))}`,
    );
  }

  /** Lists the draft, and runs the listing to its end. */
  async function post(listingId: string, scripted: object[] = []) {
    const sent = await shop.api.call('publishListing', {
      token: shop.token,
      params: { listingId },
    });
    expect(sent.status).toBe(202);
    return {
      operationId: sent.body.operation.id,
      ...(await run(sent.body.operation.id, scripted)),
    };
  }

  const failedPosts = async (query: Record<string, string | number> = {}) => {
    const answered = await shop.api.call('listFailedPosts', { token: shop.token, query });
    expect(answered.status).toBe(200);
    return answered.body;
  };

  const field = (post: FailedPost | undefined, key: string) =>
    post?.fields.find((each) => each.key === key);
  const states = (post: FailedPost | undefined) =>
    Object.fromEntries((post?.fields ?? []).map((each) => [each.key, each.state]));

  /** Everything of hers a read could touch, as the database holds it. */
  async function everything(): Promise<string> {
    const { db } = shop.api;
    const tables = await Promise.all([
      db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('marketplace_listing')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('marketplace_operation')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('operation_event')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('photo')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('client')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('user_task')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('audit_log')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
      db
        .selectFrom('phone_work')
        .selectAll()
        .where('account_id', '=', shop.accountId)
        .orderBy('id')
        .execute(),
    ]);
    return JSON.stringify(tables);
  }

  it(
    'names the field Depop marked, first and with why, shows the rest as kept, and changes nothing of hers by being read',
    async () => {
      const { itemId, listingId, sku } = await draft();
      shop.site.inject(MARKS_DESCRIPTION);
      const failed = await post(listingId);
      expect(failed).toMatchObject({
        status: 'failed',
        error_code: 'form_refused',
        error_message:
          "Depop didn't take the listing: it marked the description as needing a fix, without saying why. Check the description in Listora, then tap Retry.",
      });
      expect(shop.site.productsWithSku(sku)).toHaveLength(0);

      const before = await everything();
      const { data } = await failedPosts({ itemId });
      const again = await failedPosts({ listingId });
      // Opened and closed, twice: nothing of hers moved, and nothing was queued or handed on.
      expect(await everything()).toBe(before);
      expect(again.data).toEqual(data);

      expect(data).toHaveLength(1);
      const [post$] = data;
      expect(post$).toMatchObject({
        id: failed.operationId,
        listingId,
        marketplace: 'depop',
        shopName: 'Depop',
        item: { id: itemId, sku, title: DETAILS.title },
        title: "Couldn't list it on Depop",
        message: failed.error_message,
        canChange: true,
        tryAgain: 'retry',
      });
      expect(post$).not.toHaveProperty('note');
      expect(post$?.item.thumbnailUrl).toMatch(/^http/);
      // The refused field first, with why; then Depop's form in its own order.
      expect(post$?.fields.map((each) => each.key)).toEqual([
        'description',
        'photos',
        'category',
        'size',
        'brand',
        'condition',
        'colors',
        'material',
        'detail',
        'price',
      ]);
      expect(post$?.fields[0]).toEqual({
        key: 'description',
        label: 'Description',
        value: `${VARIANT.description}\n\nSKU: ${sku}`,
        state: 'refused',
        reason: 'Depop marked it as needing a fix, without saying why.',
        editor: 'listing',
      });
      expect(states(post$)).toMatchObject({
        photos: 'kept',
        category: 'kept',
        size: 'kept',
        brand: 'kept',
        condition: 'kept',
        price: 'kept',
      });
      expect(field(post$, 'photos')).toMatchObject({ value: '1 photo', editor: 'photos' });
      expect(field(post$, 'photos')?.photos).toHaveLength(1);
      expect(field(post$, 'category')).toMatchObject({
        label: 'Category',
        value: 'Women > Bottoms > Jeans',
        editor: 'listing',
      });
      expect(field(post$, 'size')).toMatchObject({ label: 'Size', editor: 'item' });
      expect(field(post$, 'price')).toMatchObject({ value: '$24.00', editor: 'listing' });
      // Nothing of hers is on another shop, so nothing is said of one.
      expect(post$?.fields.some((each) => 'alsoChanges' in each)).toBe(false);
    },
    SLOW,
  );

  it(
    'sends what she corrected when she tries again, and the listing is then for sale and no longer a failed one',
    async () => {
      const { itemId, listingId, sku } = await draft();
      shop.site.inject(MARKS_DESCRIPTION);
      const failed = await post(listingId);
      expect(failed.status).toBe('failed');

      // Her corrections, each through the screen that already changes it: the listing's own
      // text (a draft's), and the item's size (the item's own).
      const corrected = 'Straight leg jeans in a medium wash. Worn a handful of times, no marks.';
      const text = await shop.api.call('replaceListingDraft', {
        token: shop.token,
        params: { listingId },
        body: { variant: { ...VARIANT, description: corrected } },
      });
      expect(text.status).toBe(200);
      const item = await shop.api.call('getItem', { token: shop.token, params: { itemId } });
      const size = await shop.api.call('replaceItem', {
        token: shop.token,
        params: { itemId },
        body: {
          expectedVersion: item.body.version,
          details: { ...item.body.details, sizeLabel: '30' },
        },
      });
      expect(size.status).toBe(200);

      // The details now show what the next try sends, and that no try has sent it yet.
      const [edited] = (await failedPosts({ listingId })).data;
      expect(field(edited, 'description')).toMatchObject({
        value: `${corrected}\n\nSKU: ${sku}`,
        state: 'changed',
      });
      expect(field(edited, 'description')).not.toHaveProperty('reason');
      expect(field(edited, 'size')?.state).toBe('changed');
      expect(states(edited)).toMatchObject({ photos: 'kept', category: 'kept', price: 'kept' });
      // Nothing is refused any more, so the form is in its own order.
      expect(edited?.fields[0]?.key).toBe('photos');

      // Try again: the same Retry, and what goes to Depop is the listing as she left it.
      const retried = await shop.api.call('retryOperation', {
        token: shop.token,
        params: { operationId: failed.operationId },
      });
      expect(retried.status).toBe(202);
      expect(await run(failed.operationId)).toMatchObject({ status: 'succeeded' });
      const [product] = shop.site.productsWithSku(sku);
      expect(shop.site.productsWithSku(sku)).toHaveLength(1);
      expect(product?.description).toBe(`${corrected}\n\nSKU: ${sku}`);
      expect(product?.size).toMatch(/30/);
      expect((await failedPosts({ listingId })).data).toEqual([]);
      const listed = await shop.api.call('getListing', {
        token: shop.token,
        params: { listingId },
      });
      expect(listed.body).toMatchObject({
        status: 'active',
        statusDisplay: { tone: 'success', label: 'For sale (confirmed by Depop)' },
      });
    },
    SLOW,
  );

  it(
    'leaves a failed listing she closes without a change exactly as it was, with its Retry',
    async () => {
      const { itemId, listingId, sku } = await draft();
      shop.site.inject(MARKS_DESCRIPTION);
      const failed = await post(listingId);
      const before = await everything();
      const row = async () =>
        (await shop.api.call('getItem', { token: shop.token, params: { itemId } })).body.listings;
      const shown = await row();

      // "Not now": the details were read, and nothing else was asked of the server.
      await failedPosts();
      expect(await everything()).toBe(before);
      expect(await row()).toEqual(shown);
      expect(shown).toMatchObject([
        {
          status: 'draft',
          statusDisplay: {
            tone: 'failed',
            label: "Couldn't list it. Tap Retry.",
            detail: failed.error_message,
          },
          latestOperation: { id: failed.operationId, error: { retryable: true } },
        },
      ]);
      // And its Retry still posts it, as today, with nothing changed.
      const retried = await shop.api.call('retryOperation', {
        token: shop.token,
        params: { operationId: failed.operationId },
      });
      expect(retried.status).toBe(202);
      expect(await run(failed.operationId)).toMatchObject({ status: 'succeeded' });
      expect(shop.site.productsWithSku(sku)).toMatchObject([
        { description: `${VARIANT.description}\n\nSKU: ${sku}` },
      ]);
    },
    SLOW,
  );

  it(
    'knows nothing of any field when Depop refuses the listing without naming one, and lists it anew',
    async () => {
      const { listingId, sku } = await draft();
      shop.site.inject({
        action: 'create',
        fault: { type: 'reject', message: 'Something went wrong on our side.' },
      });
      const failed = await post(listingId);
      expect(failed).toMatchObject({ status: 'failed', error_code: 'validation_failed' });

      const [post$] = (await failedPosts({ listingId })).data;
      expect(post$).toMatchObject({
        message: failed.error_message,
        canChange: true,
        tryAgain: 'publish',
      });
      expect(new Set(Object.values(states(post$)))).toEqual(new Set(['unknown']));
      expect(post$?.fields.some((each) => 'reason' in each)).toBe(false);
      // Depop's form in its own order, every field hers to change.
      expect(post$?.fields[0]?.key).toBe('photos');
      expect(post$?.fields.every((each) => each.editor !== undefined)).toBe(true);

      // Try again is the listing's own List: a new try, which goes through.
      const sent = await post(listingId);
      expect(sent.status).toBe('succeeded');
      expect(shop.site.productsWithSku(sku)).toHaveLength(1);
    },
    SLOW,
  );

  it(
    'marks the field Depop kept changing from what the script saw, and takes the others as kept',
    async () => {
      const { listingId, sku } = await draft();
      // The answer the script sends for a form Depop kept changing, as a seller's device sent
      // it on 2026-12-18 (the script's own run of it on the fake Depop: phone/work.int.test.ts).
      const look = (fill: number) => ({
        fill,
        filled: ['category', 'size'],
        boxAfter: [],
        changed: ['category'],
        box: 'Women > T-shirts',
        set: true,
        menu: 'No option',
        picked: [],
        itemInfoAdded: true,
      });
      const failed = await post(listingId, [
        {
          ok: true,
          mutated: false,
          steps: ['get the photos', 'fill in the listing'],
          value: {
            type: 'rejected',
            code: 'form_not_kept',
            message:
              'Depop kept changing the category after Listora filled it in, so this listing is not on Depop.',
            fixHint: 'Tap Retry to try again.',
            seen: { category: ['Women', 'Bottoms', 'Jeans'], looks: [look(1), look(2), look(3)] },
          },
        },
      ]);
      expect(failed).toMatchObject({ status: 'failed', error_code: 'form_not_kept' });

      const [post$] = (await failedPosts({ listingId })).data;
      expect(post$).toMatchObject({
        canChange: true,
        tryAgain: 'retry',
        message:
          'Depop kept changing the category after Listora filled it in, so this listing is not on Depop. Tap Retry to try again.',
      });
      // The category first, with why; every other field of the form was shown as Listora filled it.
      expect(post$?.fields[0]).toMatchObject({
        key: 'category',
        value: 'Women > Bottoms > Jeans',
        state: 'refused',
        reason: 'Depop kept changing it after Listora filled it in.',
      });
      expect(new Set(post$?.fields.slice(1).map((each) => each.state))).toEqual(new Set(['kept']));

      // Its Retry, with nothing changed, posts it on the fake Depop.
      const retried = await shop.api.call('retryOperation', {
        token: shop.token,
        params: { operationId: failed.operationId },
      });
      expect(retried.status).toBe(202);
      expect(await run(failed.operationId)).toMatchObject({ status: 'succeeded' });
      expect(shop.site.productsWithSku(sku)).toHaveLength(1);
    },
    SLOW,
  );

  it(
    "names the brand Depop marked, says where the installed app changes it, and sends the brand she corrected on the item's own screen",
    async () => {
      // A brand as she typed it, which Depop's list does not have.
      const { itemId, listingId, sku } = await draft({ brand: 'Levis' });
      const steps = [
        'get the photos',
        'fill in the listing',
        'post',
        'fill in the listing again',
        'post again',
      ];
      // What the script answers when Depop marks the brand at Post and says nothing (its form on
      // 2026-12-18): "not yet" on the first try, and the refusal on the second.
      const failed = await post(listingId, [
        {
          ok: true,
          mutated: true,
          steps,
          value: {
            type: 'not_yet',
            code: 'form_not_ready',
            message:
              'Depop marked the brand when Listora posted, without saying why. Nothing was posted, and Listora tries again shortly.',
          },
        },
        {
          ok: true,
          mutated: true,
          steps,
          value: {
            type: 'rejected',
            code: 'form_refused',
            message:
              "Depop didn't take the listing: it marked the brand as needing a fix, without saying why.",
            fixHint: 'Check the brand in Listora, then tap Retry.',
          },
        },
      ]);
      expect(failed).toMatchObject({ status: 'failed', error_code: 'form_refused' });
      expect(shop.site.productsWithSku(sku)).toHaveLength(0);

      // The installed app's row: the failure's own sentence, then where to change the brand.
      const sentence =
        "Depop didn't take the listing: it marked the brand as needing a fix, without saying why. Check the brand in Listora, then tap Retry. To change the brand, tap Edit on the item's screen.";
      const item = await shop.api.call('getItem', { token: shop.token, params: { itemId } });
      expect(item.body.listings).toMatchObject([{ statusDisplay: { detail: sentence } }]);

      const [post$] = (await failedPosts({ listingId })).data;
      expect(post$).toMatchObject({ message: sentence, canChange: true, tryAgain: 'retry' });
      expect(post$?.fields[0]).toEqual({
        key: 'brand',
        label: 'Brand',
        value: 'Levis',
        state: 'refused',
        reason: 'Depop marked it as needing a fix, without saying why.',
        editor: 'item',
      });

      // She corrects it on the item, as the installed app's Edit does, and taps Retry.
      const saved = await shop.api.call('replaceItem', {
        token: shop.token,
        params: { itemId },
        body: {
          expectedVersion: item.body.version,
          details: { ...item.body.details, brand: "Levi's" },
        },
      });
      expect(saved.status).toBe(200);
      expect(field((await failedPosts({ listingId })).data[0], 'brand')).toMatchObject({
        value: "Levi's",
        state: 'changed',
      });
      const retried = await shop.api.call('retryOperation', {
        token: shop.token,
        params: { operationId: failed.operationId },
      });
      expect(retried.status).toBe(202);
      expect(await run(failed.operationId)).toMatchObject({ status: 'succeeded' });
      expect(shop.site.productsWithSku(sku)).toMatchObject([{ brand: "Levi's" }]);
    },
    SLOW,
  );

  it(
    'lists several that failed at once, newest first, one page at a time',
    async () => {
      const before = (await failedPosts({ limit: 100 })).data.map((each) => each.id);
      const first = await draft({ title: 'Plaid mini skirt' });
      const second = await draft({ title: 'Corduroy overshirt' });
      const failures: string[] = [];
      for (const { listingId } of [first, second]) {
        shop.site.inject(MARKS_DESCRIPTION);
        const failed = await post(listingId);
        expect(failed.status).toBe('failed');
        failures.push(failed.operationId);
      }
      const all = (await failedPosts({ limit: 100 })).data;
      expect(all.map((each) => each.id)).toEqual([...failures.toReversed(), ...before]);
      expect(all.slice(0, 2).map((each) => each.item.title)).toEqual([
        'Corduroy overshirt',
        'Plaid mini skirt',
      ]);
      expect(all.slice(0, 2).every((each) => each.shopName === 'Depop')).toBe(true);

      const page = await failedPosts({ limit: 1 });
      expect(page.data.map((each) => each.id)).toEqual([failures[1]]);
      expect(page.nextCursor).toEqual(expect.any(String));
      const next = await failedPosts({ limit: 1, cursor: page.nextCursor ?? '' });
      expect(next.data.map((each) => each.id)).toEqual([failures[0]]);
      // One item's own.
      expect((await failedPosts({ itemId: first.itemId })).data.map((each) => each.id)).toEqual([
        failures[0],
      ]);

      // A page is read in the same number of statements however many it holds
      // (docs/features/performance.md): the app asks for this list while it is open.
      const counted = async (limit: number): Promise<number> => {
        const start = statements();
        const read = await failedPosts({ limit });
        expect(read.data.length).toBeGreaterThan(limit === 1 ? 0 : 2);
        return statements() - start;
      };
      expect(await counted(100)).toBe(await counted(1));
    },
    SLOW,
  );

  /**
   * Ends a listing that was sent as failed, as the engine records one send that ended with
   * `detail` (for failures no fake shop is made to give: a try whose answer was lost, a shop
   * whose steps are the seller's own).
   */
  async function failedWith(
    operationId: string,
    error: { code: string; message: string },
    detail: JsonObject,
  ): Promise<void> {
    const { db } = shop.api;
    const event = (from: 'queued' | 'running', to: 'running' | 'failed', entry: JsonObject) =>
      db
        .insertInto('operation_event')
        .values({
          account_id: shop.accountId,
          operation_id: operationId,
          from_status: from,
          to_status: to,
          attempt: 1,
          error_code: to === 'failed' ? error.code : null,
          detail: jsonb(entry),
        })
        .execute();
    await event('queued', 'running', { step: 'send', precheck: false, mode: 'automation' });
    await event('running', 'failed', { step: 'send', ...detail, error });
    await db
      .updateTable('marketplace_operation')
      .set({
        status: 'failed',
        attempts: 1,
        error_code: error.code,
        error_message: error.message,
        next_attempt_at: null,
      })
      .where('account_id', '=', shop.accountId)
      .where('id', '=', operationId)
      .execute();
  }

  it(
    'lets nothing be changed while an earlier try may have reached Depop, says why, and sends the listing as it was',
    async () => {
      const { itemId, listingId } = await draft({ brand: "Levi's" });
      const sent = await shop.api.call('publishListing', {
        token: shop.token,
        params: { listingId },
      });
      expect(sent.status).toBe(202);
      const operationId = sent.body.operation.id;
      // The script stopped at its Post and never said what Depop did.
      const message = 'Listora tried 7 times and it did not go through. Tap Retry.';
      await failedWith(
        operationId,
        { code: 'step_timeout', message },
        {
          outcome: { type: 'unknown', code: 'step_timeout' },
          excerpt: { script: 'create', steps: ['fill in the listing', 'post'], mutated: true },
        },
      );

      const [post$] = (await failedPosts({ listingId })).data;
      expect(post$).toMatchObject({
        message,
        canChange: false,
        tryAgain: 'retry',
        note: "Listora isn't sure whether an earlier try reached Depop. Try again checks Depop first and sends the listing as it was, so it can't be changed here yet.",
      });
      // Every field as it was sent, none of them hers to change here, none of them judged.
      expect(post$?.fields.some((each) => 'editor' in each || 'alsoChanges' in each)).toBe(false);
      expect(new Set(post$?.fields.map((each) => each.state))).toEqual(new Set(['unknown']));
      expect(field(post$, 'brand')?.value).toBe("Levi's");

      // The listing's own text is refused as before, and a change to the item is not sent.
      const text = await shop.api.call('replaceListingDraft', {
        token: shop.token,
        params: { listingId },
        body: { variant: { ...VARIANT, description: 'Another description.' } },
      });
      expect(text.status).toBe(409);
      expect(text.error).toMatchObject({
        code: 'invalid_state_transition',
        message:
          'This listing is already on the shop. To change it, change its price or update it.',
      });
      const item = await shop.api.call('getItem', { token: shop.token, params: { itemId } });
      const saved = await shop.api.call('replaceItem', {
        token: shop.token,
        params: { itemId },
        body: {
          expectedVersion: item.body.version,
          details: { ...item.body.details, brand: 'Nike' },
        },
      });
      expect(saved.status).toBe(200);
      expect(field((await failedPosts({ listingId })).data[0], 'brand')).toMatchObject({
        value: "Levi's",
        state: 'unknown',
      });
      const content = async () =>
        (
          await shop.api.db
            .selectFrom('marketplace_operation')
            .select('content')
            .where('id', '=', operationId)
            .executeTakeFirstOrThrow()
        ).content;
      const before = await content();
      const retried = await shop.api.call('retryOperation', {
        token: shop.token,
        params: { operationId },
      });
      expect(retried.status).toBe(202);
      expect(await content()).toEqual(before);
    },
    SLOW,
  );

  it(
    "gives a Poshmark listing the same shape in Poshmark's own form, every field not known, and says what a change to the item means on Depop",
    async () => {
      // For sale on Depop, then sent to Poshmark, where the steps are her own.
      const { itemId, listingId: depopListing } = await draft({ brand: "Levi's" });
      expect((await post(depopListing)).status).toBe('succeeded');
      const created = await shop.api.call('createListing', {
        token: shop.token,
        params: { itemId },
        body: { marketplace: 'poshmark', variant: VARIANT },
      });
      expect(created.status).toBe(201);
      const sent = await shop.api.call('publishListing', {
        token: shop.token,
        params: { listingId: created.body.id },
      });
      expect(sent.status).toBe(202);
      const message = "Poshmark didn't answer the way Listora expected. Tap Retry.";
      await failedWith(
        sent.body.operation.id,
        { code: 'max_attempts', message },
        { outcome: { type: 'transient', code: 'automation_paced' } },
      );

      const [post$] = (await failedPosts({ listingId: created.body.id })).data;
      expect(post$).toMatchObject({
        marketplace: 'poshmark',
        shopName: 'Poshmark',
        title: "Couldn't list it on Poshmark",
        message,
        canChange: true,
        tryAgain: 'retry',
      });
      expect(post$?.fields.map((each) => [each.key, each.label, each.state])).toEqual([
        ['photos', 'Photos', 'unknown'],
        ['title', 'Title', 'unknown'],
        ['description', 'Description', 'unknown'],
        ['category', 'Category', 'unknown'],
        ['size', 'Size', 'unknown'],
        ['condition', 'Condition', 'unknown'],
        ['brand', 'Brand', 'unknown'],
        ['colors', 'Colors', 'unknown'],
        ['original_price', 'Original price', 'unknown'],
        ['price', 'Listing price', 'unknown'],
      ]);
      expect(field(post$, 'title')).toMatchObject({ value: VARIANT.title, editor: 'listing' });
      expect(field(post$, 'price')).toMatchObject({ value: '$24', editor: 'listing' });
      expect(field(post$, 'original_price')).not.toHaveProperty('value');
      // The item's own fields say what a change means for its listing on Depop, already for
      // sale; the listing's own text says nothing of another shop.
      const also =
        'This changes the item itself, for every shop. Its listing on Depop is already for sale and stays as it is there.';
      for (const key of ['photos', 'size', 'condition', 'brand', 'colors']) {
        expect(field(post$, key), key).toMatchObject({ alsoChanges: also });
      }
      for (const key of ['title', 'description', 'category', 'price']) {
        expect(field(post$, key), key).not.toHaveProperty('alsoChanges');
      }
    },
    SLOW,
  );

  it(
    "is another account's to read only as its own: none",
    async () => {
      const stranger = await shop.api.signIn('failed_posts_stranger@example.com');
      const answered = await shop.api.call('listFailedPosts', { token: stranger });
      expect(answered.status).toBe(200);
      expect(answered.body.data).toEqual([]);
    },
    SLOW,
  );
});
