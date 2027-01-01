/**
 * Pack, Already Shipped, and their undos (docs/features/today.md, "Sold items"), against real
 * Postgres: one tap each with nothing scanned, exactly the earlier state after an undo, nothing
 * told to a marketplace, nothing she set up touched, and Today's sections and issues.
 */
import { createInventoryItem } from '@listora/db';
import { retryOperation } from '@listora/operations';
import { recordSale } from '@listora/sales';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'fulfillment.owner@example.com';
const STRANGER = 'fulfillment.stranger@example.com';
const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('packing and shipping with one tap (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('fulfillment');
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
  });
  afterAll(async () => {
    await api.close();
  });

  /** An item in a bin, for sale on two shops, that sold on eBay. */
  async function sold(title: string, as: { token: string; tenant: Tenant } = { token, tenant }) {
    const { accountId } = as.tenant;
    const item = await createInventoryItem(api.db, accountId, {
      title,
      status: 'listed',
      size_label: 'M',
    });
    const [ebay, depop] = await api.db
      .insertInto('marketplace_listing')
      .values(
        (['ebay', 'depop'] as const).map((marketplace) => ({
          account_id: accountId,
          item_id: item.id,
          marketplace,
          external_listing_id: `${marketplace}-${item.id}`,
          status: 'active' as const,
        })),
      )
      .returning('id')
      .execute();
    const sale = await api.call('createSale', {
      token: as.token,
      body: {
        marketplace: 'ebay',
        items: [{ itemId: item.id, listingId: ebay?.id ?? '', salePrice: usd(4500) }],
      },
    });
    expect(sale.status).toBe(201);
    return { itemId: item.id, saleId: sale.body.id, depop: depop?.id ?? '' };
  }

  const today = async (as = token) => (await api.call('getToday', { token: as })).body;
  const stages = async () => {
    const { orders } = await today();
    const ids = (list: readonly { saleId: string }[] | undefined) =>
      (list ?? []).map((order) => order.saleId);
    return {
      toPack: ids(orders?.toPack),
      toShip: ids(orders?.toShip),
      completed: ids(orders?.completed),
    };
  };

  /** Every row of the account that a tap could touch, without what counts changes (times, versions). */
  async function everything() {
    const rows = async (table: string) =>
      (
        await sql<{ row: unknown }>`
          select to_jsonb(t) - array['updated_at', 'version'] as row from ${sql.table(table)} as t
          where account_id = ${tenant.accountId} order by (to_jsonb(t) - array['updated_at', 'version'])::text
        `.execute(api.db)
      ).rows.map(({ row }) => row);
    return {
      sales: await rows('sale'),
      saleItems: await rows('sale_item'),
      packs: await rows('sale_pack'),
      items: await rows('inventory_item'),
      listings: await rows('marketplace_listing'),
      clients: await rows('client'),
      bins: await rows('storage_location'),
      tasks: await rows('user_task'),
      operations: await rows('marketplace_operation'),
      runs: await rows('delist_run'),
      fees: await rows('fee_line'),
    };
  }

  it('moves an order from To Pack to To Ship to Completed with one tap each, and undoes each to exactly what was there', async () => {
    const order = await sold('Denim jacket');
    const params = { saleId: order.saleId };
    const start = await everything();
    expect(await stages()).toEqual({ toPack: [order.saleId], toShip: [], completed: [] });

    const packed = await api.call('markSalePacked', { token, params });
    expect(packed.body.fulfillment).toMatchObject({
      stage: 'to_ship',
      statusDisplay: { label: 'Packed just now' },
      canPack: false,
      canShip: true,
      canUndoPack: true,
    });
    expect(await stages()).toEqual({ toPack: [], toShip: [order.saleId], completed: [] });
    const afterPack = await everything();
    // Only the package is new: nothing is queued for a shop, and nothing of hers moved.
    expect({ ...afterPack, packs: [] }).toEqual({ ...start, packs: [] });

    const shipped = await api.call('markSaleShipped', { token, params, body: {} });
    expect(shipped.body.fulfillment).toMatchObject({ stage: 'completed', canUndoShip: true });
    expect(await stages()).toEqual({ toPack: [], toShip: [], completed: [order.saleId] });
    expect((await everything()).operations).toEqual(start.operations);

    const unshipped = await api.call('undoSaleShipped', { token, params });
    expect(unshipped.body.fulfillment).toMatchObject({ stage: 'to_ship' });
    expect(await everything()).toEqual(afterPack);

    const unpacked = await api.call('undoSalePacked', { token, params });
    expect(unpacked.body.fulfillment).toMatchObject({ stage: 'to_pack', canPack: true });
    expect(await everything()).toEqual(start);
  });

  it('ships an order nobody packed, and gives back a confirmed sale with its label cost', async () => {
    const order = await sold('Plaid skirt');
    const params = { saleId: order.saleId };
    await api.call('confirmSale', { token, params });
    await api.db
      .updateTable('sale')
      .set({ shipping_cost_cents: 410 })
      .where('id', '=', order.saleId)
      .execute();
    const before = await everything();
    await api.call('markSaleShipped', { token, params, body: { shippingCost: usd(725) } });
    const undone = await api.call('undoSaleShipped', { token, params });
    expect(undone.body).toMatchObject({
      status: 'confirmed',
      shippingCost: usd(410),
      fulfillment: { stage: 'to_pack' },
    });
    expect(await everything()).toEqual(before);
    // The item's history keeps both.
    const activity = await api.call('listItemActivity', {
      token,
      params: { itemId: order.itemId },
    });
    expect(activity.body.data.map((entry) => entry.title)).toEqual(
      expect.arrayContaining(['Marked shipped', 'Not shipped after all: you undid it']),
    );
  });

  it('refuses what cannot be: packing or undoing a pack after it shipped, an undo of nothing, a shipping its shop reported, and another account', async () => {
    const order = await sold('Wool coat');
    const params = { saleId: order.saleId };
    expect((await api.call('undoSaleShipped', { token, params })).status).toBe(409);
    await api.call('markSaleShipped', { token, params, body: {} });
    expect((await api.call('markSalePacked', { token, params })).status).toBe(409);
    expect((await api.call('undoSalePacked', { token, params })).status).toBe(409);
    // As a sale check records an order its shop says shipped: no person did it.
    await sql`
      insert into audit_log (account_id, item_id, actor_kind, action, changes)
      values (${tenant.accountId}, ${order.itemId}, 'user', 'item.shipped',
        jsonb_build_object('saleId', ${order.saleId}::text))
    `.execute(api.db);
    const refused = await api.call('undoSaleShipped', { token, params });
    expect(refused).toMatchObject({
      status: 409,
      error: {
        message: 'eBay says this order shipped, so there is nothing of yours to undo.',
      },
    });
    const stranger = await api.signIn(STRANGER);
    for (const operation of ['markSalePacked', 'undoSalePacked', 'undoSaleShipped'] as const) {
      expect((await api.call(operation, { token: stranger, params })).status).toBe(404);
    }
  });

  it('shows an order packed with one tap as packed in Pack check, off the pull list, and claims no label for it', async () => {
    const tee = await sold('Cotton tee');
    const dress = await sold('Summer dress');
    await api.call('replacePackCheckSettings', { token, body: { enabled: true } });
    const label = '9400111899223197428490';
    await api.db
      .insertInto('sale_label')
      .values({
        account_id: tenant.accountId,
        sale_id: tee.saleId,
        tracking_number: label,
        carrier: 'usps',
        source: 'marketplace',
      })
      .execute();
    await api.call('markSalePacked', { token, params: { saleId: tee.saleId } });
    const order = await api.call('getPackOrder', { token, params: { saleId: tee.saleId } });
    expect(order.body).toMatchObject({
      packStatus: { tone: 'success', label: 'Packed just now' },
      pack: { matchedBy: 'hand', trackingNumber: '', labelMismatch: false },
    });
    const pulls = await api.call('listPullItems', { token });
    const toPull = pulls.body.bins.flatMap((bin) => bin.items.map((row) => row.item.itemId));
    expect(toPull).not.toContain(tee.itemId);
    expect(toPull).toContain(dress.itemId);
    // Its label, scanned on the other package, is still a stop.
    const scan = await api.call('checkPackScan', {
      token,
      query: { saleId: dress.saleId, label },
    });
    expect(scan.body).toMatchObject({ verdict: 'wrong_order', canPack: false });
    // A second device's tap changes nothing, and Pack check's own Unpack undoes it too.
    const again = await api.call('markSalePacked', { token, params: { saleId: tee.saleId } });
    expect(again.status).toBe(200);
    const unpacked = await api.call('unpackOrder', { token, params: { saleId: tee.saleId } });
    expect(unpacked.body).not.toHaveProperty('pack');
    await api.call('replacePackCheckSettings', { token, body: { enabled: false } });
  });

  it('keeps a listing Listora could not end in Marketplace Issues, apart from the order, until it is ended', async () => {
    const order = await sold('Linen shirt');
    const failed = await api.db
      .updateTable('marketplace_operation')
      .set({ status: 'failed', error_code: 'refused', error_message: "Depop didn't answer." })
      .where('listing_id', '=', order.depop)
      .returning('id')
      .executeTakeFirstOrThrow();
    const issues = async () =>
      ((await today()).issues ?? []).filter((issue) => issue.item.id === order.itemId);
    const issue = {
      title: 'Still for sale on Depop',
      action: 'retry',
      operationId: failed.id,
      soldOn: 'ebay',
      marketplace: 'depop',
    };
    expect(await issues()).toMatchObject([issue]);

    // It holds up neither packing nor shipping, and is still there after.
    const params = { saleId: order.saleId };
    expect((await api.call('markSalePacked', { token, params })).status).toBe(200);
    expect((await api.call('markSaleShipped', { token, params, body: {} })).status).toBe(200);
    expect(await issues()).toMatchObject([issue]);

    // Retry keeps it on screen while Listora tries, and it goes once the shop confirmed it.
    await retryOperation(api.db, { accountId: tenant.accountId, operationId: failed.id });
    expect(await issues()).toMatchObject([{ id: `issue:${failed.id}`, action: 'open_item' }]);
    await api.db
      .updateTable('marketplace_operation')
      .set({ status: 'succeeded', success_evidence: 'read_back' })
      .where('id', '=', failed.id)
      .execute();
    expect(await issues()).toEqual([]);
  });

  it("packs and ships a Vinted order like any shop's, and keeps a Vinted listing Listora can't end in Marketplace Issues", async () => {
    const list = async (title: string, soldOn: 'vinted' | 'depop') => {
      const item = await createInventoryItem(api.db, tenant.accountId, { title, status: 'listed' });
      const listings = await api.db
        .insertInto('marketplace_listing')
        .values(
          (['vinted', 'depop'] as const).map((marketplace) => ({
            account_id: tenant.accountId,
            item_id: item.id,
            marketplace,
            external_listing_id: `${marketplace}-${item.id}`,
            status: 'active' as const,
          })),
        )
        .returning(['id', 'marketplace'])
        .execute();
      const idOn = (shop: string) => listings.find((row) => row.marketplace === shop)?.id ?? '';
      const sale = await api.call('createSale', {
        token,
        body: {
          marketplace: soldOn,
          items: [{ itemId: item.id, listingId: idOn(soldOn), salePrice: usd(2000) }],
        },
      });
      expect(sale.status).toBe(201);
      return { itemId: item.id, saleId: sale.body.id, vinted: idOn('vinted') };
    };

    const order = await list('Silk blouse', 'vinted');
    const params = { saleId: order.saleId };
    const orders = (await today()).orders;
    expect(orders?.toPack.find((row) => row.saleId === order.saleId)).toMatchObject({
      marketplace: 'vinted',
      fulfillment: { canPack: true, canShip: true },
    });
    expect((await api.call('markSalePacked', { token, params })).status).toBe(200);
    expect((await stages()).toShip).toContain(order.saleId);
    expect((await api.call('markSaleShipped', { token, params, body: {} })).status).toBe(200);
    expect((await stages()).completed).toContain(order.saleId);
    const undone = await api.call('undoSaleShipped', { token, params });
    expect(undone.body.fulfillment).toMatchObject({ stage: 'to_ship' });

    // Sold elsewhere: hiding the Vinted listing is hers, so its end waits for her.
    const elsewhere = await list('Knit vest', 'depop');
    await api.db
      .updateTable('marketplace_operation')
      .set({ status: 'needs_user_action' })
      .where('listing_id', '=', elsewhere.vinted)
      .where('kind', '=', 'end')
      .execute();
    const issues = ((await today()).issues ?? []).filter(
      (issue) => issue.item.id === elsewhere.itemId,
    );
    expect(issues).toMatchObject([
      { title: 'Still for sale on Vinted', soldOn: 'depop', marketplace: 'vinted' },
    ]);
  });

  it('shows the sale of an item from the sales history, so only an item with no sale at all asks for one', async () => {
    const item = await createInventoryItem(api.db, tenant.accountId, {
      title: 'Sold long ago',
      status: 'sold',
    });
    const read = async () =>
      (await api.call('getItem', { token, params: { itemId: item.id } })).body.saleSummary;
    expect(await read()).toBeUndefined();
    await recordSale(
      api.db,
      {
        accountId: tenant.accountId,
        marketplace: 'poshmark',
        externalOrderId: `history-${item.id}`,
        soldAt: new Date('2026-06-01T12:00:00Z'),
        currency: 'USD',
        shippingChargedCents: 0,
        detectionSource: 'history',
        inboundEventId: null,
        shipBy: null,
        lines: [{ itemId: item.id, listingId: null, quantity: 1, priceCents: 2500 }],
      },
      { adapters: () => undefined },
    );
    // It started no delist run, and its sale is there all the same; it is nothing to pack.
    expect(await read()).toMatchObject({ soldOn: 'poshmark', salePrice: usd(2500) });
    expect((await today()).orders?.toPack.flatMap((order) => order.items)).not.toContainEqual(
      expect.objectContaining({ id: item.id }),
    );
  });

  it('shows 30 orders at once, each with only what packing needs, and the installed app its cards as before', async () => {
    const email = 'fulfillment.many@example.com';
    const many = { token: await api.signIn(email), tenant: await api.tenantOf(email) };
    for (let index = 0; index < 30; index += 1) await sold(`Item ${String(index)}`, many);
    const body = await today(many.token);
    expect(body.orders?.toPack).toHaveLength(30);
    expect(body.orders?.toPack[0]).toEqual({
      saleId: expect.any(String) as unknown,
      marketplace: 'ebay',
      soldAt: expect.any(String) as unknown,
      salePrice: usd(4500),
      items: [
        {
          id: expect.any(String) as unknown,
          sku: expect.any(String) as unknown,
          title: 'Item 0',
          sizeLabel: 'M',
        },
      ],
      fulfillment: {
        stage: 'to_pack',
        statusDisplay: { tone: 'neutral', label: 'To pack' },
        canPack: true,
        canShip: true,
        canUndoPack: false,
        canUndoShip: false,
      },
    });
    expect(body.cards.filter((card) => card.kind === 'ship')).toHaveLength(30);
  });
});
