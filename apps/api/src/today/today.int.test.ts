import { createInventoryItem, jsonb } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';
import type { Tenant } from '../tenancy.ts';

const OWNER = 'today.owner@example.com';
const OTHER = 'today.other@example.com';
const DAY = 24 * 60 * 60_000;

describe('today (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('today');
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  const accountId = () => tenant.accountId;

  /** A sold item with a ready cover photo, kept in bin B-12, sold on eBay a day ago. */
  async function soldItem(): Promise<{ itemId: string; saleId: string; saleItemId: string }> {
    const location = await api.db
      .insertInto('storage_location')
      .values({ account_id: accountId(), code: 'B-12', label: 'Garage shelf 3' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const item = await createInventoryItem(api.db, accountId(), {
      title: 'Levi trucker jacket',
      status: 'sold',
      storage_location_id: location.id,
    });
    const derivative = (kind: string) => ({
      key: `public/photos/${item.id}/${kind}.jpg`,
      width: 400,
      height: 400,
      byteSize: 1000,
      sha256: 'a'.repeat(64),
    });
    await api.db
      .insertInto('photo')
      .values({
        account_id: accountId(),
        item_id: item.id,
        position: 0,
        role: 'front',
        storage_key: `uploads/${item.id}`,
        width: 1200,
        height: 1200,
        sha256: 'b'.repeat(64),
        phash: '0'.repeat(16),
        status: 'ready',
        processed_at: new Date(api.clock.now),
        derivatives: jsonb({
          original: derivative('original'),
          ai: derivative('ai'),
          thumbnail: derivative('thumbnail'),
          listing: derivative('listing'),
        }),
      })
      .execute();
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId(),
        marketplace: 'ebay',
        external_order_id: `order-${item.id}`,
        sold_at: new Date(api.clock.now - DAY),
        ship_by: new Date(api.clock.now + 2 * DAY),
        detection_source: 'webhook',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const line = await api.db
      .insertInto('sale_item')
      .values({
        account_id: accountId(),
        sale_id: sale.id,
        marketplace: 'ebay',
        item_id: item.id,
        sale_price_cents: 6800,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { itemId: item.id, saleId: sale.id, saleItemId: line.id };
  }

  it("is all caught up for a new account, with this week's and last week's money", async () => {
    const response = await api.call('getToday', {
      token: await api.signIn('today.new@example.com'),
    });
    expect(response.status).toBe(200);
    expect(response.body.cards).toEqual([]);
    expect(response.body.money.thisWeek).toEqual({
      start: expect.any(String) as string,
      end: response.body.generatedAt,
      sales: 0,
      itemsSold: 0,
      salesTotal: { amountCents: 0, currency: 'USD' },
      profit: { amountCents: 0, currency: 'USD' },
      profitPendingSales: 0,
    });
    expect(response.body.money.lastWeek.end).toBe(response.body.money.thisWeek.start);
  });

  it('shows each card with its facts and one action, most urgent first', async () => {
    const sold = await soldItem();
    await createInventoryItem(api.db, accountId(), { title: 'Draft tee', status: 'draft' });
    const connection = await api.db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId(),
        marketplace: 'ebay',
        mode: 'api',
        external_user_id: 'today-seller',
        display_name: 'today_seller',
        status: 'reauth_required',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // A listing live for weeks is no card: listing refresh keeps it fresh on its own.
    const old = await createInventoryItem(api.db, accountId(), {
      title: 'Old cardigan',
      status: 'listed',
      list_price_cents: 4500,
      floor_price_cents: 3500,
    });
    await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId(),
        item_id: old.id,
        marketplace: 'ebay',
        status: 'active',
        external_listing_id: 'stale-1',
        price_cents: 4500,
        listed_at: new Date(api.clock.now - 40 * DAY),
      })
      .execute();

    const response = await api.call('getToday', { token });
    expect(response.status).toBe(200);
    const { cards } = response.body;
    expect(cards.map((card) => card.kind)).toEqual(['ship', 'reconnect', 'review_drafts']);
    expect(cards[0]).toEqual({
      id: `ship:${sold.saleItemId}`,
      kind: 'ship',
      urgency: 'high',
      title: 'Ship Levi trucker jacket',
      detail: 'Sold on eBay',
      action: {
        label: 'Open sale',
        destination: 'sale',
        itemId: sold.itemId,
        saleId: sold.saleId,
      },
      item: {
        id: sold.itemId,
        sku: expect.stringMatching(/^[A-Z]+-\d{6}$/) as string,
        title: 'Levi trucker jacket',
        thumbnailUrl: expect.stringContaining('/thumbnail.jpg') as string,
      },
      shipment: {
        saleId: sold.saleId,
        marketplace: 'ebay',
        soldAt: expect.any(String) as string,
        shipBy: expect.any(String) as string,
        location: { code: 'B-12', label: 'Garage shelf 3' },
      },
    });
    expect(cards[1]).toMatchObject({
      title: 'Link eBay again',
      action: {
        label: 'Open Marketplaces',
        destination: 'marketplaces',
        connectionId: connection.id,
      },
      connection: {
        connectionId: connection.id,
        marketplace: 'ebay',
        displayName: 'today_seller',
        status: 'reauth_required',
      },
    });
    expect(cards[2]).toMatchObject({
      title: '1 draft to review',
      action: { destination: 'drafts' },
      drafts: { count: 1 },
    });
    // Sales this week, without a profit until the sale's fees are recorded.
    expect(response.body.money.thisWeek).toMatchObject({
      sales: 1,
      itemsSold: 1,
      salesTotal: { amountCents: 6800, currency: 'USD' },
      profitPendingSales: 1,
    });
    expect(response.body.money.thisWeek).not.toHaveProperty('profit');

    // Done cards disappear: the item ships and the connection works again.
    await api.db
      .updateTable('inventory_item')
      .set({ status: 'shipped' })
      .where('id', '=', sold.itemId)
      .execute();
    await api.db
      .updateTable('marketplace_connection')
      .set({ status: 'connected' })
      .where('id', '=', connection.id)
      .execute();
    const after = await api.call('getToday', { token });
    expect(after.body.cards.map((card) => card.kind)).toEqual(['review_drafts']);
  });

  describe('sales not checked for a day', () => {
    const HOUR = 60 * 60_000;

    /** A new seller with a Depop shop linked by signing in a month ago. */
    async function sellerWithDepop(email: string, lastChecked: Date | null) {
      const sellerToken = await api.signIn(email);
      const seller = await api.tenantOf(email);
      const connection = await api.db
        .insertInto('marketplace_connection')
        .values({
          account_id: seller.accountId,
          marketplace: 'depop',
          mode: 'automation',
          status: 'connected',
          token_ciphertext: Buffer.from('sealed'),
          runs_on: 'phone',
          created_at: new Date(api.clock.now - 30 * DAY),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await api.db
        .insertInto('sale_check_schedule')
        .values({
          account_id: seller.accountId,
          connection_id: connection.id,
          marketplace: 'depop',
          next_check_at: new Date(api.clock.now - HOUR),
          next_reason: 'scheduled',
          last_succeeded_at: lastChecked,
        })
        .execute();
      return { token: sellerToken, accountId: seller.accountId, connectionId: connection.id };
    }

    it('shows the card with the words and the target an app built before it needs, until a check gets through', async () => {
      const shop = await sellerWithDepop(
        'today.unchecked@example.com',
        new Date(api.clock.now - 2 * DAY - HOUR),
      );
      const response = await api.call('getToday', { token: shop.token });
      expect(response.status).toBe(200);
      // The whole card: its words and its action, and no property of its own, so the installed
      // app (which does not know the kind) shows it as a generic card that opens Marketplaces.
      expect(response.body.cards).toEqual([
        {
          id: `sales_unchecked:${shop.connectionId}`,
          kind: 'sales_unchecked',
          urgency: 'high',
          title: 'Depop sales were last checked 2 days ago',
          detail:
            "If something sold on Depop since then, Listora doesn't know yet. Tap Sync now to check again, or open Marketplaces to see if Depop needs you.",
          action: {
            label: 'Open Marketplaces',
            destination: 'marketplaces',
            connectionId: shop.connectionId,
          },
        },
      ]);

      // A check got through: the card is gone from the next answer.
      await api.db
        .updateTable('sale_check_schedule')
        .set({ last_succeeded_at: new Date(api.clock.now) })
        .where('connection_id', '=', shop.connectionId)
        .execute();
      const after = await api.call('getToday', { token: shop.token });
      expect(after.body.cards).toEqual([]);
    });

    it('only reads: every item, client, code, listing and shop she set up is as she left it, and no read is asked for', async () => {
      const shop = await sellerWithDepop(
        'today.setup@example.com',
        new Date(api.clock.now - 3 * DAY - HOUR),
      );
      const { token: sellerToken, accountId: sellerId, connectionId } = shop;
      // What she set up by hand: a client, an item of theirs with the code she typed and her own
      // words and price, listed on Depop, and an item of her own with no code.
      const client = await api.call('createClient', {
        token: sellerToken,
        body: { name: 'Ada Vale', codeLetters: 'AV' },
      });
      expect(client.status).toBe(201);
      const theirs = await createInventoryItem(api.db, sellerId, {
        title: 'Corduroy overshirt',
        description: 'Her own words about the overshirt.',
        status: 'listed',
        list_price_cents: 42_00,
      });
      const own = await createInventoryItem(api.db, sellerId, {
        title: 'Linen trousers',
        status: 'listed',
        list_price_cents: 30_00,
      });
      const moved = await api.call('setItemsOwner', {
        token: sellerToken,
        body: { itemIds: [theirs.id], owner: { ownership: 'client', clientId: client.body.id } },
      });
      expect(moved.status).toBe(200);
      const coded = await api.call('setItemClientCode', {
        token: sellerToken,
        params: { itemId: theirs.id },
        body: { code: 'AV003' },
      });
      expect(coded.status).toBe(200);
      for (const [item, external] of [
        [theirs, 'depop-listing-1'],
        [own, 'depop-listing-2'],
      ] as const) {
        await api.db
          .insertInto('marketplace_listing')
          .values({
            account_id: sellerId,
            item_id: item.id,
            marketplace: 'depop',
            connection_id: connectionId,
            status: 'active',
            external_listing_id: external,
            price_cents: 42_00,
            listed_at: new Date(api.clock.now - 20 * DAY),
          })
          .execute();
      }

      // Everything Listora holds of her setup and of its own checks, row for row.
      const all = async (
        table:
          | 'inventory_item'
          | 'client'
          | 'marketplace_listing'
          | 'marketplace_connection'
          | 'sale_check_schedule'
          | 'sale_check_run'
          | 'listing_import'
          | 'offer_check'
          | 'phone_work'
          | 'sale',
      ) =>
        api.db
          .selectFrom(table)
          .selectAll()
          .where('account_id', '=', sellerId)
          .orderBy('created_at')
          .execute();
      const snapshot = async () => ({
        items: await all('inventory_item'),
        clients: await all('client'),
        listings: await all('marketplace_listing'),
        connections: await all('marketplace_connection'),
        schedules: await all('sale_check_schedule'),
        checks: await all('sale_check_run'),
        imports: await all('listing_import'),
        offers: await all('offer_check'),
        phoneWork: await all('phone_work'),
        sales: await all('sale'),
        jobs: (
          await sql<{ count: string }>`select count(*) from graphile_worker.jobs`.execute(api.db)
        ).rows[0]?.count,
      });
      const before = await snapshot();
      expect(before.items).toHaveLength(2);
      expect(before.items.find((item) => item.id === theirs.id)).toMatchObject({
        client_id: client.body.id,
        client_code: 'AV003',
        title: 'Corduroy overshirt',
        description: 'Her own words about the overshirt.',
        list_price_cents: 42_00,
      });
      expect(before.items.find((item) => item.id === own.id)).toMatchObject({
        client_id: null,
        client_code: null,
      });

      // Today shows the card, and the sync line says when Depop last synced, again and again.
      for (let round = 0; round < 3; round += 1) {
        const today = await api.call('getToday', { token: sellerToken });
        expect(today.body.cards.map((card) => [card.kind, card.title])).toEqual([
          ['sales_unchecked', 'Depop sales were last checked 3 days ago'],
        ]);
        const status = await api.call('getSyncStatus', { token: sellerToken });
        expect(status.body.data).toEqual([
          {
            marketplace: 'depop',
            state: 'not_synced',
            statusText: 'Not checked yet',
            lastSyncedAt: new Date(api.clock.now - 3 * DAY - HOUR).toISOString(),
            readOnly: false,
          },
        ]);
      }

      // Nothing moved, re-coded, renamed, cleared, re-added or duplicated, and nothing queued:
      // no phone work, no job, no check, no import.
      const after = await snapshot();
      expect(after).toEqual(before);
      expect(after.phoneWork).toEqual([]);
      expect(after.checks).toEqual([]);
      expect(after.imports).toEqual([]);
      expect(after.jobs).toBe(before.jobs);
    });
  });

  it("never shows another account's cards", async () => {
    const other = await api.call('getToday', { token: await api.signIn(OTHER) });
    expect(other.status).toBe(200);
    expect(other.body.cards).toEqual([]);
    expect(other.body.money.thisWeek.sales).toBe(0);
  });

  it('needs a signed-in user', async () => {
    expect((await api.call('getToday', {})).status).toBe(401);
    expect((await api.call('getTodaySettings', {})).status).toBe(401);
  });

  describe('the morning summary setting', () => {
    it('has defaults until saved, then the saved setting', async () => {
      const owner = await api.signIn('today.settings@example.com');
      const initial = await api.call('getTodaySettings', { token: owner });
      expect(initial.status).toBe(200);
      expect(initial.body).toEqual({ enabled: true, time: '08:00' });

      const body = { enabled: false, time: '06:30', timeZone: 'America/Chicago' };
      const saved = await api.call('replaceTodaySettings', { token: owner, body });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual(body);
      expect((await api.call('getTodaySettings', { token: owner })).body).toEqual(body);
      // Another account keeps its own.
      expect((await api.call('getTodaySettings', { token })).body).toEqual({
        enabled: true,
        time: '08:00',
      });
    });

    it('refuses an unknown time zone and a malformed time', async () => {
      const unknown = await api.call('replaceTodaySettings', {
        token,
        body: { enabled: true, time: '08:00', timeZone: 'Atlantis/Capital' },
      });
      expect(unknown.status).toBe(422);
      expect(fieldsOf(unknown)).toEqual(['timeZone']);

      const malformed = await api.call('replaceTodaySettings', {
        token,
        body: { enabled: true, time: '25:00', timeZone: 'UTC' },
      });
      expect(malformed.status).toBe(422);

      const missingZone = await api.call('replaceTodaySettings', {
        token,
        body: { enabled: true, time: '08:00' },
      });
      expect(missingZone.status).toBe(422);
    });
  });
});
