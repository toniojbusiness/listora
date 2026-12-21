/**
 * A new Depop listing posted by the phone runtime (the code the iPhone and iPad app runs, in
 * headless Chromium standing in for its web view) on the fake Depop site, whose sell form does
 * what Depop's did on a seller's account: its own fill from the photos lands after they show
 * as added and over what the form holds (on 2026-12-16 and -17 its mark was on every one of
 * her 22 stopped Depop posts), and on 2026-11-07 a description Listora had filled was empty at
 * Post ("Description: This field is required"). The form is
 * now filled after Depop's fill and read back before Post; a field Depop still empties at Post
 * is filled again and posted once more in the same run; and a post that cannot go through is a
 * failure with a Retry, in plain words, with nothing left on Depop. No traffic goes to Depop.
 *
 * Depop also changed how its form words a picked category: on its own sell form on 2026-12-18
 * a pick of Jeans in the group "Women > Bottoms" read "Women > Jeans" in the Category box, where
 * the recorded forms of 2026-10-27 read "Jeans". The read-back compared the box with "Jeans"
 * alone, so it called every picked category changed and every post ended as "Depop kept
 * changing the category" (her 5 posts of 2026-12-18, and the 22 stopped ones before them),
 * with the form holding Listora's category the whole time. The fake words the box as the real
 * form does, and the read-back takes those words.
 *
 * Depop's form also asks for a brand: on its own sell form on 2026-12-19 a Post with an empty
 * brand box was answered by marking that box, twice, and nothing was posted. Where the box would
 * stay empty Listora picks Depop's own "Other", its list's name for no brand.
 *
 * A post that ends as "Depop kept changing ..." also keeps what its script saw, for the run's
 * record: on 2026-12-18 five of her posts ended so, and the record held neither the category
 * Listora picked nor what Depop's Category box showed instead.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import type {
  AdapterContext,
  ListingContent,
  ListingRef,
  OperationRequest,
} from '@listora/marketplaces';
import { desiredStateForContent } from '@listora/marketplaces';
import { sampleListingContent } from '@listora/marketplaces/testing';
import { isRetryableFailure } from '@listora/operations';

import { runSteps as recordedSteps } from '../adapter/runner-sessions.ts';
import type { AutomationSessions, SessionRequest, SessionRun } from '../adapter/sessions.ts';
import { readPhoneAnswer } from '../phone/answers.ts';
import { BridgeBackend } from '../phone/backend.ts';
import { phoneSessions } from '../phone/conformance-support.ts';
import { PlaywrightPhoneHost } from '../phone/test-host.ts';
import { automationProfile, standInProfile } from '../profiles.ts';
import { loadChromium } from '../runner/playwright.ts';
import { ScriptSession } from '../runner/script-session.ts';
import type { PageDriver } from '../runner/types.ts';
import { Pacing } from '../safety/pacing.ts';
import { QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { createDepopAutomationAdapter } from './adapter.ts';
import { DEPOP_STEP_TIMEOUT_MS } from './fake/conformance-driver.ts';
import { FakeDepopSite } from './fake/fake-depop-site.ts';
import { expectSubmit, fillListing, openSellForm } from './pages/listing-form.ts';
import type { DepopAutomationPayload } from './payload.ts';
import { depopSite } from './site.ts';

const connection = { id: 'connection-depop', mode: 'automation', status: 'connected' } as const;
const ctx = (): AdapterContext => ({ signal: new AbortController().signal, connection });

const site = await FakeDepopSite.start();
const sessions = phoneSessions(site, 'depop', site.url, DEPOP_STEP_TIMEOUT_MS);
/** Each call the phone answered, with its answer as it crosses the API. */
const answered: { request: SessionRequest; answer: SessionRun<unknown> }[] = [];
const noted: AutomationSessions = {
  use: async <T>(request: SessionRequest) => {
    const answer = await sessions.use<T>(request);
    answered.push({ request, answer });
    return answer;
  },
};
const adapter = createDepopAutomationAdapter({
  siteUrl: site.url,
  profile: { ...automationProfile('depop'), pacing: QUICK_PACING },
  sessions: noted,
  photos: stubPhotos,
  logger: silentLogger,
});

