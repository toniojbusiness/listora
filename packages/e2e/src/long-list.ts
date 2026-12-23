/**
 * A long inventory, for the UI tests and the measurements of the Inventory list
 * (docs/features/inventory.md, "A long list"): invented items written straight into the
 * stack's database, each with one ready photo whose thumbnail really is in the stack's storage,
 * so the list downloads and draws as many photos as a shop of that size. Two in three are for
 * sale on Poshmark, and half of those on Depop too, so a row shows what a real one shows.
 * Development and tests only.
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { createInventoryItem, inTransaction, jsonb, type Db } from '@listora/db';
import sharp from 'sharp';

/** How many different photos the items share. */
const PHOTO_VARIANTS = 12;
/** A thumbnail's size, as the photo pipeline makes it. */
const THUMBNAIL = { width: 480, height: 640 };
/** The most items one call seeds. */
export const LONG_LIST_LIMIT = 2000;

export interface LongInventory {
  /** Every seeded item's SKU, newest first: the order of the Inventory list. */
  skus: string[];
}

/** A thumbnail of about a real one's bytes: a tint under noise, which JPEG cannot shrink. */
async function thumbnail(variant: number): Promise<Uint8Array> {
  const hue = (variant * 360) / PHOTO_VARIANTS;
  const noise = await sharp({
    create: {
      ...THUMBNAIL,
      channels: 3,
      background: { r: 128, g: 128, b: 128 },
      noise: { type: 'gaussian', mean: 128, sigma: 18 },
    },
  })
    .png()
    .toBuffer();
  return new Uint8Array(
    await sharp(noise)
      .modulate({ hue })
      .tint({ r: 150, g: 110, b: 170 })
      .jpeg({ quality: 70 })
      .toBuffer(),
  );
}

/**
 * Seeds `count` items into the account of the user signed in as `email`, and answers their
 * SKUs in the list's order. The account must exist (the user signed in once). With a `brand`
 * every item is of that brand, so a test that shares its account finds its own by searching.
 */
export async function seedLongInventory(
  db: Db,
  storageDir: string,
  email: string,
  count: number,
  brand?: string,
): Promise<LongInventory> {
  const member = await db
    .selectFrom('app_user')
    .innerJoin('membership', 'membership.user_id', 'app_user.id')
    .select('membership.account_id')
    .where('app_user.email', '=', email)
    .executeTakeFirst();
  if (member === undefined) throw new Error(`no account for ${email}`);
  const accountId = member.account_id;

  const items = await inTransaction(db, async (trx) => {
    const created = [];
    for (let number = 1; number <= count; number += 1) {
      const listed = number % 3 !== 0;
      created.push(
        await createInventoryItem(trx, accountId, {
          status: listed ? 'listed' : 'ready',
          title: `${['Wool coat', 'Denim jacket', 'Linen dress', 'Silk scarf', 'Leather boots'][number % 5] ?? 'Item'} ${String(number)}`,
          brand: brand ?? ['Invented Brand', 'Made Up Label', 'Nobody & Co'][number % 3] ?? null,
          size_label: ['XS', 'S', 'M', 'L', 'XL'][number % 5] ?? null,
          list_price_cents: 1500 + (number % 40) * 100,
          ownership: 'own',
        }),
      );
    }
    await trx
      .insertInto('photo')
      .values(
        created.map((item) => {
          const key = createHash('md5').update(item.id).digest('hex');
          const original = `photos/${item.id}/0/original.jpg`;
          const sha256 = createHash('sha256').update(item.id).digest('hex');
          return {
            account_id: accountId,
            item_id: item.id,
            position: 0,
            role: 'front' as const,
            storage_key: original,
            width: 3024,
            height: 4032,
            sha256,
            phash: sha256.slice(0, 16),
            derivatives: jsonb({
              original: { key: original, width: 3024, height: 4032, byteSize: 1_800_000, sha256 },
              ai: {
                key: `photos/${item.id}/0/ai.jpg`,
                width: 768,
                height: 1024,
                byteSize: 150_000,
                sha256,
              },
              thumbnail: {
                key: `public/${key}/thumbnail.jpg`,
                ...THUMBNAIL,
                byteSize: 50_000,
                sha256,
              },
              listing: {
                key: `public/${key}/listing.jpg`,
                width: 1200,
                height: 1600,
                byteSize: 400_000,
                sha256,
              },
            }),
            status: 'ready' as const,
            processed_at: new Date(),
          };
        }),
      )
      .execute();
    const listings = created.flatMap((item, index) => {
      const number = index + 1;
      if (number % 3 === 0) return [];
      return (number % 2 === 0 ? (['poshmark', 'depop'] as const) : (['poshmark'] as const)).map(
        (marketplace) => ({
          account_id: accountId,
          item_id: item.id,
          marketplace,
          status: 'active' as const,
          title: item.title,
          price_cents: item.list_price_cents,
          listed_at: new Date(),
        }),
      );
    });
    await trx.insertInto('marketplace_listing').values(listings).execute();
    return created;
  });

  const photos = await Promise.all(
    Array.from({ length: PHOTO_VARIANTS }, (_, variant) => thumbnail(variant)),
  );
  for (const [index, item] of items.entries()) {
    const key = createHash('md5').update(item.id).digest('hex');
    const path = join(storageDir, 'public', key, 'thumbnail.jpg');
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, photos[index % PHOTO_VARIANTS] ?? new Uint8Array());
  }
  // Item ids are UUIDv7, so the newest added, the first in the list, is the last one made.
  return { skus: items.map((item) => item.sku).reverse() };
}
