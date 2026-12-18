/**
 * Pulling (docs/features/pack-check.md, "Pulling"), against a real Postgres: a scan at the
 * shelf says at once whether the item sold and waits to ship, and marks it; the To pull list by
 * bin; "Put it back"; an order ready to pack, packed with its label alone by a client that says
 * so and as before by one that doesn't; who pulled what in the activity; and that a pull changes
 * nothing the seller set up. Every client, item, code, and name is invented.
 */
import { createInventoryItem, jsonb, type ItemStatus, type Marketplace } from '@listora/db';
import { DOUBLE_PRINT } from '@listora/pack-check/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';
import type { Tenant } from '../tenancy.ts';

const OTHER = 'pulls.other@example.com';
const HOUR = 3_600_000;
/** Her calendar: a sale at 02:30 UTC on December 16 was on the evening of December 15 there. */
const ZONE = 'America/Los_Angeles';
const SOLD_AT = new Date('2026-12-16T02:30:00Z');
const NOW = new Date('2026-12-16T20:00:00Z').getTime();

describe('pulling sold items from the shelves (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;
  /** A seller of her own per test, so one test's orders are never on another's To pull list. */
  let sellers = 0;
  let clientId: string;

  beforeAll(async () => {
    api = await createTestApi('pulls');
  });

  afterAll(async () => {
    await api.close();
  });

  beforeEach(async () => {
    api.clock.now = NOW;
    const email = `pulls.owner${String((sellers += 1))}@example.com`;
    token = await api.signIn(email);
    tenant = await api.tenantOf(email);
    await api.db
      .updateTable('app_user')
      .set({ display_name: 'Robin' })
      .where('id', '=', tenant.userId)
      .execute();
    const client = await api.call('createClient', {
      token,
      body: { name: 'Invented Client', codeLetters: 'JR' },
    });
    expect(client.status).toBe(201);
    clientId = client.body.id;
    await packCheck(true);
  });

  const packCheck = async (enabled: boolean, as = token) => {
    const saved = await api.call('replacePackCheckSettings', { token: as, body: { enabled } });
    expect(saved.body).toEqual({ enabled });
  };

  async function bin(code: string, label?: string, accountId = tenant.accountId): Promise<string> {
    const row = await api.db
      .insertInto('storage_location')
      .values({ account_id: accountId, code, label: label ?? null })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  interface NewItem {
    title: string;
    brand?: string;
    category?: string;
    size?: string;
    color?: string;
    /** The code the seller reads on its sticker; the item is then the client's. */
    code?: string;
    binId?: string;
    status?: ItemStatus;
    accountId?: string;
  }

  async function item(options: NewItem): Promise<{ itemId: string; sku: string }> {
    const accountId = options.accountId ?? tenant.accountId;
    const created = await createInventoryItem(api.db, accountId, {
      title: options.title,
      brand: options.brand ?? null,
      category: options.category ?? null,
      size_label: options.size ?? null,
      colors: options.color === undefined ? [] : [options.color],
      status: options.status ?? 'sold',
      storage_location_id: options.binId ?? null,
      ...(options.code === undefined
        ? {}
        : { ownership: 'client', client_id: clientId, client_code: options.code }),
    });
    const derivative = (kind: string) => ({
      key: `public/photos/${created.id}/${kind}.jpg`,
      width: 400,
      height: 400,
      byteSize: 1000,
      sha256: 'a'.repeat(64),
    });
    await api.db
      .insertInto('photo')
      .values({
        account_id: accountId,
        item_id: created.id,
        position: 0,
        role: 'front',
        storage_key: `uploads/${created.id}`,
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
    return { itemId: created.id, sku: created.sku };
  }

  /** An order of these items that still waits to ship, with its label when `tracking` is given. */
  async function sale(
    itemIds: readonly string[],
    options: {
      marketplace?: Marketplace;
      soldAt?: Date;
      tracking?: string;
      accountId?: string;
    } = {},
  ): Promise<string> {
    const accountId = options.accountId ?? tenant.accountId;
    const marketplace = options.marketplace ?? 'depop';
    const row = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace,
        external_order_id: `order-${itemIds[0] ?? ''}`,
        sold_at: options.soldAt ?? SOLD_AT,
        detection_source: 'poll',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const itemId of itemIds) {
      await api.db
        .insertInto('sale_item')
        .values({
          account_id: accountId,
          sale_id: row.id,
          marketplace,
          item_id: itemId,
          sale_price_cents: 2500,
        })
        .execute();
    }
    if (options.tracking !== undefined) {
      await api.db
        .insertInto('sale_label')
        .values({
          account_id: accountId,
          sale_id: row.id,
          tracking_number: options.tracking,
          carrier: 'usps',
          source: 'marketplace',
          read_status: 'read',
          read_at: new Date(api.clock.now),
        })
        .execute();
    }
    return row.id;
  }

  /** The black tee `JR014` in bin B-12, sold on Depop on the evening of December 15. */
  async function soldTee(tracking?: string) {
    const tee = await item({
      title: 'Shaka Wear tee',
      brand: 'Shaka Wear',
      category: 'clothing/tops/t_shirts',
      size: '2XL',
      color: 'Black',
      code: 'JR014',
      binId: await bin('B-12', 'Garage shelf 3'),
    });
    return { ...tee, saleId: await sale([tee.itemId], tracking === undefined ? {} : { tracking }) };
  }

  const pull = (code: string, as = token) =>
    api.call('pullItem', { token: as, query: { timeZone: ZONE }, body: { code } });
  const check = (code: string) => api.call('checkPull', { token, query: { code, timeZone: ZONE } });
  const putBack = (saleId: string, itemId: string, as = token) =>
    api.call('putBackItem', { token: as, params: { saleId, itemId }, query: { timeZone: ZONE } });
  const toPull = async (as = token) => {
    const listed = await api.call('listPullItems', { token: as, query: { timeZone: ZONE } });
    expect(listed.status).toBe(200);
    return listed.body;
  };
  const orderOf = async (saleId: string) => {
    const order = await api.call('getPackOrder', { token, params: { saleId } });
    expect(order.status).toBe(200);
    return order.body;
  };
  const pulls = (saleId: string) =>
    api.db
      .selectFrom('sale_item_pull')
      .select(['item_id', 'pulled_by_user_id', 'pulled_at', 'put_back_by_user_id', 'put_back_at'])
      .where('sale_id', '=', saleId)
      .orderBy('pulled_at')
      .orderBy('id')
      .execute();

  it('says a scanned item sold and marks it Ready to pack, and its order shows it', async () => {
    const tee = await soldTee();
    const before = await orderOf(tee.saleId);
    expect(before.packStatus).toEqual({ tone: 'neutral', label: 'Not packed' });
    expect(before).not.toHaveProperty('pulls');
    expect(before.items[0]).not.toHaveProperty('pulledAt');
    expect(await toPull()).toMatchObject({ toPull: 1, pulled: 0, readyOrders: 0 });

    const scan = await pull(`LISTORA:${tee.sku}`);
    expect(scan.status).toBe(200);
    expect(scan.body).toMatchObject({
      verdict: 'pulled',
      tone: 'success',
      headline: 'Sold on Depop on Dec 15. Ready to pack.',
      detail: 'Packing it needs only its shipping label.',
      item: {
        itemId: tee.itemId,
        clientCode: 'JR014',
        description: 'black Shaka Wear tee, 2XL',
        location: { code: 'B-12', label: 'Garage shelf 3' },
        pulledAt: new Date(NOW).toISOString(),
      },
      order: { saleId: tee.saleId, pulls: { pulled: 1, total: 1, ready: true } },
      canPull: false,
      canPutBack: true,
    });
    expect(scan.body.item?.thumbnailUrl).toContain(`/public/photos/${tee.itemId}/thumbnail.jpg`);

    const after = await orderOf(tee.saleId);
    expect(after.pulls).toEqual({ pulled: 1, total: 1, ready: true, label: 'Ready to pack' });
    expect(after.packStatus).toEqual({ tone: 'success', label: 'Ready to pack' });
    expect(after.items[0]?.pulledAt).toBe(new Date(NOW).toISOString());
    // The To pull list counts down, and Pack orders lists the order as ready.
    expect(await toPull()).toMatchObject({
      bins: [],
      toPull: 0,
      pulled: 1,
      readyOrders: 1,
      summary: 'Everything is pulled. 1 order is ready to pack.',
    });
    const listed = await api.call('listPackOrders', { token });
    expect(listed.body.data.map((order) => [order.saleId, order.pulls?.ready])).toEqual([
      [tee.saleId, true],
    ]);
    expect(await pulls(tee.saleId)).toEqual([
      {
        item_id: tee.itemId,
        pulled_by_user_id: tenant.userId,
        pulled_at: new Date(NOW),
        put_back_by_user_id: null,
        put_back_at: null,
      },
    ]);
  });

  it('takes the code as she types it, and the sticker in any of its forms', async () => {
    for (const typed of ['jr 14', 'JR-014', 'jr14', ' Jr0014 ']) {
      const tee = await soldTee();
      const scan = await pull(typed);
      expect(scan.body, typed).toMatchObject({ verdict: 'pulled', item: { itemId: tee.itemId } });
      // The next one is another seller's, so its code is free again.
      const email = `pulls.typed${String((sellers += 1))}@example.com`;
      token = await api.signIn(email);
      tenant = await api.tenantOf(email);
      const client = await api.call('createClient', {
        token,
        body: { name: 'Invented Client', codeLetters: 'JR' },
      });
      clientId = client.body.id;
      await packCheck(true);
    }
    const tee = await soldTee();
    // The system code alone, as the sticker's second barcode holds it.
    expect((await pull(tee.sku.toLowerCase())).body).toMatchObject({ verdict: 'pulled' });
  });

  it('says an item that has not sold stays on the shelf, and changes nothing', async () => {
    const scarf = await item({ title: 'Wool scarf', status: 'listed', code: 'JR020' });
    const scan = await pull(`LISTORA:${scarf.sku}`);
    expect(scan.body).toMatchObject({
      verdict: 'not_sold',
      tone: 'failed',
      headline: 'This one has not sold. Leave it on the shelf.',
      item: { itemId: scarf.itemId, clientCode: 'JR020' },
      canPull: false,
      canPutBack: false,
    });
    expect(scan.body).not.toHaveProperty('detail');
    expect(scan.body).not.toHaveProperty('order');
    expect(await api.db.selectFrom('sale_item_pull').select('id').execute()).toEqual(
      await api.db
        .selectFrom('sale_item_pull')
        .select('id')
        .where('account_id', '<>', tenant.accountId)
        .execute(),
    );
  });

  it('says why and changes nothing for one already pulled, packed, shipped, canceled, or refunded', async () => {
    // Already pulled: the second scan says when, and records no second pull.
    const tee = await soldTee(DOUBLE_PRINT.trackingA);
    expect((await pull(`LISTORA:${tee.sku}`)).body.verdict).toBe('pulled');
    api.clock.now = NOW + 5 * 60_000;
    const again = await pull('JR014');
    expect(again.body).toMatchObject({
      verdict: 'already_pulled',
      tone: 'neutral',
      headline: 'This one was already pulled 5 minutes ago.',
      detail: 'Its order is ready to pack. Nothing changed.',
      canPutBack: true,
    });
    expect(await pulls(tee.saleId)).toHaveLength(1);

    // Packed: its order went in a package.
    const packed = await api.call('packOrder', {
      token,
      params: { saleId: tee.saleId },
      body: { label: DOUBLE_PRINT.labelA, usePulls: true },
    });
    expect(packed.status).toBe(200);
    api.clock.now = NOW + 2 * HOUR;
    expect((await pull('JR014')).body).toMatchObject({
      verdict: 'packed',
      tone: 'neutral',
      headline: 'This one is already packed.',
      canPutBack: false,
    });

    // Shipped.
    const dress = await item({ title: 'Free People dress', status: 'shipped', code: 'JR021' });
    const shipped = await sale([dress.itemId]);
    await api.db
      .updateTable('sale')
      .set({ status: 'shipped', shipped_at: new Date(NOW) })
      .where('id', '=', shipped)
      .execute();
    expect((await pull('JR021')).body).toMatchObject({
      verdict: 'shipped',
      tone: 'neutral',
      headline: 'This one already shipped.',
      detail: 'Sold on Depop on Dec 15. Nothing to pull.',
    });

    // Canceled in Listora, and refunded on the shop (as its order page last said).
    const boots = await item({ title: 'Leather boots', code: 'JR022' });
    const canceled = await sale([boots.itemId], { marketplace: 'poshmark' });
    await api.db
      .updateTable('sale')
      .set({ status: 'canceled', canceled_at: new Date(NOW) })
      .where('id', '=', canceled)
      .execute();
    expect((await pull('JR022')).body).toMatchObject({
      verdict: 'canceled',
      tone: 'failed',
      headline: 'Its sale on Poshmark was canceled or refunded. Leave it on the shelf.',
    });
    const hat = await item({ title: 'Felt hat', code: 'JR023' });
    const refunded = await sale([hat.itemId]);
    await api.db
      .insertInto('sale_label')
      .values({
        account_id: tenant.accountId,
        sale_id: refunded,
        order_state: 'canceled',
        read_status: 'no_label',
        read_at: new Date(NOW),
      })
      .execute();
    expect((await pull('JR023')).body.verdict).toBe('canceled');
    // A sale that was canceled, the item back for sale since: simply not sold.
    await api.db
      .updateTable('inventory_item')
      .set({ status: 'listed' })
      .where('id', '=', boots.itemId)
      .execute();
    expect((await pull('JR022')).body.verdict).toBe('not_sold');

    // Only the tee was ever pulled.
    const all = await api.db
      .selectFrom('sale_item_pull')
      .select('item_id')
      .where('account_id', '=', tenant.accountId)
      .execute();
    expect(all).toEqual([{ item_id: tee.itemId }]);
  });

  it("says a bin's sticker, a label, an unknown code, and another seller's sticker are no item of hers", async () => {
    await soldTee();
    expect((await pull('LISTORA-BIN:B-12')).body).toMatchObject({
      verdict: 'bin_sticker',
      tone: 'action_needed',
      headline: "That is a bin's sticker.",
      detail: 'Scan the sticker on the item itself.',
    });
    expect((await pull(DOUBLE_PRINT.labelA)).body).toMatchObject({
      verdict: 'unknown_code',
      headline: 'That is not a Listora sticker.',
    });
    expect((await pull('JR999')).body).toMatchObject({
      verdict: 'unknown_code',
      headline: 'Listora has no item with the code JR999.',
      detail: 'Check the code on the sticker and type it again.',
    });
    // Another account's sold item, by its own sticker: not hers, and not pulled for them. (A
    // system code is an account's own, so theirs is one her account has not given out.)
    const otherToken = await api.signIn(OTHER);
    const other = await api.tenantOf(OTHER);
    await packCheck(true, otherToken);
    await item({ title: 'Their hat', accountId: other.accountId, status: 'listed' });
    const theirs = await item({ title: 'Their coat', accountId: other.accountId });
    const theirSale = await sale([theirs.itemId], { accountId: other.accountId });
    expect((await pull(`LISTORA:${theirs.sku}`)).body.verdict).toBe('unknown_code');
    expect(await pulls(theirSale)).toEqual([]);
    expect((await putBack(theirSale, theirs.itemId)).status).toBe(404);
    // Their own scan pulls it; she still can't put it back.
    expect((await pull(`LISTORA:${theirs.sku}`, otherToken)).body.verdict).toBe('pulled');
    expect((await putBack(theirSale, theirs.itemId)).status).toBe(404);
    expect(await pulls(theirSale)).toMatchObject([{ put_back_at: null }]);
  });

  it('makes an order of several items ready only once every one is pulled', async () => {
    const tee = await item({
      title: 'Shaka Wear tee',
      brand: 'Shaka Wear',
      category: 'clothing/tops/t_shirts',
      size: '2XL',
      color: 'Black',
      code: 'JR014',
      binId: await bin('B-12'),
    });
    const hoodie = await item({
      title: 'Nike hoodie',
      brand: 'Nike',
      category: 'clothing/tops/hoodies_sweatshirts',
      size: 'M',
      color: 'Grey',
      code: 'JR015',
      binId: await bin('B-3'),
    });
    const saleId = await sale([tee.itemId, hoodie.itemId], { tracking: DOUBLE_PRINT.trackingA });

    const first = await pull('JR014');
    expect(first.body).toMatchObject({
      verdict: 'pulled',
      headline: 'Sold on Depop on Dec 15. 1 of 2 items of this order pulled.',
      detail: 'Still to pull: the grey Nike sweatshirt, M in bin B-3.',
    });
    expect(await orderOf(saleId)).toMatchObject({
      pulls: { pulled: 1, total: 2, ready: false, label: '1 of 2 pulled' },
      packStatus: { tone: 'neutral', label: '1 of 2 pulled' },
    });
    // Not ready: a client that packs pulled orders by the label alone packs it as before.
    const label = await api.call('checkPackScan', {
      token,
      query: { label: DOUBLE_PRINT.labelA, saleId, usePulls: 'true' },
    });
    expect(label.body).toMatchObject({
      verdict: 'match',
      detail: 'The label matches this order. Check the item against the photo, then tap Packed.',
    });

    const second = await pull('JR015');
    expect(second.body).toMatchObject({
      verdict: 'pulled',
      headline: 'Sold on Depop on Dec 15. Ready to pack.',
      detail: 'All 2 items of this order are pulled. Packing it needs only its shipping label.',
    });
    expect((await orderOf(saleId)).packStatus).toEqual({ tone: 'success', label: 'Ready to pack' });
  });

  it('lists what to pull by bin in walking order, and counts down as she scans', async () => {
    const b12 = await bin('B-12', 'Garage shelf 3');
    const b2 = await bin('B-2');
    const jeans = await item({ title: 'Wide jeans', code: 'JR031', binId: b12 });
    const tee = await item({ title: 'Band tee', code: 'JR004', binId: b12 });
    const lamp = await item({ title: 'Vintage lamp', binId: b12 });
    const scarf = await item({ title: 'Wool scarf', code: 'JR100', binId: b2 });
    const mug = await item({ title: 'Enamel mug' });
    const bundle = await sale([jeans.itemId, scarf.itemId], { marketplace: 'poshmark' });
    await sale([tee.itemId]);
    await sale([lamp.itemId]);
    await sale([mug.itemId]);
    // Not on the list: one still for sale, one whose order shipped.
    await item({ title: 'Still for sale', status: 'listed', binId: b2 });
    const gone = await item({ title: 'Shipped already', status: 'shipped', binId: b2 });
    await api.db
      .updateTable('sale')
      .set({ status: 'shipped', shipped_at: new Date(NOW) })
      .where('id', '=', await sale([gone.itemId]))
      .execute();

    const list = await toPull();
    expect(list).toMatchObject({
      enabled: true,
      toPull: 5,
      pulled: 0,
      readyOrders: 0,
      summary: '5 items to pull from 2 bins and the shelf.',
      generatedAt: new Date(NOW).toISOString(),
    });
    expect(
      list.bins.map((each) => [
        each.title,
        each.code,
        each.label,
        each.items.map((entry) => entry.item.clientCode ?? entry.item.title),
      ]),
    ).toEqual([
      ['Bin B-2', 'B-2', undefined, ['JR100']],
      ['Bin B-12', 'B-12', 'Garage shelf 3', ['JR004', 'JR031', 'Vintage lamp']],
      ['Not in a bin', undefined, undefined, ['Enamel mug']],
    ]);
    const scarfRow = list.bins[0]?.items[0];
    expect(scarfRow).toMatchObject({
      saleId: bundle,
      marketplace: 'poshmark',
      sold: 'Sold on Poshmark on Dec 15',
      orderItems: 2,
      orderPulled: 0,
      item: { itemId: scarf.itemId, location: { code: 'B-2' } },
    });
    expect(scarfRow?.item.thumbnailUrl).toContain(`/public/photos/${scarf.itemId}/thumbnail.jpg`);

    expect((await pull('JR100')).body.verdict).toBe('pulled');
    expect((await pull('JR004')).body.verdict).toBe('pulled');
    const fewer = await toPull();
    expect(fewer).toMatchObject({
      toPull: 3,
      pulled: 2,
      readyOrders: 1,
      summary: '3 items to pull from 1 bin and the shelf. 2 pulled so far.',
    });
    expect(
      fewer.bins.map((each) => [
        each.title,
        each.items.map((entry) => [entry.item.clientCode ?? entry.item.title, entry.orderPulled]),
      ]),
    ).toEqual([
      [
        'Bin B-12',
        [
          ['JR031', 1],
          ['Vintage lamp', 0],
        ],
      ],
      ['Not in a bin', [['Enamel mug', 0]]],
    ]);
  });

  it('puts the last pull back with one call: the order is no longer ready, and the record stays', async () => {
    const tee = await soldTee(DOUBLE_PRINT.trackingA);
    expect((await pull('JR014')).body.verdict).toBe('pulled');
    api.clock.now = NOW + 60_000;
    const back = await putBack(tee.saleId, tee.itemId);
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({
      verdict: 'put_back',
      tone: 'neutral',
      headline: 'Put back. It is to pull again.',
      detail: 'It goes back in bin B-12. Its order is not ready to pack until you pull it again.',
      item: { itemId: tee.itemId },
      order: { saleId: tee.saleId, packStatus: { tone: 'neutral', label: 'Not packed' } },
      canPutBack: false,
    });
    expect(back.body.order).not.toHaveProperty('pulls');
    expect(back.body.item).not.toHaveProperty('pulledAt');
    expect(await toPull()).toMatchObject({ toPull: 1, pulled: 0, readyOrders: 0 });
    // Not ready any more: the label alone packs it as before, by the label.
    const scan = await api.call('checkPackScan', {
      token,
      query: { label: DOUBLE_PRINT.labelA, saleId: tee.saleId, usePulls: 'true' },
    });
    expect(scan.body.detail).toBe(
      'The label matches this order. Check the item against the photo, then tap Packed.',
    );
    // Nothing to put back twice.
    expect((await putBack(tee.saleId, tee.itemId)).status).toBe(404);
    expect(await pulls(tee.saleId)).toEqual([
      {
        item_id: tee.itemId,
        pulled_by_user_id: tenant.userId,
        pulled_at: new Date(NOW),
        put_back_by_user_id: tenant.userId,
        put_back_at: new Date(NOW + 60_000),
      },
    ]);

    // Pulled again, then packed: what is in a package is not put back until it is unpacked.
    api.clock.now = NOW + 120_000;
    expect((await pull('JR014')).body.verdict).toBe('pulled');
    expect(await pulls(tee.saleId)).toHaveLength(2);
    const packed = await api.call('packOrder', {
      token,
      params: { saleId: tee.saleId },
      body: { label: DOUBLE_PRINT.labelA, usePulls: true },
    });
    expect(packed.status).toBe(200);
    const refused = await putBack(tee.saleId, tee.itemId);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      error: {
        code: 'invalid_state_transition',
        message: 'This order is already packed. Unpack it first, then put the item back.',
      },
    });
    // Unpacked, it is ready to pack again: its item is still off the shelf.
    const unpacked = await api.call('unpackOrder', { token, params: { saleId: tee.saleId } });
    expect(unpacked.body).toMatchObject({
      pulls: { ready: true },
      packStatus: { tone: 'success', label: 'Ready to pack' },
    });
    expect((await putBack(tee.saleId, tee.itemId)).status).toBe(200);
  });

  it('lists what is pulled, the last pull first, and any of them can be put back', async () => {
    const b12 = await bin('B-12');
    const jeans = await item({ title: 'Wide jeans', code: 'JR031', binId: b12 });
    const tee = await item({ title: 'Band tee', code: 'JR004', binId: b12 });
    const mug = await item({ title: 'Enamel mug', code: 'JR050' });
    const bundle = await sale([jeans.itemId, tee.itemId], { marketplace: 'poshmark' });
    const single = await sale([mug.itemId], { tracking: DOUBLE_PRINT.trackingA });
    expect(await toPull()).toMatchObject({
      pulled: 0,
      pulledItems: [],
      pulledSummary: 'Nothing is pulled yet.',
    });

    expect((await pull('JR031')).body.verdict).toBe('pulled');
    expect(await toPull()).toMatchObject({
      pulled: 1,
      pulledSummary:
        '1 item is off the shelf for its order. Put it back if it should stay on the shelf.',
    });
    api.clock.now = NOW + 60_000;
    expect((await pull('JR050')).body.verdict).toBe('pulled');
    api.clock.now = NOW + 120_000;
    expect((await pull('JR004')).body.verdict).toBe('pulled');

    const list = await toPull();
    expect(list).toMatchObject({
      toPull: 0,
      pulled: 3,
      readyOrders: 2,
      bins: [],
      pulledSummary:
        '3 items are off the shelf for their orders. Put one back if it should stay on the shelf.',
    });
    expect(
      list.pulledItems.map((entry) => [
        entry.item.clientCode,
        entry.saleId,
        entry.sold,
        entry.orderPulled,
        entry.orderItems,
        entry.item.pulledAt,
      ]),
    ).toEqual([
      ['JR004', bundle, 'Sold on Poshmark on Dec 15', 2, 2, new Date(NOW + 120_000).toISOString()],
      ['JR050', single, 'Sold on Depop on Dec 15', 1, 1, new Date(NOW + 60_000).toISOString()],
      ['JR031', bundle, 'Sold on Poshmark on Dec 15', 2, 2, new Date(NOW).toISOString()],
    ]);
    expect(list.pulledItems[0]?.item.thumbnailUrl).toContain(
      `/public/photos/${tee.itemId}/thumbnail.jpg`,
    );

    // Any of them goes back, not only the last one pulled: it is to pull again, and the rest stay.
    expect((await putBack(bundle, jeans.itemId)).body.verdict).toBe('put_back');
    const after = await toPull();
    expect(after).toMatchObject({ toPull: 1, pulled: 2, readyOrders: 1 });
    expect(after.pulledItems.map((entry) => [entry.item.clientCode, entry.orderPulled])).toEqual([
      ['JR004', 1],
      ['JR050', 1],
    ]);
    expect(after.bins.flatMap((each) => each.items.map((entry) => entry.item.clientCode))).toEqual([
      'JR031',
    ]);

    // A packed order's items leave the list: what is in a package is not put back from here.
    const packed = await api.call('packOrder', {
      token,
      params: { saleId: single },
      body: { label: DOUBLE_PRINT.labelA, usePulls: true },
    });
    expect(packed.status).toBe(200);
    expect((await toPull()).pulledItems.map((entry) => entry.item.clientCode)).toEqual(['JR004']);

    // While Pack check is off the list is empty.
    await packCheck(false);
    expect(await toPull()).toMatchObject({
      enabled: false,
      pulled: 0,
      pulledItems: [],
      pulledSummary: 'Nothing is pulled yet.',
    });
  });

  it('packs a ready order with its label alone for a client that says so, the label checked as ever', async () => {
    const tee = await soldTee(DOUBLE_PRINT.trackingA);
    const dress = await item({ title: 'Free People dress', code: 'JR021' });
    const other = await sale([dress.itemId], { tracking: DOUBLE_PRINT.trackingB });
    expect((await pull('JR014')).body.verdict).toBe('pulled');
    const scan = (label: string, saleId: string) =>
      api.call('checkPackScan', { token, query: { label, saleId, usePulls: 'true' } });

    // Another order's label is still a red stop, and packing with it is still refused.
    expect((await scan(DOUBLE_PRINT.labelB, tee.saleId)).body).toMatchObject({
      verdict: 'wrong_order',
      tone: 'failed',
      canPack: false,
    });
    const wrong = await api.call('packOrder', {
      token,
      params: { saleId: tee.saleId },
      body: { label: DOUBLE_PRINT.labelB, usePulls: true },
    });
    expect(wrong.status).toBe(409);
    expect(wrong.body).toMatchObject({ error: { code: 'pack_refused' } });

    // Its own label is green, by the pull, with no sticker scanned.
    expect((await scan(DOUBLE_PRINT.labelA, tee.saleId)).body).toMatchObject({
      verdict: 'match',
      tone: 'success',
      headline: 'This label is for the black Shaka Wear tee, 2XL.',
      detail:
        'The label matches this order, and you pulled its item from the shelf for it. Tap Packed.',
      canPack: true,
    });
    const packed = await api.call('packOrder', {
      token,
      params: { saleId: tee.saleId },
      body: { label: DOUBLE_PRINT.labelA, usePulls: true },
    });
    expect(packed.status).toBe(200);
    expect(packed.body.pack).toMatchObject({
      matchedBy: 'pull',
      trackingNumber: DOUBLE_PRINT.trackingA,
    });
    expect(packed.body.pack).not.toHaveProperty('stickerSku');
    expect(packed.body.packStatus).toEqual({
      tone: 'success',
      label: 'Packed just now (label matched, and you pulled what is in it)',
    });
    // A second copy of that label on the other order is still stopped.
    expect((await scan(DOUBLE_PRINT.labelACopy, other)).body).toMatchObject({
      verdict: 'already_packed',
      tone: 'failed',
    });
    const copy = await api.call('packOrder', {
      token,
      params: { saleId: other },
      body: { label: DOUBLE_PRINT.labelACopy, usePulls: true },
    });
    expect(copy.status).toBe(409);
    // The sale's activity says how the package matched.
    const why = await api.call('getSaleExplanation', { token, params: { saleId: tee.saleId } });
    expect(why.body.entries.find((entry) => entry.id === `package:${tee.saleId}`)).toMatchObject({
      title: 'Packed with the label ending 8490',
      detail:
        "The label's tracking number matched this order, and its items had been pulled from the shelf for it.",
    });
  });

  it('packs a ready order as before for a client that does not say so (the installed app)', async () => {
    const tee = await soldTee(DOUBLE_PRINT.trackingA);
    expect((await pull('JR014')).body.verdict).toBe('pulled');
    const scan = await api.call('checkPackScan', {
      token,
      query: { label: DOUBLE_PRINT.labelA, saleId: tee.saleId },
    });
    expect(scan.body).toMatchObject({
      verdict: 'match',
      detail: 'The label matches this order. Check the item against the photo, then tap Packed.',
      canPack: true,
    });
    const packed = await api.call('packOrder', {
      token,
      params: { saleId: tee.saleId },
      body: { label: DOUBLE_PRINT.labelA },
    });
    expect(packed.body.pack).toMatchObject({ matchedBy: 'label' });
    expect(packed.body.packStatus.label).toBe('Packed just now (label matched)');
  });

  it('answers a repeated scan with the same answer, pulled once', async () => {
    const tee = await soldTee();
    const key = crypto.randomUUID();
    const scan = () =>
      api.call('pullItem', {
        token,
        query: { timeZone: ZONE },
        body: { code: 'JR014' },
        idempotencyKey: key,
      });
    const first = await scan();
    const second = await scan();
    expect(first.body.verdict).toBe('pulled');
    expect(second.body).toEqual(first.body);
    expect(await pulls(tee.saleId)).toHaveLength(1);
  });

  it('pulls an item once when two devices scan its sticker at the same moment', async () => {
    const tee = await soldTee();
    const scans = await Promise.all([pull('JR014'), pull(`LISTORA:${tee.sku}`), pull('jr 14')]);
    expect(scans.map((scan) => scan.body.verdict).sort()).toEqual([
      'already_pulled',
      'already_pulled',
      'pulled',
    ]);
    expect(await pulls(tee.saleId)).toHaveLength(1);
  });

  it('checks an item without pulling it, for the screen that shows one item', async () => {
    const tee = await soldTee();
    const asked = await check(`LISTORA:${tee.sku}`);
    expect(asked.body).toMatchObject({
      verdict: 'to_pull',
      tone: 'action_needed',
      headline: 'Sold on Depop on Dec 15. It needs to ship.',
      detail: 'Pull it from bin B-12 to get its order ready to pack.',
      item: { itemId: tee.itemId },
      order: { saleId: tee.saleId },
      canPull: true,
      canPutBack: false,
    });
    expect(await pulls(tee.saleId)).toEqual([]);
    expect((await pull(`LISTORA:${tee.sku}`)).body.verdict).toBe('pulled');
    expect((await check(`LISTORA:${tee.sku}`)).body).toMatchObject({
      verdict: 'already_pulled',
      canPull: false,
      canPutBack: true,
    });
    const scarf = await item({ title: 'Wool scarf', status: 'listed' });
    expect((await check(`LISTORA:${scarf.sku}`)).body.verdict).toBe('not_sold');
  });

  it('names the day on the calendar the app sends, the saved one without it, and refuses a zone that is none', async () => {
    const tee = await soldTee();
    const inUtc = await api.call('checkPull', { token, query: { code: 'JR014', timeZone: 'UTC' } });
    expect(inUtc.body.headline).toBe('Sold on Depop on Dec 16. It needs to ship.');
    const unset = await api.call('checkPull', { token, query: { code: 'JR014' } });
    expect(unset.body.headline).toBe('Sold on Depop on Dec 16. It needs to ship.');
    const saved = await api.call('replaceTodaySettings', {
      token,
      body: { enabled: false, time: '08:00', timeZone: ZONE },
    });
    expect(saved.status).toBe(200);
    const fromSetting = await api.call('checkPull', { token, query: { code: 'JR014' } });
    expect(fromSetting.body.headline).toBe('Sold on Depop on Dec 15. It needs to ship.');
    for (const call of [
      api.call('checkPull', { token, query: { code: 'JR014', timeZone: 'Mars/Olympus' } }),
      api.call('listPullItems', { token, query: { timeZone: 'Mars/Olympus' } }),
      api.call('pullItem', { token, query: { timeZone: 'Mars/Olympus' }, body: { code: 'JR014' } }),
    ]) {
      const refused = await call;
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ error: { fieldErrors: [{ field: 'timeZone' }] } });
    }
    expect(await pulls(tee.saleId)).toEqual([]);
  });

  it('says so while Pack check is off, and how to turn it on, and pulls nothing', async () => {
    const tee = await soldTee();
    await packCheck(false);
    expect(await toPull()).toEqual({
      enabled: false,
      bins: [],
      toPull: 0,
      pulled: 0,
      readyOrders: 0,
      summary:
        'Pack check is off. Turn it on in Settings, under Pack check, to pull your sold items.',
      pulledItems: [],
      pulledSummary: 'Nothing is pulled yet.',
      generatedAt: new Date(NOW).toISOString(),
    });
    for (const scan of [await pull('JR014'), await check('JR014')]) {
      expect(scan.body).toEqual({
        verdict: 'off',
        tone: 'action_needed',
        headline: 'Pack check is off.',
        detail: 'Turn it on in Settings, under Pack check, to pull your sold items.',
        canPull: false,
        canPutBack: false,
      });
    }
    expect(await pulls(tee.saleId)).toEqual([]);
    await packCheck(true);
    expect((await pull('JR014')).body.verdict).toBe('pulled');
  });

  it("writes who pulled what, and when, in the item's and the sale's activity", async () => {
    const tee = await soldTee();
    expect((await pull('JR014')).body.verdict).toBe('pulled');
    api.clock.now = NOW + 60_000;
    expect((await putBack(tee.saleId, tee.itemId)).status).toBe(200);
    api.clock.now = NOW + 120_000;
    expect((await pull('JR014')).body.verdict).toBe('pulled');

    const expected = [
      {
        at: new Date(NOW + 120_000).toISOString(),
        title: 'Pulled for its Depop order',
        detail: 'Robin took JR014 (Shaka Wear tee) from bin B-12.',
      },
      {
        at: new Date(NOW + 60_000).toISOString(),
        title: 'Put back',
        detail: 'Robin put JR014 (Shaka Wear tee) back in bin B-12. It is to pull again.',
      },
      {
        at: new Date(NOW).toISOString(),
        title: 'Pulled for its Depop order',
        detail: 'Robin took JR014 (Shaka Wear tee) from bin B-12.',
      },
    ];
    const ofItem = await api.call('listItemActivity', { token, params: { itemId: tee.itemId } });
    expect(ofItem.status).toBe(200);
    const pullsOf = (entries: readonly { id: string }[]) =>
      entries.filter((entry) => entry.id.startsWith('pull'));
    expect(pullsOf(ofItem.body.data)).toMatchObject(
      expected.map((entry) => ({
        ...entry,
        kind: 'package',
        source: 'you',
        marketplace: 'depop',
        itemId: tee.itemId,
        saleId: tee.saleId,
      })),
    );
    const ofSale = await api.call('getSaleExplanation', { token, params: { saleId: tee.saleId } });
    expect(ofSale.status).toBe(200);
    expect(pullsOf(ofSale.body.entries)).toMatchObject(expected);
    // Someone without a name in Listora, and an item with no code in no bin.
    await api.db
      .updateTable('app_user')
      .set({ display_name: null })
      .where('id', '=', tenant.userId)
      .execute();
    const mug = await item({ title: 'Enamel mug' });
    const mugSale = await sale([mug.itemId], { marketplace: 'poshmark' });
    expect((await pull(`LISTORA:${mug.sku}`)).body.verdict).toBe('pulled');
    const ofMug = await api.call('getSaleExplanation', { token, params: { saleId: mugSale } });
    expect(pullsOf(ofMug.body.entries)).toMatchObject([
      {
        title: 'Pulled for its Poshmark order',
        detail: 'You took Enamel mug off the shelf.',
      },
    ]);
  });

  it('changes nothing she set up: her items, codes, bins, clients, prices, texts, listings, and sales stay as they were', async () => {
    const b12 = await bin('B-12', 'Garage shelf 3');
    const tee = await item({ title: 'Shaka Wear tee', code: 'JR014', binId: b12 });
    const scarf = await item({ title: 'Wool scarf', code: 'JR020', binId: b12, status: 'listed' });
    await api.db
      .updateTable('inventory_item')
      .set({ description: 'Her own words.', list_price_cents: 2500, condition_notes: 'Worn once' })
      .where('id', 'in', [tee.itemId, scarf.itemId])
      .execute();
    for (const each of [tee, scarf]) {
      await api.db
        .insertInto('marketplace_listing')
        .values({
          account_id: tenant.accountId,
          item_id: each.itemId,
          marketplace: 'depop',
          external_listing_id: `listing-${each.itemId}`,
          status: each === tee ? 'sold' : 'active',
          price_cents: 2500,
          title: 'As she wrote it on Depop',
        })
        .execute();
    }
    const saleId = await sale([tee.itemId], { tracking: DOUBLE_PRINT.trackingA });
    const hers = async () => {
      const rows = async (table: Parameters<typeof api.db.selectFrom>[0]) =>
        api.db
          .selectFrom(table)
          .selectAll()
          .where('account_id' as never, '=', tenant.accountId as never)
          .orderBy('id' as never)
          .execute();
      return {
        items: await rows('inventory_item'),
        listings: await rows('marketplace_listing'),
        clients: await rows('client'),
        bins: await rows('storage_location'),
        sales: await rows('sale'),
        saleItems: await rows('sale_item'),
        labels: await api.db
          .selectFrom('sale_label')
          .selectAll()
          .where('account_id', '=', tenant.accountId)
          .execute(),
        history: await rows('audit_log'),
        tasks: await rows('user_task'),
        changes: await rows('marketplace_operation'),
        phoneWork: await rows('phone_work'),
      };
    };
    const before = await hers();
    expect(before.items).toHaveLength(2);
    expect(before.listings).toHaveLength(2);

    // Everything the pulling stage does: a list, a check, a pull, a second scan, a scan of an
    // item not sold, put back, pulled again, packed by the pull, and unpacked.
    await toPull();
    expect((await check('JR014')).body.verdict).toBe('to_pull');
    expect((await pull('JR014')).body.verdict).toBe('pulled');
    expect((await pull('JR014')).body.verdict).toBe('already_pulled');
    expect((await pull('jr 20')).body.verdict).toBe('not_sold');
    expect((await putBack(saleId, tee.itemId)).status).toBe(200);
    expect((await pull(`LISTORA:${tee.sku}`)).body.verdict).toBe('pulled');
    await toPull();
    const packed = await api.call('packOrder', {
      token,
      params: { saleId },
      body: { label: DOUBLE_PRINT.labelA, usePulls: true },
    });
    expect(packed.body.pack?.matchedBy).toBe('pull');
    expect((await pull('JR014')).body.verdict).toBe('packed');
    expect((await api.call('unpackOrder', { token, params: { saleId } })).status).toBe(200);

    expect(await hers()).toEqual(before);
  });
});
