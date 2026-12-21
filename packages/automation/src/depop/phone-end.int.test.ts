/**
 * A Depop listing ended by the phone runtime (the code the iPhone and iPad app runs, in
 * headless Chromium standing in for its web view) on the fake Depop site, whose Delete listing
 * dialog and what follows it are as Depop's own were on 2026-12-19 (the product owner's test
 * shop, one made-up listing posted and deleted):
 *
 * - the dialog has a Close button, the heading "Delete listing", its question, Cancel, and its
 *   own Delete listing; after a delete Depop leaves the listing for the seller's shop page,
 *   which shows a dialog of its own ("Protect your account"). Listora waited for no dialog at
 *   all on the page, so a listing that was deleted was reported as "Depop's product page kept
 *   its Delete listing dialog open", and Listora said it was not sure the change had reached
 *   Depop;
 * - a click on the dialog's Delete listing 31 seconds after the listing was posted deleted
 *   nothing: the dialog stayed, and the listing was still for sale 19 hours later.
 *
 * So an end counts as made only when a read shows the listing is no longer for sale; one Depop
 * still shows for sale is said to be so, with a Retry; and the dialog about the seller's
 * account is never answered. No traffic goes to Depop.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import type { AdapterContext, ListingRef, OperationRequest } from '@listora/marketplaces';
import { isRetryableFailure } from '@listora/operations';

import { phoneSessions } from '../phone/conformance-support.ts';
import { automationProfile } from '../profiles.ts';
import { QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { createDepopAutomationAdapter } from './adapter.ts';
import { FakeDepopSite } from './fake/fake-depop-site.ts';
import type { DepopAutomationPayload } from './payload.ts';

const connection = { id: 'connection-depop', mode: 'automation', status: 'connected' } as const;
const ctx = (): AdapterContext => ({ signal: new AbortController().signal, connection });

const site = await FakeDepopSite.start();
/**
 * A step's time as the server gives it to a device (`AUTOMATION_STEP_TIMEOUT_MS`): the delete
 * waits as long as it does on Depop, 20 seconds when Depop leaves its dialog as it was.
 */
const STEP_TIMEOUT_MS = 30_000;
const sessions = phoneSessions(site, 'depop', site.url, STEP_TIMEOUT_MS);
const adapter = createDepopAutomationAdapter({
  siteUrl: site.url,
  profile: { ...automationProfile('depop'), pacing: QUICK_PACING },
  sessions,
  photos: stubPhotos,
  logger: silentLogger,
});

/** An invented listing of the seller's, for sale on the shop. */
function listed(): ListingRef {
  const slug = site.seed({
    description: 'Denim jacket, cropped.\n\nSKU: TO77\n\n#denim',
    priceCents: 3800,
  });
  return {
    listingId: `listing-${slug}`,
    externalListingId: slug,
    externalSku: 'TO77',
    externalUrl: null,
  };
}

function end(listing: ListingRef, attempt = 1): OperationRequest<DepopAutomationPayload> {
  return {
    operationId: `op-end-${listing.listingId}`,
    kind: 'end',
    idempotencyKey: `key-end-${listing.listingId}`,
    attempt,
    listing,
    desired: { status: 'ended' },
    payload: null,
  };
}

const status = (ref: ListingRef) => site.product(ref.externalListingId ?? '')?.status;

describe('ending a Depop listing on the phone runtime, with the dialogs Depop shows', () => {
  afterEach(() => {
    site.clearFaults();
  });

  afterAll(async () => {
    await sessions.close();
    await site.close();
  });

  it("ends the listing and reads that it is gone, whatever dialog Depop's shop page shows after it, and never answers that one", async () => {
    const ref = listed();
    const answersBefore = site.accountDialogAnswers();
    const outcome = await adapter.execute(end(ref), ctx());

    expect(outcome).toMatchObject({
      type: 'confirmed',
      excerpt: {
        mutated: true,
        steps: ['open the listing', 'find Delete listing', 'delete', 'check the listing is gone'],
      },
    });
    expect(status(ref)).toBe('DELETED');
    // "Protect your account" is the seller's to answer.
    expect(site.accountDialogAnswers()).toBe(answersBefore);
  });

  it('never calls a listing ended that Depop still shows for sale: it tries again on its own first, then fails with a Retry in plain words', async () => {
    // Depop's dialog took the click and deleted nothing (2026-12-19, 31 seconds after a post).
    const ref = listed();
    site.inject({ action: 'delete', fault: { type: 'server_error' }, times: 2 });

    expect(await adapter.execute(end(ref), ctx())).toMatchObject({
      type: 'transient',
      code: 'still_listed',
      message:
        'Depop did not end this listing when Listora asked: it is still for sale on Depop. Listora tries again shortly.',
    });
    expect(status(ref)).toBe('ONSALE');

    const failed = await adapter.execute(end(ref, 2), ctx());
    expect(failed).toMatchObject({
      type: 'rejected',
      code: 'still_listed',
      message: 'Depop did not end this listing when Listora asked: it is still for sale on Depop.',
      fixHint: 'Tap Retry to try again.',
    });
    expect(isRetryableFailure('still_listed', 'end')).toBe(true);
    expect(status(ref)).toBe('ONSALE');

    // Retry, once Depop makes the delete: ended, and read as gone.
    expect(await adapter.execute(end(ref, 3), ctx())).toMatchObject({ type: 'confirmed' });
    expect(status(ref)).toBe('DELETED');
    // Two attempts at the waits a device makes: 20 seconds for the dialog, then four reads.
  }, 120_000);

  it('changes nothing else on the shop: every other listing is as it was', async () => {
    const hers = [
      site.seed({ description: 'Wool coat, camel.\n\nSKU: TO900\n\n#wool', priceCents: 6400 }),
      site.seed({ description: 'Silk scarf, hand rolled.', priceCents: 1800 }),
    ];
    const before = hers.map((slug) => site.product(slug));
    const ref = listed();

    expect(await adapter.execute(end(ref), ctx())).toMatchObject({ type: 'confirmed' });
    expect(hers.map((slug) => site.product(slug))).toEqual(before);
  });
});
