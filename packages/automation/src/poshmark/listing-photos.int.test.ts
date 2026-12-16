/**
 * Every photo of a Poshmark listing, as the import's reader gets them (docs/features/imports.md,
 * "Photos the list does not show"), in a real headless Chromium on the fake Poshmark, whose
 * closet list shows only each listing's cover photo, as a real closet's did. No real Poshmark
 * traffic; every listing is invented.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { AdapterContext } from '@listora/marketplaces';

import { automationProfile, standInProfile } from '../profiles.ts';
import {
  FakeSiteSessions,
  QUICK_PACING,
  silentLogger,
  stubPhotos,
  testRunner,
} from '../test-support.ts';
import { createPoshmarkAutomationAdapter } from './adapter.ts';
import { FakePoshmark, type FakePoshmarkOptions } from './fake/fake-poshmark.ts';
import { MAX_OWN_PAGES_PER_CALL } from './scripts.ts';

describe("the Poshmark import's photos (headless Chromium, fake Poshmark)", () => {
  const { runner } = testRunner({ stepTimeoutMs: 4_000 });
  const connection = {
    id: 'connection-poshmark',
    mode: 'automation',
    status: 'connected',
  } as const;
  const ctx = (): AdapterContext => ({ signal: new AbortController().signal, connection });
  const sites: FakePoshmark[] = [];

  /** A closet of its own, and the adapter that reads it. */
  async function closet(options: FakePoshmarkOptions = {}) {
    const site = await FakePoshmark.start(0, options);
    sites.push(site);
    const profile = {
      ...standInProfile(automationProfile('poshmark'), site.url),
      pacing: QUICK_PACING,
    };
    const adapter = createPoshmarkAutomationAdapter({
      profile,
      sessions: new FakeSiteSessions(site, runner, profile),
      photos: stubPhotos,
      logger: silentLogger,
      settleWaitMs: 50,
      newWaitMs: 50,
    });
    const seed = (title: string, photos: number) =>
      site.seed({
        title,
        priceCents: 2000,
        photoSizes: Array.from({ length: photos }, () => 4),
      });
    const urls = (id: string, photos: number) =>
      Array.from({ length: photos }, (_, index) => `${site.url}/media/${id}-${String(index)}.jpg`);
    /** The listing pages opened since `from`. */
    const pagesSince = (from: number) =>
      site.requests.slice(from).filter((request) => request.action === 'listing').length;
    return { site, adapter, seed, urls, pagesSince };
  }

  afterEach(() => {
    for (const site of sites) site.clearFaults();
  });

  afterAll(async () => {
    await runner.close();
    for (const site of sites) await site.close();
  });

  describe('an import page', () => {
    let shop: Awaited<ReturnType<typeof closet>>;
    const ids: string[] = [];

    beforeAll(async () => {
      // Two closet pages, each with more new listings than one call reads on their own pages.
      shop = await closet({ pageSize: 25 });
      for (let index = 0; index < 48; index += 1) {
        ids.push(shop.seed(`Invented garment ${String(index + 1)}`, 2 + (index % 3)));
      }
    });

    it("reads each new listing's own page, a bounded number per call, and goes on in the same closet page", async () => {
      const from = shop.site.requests.length;
      const cursors: (string | null)[] = [];
      const read = new Map<string, string[]>();
      const ownPages: string[] = [];
      let cursor: string | null = null;
      do {
        cursors.push(cursor);
        const page = await shop.adapter.listListings(cursor, ctx());
        for (const listing of page.listings) {
          // A listing is returned once, however the closet's pages are cut.
          expect(read.has(listing.externalListingId)).toBe(false);
          read.set(listing.externalListingId, listing.details.photoUrls);
        }
        expect((page.ownPages ?? []).length).toBeLessThanOrEqual(MAX_OWN_PAGES_PER_CALL);
        ownPages.push(...(page.ownPages ?? []));
        cursor = page.next;
      } while (cursor !== null);

      // The first closet page in two calls, then the second (whose cursor is 25) in two.
      expect(cursors).toEqual([null, '#20', '25', '25#20']);
      // Every listing, with every photo its own page shows, cover first.
      expect([...read.keys()].sort()).toEqual([...ids].sort());
      for (const [index, id] of ids.entries()) {
        expect(read.get(id), id).toEqual(shop.urls(id, 2 + (index % 3)));
      }
      expect(ownPages.sort()).toEqual([...ids].sort());
      expect(shop.pagesSince(from)).toBe(48);
    });

    it('reads no page of a listing Listora has: the list is all it needs', async () => {
      const from = shop.site.requests.length;
      const first = await shop.adapter.listListings(null, ctx(), ids);
      expect(first.next).toBe('25');
      expect(first.listings).toHaveLength(25);
      expect(first.ownPages).toBeUndefined();
      // As the list shows them: the cover alone.
      expect(first.listings.every((listing) => listing.details.photoUrls.length === 1)).toBe(true);
      expect(shop.pagesSince(from)).toBe(0);
    });

    it("imports a listing as the list shows it when its own page can't be read or shows none yet", async () => {
      const [newest, second, ...held] = [...ids].reverse();
      // The newest listing's page is one Listora no longer reads, the next one's shows no
      // listing yet: neither ends the import, and neither is named as read on its page.
      shop.site.inject({ action: 'listing', fault: { type: 'redesign' } });
      shop.site.inject({ action: 'listing', fault: { type: 'not_shown_yet' } });
      const page = await shop.adapter.listListings(null, ctx(), held);
      expect(page.ownPages).toBeUndefined();
      expect(
        page.listings
          .filter((listing) => [newest, second].includes(listing.externalListingId))
          .map((listing) => listing.details.photoUrls),
      ).toEqual([shop.urls(newest ?? '', 1), shop.urls(second ?? '', 1)]);
    });

    it('stops the import at a check on a listing page, as on any page', async () => {
      const [, ...held] = [...ids].reverse();
      shop.site.inject({ action: 'listing', fault: { type: 'captcha' } });
      await expect(shop.adapter.listListings(null, ctx(), held)).rejects.toMatchObject({
        code: 'captcha',
      });
    });
  });

  it('reads no page where the list itself shows every photo', async () => {
    const shop = await closet({ closetPhotos: 'all' });
    const dress = shop.seed('Invented dress', 4);
    const tee = shop.seed('Invented tee', 1);
    const from = shop.site.requests.length;
    const page = await shop.adapter.listListings(null, ctx());
    const photos = (id: string) =>
      page.listings.find((listing) => listing.externalListingId === id)?.details.photoUrls;
    expect(photos(dress)).toEqual(shop.urls(dress, 4));
    // One photo in a list that shows them all could still be all the list carries: its page
    // says.
    expect(photos(tee)).toEqual(shop.urls(tee, 1));
    expect(page.ownPages).toEqual([tee]);
    expect(shop.pagesSince(from)).toBe(1);
  });

  it("reads named listings' own pages, for sale or sold, and names the pages it read", async () => {
    const shop = await closet();
    const skirt = shop.seed('Invented skirt', 3);
    const boots = shop.seed('Invented boots', 5);
    const hat = shop.seed('Invented hat', 2);
    const scarf = shop.seed('Invented scarf', 2);
    shop.site.sell(boots);
    shop.site.remove(hat);
    const from = shop.site.requests.length;
    // The scarf's page is one Listora can't read this time.
    shop.site.inject({ action: 'listing', fault: { type: 'redesign' } });
    const page = await shop.adapter.readListingPages([scarf, skirt, boots, hat], ctx());

    expect(page.next).toBeNull();
    // The deleted listing's page was read and shows no listing; the scarf's was not read.
    expect(page.ownPages).toEqual([skirt, boots, hat]);
    expect(
      page.listings.map((listing) => [
        listing.externalListingId,
        listing.status,
        listing.details.photoUrls,
      ]),
    ).toEqual([
      [skirt, 'active', shop.urls(skirt, 3)],
      [boots, 'sold', shop.urls(boots, 5)],
    ]);
    // Only reads, and only those listings' pages.
    const requests = shop.site.requests.slice(from);
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
    expect(requests.filter((request) => request.action === 'closet')).toEqual([]);
    expect(shop.pagesSince(from)).toBe(4);
  });
});
