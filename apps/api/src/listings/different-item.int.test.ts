/**
 * Undoing a "same item" answer over the API, as the app and the website do it (real Postgres;
 * docs/features/shop-removal.md, "Undoing an answer"): the item names the answer and says what
 * undoing it does, and the one call does it. What is put back is in @listora/imports
 * (same-item.int.test.ts). Every listing and person is invented.
 */
import { randomUUID } from 'node:crypto';

import { createInventoryItem, jsonb, type JsonObject } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';
import type { Tenant } from '../tenancy.ts';

const SELLER = 'different-item.seller@example.com';
const OTHER = 'different-item.other@example.com';

describe('undoing a "same item" answer over the API (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('different_item');
    token = await api.signIn(SELLER);
    tenant = await api.tenantOf(SELLER);
  });

  afterAll(async () => {
    await api.close();
  });

  async function listed(
    itemId: string,
    marketplace: 'depop' | 'poshmark',
    id: string,
    joinedFrom?: string,
  ) {
    const row = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: itemId,
        marketplace,
        status: 'active',
        external_listing_id: id,
        title: 'Plaid wool skirt',
        description: 'Lined.',
        price_cents: 3100,
        ...(joinedFrom === undefined
          ? {}
          : { joined_by: 'seller' as const, joined_from_item_id: joinedFrom }),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** Her skirt on Depop, and the Poshmark listing she said is the same one. */
  async function answered(id: string) {
    const item = await createInventoryItem(api.db, tenant.accountId, {
      title: 'Plaid wool skirt',
      status: 'listed',
    });
    await listed(item.id, 'depop', `d-${id}`);
    const listingId = await listed(item.id, 'poshmark', `p-${id}`);
    await api.db
      .updateTable('marketplace_listing')
      .set({ joined_by: 'seller' })
      .where('id', '=', listingId)
      .execute();
    const shown: JsonObject = {
      found: true,
      externalListingId: `p-${id}`,
      externalUrl: `https://poshmark.com/listing/p-${id}`,
      status: 'active',
      title: 'Wool skirt in plaid',
      description: 'Lined.',
      priceCents: 3100,
      currency: 'USD',
      revision: null,
      details: {
        photoUrls: [],
        brand: null,
        size: 'M',
        condition: null,
        categoryRef: null,
        categoryPath: [],
        sku: null,
      },
    };
    await api.db
      .insertInto('same_item_answer')
      .values({
        account_id: tenant.accountId,
        kind: 'listing',
        item_id: item.id,
        listing_id: listingId,
        shown: jsonb(shown),
        before: jsonb({ itemStatus: 'listed' }),
      })
      .execute();
    return { itemId: item.id, listingId };
  }

  const item = async (itemId: string) =>
    (await api.call('getItem', { token, params: { itemId } })).body;
  const undo = (listingId: string, as = token, key: string = randomUUID()) =>
    api.call('undoSameItemAnswer', {
      token: as,
      params: { listingId },
      idempotencyKey: key,
    });

  it('names the answer on the item in full words, and one call puts the listing on an item of its own', async () => {
    const { itemId, listingId } = await answered('one');
    const before = await item(itemId);
    expect(before.sameItemAnswers).toEqual([
      {
        listingId,
        marketplace: 'poshmark',
        words: 'You said this Poshmark listing is the same item.',
        undoLabel: "It's a different item",
        undoExplanation:
          'The Poshmark listing gets an item of its own, this item is as it was before your answer, and nothing changes on Poshmark.',
      },
    ]);

    const key = randomUUID();
    const undone = await undo(listingId, token, key);
    expect(undone.status).toBe(200);
    expect(undone.body.listingId).toBe(listingId);
    expect(undone.body.itemId).not.toBe(itemId);
    // Sent again after a lost answer, it is the same undo.
    expect((await undo(listingId, token, key)).body).toEqual(undone.body);

    const after = await item(itemId);
    expect(after.sameItemAnswers).toBeUndefined();
    expect(after.listings.map((listing) => listing.marketplace)).toEqual(['depop']);
    expect(after.details).toEqual(before.details);
    const own = await item(undone.body.itemId);
    expect(own).toMatchObject({ status: 'listed', details: { title: 'Wool skirt in plaid' } });
    expect(own.listings.map((listing) => listing.id)).toEqual([listingId]);
    // It was never an answer there, so there is nothing to undo.
    expect(own.sameItemAnswers).toBeUndefined();
    // Nothing was asked of a shop.
    expect(
      await api.db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', tenant.accountId)
        .execute(),
    ).toEqual([]);
  });

  it('says that a second copy goes back to the item it was on, with the sale it made', async () => {
    const first = await createInventoryItem(api.db, tenant.accountId, {
      title: 'Camel coat',
      status: 'listed',
    });
    const copy = await createInventoryItem(api.db, tenant.accountId, {
      title: 'Coat in camel',
      status: 'archived',
      pre_archive_status: 'listed',
    });
    const listingId = await listed(first.id, 'poshmark', 'p-coat', copy.id);
    expect((await item(first.id)).sameItemAnswers?.[0]?.undoExplanation).toBe(
      'The Poshmark listing goes back to the item it was on before, this item is as it was before your answer, and nothing changes on Poshmark.',
    );
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: tenant.accountId,
        marketplace: 'poshmark',
        sold_at: new Date('2026-12-20T12:00:00Z'),
        detection_source: 'history',
        status: 'shipped',
        shipped_at: new Date('2026-12-21T12:00:00Z'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: tenant.accountId,
        sale_id: sale.id,
        marketplace: 'poshmark',
        item_id: first.id,
        listing_id: listingId,
        sale_price_cents: 5200,
      })
      .execute();
    expect((await item(first.id)).sameItemAnswers?.[0]?.undoExplanation).toBe(
      'The Poshmark listing and its sale go back to the item they were on before, this item is as it was before your answer, and nothing changes on Poshmark.',
    );
    expect((await undo(listingId)).body).toEqual({ itemId: copy.id, listingId });
    expect((await item(copy.id)).status).toBe('sold');
  });

  it('refuses what is not an answer of hers, and says so while the listing is being changed', async () => {
    const { itemId, listingId } = await answered('two');
    const depop = (await item(itemId)).listings.find((each) => each.marketplace === 'depop');
    const none = await undo(depop?.id ?? '');
    expect(none.status).toBe(404);
    const other = await api.signIn(OTHER);
    expect((await undo(listingId, other)).status).toBe(404);
    expect((await undo(randomUUID())).status).toBe(404);

    await api.db
      .insertInto('marketplace_operation')
      .values({
        account_id: tenant.accountId,
        listing_id: listingId,
        kind: 'price',
        idempotency_key: 'invented-price',
        desired: jsonb({ priceCents: 2900 }),
        status: 'queued',
        origin: 'user',
        next_attempt_at: sql<Date>`now()`,
      })
      .execute();
    const busy = await undo(listingId);
    expect(busy.status).toBe(409);
    expect(busy.error.message).toBe(
      'Listora is still changing this listing. Answer again in a moment.',
    );
    expect((await item(itemId)).sameItemAnswers).toHaveLength(1);
  });
});
