/**
 * A new Depop listing posted by the phone runtime (the code the iPhone and iPad app runs, in
 * headless Chromium standing in for its web view) on the fake Depop site, whose sell form does
 * what Depop's did on a seller's account: its own fill from the photos lands after they show
 * as added and over what the form holds. On 2026-12-16 and -17 all 22 of her Depop posts
 * stopped there ("Depop's listing form no longer shows the category"), and on 2026-11-07 it
 * emptied a description Listora had filled ("Description: This field is required"). The form is
 * now filled after Depop's fill and read back before Post; a field Depop still empties at Post
 * is filled again and posted once more in the same run; and a post that cannot go through is a
 * failure with a Retry, in plain words, with nothing left on Depop. No traffic goes to Depop.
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

import { phoneSessions } from '../phone/conformance-support.ts';
import { automationProfile } from '../profiles.ts';
import { QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { createDepopAutomationAdapter } from './adapter.ts';
import { DEPOP_STEP_TIMEOUT_MS } from './fake/conformance-driver.ts';
import { FakeDepopSite } from './fake/fake-depop-site.ts';
import type { DepopAutomationPayload } from './payload.ts';

const connection = { id: 'connection-depop', mode: 'automation', status: 'connected' } as const;
const ctx = (): AdapterContext => ({ signal: new AbortController().signal, connection });

const site = await FakeDepopSite.start();
const sessions = phoneSessions(site, 'depop', site.url, DEPOP_STEP_TIMEOUT_MS);
const adapter = createDepopAutomationAdapter({
  siteUrl: site.url,
  profile: { ...automationProfile('depop'), pacing: QUICK_PACING },
  sessions,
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

  it("posts what Listora filled when Depop's fill lands over it again, the seller's words to the letter", async () => {
    // Her 22 stopped posts: Depop's category over Listora's again after Listora had put its
    // picks back once ("Depop's listing form no longer shows the category").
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
      message:
        'Depop emptied the description when Listora posted, so this listing is not on Depop.',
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
        'Depop kept changing the category after Listora filled it in, so Listora did not post this listing.',
      fixHint: 'Nothing is on Depop. Tap Retry to try again.',
      // No step that could have sent anything ran.
      excerpt: { mutated: false, steps: ['get the photos', 'fill in the listing'] },
    });
    expect(isRetryableFailure('form_not_kept', 'create')).toBe(true);
    expect(site.productsWithSku(ref.externalSku ?? '')).toHaveLength(0);
    expect(site.drafts()).toBe(0);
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
