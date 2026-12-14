/**
 * The seller's own sold titles read from real Postgres: which sales count, which title each
 * sold under, and how long it took. Every item and sale is invented.
 */
import { createDatabase, createInventoryItem, jsonb, SchemaMigrator, type Db } from '@listora/db';
import { createScratchDatabase, type ScratchDatabase } from '@listora/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadOwnTitleWords, loadSoldTitles } from './own-title-words.ts';

const NOW = new Date('2026-12-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

type Marketplace = 'depop' | 'poshmark' | 'vinted' | 'ebay';

describe('loadSoldTitles (real Postgres)', () => {
  let scratch: ScratchDatabase;
  let db: Db;
  let accountId: string;
  let otherAccountId: string;
  let sequence = 0;

  beforeAll(async () => {
    scratch = await createScratchDatabase('own_title_words');
    db = createDatabase({ connectionString: scratch.url, max: 5 });
    await new SchemaMigrator(db).migrateToLatest();
    const account = async (name: string) => {
      const row = await db
        .insertInto('account')
        .values({ name, sku_prefix: name.slice(0, 2).toUpperCase() })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    };
    accountId = await account('Seller');
    otherAccountId = await account('Other');
  });

  afterAll(async () => {
    await db.destroy();
    await scratch.drop();
  });

  async function item(account: string, title: string | null, brand: string | null = null) {
    const created = await createInventoryItem(db, account, { title, brand });
    return created.id;
  }

  /** A listing of `itemId`; `created` says Listora made it (a succeeded create), not an import. */
  async function listing(
    account: string,
    itemId: string,
    marketplace: Marketplace,
    options: { title?: string | null; listedAt?: Date | null; created?: boolean } = {},
  ) {
    sequence += 1;
    const row = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: account,
        item_id: itemId,
        marketplace,
        status: 'active',
        external_listing_id: `ext-${String(sequence)}`,
        title: options.title ?? null,
        listed_at: options.listedAt ?? null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (options.created ?? true) {
      await db
        .insertInto('marketplace_operation')
        .values({
          account_id: account,
          listing_id: row.id,
          kind: 'create',
          idempotency_key: `create-${String(sequence)}`,
          desired: jsonb({}),
          content: jsonb({}),
          status: 'succeeded',
          success_evidence: 'read_back',
          origin: 'user',
        })
        .execute();
    }
    return row.id;
  }

  async function sale(
    account: string,
    marketplace: Marketplace,
    soldAt: Date,
    items: readonly { itemId: string; listingId?: string }[],
    status: 'detected' | 'confirmed' | 'shipped' | 'canceled' | 'returned' = 'confirmed',
  ) {
    sequence += 1;
    const row = await db
      .insertInto('sale')
      .values({
        account_id: account,
        marketplace,
        external_order_id: `order-${String(sequence)}`,
        sold_at: soldAt,
        detection_source: 'manual',
        status,
        ...(status === 'shipped' ? { shipped_at: soldAt } : {}),
        ...(status === 'canceled' ? { canceled_at: soldAt } : {}),
        ...(status === 'returned' ? { returned_at: soldAt } : {}),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('sale_item')
      .values(
        items.map((sold) => ({
          account_id: account,
          sale_id: row.id,
          marketplace,
          item_id: sold.itemId,
          listing_id: sold.listingId ?? null,
          sale_price_cents: 2400,
        })),
      )
      .execute();
  }

  it('reads nothing for an account that sold nothing', async () => {
    expect(await loadSoldTitles(db, accountId, NOW)).toEqual([]);
    expect(await loadOwnTitleWords(db, accountId, NOW)).toEqual([]);
  });

  it('reads each sold item under the title it sold with, and the days it took', async () => {
    // Sold on Depop under the listing's own title, 6 days after Listora listed it.
    const dress = await item(accountId, 'Floral midi dress', 'Reformation');
    const dressListing = await listing(accountId, dress, 'depop', {
      title: 'Reformation Vintage Floral Midi Dress',
      listedAt: ago(16),
    });
    // The same item was listed on Poshmark earlier: the clock starts at its first listing.
    await listing(accountId, dress, 'poshmark', { title: 'Floral Dress', listedAt: ago(20) });
    await sale(accountId, 'depop', ago(10), [{ itemId: dress, listingId: dressListing }]);

    // Marked sold by hand with no listing: the item's own title, and no known speed.
    const jacket = await item(accountId, 'Vintage Denim Jacket', null);
    await sale(accountId, 'vinted', ago(3), [{ itemId: jacket }]);

    // An imported listing's day is when Listora read it, so it gives no speed.
    const blouse = await item(accountId, 'Floral blouse', 'Madewell');
    const imported = await listing(accountId, blouse, 'poshmark', {
      title: 'Madewell Vintage Floral Blouse',
      listedAt: ago(40),
      created: false,
    });
    await sale(accountId, 'poshmark', ago(5), [{ itemId: blouse, listingId: imported }], 'shipped');

    const titles = await loadSoldTitles(db, accountId, NOW);
    // The newest sale first.
    expect(titles).toEqual([
      { title: 'Vintage Denim Jacket', brand: null, daysToSell: null },
      { title: 'Madewell Vintage Floral Blouse', brand: 'Madewell', daysToSell: null },
      { title: 'Reformation Vintage Floral Midi Dress', brand: 'Reformation', daysToSell: 10 },
    ]);
    expect(await loadOwnTitleWords(db, accountId, NOW)).toEqual([
      { word: 'vintage', sold: 3, medianDaysToSell: 10 },
      { word: 'floral', sold: 2, medianDaysToSell: 10 },
    ]);
  });

  it('leaves out what teaches nothing: canceled, returned, too old, eBay, and untitled', async () => {
    const before = await loadSoldTitles(db, accountId, NOW);
    const canceled = await item(accountId, 'Canceled Corduroy Pants');
    await sale(accountId, 'depop', ago(2), [{ itemId: canceled }], 'canceled');
    const returned = await item(accountId, 'Returned Corduroy Skirt');
    await sale(accountId, 'depop', ago(2), [{ itemId: returned }], 'returned');
    const old = await item(accountId, 'Old Corduroy Vest');
    await sale(accountId, 'depop', ago(366), [{ itemId: old }]);
    const ebay = await item(accountId, 'Auction Corduroy Blazer');
    await sale(accountId, 'ebay', ago(2), [{ itemId: ebay }]);
    const untitled = await item(accountId, null);
    await sale(accountId, 'depop', ago(2), [{ itemId: untitled }]);
    const blank = await item(accountId, '   ');
    await sale(accountId, 'depop', ago(2), [{ itemId: blank }]);

    expect(await loadSoldTitles(db, accountId, NOW)).toEqual(before);
  });

  it("counts each item of a bundle, and never another account's sales", async () => {
    const first = await item(otherAccountId, 'Striped Linen Shirt');
    const second = await item(otherAccountId, 'Striped Linen Shorts');
    await sale(otherAccountId, 'depop', ago(1), [{ itemId: first }, { itemId: second }]);

    expect(await loadOwnTitleWords(db, otherAccountId, NOW)).toEqual([
      { word: 'linen', sold: 2, medianDaysToSell: null },
      { word: 'striped', sold: 2, medianDaysToSell: null },
    ]);
    const mine = (await loadOwnTitleWords(db, accountId, NOW)).map((entry) => entry.word);
    expect(mine).not.toContain('linen');
  });
});
