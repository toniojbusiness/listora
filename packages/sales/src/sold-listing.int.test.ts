/**
 * The listing an item sold through (`recordSale`, real Postgres): its row says `sold` from the
 * sale's time, whatever reported the sale, so the item's screen never shows a listing as live
 * that its marketplace took off sale. A listing on another marketplace is the delist fan-out's
 * (a sale's item never names one: `sale_item`'s listing is on the sale's marketplace), and a row
 * that is not `active` is left to what put it there. A sale undone gives the row back, unless a
 * read found the listing sold since.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createInventoryItem, type Db, type ListingStatus, type Marketplace } from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';

import { changeSale } from './lifecycle.ts';
import { recordSale, type NewSale } from './sales.ts';

describe('the listing a sale sold through (real Postgres)', () => {
  let database: MigratedDatabase;
  let db: Db;

  beforeAll(async () => {
    database = await createMigratedDatabase('sold_listing', { jobQueue: true });
    db = database.db;
  });

  afterAll(async () => {
    await database.close();
  });

  const adapters = { adapters: () => undefined };
  const SOLD_AT = new Date('2026-12-14T18:30:00.000Z');

  async function listed(
    accountId: string,
    itemId: string,
    marketplace: Marketplace,
    status: ListingStatus = 'active',
  ): Promise<string> {
    const listing = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: itemId,
        marketplace,
        status,
        external_listing_id: `${marketplace}-${itemId}`,
        listed_at: new Date('2026-12-01T12:00:00.000Z'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return listing.id;
  }

  const listing = (id: string) =>
    db
      .selectFrom('marketplace_listing')
      .select(['status', 'ended_at'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  const sale = (accountId: string, overrides: Partial<NewSale>): NewSale => ({
    accountId,
    marketplace: 'depop',
    externalOrderId: null,
    soldAt: SOLD_AT,
    currency: 'USD',
    shippingChargedCents: 0,
    detectionSource: 'poll',
    inboundEventId: null,
    shipBy: null,
    lines: [],
    ...overrides,
  });

  it("sets the listing's row to sold from the sale's time, for a sale a check found", async () => {
    const accountId = await insertAccount(db);
    const item = await createInventoryItem(db, accountId, { title: 'Denim jacket' });
    const depop = await listed(accountId, item.id, 'depop');
    const poshmark = await listed(accountId, item.id, 'poshmark');
    const recorded = await recordSale(
      db,
      sale(accountId, {
        externalOrderId: 'order-9001',
        lines: [
          {
            externalListingId: `depop-${item.id}`,
            externalSku: null,
            quantity: 1,
            priceCents: 4000,
          },
        ],
      }),
      adapters,
    );
    expect(recorded.type).toBe('recorded');
    expect(await listing(depop)).toEqual({ status: 'sold', ended_at: SOLD_AT });
    // The listing elsewhere is still up until its delist is done, and says so.
    expect(await listing(poshmark)).toMatchObject({ ended_at: null });
    expect((await listing(poshmark)).status).not.toBe('sold');
  });

  it('does the same for a sale the seller marked by hand and one from the sales history', async () => {
    const accountId = await insertAccount(db);
    for (const detectionSource of ['manual', 'history', 'email'] as const) {
      const item = await createInventoryItem(db, accountId, { title: 'Wool coat' });
      const depop = await listed(accountId, item.id, 'depop');
      const recorded = await recordSale(
        db,
        sale(accountId, {
          detectionSource,
          externalOrderId: detectionSource === 'manual' ? null : `${detectionSource}-1`,
          // Named by the item: its newest listing on the sale's marketplace is the one it sold through.
          lines: [{ itemId: item.id, listingId: null, quantity: 1, priceCents: 5200 }],
        }),
        adapters,
      );
      expect(recorded.type).toBe('recorded');
      expect(await listing(depop)).toEqual({ status: 'sold', ended_at: SOLD_AT });
    }
  });

  it('leaves a listing that is not active to what put it there', async () => {
    const accountId = await insertAccount(db);
    for (const status of ['ended', 'ending', 'error', 'needs_user_action'] as const) {
      const item = await createInventoryItem(db, accountId, { title: 'Band tee' });
      const depop = await listed(accountId, item.id, 'depop', status);
      const recorded = await recordSale(
        db,
        sale(accountId, {
          externalOrderId: `order-${status}`,
          lines: [{ itemId: item.id, listingId: depop, quantity: 1, priceCents: 1800 }],
        }),
        adapters,
      );
      expect(recorded.type).toBe('recorded');
      expect(await listing(depop)).toEqual({ status, ended_at: null });
    }
  });

  it('gives the listing back when the sale is canceled or returned, and the item is listed again', async () => {
    const accountId = await insertAccount(db);
    for (const action of ['cancel', 'record_return'] as const) {
      const item = await createInventoryItem(db, accountId, { title: 'Corduroy shirt' });
      const depop = await listed(accountId, item.id, 'depop');
      const recorded = await recordSale(
        db,
        sale(accountId, {
          externalOrderId: `order-${action}`,
          lines: [{ itemId: item.id, listingId: depop, quantity: 1, priceCents: 2600 }],
        }),
        adapters,
      );
      if (recorded.type !== 'recorded') throw new Error(recorded.type);
      expect(await listing(depop)).toEqual({ status: 'sold', ended_at: SOLD_AT });
      if (action === 'record_return') {
        await changeSale(db, {
          accountId,
          saleId: recorded.saleId,
          action: 'confirm',
          userId: null,
        });
      }
      await changeSale(db, { accountId, saleId: recorded.saleId, action, userId: null });
      // Listora never took it down: what Depop did with it since is a read's to say.
      expect(await listing(depop)).toEqual({ status: 'active', ended_at: null });
      expect(
        await db
          .selectFrom('inventory_item')
          .select('status')
          .where('id', '=', item.id)
          .executeTakeFirstOrThrow(),
      ).toEqual({ status: 'listed' });
    }
  });

  it('leaves a listing a read found sold as it is when the sale is canceled', async () => {
    const accountId = await insertAccount(db);
    const item = await createInventoryItem(db, accountId, { title: 'Linen shirt' });
    // Its page read sold an hour before the seller recorded where it sold.
    const readAt = new Date(SOLD_AT.getTime() - 60 * 60_000);
    const depop = await listed(accountId, item.id, 'depop', 'sold');
    await db
      .updateTable('marketplace_listing')
      .set({ ended_at: readAt })
      .where('id', '=', depop)
      .execute();
    const recorded = await recordSale(
      db,
      sale(accountId, {
        detectionSource: 'manual',
        lines: [{ itemId: item.id, listingId: depop, quantity: 1, priceCents: 2600 }],
      }),
      adapters,
    );
    if (recorded.type !== 'recorded') throw new Error(recorded.type);
    await changeSale(db, { accountId, saleId: recorded.saleId, action: 'cancel', userId: null });
    expect(await listing(depop)).toEqual({ status: 'sold', ended_at: readAt });
  });
});