/** Invented jeans, as most of the stopped posts were bottoms: no brand, three hashtags. */
const JEANS = sampleListingContent({
  item: {
    brand: null,
    productName: 'Jeans',
    department: 'women',
    category: 'clothing/bottoms/jeans',
    sizeLabel: 'M',
    colors: ['blue'],
    materials: ['denim'],
    conditionNotes: null,
  },
  variant: {
    title: 'Jeans M Dark Wash',
    description: 'Jeans in a dark wash.\nNo flaws. Inseam 30 in.',
    aspects: [],
    hashtags: ['denim', 'straightleg', 'y2k'],
  },
});

let sequence = 0;
function newRef(): ListingRef {
  sequence += 1;
  const id = `depop-phone-${String(process.pid)}-${String(sequence)}`;
  return {
    listingId: id,
    externalListingId: null,
    externalSku: `TO${String(sequence)}`,
    externalUrl: null,
  };
}

function create(
  listing: ListingRef,
  content: ListingContent = JEANS,
  attempt = 1,
): OperationRequest<DepopAutomationPayload> {
  return {
    operationId: `op-${listing.listingId}`,
    kind: 'create',
    idempotencyKey: `key-${listing.listingId}`,
    attempt,
    listing,
    desired: desiredStateForContent('create', content),
    payload: adapter.buildPayload(content.item, content.variant),
  };
}

/** The listing text exactly as Listora holds it: the copy, the code line, the three hashtags. */
const text = (ref: ListingRef): string =>
  `${JEANS.variant.description}\n\nSKU: ${ref.externalSku ?? ''}\n\n#denim #straightleg #y2k`;

/** What Listora meant the jeans' listing to be. */
const MEANT = {
  status: 'ONSALE',
  priceCents: 4500,
  category: ['Women', 'Bottoms', 'Jeans'],
  size: 'M',
  condition: 'used_excellent',
  colours: ['Blue'],
  boosted: false,
} as const;

