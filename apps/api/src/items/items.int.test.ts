import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadActivity } from '@listora/activity';
import { jsonb, type ListingStatus, type Marketplace } from '@listora/db';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'antonio.jenkins@example.com';

describe('items (real Postgres)', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi('items');
    token = await api.signIn(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  const create = (details: Record<string, unknown> = {}) =>
    api.call('createItem', { token, body: { details } });

  async function auditEntries(itemId: string | null, action: string) {
    let query = api.db.selectFrom('audit_log').selectAll().where('action', '=', action);
    query =
      itemId === null ? query.where('item_id', 'is', null) : query.where('item_id', '=', itemId);
    return query.orderBy('created_at').execute();
  }

  describe('createItem', () => {
    it('creates a draft with the next gapless SKU and marks what the user wrote', async () => {
      const response = await create({
        title: 'Vintage denim jacket',
        brand: "Levi's",
        condition: 'pre_owned_good',
        colors: ['blue'],
        listPrice: { amountCents: 6500, currency: 'USD' },
        floorPrice: { amountCents: 4000, currency: 'USD' },
        measurements: [
          { name: 'pit_to_pit', value: 22.5, unit: 'in' },
          { name: 'length', value: 26, unit: 'in' },
        ],
      });

      expect(response.status).toBe(201);
      const item = response.body;
      expect(item.sku).toMatch(/^AJ-\d{6}$/);
      expect(item).toMatchObject({ status: 'draft', version: 1, photos: [], listings: [] });
      expect(item.details).toEqual({
        title: 'Vintage denim jacket',
        brand: "Levi's",
        condition: 'pre_owned_good',
        colors: ['blue'],
        listPrice: { amountCents: 6500, currency: 'USD' },
        floorPrice: { amountCents: 4000, currency: 'USD' },
        // Measurements come back in name order.
        measurements: [
          { name: 'length', value: 26, unit: 'in' },
          { name: 'pit_to_pit', value: 22.5, unit: 'in' },
        ],
        quantity: 1,
      });
      // Server-owned: every detail written through the API is the user's. The default quantity
      // was not written by anyone.
      expect(item.fieldProvenance).toEqual({
        title: 'user',
        brand: 'user',
        condition: 'user',
        colors: 'user',
        listPrice: 'user',
        floorPrice: 'user',
        measurements: 'user',
      });

      const next = await create();
      const number = (sku: string) => Number(sku.split('-')[1]);
      expect(number(next.body.sku)).toBe(number(item.sku) + 1);

      const [audit] = await auditEntries(item.id, 'item.created');
      const tenant = await api.tenantOf(OWNER);
      expect(audit).toMatchObject({ actor_kind: 'user', actor_user_id: tenant.userId });
      expect(audit?.changes).toMatchObject({
        sku: item.sku,
        title: { to: 'Vintage denim jacket' },
      });
    });

    it('creates an empty draft and omits every detail without a value', async () => {
      const response = await api.call('createItem', { token, body: {} });
      expect(response.status).toBe(201);
      expect(response.body.details).toEqual({ quantity: 1 });
      expect(response.body).not.toHaveProperty('fieldProvenance');
      expect(response.body).not.toHaveProperty('storageLocation');
    });

    it('treats empty strings and lists as no value', async () => {
      const response = await create({ title: '', colors: [], keywords: ['', 'denim'] });
      expect(response.status).toBe(201);
      expect(response.body.details).toEqual({ keywords: ['denim'], quantity: 1 });
      expect(response.body.fieldProvenance).toEqual({ keywords: 'user' });
      const row = await api.db
        .selectFrom('inventory_item')
        .select(['title', 'colors'])
        .where('id', '=', response.body.id)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({ title: null, colors: [] });
    });

    it('rejects invalid details with one field error each and uses up no SKU', async () => {
      const before = await create();
      const response = await create({
        title: 'x'.repeat(201),
        condition: 'mint',
        upc: '012345678906',
        cost: { amountCents: -1, currency: 'USD' },
        measurements: [{ name: 'length', value: 1, unit: 'yd' }],
        quantity: 0,
        purchaseDate: '2026-02-30',
      });
      expect(response.status).toBe(422);
      expect(response.error).toMatchObject({ code: 'validation_failed', retryable: false });
      expect(fieldsOf(response).sort()).toEqual([
        'details.condition',
        'details.measurements.0.unit',
        'details.purchaseDate',
        'details.quantity',
        'details.title',
      ]);

      const after = await create();
      expect(Number(after.body.sku.split('-')[1])).toBe(Number(before.body.sku.split('-')[1]) + 1);
    });

    it('applies the rules JSON Schema cannot express', async () => {
      const response = await create({
        upc: '012345678906',
        listPrice: { amountCents: 1000, currency: 'USD' },
        floorPrice: { amountCents: 1500, currency: 'USD' },
        cost: { amountCents: -5, currency: 'USD' },
        measurements: [
          { name: 'length', value: 1, unit: 'in' },
          { name: 'length', value: 2, unit: 'in' },
        ],
      });
      expect(response.status).toBe(422);
      expect(fieldsOf(response)).toEqual([
        'details.upc',
        'details.cost.amountCents',
        'details.floorPrice',
        'details.measurements.1.name',
      ]);
      expect(response.error.fieldErrors).toContainEqual({
        field: 'details.floorPrice',
        message: 'must not be above the list price',
      });
      expect((await create({ upc: '012345678905' })).status).toBe(201);
    });

    it('accepts a storage location of the account and shows its summary', async () => {
      const tenant = await api.tenantOf(OWNER);
      const location = await api.db
        .insertInto('storage_location')
        .values({ account_id: tenant.accountId, code: 'B-12', label: 'Garage shelf 3, bin 12' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const response = await create({ storageLocationId: location.id });
      expect(response.status).toBe(201);
      expect(response.body.storageLocation).toEqual({
        id: location.id,
        code: 'B-12',
        label: 'Garage shelf 3, bin 12',
      });

      const unknown = await create({ storageLocationId: '0190a2b8-0000-7000-8000-000000000000' });
      expect(unknown.status).toBe(422);
      expect(unknown.error.fieldErrors).toEqual([
        {
          field: 'details.storageLocationId',
          message: 'is not a storage location in this account',
        },
      ]);
    });

    it('rejects an accepted analysis that is not one of the item’s', async () => {
      const response = await create({ acceptedAnalysisId: '0190a2b8-0000-7000-8000-000000000000' });
      expect(response.status).toBe(422);
      expect(response.error.fieldErrors).toEqual([
        { field: 'details.acceptedAnalysisId', message: 'is not an analysis of this item' },
      ]);
    });

    it('answers malformed requests with 400 invalid_request', async () => {
      const noBody = await api.app.inject({
        method: 'POST',
        url: '/v1/items',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': crypto.randomUUID() },
      });
      expect(noBody.statusCode).toBe(400);
      expect(noBody.json()).toMatchObject({ error: { code: 'invalid_request' } });

      const badJson = await api.app.inject({
        method: 'POST',
        url: '/v1/items',
        headers: {
          authorization: `Bearer ${token}`,
          'idempotency-key': crypto.randomUUID(),
          'content-type': 'application/json',
        },
        payload: '{"details": ',
      });
      expect(badJson.statusCode).toBe(400);
      expect(badJson.json()).toMatchObject({ error: { code: 'invalid_request' } });

      const notJson = await api.app.inject({
        method: 'POST',
        url: '/v1/items',
        headers: {
          authorization: `Bearer ${token}`,
          'idempotency-key': crypto.randomUUID(),
          'content-type': 'text/plain',
        },
        payload: 'hello',
      });
      expect(notJson.statusCode).toBe(400);

      const notObject = await api.call('createItem', { token, body: [1, 2] });
      expect(notObject.status).toBe(422);
    });
  });

  describe('getItem and getItemBySku', () => {
    it('finds an item by id and by SKU', async () => {
      const created = (await create({ title: 'Wool scarf' })).body;
      const byId = await api.call('getItem', { token, params: { itemId: created.id } });
      expect(byId.status).toBe(200);
      expect(byId.body).toEqual(created);
      const bySku = await api.call('getItemBySku', { token, params: { sku: created.sku } });
      expect(bySku.body).toEqual(created);
    });

    it('answers 404 for an unknown or malformed id or SKU', async () => {
      for (const itemId of ['0190a2b8-0000-7000-8000-000000000000', 'not-a-uuid', '1']) {
        const response = await api.call('getItem', { token, params: { itemId } });
        expect(response.status, itemId).toBe(404);
        expect(response.error.code).toBe('not_found');
      }
      for (const sku of ['AJ-999999', 'aj-000001', 'AJ-1']) {
        expect((await api.call('getItemBySku', { token, params: { sku } })).status, sku).toBe(404);
      }
    });
  });

  describe('replaceItem', () => {
    it('replaces every detail, clearing the ones left out, and bumps the version', async () => {
      const created = (
        await create({ title: 'Silk blouse', brand: 'Equipment', colors: ['ivory'] })
      ).body;
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, details: { title: 'Silk blouse, size S', colors: ['ivory'] } },
      });
      expect(response.status).toBe(200);
      expect(response.body.version).toBe(2);
      expect(response.body.details).toEqual({
        title: 'Silk blouse, size S',
        colors: ['ivory'],
        quantity: 1,
      });
      expect(response.body.fieldProvenance).toEqual({ title: 'user', colors: 'user' });

      const [audit] = await auditEntries(created.id, 'item.updated');
      expect(audit?.changes).toEqual({
        fromVersion: 1,
        toVersion: 2,
        title: { from: 'Silk blouse', to: 'Silk blouse, size S' },
        brand: { from: 'Equipment' },
      });
    });

    it('keeps the source of details the request leaves unchanged', async () => {
      const created = (await create({ brand: 'Patagonia', title: 'Fleece' })).body;
      // As if an accepted analysis had read the brand from the tag.
      await api.db
        .updateTable('inventory_item')
        .set({ field_provenance: jsonb({ brand: 'ocr', title: 'ai' }) })
        .where('id', '=', created.id)
        .execute();

      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: {
          expectedVersion: 2,
          details: { brand: 'Patagonia', title: 'Synchilla fleece', sizeLabel: 'M' },
        },
      });
      expect(response.status).toBe(200);
      expect(response.body.fieldProvenance).toEqual({
        brand: 'ocr',
        title: 'user',
        sizeLabel: 'user',
      });
    });

    it('keeps the source of unchanged money and measurements whatever their key order', async () => {
      const created = (
        await create({
          title: 'Wool coat',
          listPrice: { amountCents: 12000, currency: 'USD' },
          measurements: [{ name: 'length', value: 40, unit: 'in' }],
        })
      ).body;
      await api.db
        .updateTable('inventory_item')
        .set({ field_provenance: jsonb({ title: 'ai', listPrice: 'ai', measurements: 'ocr' }) })
        .where('id', '=', created.id)
        .execute();

      // Keys sorted, as an encoder with sorted keys (the Swift client's) sends them.
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: {
          expectedVersion: 2,
          details: {
            listPrice: { currency: 'USD', amountCents: 12000 },
            measurements: [{ name: 'length', unit: 'in', value: 40 }],
            title: 'Wool overcoat',
          },
        },
      });
      expect(response.status).toBe(200);
      expect(response.body.fieldProvenance).toEqual({
        title: 'user',
        listPrice: 'ai',
        measurements: 'ocr',
      });
    });

    it('changes nothing, not even the version, when the request changes nothing', async () => {
      const created = (
        await create({
          title: 'Loafers',
          measurements: [
            { name: 'b', value: 1, unit: 'cm' },
            { name: 'a', value: 2, unit: 'cm' },
          ],
        })
      ).body;
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: {
          expectedVersion: 1,
          details: {
            ...created.details,
            measurements: [...(created.details.measurements ?? [])].reverse(),
          },
        },
      });
      expect(response.status).toBe(200);
      expect(response.body).toEqual(created);
      expect(await auditEntries(created.id, 'item.updated')).toEqual([]);
    });

    it('answers 409 version_conflict for a stale version and leaves the item as it was', async () => {
      const created = (await create({ title: 'Original' })).body;
      const first = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, details: { title: 'First edit' } },
      });
      expect(first.status).toBe(200);

      const stale = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, details: { title: 'Lost update' } },
      });
      expect(stale.status).toBe(409);
      expect(stale.error).toMatchObject({ code: 'version_conflict', retryable: false });
      const current = await api.call('getItem', { token, params: { itemId: created.id } });
      expect(current.body).toMatchObject({ version: 2, details: { title: 'First edit' } });
    });

    it('lets exactly one of two concurrent writers of the same version win', async () => {
      const created = (await create({ title: 'Race' })).body;
      const results = await Promise.all(
        ['Writer A', 'Writer B'].map((title) =>
          api.call('replaceItem', {
            token,
            params: { itemId: created.id },
            body: { expectedVersion: 1, details: { title } },
          }),
        ),
      );
      expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
      const current = await api.call('getItem', { token, params: { itemId: created.id } });
      expect(current.body.version).toBe(2);
    });

    it('rejects a status the user cannot set with 422', async () => {
      const created = (await create()).body;
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, status: 'listed', details: {} },
      });
      expect(response.status).toBe(422);
      expect(response.error.fieldErrors).toEqual([
        { field: 'status', message: 'must be one of draft, ready, archived' },
      ]);
    });

    it('moves between draft, ready, and archived, but not out of a server-owned status', async () => {
      const created = (await create()).body;
      let version = 1;
      for (const status of ['ready', 'archived', 'draft']) {
        const response = await api.call('replaceItem', {
          token,
          params: { itemId: created.id },
          body: { expectedVersion: version, status, details: {} },
        });
        expect(response.status, status).toBe(200);
        expect(response.body.status).toBe(status);
        version = response.body.version;
      }

      await api.db
        .updateTable('inventory_item')
        .set({ status: 'listed' })
        .where('id', '=', created.id)
        .execute();
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: version + 1, status: 'draft', details: {} },
      });
      expect(response.status).toBe(409);
      expect(response.error.code).toBe('invalid_state_transition');
    });

    it('records the status an item had when archived and restores it on unarchive', async () => {
      const created = (await create()).body;
      const ready = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, status: 'ready', details: {} },
      });
      const archived = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: ready.body.version, status: 'archived', details: {} },
      });
      expect(archived.body.status).toBe('archived');
      const stored = () =>
        api.db
          .selectFrom('inventory_item')
          .select(['status', 'pre_archive_status'])
          .where('id', '=', created.id)
          .executeTakeFirstOrThrow();
      expect(await stored()).toEqual({ status: 'archived', pre_archive_status: 'ready' });

      const restored = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: archived.body.version, status: 'ready', details: {} },
      });
      expect(restored.status).toBe(200);
      expect(restored.body.status).toBe('ready');
      expect(await stored()).toEqual({ status: 'ready', pre_archive_status: null });
    });

    it('never lets an archived sold or shipped item become draft or ready again', async () => {
      for (const soldStatus of ['sold', 'shipped'] as const) {
        const created = (await create()).body;
        await api.db
          .updateTable('inventory_item')
          .set({ status: soldStatus })
          .where('id', '=', created.id)
          .execute();
        const archived = await api.call('replaceItem', {
          token,
          params: { itemId: created.id },
          body: { expectedVersion: 2, status: 'archived', details: {} },
        });
        expect(archived.status, soldStatus).toBe(200);

        for (const status of ['draft', 'ready'] as const) {
          const response = await api.call('replaceItem', {
            token,
            params: { itemId: created.id },
            body: { expectedVersion: archived.body.version, status, details: {} },
          });
          expect(response.status, `${soldStatus} -> ${status}`).toBe(409);
          expect(response.error.code).toBe('invalid_state_transition');
        }
        const current = await api.db
          .selectFrom('inventory_item')
          .select(['status', 'pre_archive_status'])
          .where('id', '=', created.id)
          .executeTakeFirstOrThrow();
        expect(current).toEqual({ status: 'archived', pre_archive_status: soldStatus });
      }
    });

    it('keeps an archived item with a sale archived even if it was a draft', async () => {
      const created = (await create()).body;
      const archived = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, status: 'archived', details: {} },
      });
      const tenant = await api.tenantOf(OWNER);
      const sale = await api.db
        .insertInto('sale')
        .values({
          account_id: tenant.accountId,
          marketplace: 'depop',
          sold_at: new Date(),
          detection_source: 'manual',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await api.db
        .insertInto('sale_item')
        .values({
          account_id: tenant.accountId,
          sale_id: sale.id,
          marketplace: 'depop',
          item_id: created.id,
          sale_price_cents: 2500,
        })
        .execute();

      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: archived.body.version, status: 'draft', details: {} },
      });
      expect(response.status).toBe(409);
      expect(response.error.code).toBe('invalid_state_transition');
    });

    it('refuses to archive an item that is live on a marketplace', async () => {
      const created = (await create()).body;
      const tenant = await api.tenantOf(OWNER);
      await api.db
        .insertInto('marketplace_listing')
        .values({
          account_id: tenant.accountId,
          item_id: created.id,
          marketplace: 'ebay',
          status: 'active',
        })
        .execute();
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: created.id },
        body: { expectedVersion: 1, status: 'archived', details: {} },
      });
      expect(response.status).toBe(409);
      expect(response.error.code).toBe('invalid_state_transition');
    });

    it('answers 404 for an unknown item', async () => {
      const response = await api.call('replaceItem', {
        token,
        params: { itemId: '0190a2b8-0000-7000-8000-000000000000' },
        body: { expectedVersion: 1, details: {} },
      });
      expect(response.status).toBe(404);
    });
  });

  describe('deleteItem', () => {
    it('deletes the item and its draft listings, keeps a history entry, and never reuses the SKU', async () => {
      const created = (await create({ title: 'To delete' })).body;
      const tenant = await api.tenantOf(OWNER);
      await api.db
        .insertInto('marketplace_listing')
        .values({ account_id: tenant.accountId, item_id: created.id, marketplace: 'depop' })
        .execute();

      const response = await api.call('deleteItem', { token, params: { itemId: created.id } });
      expect(response.status).toBe(204);
      expect(response.body).toBeUndefined();
      expect((await api.call('getItem', { token, params: { itemId: created.id } })).status).toBe(
        404,
      );

      const entries = await auditEntries(null, 'item.deleted');
      expect(entries.map((entry) => entry.changes)).toContainEqual({
        itemId: created.id,
        sku: created.sku,
      });

      const next = (await create()).body;
      expect(next.sku > created.sku).toBe(true);
      expect((await api.call('deleteItem', { token, params: { itemId: created.id } })).status).toBe(
        404,
      );
    });

    /** A listing of the item, and one operation on it with its first event. */
    async function listingWithOperation(
      itemId: string,
      marketplace: Marketplace,
      status: ListingStatus,
      operation: { kind: string; status: string },
    ) {
      const tenant = await api.tenantOf(OWNER);
      const listing = await api.db
        .insertInto('marketplace_listing')
        .values({ account_id: tenant.accountId, item_id: itemId, marketplace, status })
        .returning('id')
        .executeTakeFirstOrThrow();
      // What the operation's checks require of its kind and status.
      const content = ['create', 'revise', 'relist'].includes(operation.kind) ? '{}' : null;
      const evidence = operation.status === 'succeeded' ? 'read_back' : null;
      const nextAttempt = operation.status === 'retrying' ? new Date() : null;
      const error = operation.status === 'failed' ? 'It failed.' : null;
      const { rows } = await sql<{ id: string }>`
        insert into marketplace_operation (account_id, listing_id, kind, status, idempotency_key,
          desired, origin, content, success_evidence, next_attempt_at, error_message)
        values (${tenant.accountId}, ${listing.id}, ${operation.kind}, ${operation.status},
          ${crypto.randomUUID()}, '{}', 'user', ${content}, ${evidence}, ${nextAttempt}, ${error})
        returning id
      `.execute(api.db);
      const operationId = rows[0]?.id ?? '';
      await sql`
        insert into operation_event (account_id, operation_id, to_status)
        values (${tenant.accountId}, ${operationId}, 'queued')
      `.execute(api.db);
      return { listingId: listing.id, operationId };
    }

    /** The item's listings Listora still tracks, and the operations on them or kept for them. */
    async function remaining(itemId: string, listingIds: readonly string[]) {
      const tenant = await api.tenantOf(OWNER);
      const listings = await api.db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('account_id', '=', tenant.accountId)
        .where('item_id', '=', itemId)
        .execute();
      const tracked = await api.db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', tenant.accountId)
        .where('listing_id', 'in', [...listingIds])
        .execute();
      const kept = await api.db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', tenant.accountId)
        .where('deleted_listing_id', 'in', [...listingIds])
        .where('listing_id', 'is', null)
        .execute();
      return { listings: listings.length, operations: tracked.length, kept: kept.length };
    }

    // The captain's item: a Poshmark publish canceled, a Mercari publish dismissed, and a Depop
    // listing ended. None is live, so it is deleted, and their history is kept for the owner.
    it('deletes an item whose listings were never posted or have ended, keeping their history', async () => {
      const created = (await create({ title: 'Boxer briefs' })).body;
      const poshmark = await listingWithOperation(created.id, 'poshmark', 'draft', {
        kind: 'create',
        status: 'canceled',
      });
      const mercari = await listingWithOperation(created.id, 'mercari', 'draft', {
        kind: 'create',
        status: 'failed',
      });
      const depop = await listingWithOperation(created.id, 'depop', 'ended', {
        kind: 'end',
        status: 'succeeded',
      });
      const tenant = await api.tenantOf(OWNER);
      await api.db
        .insertInto('user_task')
        .values({
          account_id: tenant.accountId,
          item_id: created.id,
          listing_id: mercari.listingId,
          operation_id: mercari.operationId,
          kind: 'list_manually',
          status: 'dismissed',
          completed_at: new Date(),
        })
        .execute();

      const response = await api.call('deleteItem', { token, params: { itemId: created.id } });
      expect(response.status).toBe(204);
      expect((await api.call('getItem', { token, params: { itemId: created.id } })).status).toBe(
        404,
      );
      const ids = [poshmark.listingId, mercari.listingId, depop.listingId];
      expect(await remaining(created.id, ids)).toEqual({ listings: 0, operations: 0, kept: 3 });

      // The owner's and operators' timeline still has every action, under the item's id and
      // title, marked deleted.
      const history = await loadActivity(api.db, {
        accountId: tenant.accountId,
        itemId: created.id,
        limit: 50,
      });
      const operations = history.filter((entry) => entry.kind === 'operation');
      expect(new Set(operations.map((entry) => entry.operationId))).toEqual(
        new Set([poshmark.operationId, mercari.operationId, depop.operationId]),
      );
      expect(new Set(operations.map((entry) => entry.marketplace))).toEqual(
        new Set(['poshmark', 'mercari', 'depop']),
      );
      expect(operations.every((entry) => entry.itemId === created.id)).toBe(true);
      expect(history).toContainEqual(
        expect.objectContaining({
          kind: 'item',
          title: 'Item deleted',
          detail: `${created.sku}: Boxer briefs`,
          itemId: created.id,
        }),
      );

      // The seller sees none of it.
      const seller = await loadActivity(api.db, {
        accountId: tenant.accountId,
        limit: 500,
        forSeller: true,
      });
      expect(seller.filter((entry) => entry.itemId === created.id)).toEqual([]);
      expect(
        (await api.call('getOperation', { token, params: { operationId: depop.operationId } }))
          .status,
      ).toBe(404);
      expect(
        (await api.call('listItemActivity', { token, params: { itemId: created.id } })).status,
      ).toBe(404);
    });

    it('is not stopped by a listing that sold on its marketplace', async () => {
      const created = (await create()).body;
      await listingWithOperation(created.id, 'ebay', 'sold', { kind: 'end', status: 'succeeded' });
      const response = await api.call('deleteItem', { token, params: { itemId: created.id } });
      expect(response.status).toBe(204);
    });

    it('asks first while a listing may be live, naming its marketplaces', async () => {
      const created = (await create()).body;
      const ebay = await listingWithOperation(created.id, 'ebay', 'active', {
        kind: 'create',
        status: 'succeeded',
      });
      const poshmark = await listingWithOperation(created.id, 'poshmark', 'unknown', {
        kind: 'create',
        status: 'failed',
      });
      const response = await api.call('deleteItem', { token, params: { itemId: created.id } });
      expect(response.status).toBe(409);
      expect(response.error.code).toBe('invalid_state_transition');
      expect(response.error.message).toBe(
        'This item is still for sale on eBay and Poshmark. To take it off there too, end those listings first. To leave them for sale, choose Remove from Listora only.',
      );
      expect((await api.call('getItem', { token, params: { itemId: created.id } })).status).toBe(
        200,
      );
      expect(await remaining(created.id, [ebay.listingId, poshmark.listingId])).toEqual({
        listings: 2,
        operations: 2,
        kept: 0,
      });

      const asked = await api.call('deleteItem', {
        token,
        params: { itemId: created.id },
        query: { leaveListings: 'false' },
      });
      expect(asked.status).toBe(409);
    });

    it('removes an item from Listora only, leaving its live listings up', async () => {
      const created = (await create()).body;
      const ebay = await listingWithOperation(created.id, 'ebay', 'active', {
        kind: 'create',
        status: 'succeeded',
      });
      const poshmark = await listingWithOperation(created.id, 'poshmark', 'needs_user_action', {
        kind: 'end',
        status: 'needs_user_action',
      });
      const response = await api.call('deleteItem', {
        token,
        params: { itemId: created.id },
        query: { leaveListings: 'true' },
      });
      expect(response.status).toBe(204);
      expect((await api.call('getItem', { token, params: { itemId: created.id } })).status).toBe(
        404,
      );
      expect(await remaining(created.id, [ebay.listingId, poshmark.listingId])).toEqual({
        listings: 0,
        operations: 0,
        kept: 2,
      });
      // Its task went with the listing, so the step that waited for the seller is canceled.
      const waiting = await api.db
        .selectFrom('marketplace_operation')
        .select('status')
        .where('id', '=', poshmark.operationId)
        .executeTakeFirstOrThrow();
      expect(waiting.status).toBe('canceled');
    });

    it('refuses while a change is still on its way to a marketplace', async () => {
      const created = (await create()).body;
      await listingWithOperation(created.id, 'poshmark', 'ending', {
        kind: 'end',
        status: 'retrying',
      });
      const response = await api.call('deleteItem', {
        token,
        params: { itemId: created.id },
        query: { leaveListings: 'true' },
      });
      expect(response.status).toBe(409);
      expect(response.error.message).toBe(
        'Listora is still making a change to this item on Poshmark. Wait until that is done, then delete it.',
      );
      expect((await api.call('getItem', { token, params: { itemId: created.id } })).status).toBe(
        200,
      );
    });

    it('keeps an item that was sold, with its sale', async () => {
      const created = (await create()).body;
      const tenant = await api.tenantOf(OWNER);
      const listing = await listingWithOperation(created.id, 'depop', 'sold', {
        kind: 'end',
        status: 'succeeded',
      });
      const sale = await api.db
        .insertInto('sale')
        .values({
          account_id: tenant.accountId,
          marketplace: 'depop',
          sold_at: new Date(),
          detection_source: 'manual',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await api.db
        .insertInto('sale_item')
        .values({
          account_id: tenant.accountId,
          sale_id: sale.id,
          marketplace: 'depop',
          item_id: created.id,
          listing_id: listing.listingId,
          sale_price_cents: 2500,
        })
        .execute();
      const response = await api.call('deleteItem', {
        token,
        params: { itemId: created.id },
        query: { leaveListings: 'true' },
      });
      expect(response.status).toBe(409);
      expect(response.error.message).toBe(
        "This item sold, so Listora keeps it with its sale and can't delete it. To put it out of sight, tap Archive: that hides it in Listora and changes nothing on your shops.",
      );
      expect((await api.call('getItem', { token, params: { itemId: created.id } })).status).toBe(
        200,
      );
    });
  });
});
