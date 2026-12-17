/**
 * "Are you sure?" on the server (docs/features/shop-removal.md, "Before anything is removed"),
 * for the app installed before the typed box: the first tap on something that takes a listing
 * off a shop, or removes an item from Listora, changes nothing and says exactly what it would
 * do; only the same tap again, a moment later, does it. A client with the box sends the word
 * she typed.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ListingStatus, Marketplace } from '@listora/db';

import { CONFIRM_HEADER, CONFIRM_WORD } from './confirm.ts';
import { createTestApi, type TestApi } from './test-support.ts';
import type { Tenant } from './tenancy.ts';

const SELLER = 'sam.rivera@example.com';
const AGAIN = 'Nothing has changed yet. To go ahead, tap the same button again within 2 minutes.';

describe('nothing is removed on a first tap (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('confirm');
    token = await api.signIn(SELLER);
    tenant = await api.tenantOf(SELLER);
  });
  afterAll(async () => {
    await api.close();
  });

  /** An item she finished (not a draft), with a listing on each shop named. */
  async function item(shops: readonly Marketplace[] = [], status: ListingStatus = 'active') {
    const created = await api.call('createItem', {
      token,
      body: { details: { title: 'Linen shirt' } },
    });
    await api.db
      .updateTable('inventory_item')
      .set({ status: shops.length === 0 ? 'ready' : 'listed' })
      .where('id', '=', created.body.id)
      .execute();
    const listings: string[] = [];
    for (const marketplace of shops) {
      const listing = await api.db
        .insertInto('marketplace_listing')
        .values({
          account_id: tenant.accountId,
          item_id: created.body.id,
          marketplace,
          status,
          external_listing_id: `shop-${crypto.randomUUID()}`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      listings.push(listing.id);
    }
    return { id: created.body.id, listings };
  }
  /** A moment passes after her first tap. */
  const aMomentLater = (interval = '5 seconds') =>
    api.db
      .updateTable('removal_confirmation')
      .set({ asked_at: sql<Date>`asked_at - ${interval}::interval` })
      .where('account_id', '=', tenant.accountId)
      .execute();
  const exists = async (itemId: string) =>
    (await api.call('getItem', { token, params: { itemId } })).status === 200;
  const operations = (listingId: string) =>
    api.db
      .selectFrom('marketplace_operation')
      .select(['kind', 'origin'])
      .where('listing_id', '=', listingId)
      .execute();
  const remove = (itemId: string, leaveListings = false) =>
    api.call('deleteItem', {
      token,
      params: { itemId },
      ...(leaveListings ? { query: { leaveListings: 'true' } } : {}),
      confirm: false,
    });
  const end = (listingId: string) =>
    api.call('endListing', {
      token,
      params: { listingId },
      body: { reason: 'not_available' },
      confirm: false,
    });

  it('answers a first Delete with what it does, and deletes only on the same tap again', async () => {
    const shirt = await item();
    const first = await remove(shirt.id);
    expect(first.status).toBe(409);
    expect(first.error).toMatchObject({
      code: 'confirmation_required',
      // Not one to send again by itself: the app shows the words and waits for her.
      retryable: false,
      message: `This deletes this item from Listora for good, with its photos and details. Nothing changes on your shops. ${AGAIN}`,
      // The same words without the line about tapping again, for a client's own typed box.
      fieldErrors: [
        {
          field: CONFIRM_HEADER,
          message:
            'This deletes this item from Listora for good, with its photos and details. Nothing changes on your shops.',
        },
      ],
    });
    expect(await exists(shirt.id)).toBe(true);

    // A double tap is a slip of the finger, not an answer.
    expect((await remove(shirt.id)).status).toBe(409);
    expect(await exists(shirt.id)).toBe(true);

    await aMomentLater();
    expect((await remove(shirt.id)).status).toBe(204);
    expect(await exists(shirt.id)).toBe(false);
  });

  it('starts over when the same tap comes after two minutes, and never takes another member for her', async () => {
    const shirt = await item();
    expect((await remove(shirt.id)).status).toBe(409);
    await aMomentLater('3 minutes');
    // Too late: this is a first tap again.
    expect((await remove(shirt.id)).status).toBe(409);
    expect(await exists(shirt.id)).toBe(true);

    // Another member tapped it a moment ago: that is not her answer.
    const { id: other } = await api.db
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: `other-${crypto.randomUUID()}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    const gloves = await item();
    await api.db
      .insertInto('removal_confirmation')
      .values({
        account_id: tenant.accountId,
        user_id: other,
        action: 'delete_item',
        target: gloves.id,
        asked_at: sql<Date>`now() - interval '10 seconds'`,
      })
      .execute();
    expect((await remove(gloves.id)).status).toBe(409);
    expect(await exists(gloves.id)).toBe(true);
    // Nor does her tap on one item confirm another.
    await aMomentLater();
    expect((await remove(shirt.id)).status).toBe(204);
    const scarf = await item();
    expect((await remove(scarf.id)).status).toBe(409);
  });

  it('says which listings stay for sale when she removes an item from Listora only', async () => {
    const shirt = await item(['poshmark', 'depop']);
    const first = await remove(shirt.id, true);
    expect(first.error.message).toBe(
      `This deletes this item from Listora for good. Its listings stay for sale on Depop and Poshmark, and Listora no longer keeps track of them. ${AGAIN}`,
    );
    expect(await exists(shirt.id)).toBe(true);
    await aMomentLater();
    expect((await remove(shirt.id, true)).status).toBe(204);
    // Nothing was ever queued for either shop.
    for (const listing of shirt.listings) expect(await operations(listing)).toEqual([]);
  });

  it('deletes a draft that was never on a shop at once: the app asked in its own box, and repeats a refused delete by itself', async () => {
    const draft = await api.call('createItem', { token, body: { details: { title: 'Draft' } } });
    expect((await remove(draft.body.id)).status).toBe(204);
  });

  it('takes the word she typed from a client that has the box, at once', async () => {
    const shirt = await item();
    const typed = (word: string) =>
      api.call('deleteItem', {
        token,
        params: { itemId: shirt.id },
        headers: { [CONFIRM_HEADER]: word },
        confirm: false,
      });
    // Another word is no answer.
    expect((await typed('yes')).status).toBe(409);
    expect(await exists(shirt.id)).toBe(true);
    expect((await typed(` ${CONFIRM_WORD.toUpperCase()} `)).status).toBe(204);
    expect(await exists(shirt.id)).toBe(false);
  });

  it('answers a first End listing with what ending does on that shop, queues nothing, and ends it on the same tap again', async () => {
    const shirt = await item(['poshmark']);
    const [listing = ''] = shirt.listings;
    const first = await end(listing);
    expect(first.status).toBe(409);
    expect(first.error).toMatchObject({
      code: 'confirmation_required',
      message: `This ends the listing on Poshmark: buyers can no longer buy it there. The item stays in Listora, and you can put it back for sale later. ${AGAIN}`,
    });
    expect(first.error.message).not.toMatch(/iphone|delist|marketplace/i);
    expect(await operations(listing)).toEqual([]);

    await aMomentLater();
    expect((await end(listing)).status).toBe(202);
    expect(await operations(listing)).toEqual([{ kind: 'end', origin: 'user' }]);
  });

  it('keeps "End listings, then delete" working as the installed app sends it: each step says what it does first', async () => {
    const shirt = await item(['poshmark']);
    const [listing = ''] = shirt.listings;
    // The app ends each listing, then deletes. Round one: the end is only explained, and the
    // app, still seeing the listing for sale, sends no delete.
    expect((await end(listing)).error.message).toMatch(/^This ends the listing on Poshmark/);
    expect(await operations(listing)).toEqual([]);
    expect(await exists(shirt.id)).toBe(true);

    // "Try again": the end goes ahead. Poshmark confirms it.
    await aMomentLater();
    expect((await end(listing)).status).toBe(202);
    await sql`delete from graphile_worker._private_jobs`.execute(api.db).catch(() => undefined);
    await api.db
      .deleteFrom('user_task')
      .where('account_id', '=', tenant.accountId)
      .where('listing_id', '=', listing)
      .execute();
    await sql`
      update marketplace_operation set status = 'succeeded', success_evidence = 'user_confirmation'
      where listing_id = ${listing}
    `.execute(api.db);
    await api.db
      .updateTable('marketplace_listing')
      .set({ status: 'ended' })
      .where('id', '=', listing)
      .execute();

    // Then the delete: explained first, done on the same tap again.
    expect((await remove(shirt.id)).error.message).toMatch(/^This deletes this item from Listora/);
    expect(await exists(shirt.id)).toBe(true);
    await aMomentLater();
    expect((await remove(shirt.id)).status).toBe(204);
    expect(await exists(shirt.id)).toBe(false);
  });
});