describe("a new Depop listing on the phone runtime, with Depop's own fill from the photos", () => {
  afterEach(() => {
    site.clearFaults();
  });

  afterAll(async () => {
    await sessions.close();
    await site.close();
  });

  it("fills the form once when the Category box words Listora's pick as Depop's own form did on 2026-12-18, and is ready to post", async () => {
    // The sell form filled through the phone's page backend, with every action noted: the look
    // at Depop's own form on 2026-12-18 showed the box read "Women > Jeans" after the pick of
    // Jeans, and the read-back cleared and picked it again three times.
    const browser = await (await loadChromium()).launch({ headless: true });
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        storageState: { cookies: [{ ...site.issueSession() }], origins: [] },
      });
      const profile = {
        ...standInProfile(automationProfile('depop'), site.url),
        pacing: QUICK_PACING,
      };
      const session = new ScriptSession(
        new BridgeBackend(new PlaywrightPhoneHost(await context.newPage())),
        {
          profile,
          pacing: new Pacing(profile.pacing),
          logger: silentLogger,
          stepTimeoutMs: DEPOP_STEP_TIMEOUT_MS,
          close: () => Promise.resolve([]),
        },
      );
      const payload = adapter.buildPayload(JEANS.item, JEANS.variant);
      const signal = AbortSignal.timeout(120_000);
      const actions: string[] = [];
      /** The page, with each click and each field filled noted by its selector. */
      const noted = (page: PageDriver): PageDriver =>
        new Proxy(page, {
          get(target, name) {
            const member: unknown = Reflect.get(target, name, target);
            if (typeof member !== 'function') return member;
            return (...values: unknown[]): unknown => {
              if (name === 'click' || name === 'fill') {
                actions.push(`${name} ${String(values[0])}`);
              }
              return Reflect.apply(member, target, values);
            };
          },
        });
      const run = await session.run(
        'fill the sell form',
        (step) =>
          step('fill in the listing', { mutates: false, timeScale: 4 }, async (page) => {
            await openSellForm(page, depopSite(site.url));
            const photos = await Promise.all(
              payload.photos.map((photo) => stubPhotos.fetch(photo.url, signal)),
            );
            await fillListing(noted(page), payload, 'TO900', photos);
            await expectSubmit(page, 'post');
            return {
              category: await page.value('input[id="group-input"]'),
              size: await page.value('input[id="variants-input"]'),
            };
          }),
        signal,
      );

      // The exact words Depop's own form showed, kept: the form is ready to post.
      expect(run).toMatchObject({
        ok: true,
        mutated: false,
        value: { category: 'Women > Jeans', size: 'M' },
      });
      // One pick of the category and one of the size, and every field filled once.
      expect(
        actions.filter((action) => /^click ul#group-menu .*"Jeans"\)$/.test(action)),
      ).toHaveLength(1);
      expect(actions.filter((action) => action.includes('variants-menu'))).toHaveLength(1);
      expect(actions.filter((action) => action === 'fill textarea#description')).toHaveLength(1);
    } finally {
      await browser.close();
    }
  });

  it("posts what Listora filled when Depop's fill lands over it again, the seller's words to the letter", async () => {
    // Depop's own category over Listora's again, after Listora had put its picks back once.
    const ref = newRef();
    site.inject({ action: 'form', fault: { type: 'photo_fill', again: 1 } });
    const outcome = await adapter.execute(create(ref), ctx());

    expect(outcome).toMatchObject({ type: 'confirmed' });
    const posted = site.productsWithSku(ref.externalSku ?? '');
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ ...MEANT, description: text(ref) });
    // Read back from Depop as the engine reads it: her copy, unchanged.
    const slug = outcome.type === 'confirmed' ? (outcome.externalListingId ?? null) : null;
    expect(await adapter.readListing({ ...ref, externalListingId: slug }, ctx())).toMatchObject({
      found: true,
      status: 'active',
      description: JEANS.variant.description,
      priceCents: 4500,
    });
  });

  it("fills the description again when Depop's fill empties it after Listora filled it", async () => {
    // 2026-11-07: filled, emptied by Depop, and refused on Post with "This field is required".
    const ref = newRef();
    site.inject({
      action: 'form',
      fault: { type: 'photo_fill', landings: 2, everyMs: 1_200, takes: ['description'] },
    });

    expect(await adapter.execute(create(ref), ctx())).toMatchObject({ type: 'confirmed' });
    expect(site.productsWithSku(ref.externalSku ?? '')).toMatchObject([
      { ...MEANT, description: text(ref) },
    ]);
  });

  it('fills a field Depop empties at Post again and posts once more in the same run', async () => {
    const ref = newRef();
    site.inject({
      action: 'form',
      fault: {
        type: 'marks_on_post',
        field: 'description',
        words: 'This field is required',
        empties: true,
      },
    });
    const outcome = await adapter.execute(create(ref), ctx());

    expect(outcome).toMatchObject({
      type: 'confirmed',
      excerpt: {
        steps: expect.arrayContaining([
          'post',
          'fill in the listing again',
          'post again',
        ]) as unknown,
      },
    });
    expect(site.productsWithSku(ref.externalSku ?? '')).toMatchObject([
      { ...MEANT, description: text(ref) },
    ]);
  });

  it('says in one plain sentence what Depop refused, with a Retry that works, and leaves nothing on Depop', async () => {
    const ref = newRef();
    site.inject({
      action: 'form',
      fault: {
        type: 'marks_on_post',
        field: 'description',
        words: 'This field is required',
        empties: true,
        times: 2,
      },
    });
    const refused = await adapter.execute(create(ref), ctx());

    expect(refused).toMatchObject({
      type: 'rejected',
      code: 'form_refused',
      message: 'Depop emptied the description Listora filled in, so this listing is not on Depop.',
      fixHint: 'Tap Retry to try again.',
    });
    // A failure the app offers Retry for, no listing and no draft on Depop.
    expect(isRetryableFailure('form_refused', 'create')).toBe(true);
    expect(refused).not.toHaveProperty('externalListingId');
    expect(site.productsWithSku(ref.externalSku ?? '')).toHaveLength(0);
    expect(site.drafts()).toBe(0);

    // Retry: it looks for the listing first, finds none, and posts it once.
    expect(await adapter.execute(create(ref, JEANS, 2), ctx())).toMatchObject({
      type: 'confirmed',
    });
    expect(site.productsWithSku(ref.externalSku ?? '')).toMatchObject([
      { ...MEANT, description: text(ref) },
    ]);
  });

  it('never posts a form Depop keeps changing: a failure with a Retry, nothing on Depop', async () => {
    const ref = newRef();
    // Its own category again every time Listora picks hers, more often than Listora fills.
    site.inject({ action: 'form', fault: { type: 'photo_fill', again: 5 } });
    const refused = await adapter.execute(create(ref), ctx());

    expect(refused).toMatchObject({
      type: 'rejected',
      code: 'form_not_kept',
      message:
        'Depop kept changing the category after Listora filled it in, so this listing is not on Depop.',
      fixHint: 'Tap Retry to try again.',
      // No step that could have sent anything ran.
      excerpt: { mutated: false, steps: ['get the photos', 'fill in the listing'] },
    });
    expect(isRetryableFailure('form_not_kept', 'create')).toBe(true);
    expect(site.productsWithSku(ref.externalSku ?? '')).toHaveLength(0);
    expect(site.drafts()).toBe(0);
  });

  it('keeps what the script saw of a form Depop kept changing, labels only, with the failed run', async () => {
    const ref = newRef();
    site.inject({ action: 'form', fault: { type: 'photo_fill', again: 5 } });
    answered.length = 0;
    const refused = await adapter.execute(create(ref), ctx());

    // Nothing of it reaches the seller or the operation: the same words as before.
    expect(refused).toMatchObject({ type: 'rejected', code: 'form_not_kept' });
    expect(refused).not.toHaveProperty('seen');
    expect(JSON.stringify(refused)).not.toContain('T-shirts');

    // The run's record, as the server writes it from the phone's answer.
    const call = answered.at(-1);
    if (call === undefined) throw new Error('the phone answered no call');
    const run = readPhoneAnswer(call.request.call, call.answer);
    if (run.type !== 'ran') throw new Error(`the call ${run.type}`);
    const steps = recordedSteps(run.result);
    expect(steps.map((step) => (step as { name: string }).name)).toEqual([
      'get the photos',
      'fill in the listing',
    ]);
    expect(steps[0]).not.toHaveProperty('seen');
    // One look for each of the three fills: the category Listora picked, and Depop's Category
    // box each time (its own category, set, its menu never searched), with the picks made
    // just before and the box right after each pick of a fill made again. The fake's fill
    // also puts its own condition back, which the second look names.
    const own = 'Women > T-shirts';
    const box = { box: own, set: true, menu: 'No option', picked: [], itemInfoAdded: true };
    const after = (fields: string[]) => fields.map((field) => ({ field, box: own }));
    expect(steps[1]).toEqual({
      name: 'fill in the listing',
      ms: expect.any(Number) as unknown,
      seen: {
        category: ['Women', 'Bottoms', 'Jeans'],
        looks: [
          {
            ...box,
            fill: 1,
            filled: [
              'description',
              'category',
              'size',
              'brand',
              'condition',
              'details',
              'price',
              'boost',
            ],
            boxAfter: [],
            changed: ['category'],
          },
          {
            ...box,
            fill: 2,
            filled: ['category', 'size', 'details'],
            boxAfter: after(['category', 'size', 'details']),
            changed: ['category', 'condition'],
          },
          {
            ...box,
            fill: 3,
            filled: ['category', 'size', 'condition', 'details'],
            boxAfter: after(['category', 'size', 'condition', 'details']),
            changed: ['category'],
          },
        ],
      },
    });
    // Labels and the form's state only: none of the listing's text, price, or code. The steps'
    // times are left out of the look: a time in milliseconds can hold the price's digits.
    const kept = JSON.stringify(steps.map((step) => ({ ...(step as object), ms: null })));
    for (const hers of ['dark wash', 'Inseam', 'SKU', ref.externalSku ?? '', '45', '#denim']) {
      expect(kept).not.toContain(hers);
    }
  });

  it('keeps nothing extra with a post that goes through', async () => {
    const ref = newRef();
    site.inject({ action: 'form', fault: { type: 'photo_fill', again: 1 } });
    answered.length = 0;

    expect(await adapter.execute(create(ref), ctx())).toMatchObject({ type: 'confirmed' });
    for (const { request, answer } of answered) {
      const run = readPhoneAnswer(request.call, answer);
      if (run.type !== 'ran') throw new Error(`the call ${run.type}`);
      for (const step of recordedSteps(run.result)) expect(step).not.toHaveProperty('seen');
    }
  });

  it('posts a listing without a brand under Depop\'s own "Other": its form asks for a brand at Post', async () => {
    // Depop's own sell form, 2026-12-19: a made-up listing without a brand, for whose pictures
    // Depop suggested none, was refused at Post twice with its brand box marked, and Listora
    // said "Depop emptied the brand Listora filled in". Nothing was posted.
    const ref = newRef();
    site.inject({ action: 'form', fault: { type: 'photo_fill', takes: [] } });
    const outcome = await adapter.execute(create(ref), ctx());

    // One Post, taken: no field marked, nothing filled again.
    expect(outcome).toMatchObject({
      type: 'confirmed',
      excerpt: { steps: ['get the photos', 'fill in the listing', 'post', 'look for the listing'] },
    });
    expect(site.productsWithSku(ref.externalSku ?? '')).toMatchObject([
      { ...MEANT, description: text(ref), brand: 'Other' },
    ]);
  });

  it('posts a listing whose brand Depop\'s list lacks under "Other" when Depop suggests none, her words unchanged', async () => {
    const ref = newRef();
    const unlisted = { ...JEANS, item: { ...JEANS.item, brand: 'Quiet Harbor Denim' } };
    site.inject({ action: 'form', fault: { type: 'photo_fill', takes: [] } });

    expect(await adapter.execute(create(ref, unlisted), ctx())).toMatchObject({
      type: 'confirmed',
    });
    expect(site.productsWithSku(ref.externalSku ?? '')).toMatchObject([
      { ...MEANT, description: text(ref), brand: 'Other' },
    ]);
  });

  it("keeps the brand Depop's fill suggests from the photos when Listora has none, as before", async () => {
    const ref = newRef();

    expect(await adapter.execute(create(ref), ctx())).toMatchObject({ type: 'confirmed' });
    expect(site.productsWithSku(ref.externalSku ?? '')).toMatchObject([
      { ...MEANT, description: text(ref), brand: 'Nike' },
    ]);
  });

  it('changes nothing else: every other listing on the shop and the request itself are as they were', async () => {
    // What the seller already has is never touched by a post, whether it goes through or not.
    const hers = [
      site.seed({ description: 'Wool coat, camel.\n\nSKU: TO900\n\n#wool', priceCents: 6400 }),
      site.seed({ description: 'Silk scarf, hand rolled.', priceCents: 1800 }),
    ];
    const before = hers.map((slug) => site.product(slug));
    const listed = site.products().length;
    const [posts, fails] = [newRef(), newRef()];
    const requests = [create(posts), create(fails)];
    const asBuilt = structuredClone(requests);

    expect(await adapter.execute(requests[0] ?? create(posts), ctx())).toMatchObject({
      type: 'confirmed',
    });
    site.inject({
      action: 'form',
      fault: {
        type: 'marks_on_post',
        field: 'description',
        words: 'This field is required',
        empties: true,
        times: 2,
      },
    });
    expect(await adapter.execute(requests[1] ?? create(fails), ctx())).toMatchObject({
      type: 'rejected',
    });

    expect(hers.map((slug) => site.product(slug))).toEqual(before);
    expect(requests).toEqual(asBuilt);
    // One new listing, the one she asked for, and no draft.
    expect(site.products()).toHaveLength(listed + 1);
    expect(site.drafts()).toBe(0);
  });
});
