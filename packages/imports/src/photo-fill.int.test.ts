/**
 * The photos a marketplace's list did not show (docs/features/imports.md, "Photos the list does
 * not show"), on real Postgres with a local stand-in for the marketplace's image CDN: the
 * worker's `listing_photo_fill` job adds the photos a listing's own page showed to the item an
 * import made from that listing with only its cover, and to no other item. Every listing, code,
 * and client is invented.
 */
import type { ListingPhotoFillJobPayload } from '@listora/automation';
import { describe, expect, it } from 'vitest';

import { fillListingPhotos } from './photo-fill.ts';
import { SOLD_ITEM_PHOTOS } from './sold.ts';
import { importHarness } from './test-support.ts';

describe('photos the list did not show (real Postgres, a local image CDN)', () => {
  const t = importHarness('photo_fill');

  /** The listing as its closet's list showed it: its cover alone. */
  const fromList = (id: string) => t.listing(id, { title: `Invented ${id}` });

  /** The URLs of the listing's photos as its own page shows them: the cover, then the others. */
  function shown(id: string, others: number): string[] {
    const [cover] = fromList(id).details.photoUrls;
    const root = (cover ?? '').replace(/[^/]+$/, '');
    return [
      cover ?? '',
      ...Array.from({ length: others }, (_, index) => `${root}${id}-${String(index + 2)}.jpg`),
    ];
  }

  /** The item an import made from the listing's list record, and its listing's row. */
  async function importedFromList(id: string) {
    const { entries } = await t.run('poshmark', [fromList(id)]);
    const itemId = entries.find((entry) => entry.external_listing_id === id)?.item_id ?? '';
    const { id: listingId } = await t.db
      .selectFrom('marketplace_listing')
      .select('id')
      .where('account_id', '=', t.accountId)
      .where('external_listing_id', '=', id)
      .executeTakeFirstOrThrow();
    await t.db
      .updateTable('marketplace_listing')
      .set({ photos_read_at: new Date() })
      .where('id', '=', listingId)
      .execute();
    return { itemId, listingId };
  }

  const job = (listingId: string, photoUrls: string[]): ListingPhotoFillJobPayload => ({
    accountId: t.accountId,
    listingId,
    photoUrls: JSON.stringify(photoUrls),
  });

  const photos = (itemId: string) =>
    t.db
      .selectFrom('photo')
      .select(['id', 'position', 'role', 'sha256', 'phash'])
      .where('account_id', '=', t.accountId)
      .where('item_id', '=', itemId)
      .orderBy('position')
      .execute();

  /** The item as the seller has it: what she set on it, and its history. */
  async function item(itemId: string) {
    const row = await t.db
      .selectFrom('inventory_item')
      .select([
        'title',
        'description',
        'status',
        'ownership',
        'client_id',
        'client_code',
        'list_price_cents',
      ])
      .where('id', '=', itemId)
      .executeTakeFirstOrThrow();
    const history = await t.db
      .selectFrom('audit_log')
      .select(['action'])
      .where('item_id', '=', itemId)
      .orderBy('created_at')
      .execute();
    return { ...row, history: history.map((line) => line.action) };
  }

  it("adds the listing's other photos after the cover the item has, in the listing's order, once", async () => {
    const { itemId, listingId } = await importedFromList('skirt');
    const before = { item: await item(itemId), photos: await photos(itemId) };
    expect(before.photos).toHaveLength(1);

    expect(await fillListingPhotos(t.deps, job(listingId, shown('skirt', 3)))).toEqual({
      added: 3,
    });
    const after = await photos(itemId);
    // The photo she had is the same row in the same place; the others follow it.
    expect(after[0]).toEqual(before.photos[0]);
    expect(after.map((photo) => [photo.position, photo.role])).toEqual([
      [0, 'front'],
      [1, 'detail'],
      [2, 'detail'],
      [3, 'detail'],
    ]);
    expect(new Set(after.map((photo) => photo.sha256)).size).toBe(4);
    // Nothing else of the item changed, and its history has no new line.
    expect(await item(itemId)).toEqual(before.item);

    // The job again (a retry): the item has its photos, so nothing is added.
    expect(await fillListingPhotos(t.deps, job(listingId, shown('skirt', 3)))).toEqual({
      added: 0,
      skipped: 'changed',
    });
    expect(await photos(itemId)).toEqual(after);
  });

  it('adds each picture once, and no more than an import takes or a sold item keeps', async () => {
    const forSale = await importedFromList('coat');
    const urls = shown('coat', 20);
    // The listing shows its second photo twice.
    expect(
      await fillListingPhotos(
        t.deps,
        job(forSale.listingId, [...urls.slice(0, 2), ...urls.slice(1)]),
      ),
    ).toEqual({ added: 14 });
    expect(await photos(forSale.itemId)).toHaveLength(15);

    const sold = await importedFromList('boots');
    await t.db
      .updateTable('marketplace_listing')
      .set({ status: 'sold' })
      .where('id', '=', sold.listingId)
      .execute();
    expect(await fillListingPhotos(t.deps, job(sold.listingId, shown('boots', 9)))).toEqual({
      added: SOLD_ITEM_PHOTOS - 1,
    });
    expect(await photos(sold.itemId)).toHaveLength(SOLD_ITEM_PHOTOS);
  });

  it('adds what the image host gives when it does not give every photo', async () => {
    const { itemId, listingId } = await importedFromList('scarf');
    const [cover, second, , fourth] = shown('scarf', 3);
    expect(
      await fillListingPhotos(
        t.deps,
        job(listingId, [cover ?? '', second ?? '', 'http://127.0.0.1:9/gone.jpg', fourth ?? '']),
      ),
    ).toEqual({ added: 2 });
    expect((await photos(itemId)).map((photo) => photo.position)).toEqual([0, 1, 2]);
  });

  it('adds nothing without the cover, and has the page read again later', async () => {
    const { itemId, listingId } = await importedFromList('hat');
    const [, ...others] = shown('hat', 2);
    expect(
      await fillListingPhotos(t.deps, job(listingId, ['http://127.0.0.1:9/gone.jpg', ...others])),
    ).toEqual({ added: 0, skipped: 'not_fetched' });
    expect(await photos(itemId)).toHaveLength(1);
    const listing = await t.db
      .selectFrom('marketplace_listing')
      .select(['photos_read_at', 'photos_tried_at'])
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    expect(listing.photos_read_at).toBeNull();
    expect(listing.photos_tried_at).toBeInstanceOf(Date);
  });

  describe('her setup', () => {
    it('leaves an item she had before the listing joined it with its own photos', async () => {
      // Her item, with the photo she took, and the code her Poshmark listing carries too.
      const itemId = await t.held(
        [{ marketplace: 'depop', description: 'Denim jacket.\n\nJR001' }],
        { ownership: 'own' },
      );
      await t.db
        .insertInto('photo')
        .values({
          account_id: t.accountId,
          item_id: itemId,
          position: 0,
          role: 'front',
          storage_key: `hers-${itemId}`,
          sha256: 'ab'.repeat(32),
          phash: '0123456789abcdef',
        })
        .execute();
      const { entries } = await t.run('poshmark', [
        t.listing('jacket', { description: 'Lined.\n\nJR001' }),
      ]);
      expect(entries).toMatchObject([{ outcome: 'merged', item_id: itemId }]);
      const { id: listingId } = await t.db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('external_listing_id', '=', 'jacket')
        .executeTakeFirstOrThrow();
      const before = { item: await item(itemId), photos: await photos(itemId) };

      expect(await fillListingPhotos(t.deps, job(listingId, shown('jacket', 3)))).toEqual({
        added: 0,
        skipped: 'not_imported',
      });
      expect({ item: await item(itemId), photos: await photos(itemId) }).toEqual(before);
    });

    it('leaves an item whose photo she replaced, and one she added a photo to', async () => {
      const replaced = await importedFromList('tee');
      await t.db
        .updateTable('photo')
        .set({ sha256: 'cd'.repeat(32), phash: 'fedcba9876543210' })
        .where('item_id', '=', replaced.itemId)
        .execute();
      const added = await importedFromList('belt');
      await t.db
        .insertInto('photo')
        .values({
          account_id: t.accountId,
          item_id: added.itemId,
          position: 1,
          role: 'detail',
          storage_key: `hers-${added.itemId}`,
          sha256: 'ef'.repeat(32),
          phash: '0f0f0f0f0f0f0f0f',
        })
        .execute();
      const before = {
        replaced: await photos(replaced.itemId),
        added: await photos(added.itemId),
      };

      for (const [id, listingId] of [
        ['tee', replaced.listingId],
        ['belt', added.listingId],
      ] as const) {
        expect(await fillListingPhotos(t.deps, job(listingId, shown(id, 3)))).toEqual({
          added: 0,
          skipped: 'changed',
        });
      }
      expect({
        replaced: await photos(replaced.itemId),
        added: await photos(added.itemId),
      }).toEqual(before);
    });

    it('leaves an archived item, and a listing of another marketplace', async () => {
      const archived = await importedFromList('vest');
      await t.db
        .updateTable('inventory_item')
        .set({ status: 'archived', pre_archive_status: 'listed' })
        .where('id', '=', archived.itemId)
        .execute();
      expect(await fillListingPhotos(t.deps, job(archived.listingId, shown('vest', 2)))).toEqual({
        added: 0,
        skipped: 'gone',
      });

      const { entries } = await t.run('depop', [t.listing('depop-top')]);
      const { id: depopListing } = await t.db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('external_listing_id', '=', 'depop-top')
        .executeTakeFirstOrThrow();
      expect(await fillListingPhotos(t.deps, job(depopListing, shown('depop-top', 2)))).toEqual({
        added: 0,
        skipped: 'gone',
      });
      expect(await photos(entries[0]?.item_id ?? '')).toHaveLength(1);
      expect(await photos(archived.itemId)).toHaveLength(1);
    });
  });
});
