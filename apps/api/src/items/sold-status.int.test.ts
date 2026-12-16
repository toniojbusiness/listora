/**
 * A sold item reads `sold` wherever the app lists or opens it, shipped or not
 * (docs/features/items.md, "Item status"): the installed app words the status it is sent, so a
 * shipped item read "Shipped" on every list and on its own screen. Whether it shipped is the
 * sale's fact, and the stored status still says it, so the filter by status is unchanged.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('a shipped item reads sold (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let shipped: { itemId: string; sku: string; saleId: string };
  let unshipped: { itemId: string; saleId: string };

  beforeAll(async () => {
    api = await createTestApi('items_sold_status');
    token = await api.signIn('sold.status@example.com');
    const first = await sold('Corduroy overshirt');
    const sent = await api.call('markSaleShipped', {
      token,
      params: { saleId: first.saleId },
      body: {},
    });
    expect(sent.status).toBe(200);
    shipped = first;
    unshipped = await sold('Ribbed beanie');
  });

  afterAll(async () => {
    await api.close();
  });

  /** An item of the seller's own, sold on Mercari with no other listing to take down. */
  async function sold(title: string) {
    const created = await api.call('createItem', {
      token,
      body: { details: { title, listPrice: usd(3000) } },
    });
    expect(created.status).toBe(201);
    const sale = await api.call('createSale', {
      token,
      body: { marketplace: 'mercari', items: [{ itemId: created.body.id, salePrice: usd(3000) }] },
    });
    expect(sale.status).toBe(201);
    return { itemId: created.body.id, sku: created.body.sku, saleId: sale.body.id };
  }

  const storedStatus = async (itemId: string) =>
    (
      await api.db
        .selectFrom('inventory_item')
        .select('status')
        .where('id', '=', itemId)
        .executeTakeFirstOrThrow()
    ).status;

  const listed = async (status?: readonly string[]) => {
    const response = await api.call('listItems', {
      token,
      query: status === undefined ? {} : { status },
    });
    expect(response.status).toBe(200);
    return new Map(response.body.data.map((item) => [item.id, item.status]));
  };

  it('opens as sold, by id and by code, while the sale says it shipped and when', async () => {
    expect(await storedStatus(shipped.itemId)).toBe('shipped');

    const opened = await api.call('getItem', { token, params: { itemId: shipped.itemId } });
    expect(opened.status).toBe(200);
    expect(opened.body.status).toBe('sold');
    expect(opened.body.saleSummary).toMatchObject({
      saleId: shipped.saleId,
      saleStatus: 'shipped',
    });

    const bySku = await api.call('getItemBySku', { token, params: { sku: shipped.sku } });
    expect(bySku.body.status).toBe('sold');

    const sale = await api.call('getSale', { token, params: { saleId: shipped.saleId } });
    expect(sale.body.status).toBe('shipped');
    expect(sale.body.shippedAt).toEqual(expect.any(String));
  });

  it('lists as sold, and the filter by status still goes by what is stored', async () => {
    const all = await listed();
    expect(all.get(shipped.itemId)).toBe('sold');
    expect(all.get(unshipped.itemId)).toBe('sold');

    // The app's Sold filter asks for all three; the shipped item is under it, reading sold.
    const underSold = await listed(['sold_pending_delist', 'sold', 'shipped']);
    expect(underSold.get(shipped.itemId)).toBe('sold');
    expect(underSold.get(unshipped.itemId)).toBe('sold');

    // Asked for alone, each stored status still picks its own items.
    expect([...(await listed(['shipped'])).keys()]).toEqual([shipped.itemId]);
    expect([...(await listed(['sold'])).keys()]).toEqual([unshipped.itemId]);
  });

  it('reads sold in the answer to a change the seller makes to it', async () => {
    // To sort: moving it to the seller's own answers with the item as the lists show it.
    const moved = await api.call('setItemsOwner', {
      token,
      body: { itemIds: [shipped.itemId], owner: { ownership: 'own' } },
    });
    expect(moved.status).toBe(200);
    expect(moved.body.data.map((item) => item.status)).toEqual(['sold']);

    // A client's item given its code answers with the whole item.
    const client = await api.call('createClient', {
      token,
      body: { name: 'Invented Client', codeLetters: 'IC' },
    });
    expect(client.status).toBe(201);
    const theirs = await api.call('setItemsOwner', {
      token,
      body: {
        itemIds: [shipped.itemId],
        owner: { ownership: 'client', clientId: client.body.id },
      },
    });
    expect(theirs.status).toBe(200);
    const coded = await api.call('setItemClientCode', {
      token,
      params: { itemId: shipped.itemId },
      body: { code: 'IC001' },
    });
    expect(coded.status).toBe(200);
    expect(coded.body).toMatchObject({ status: 'sold', clientCode: 'IC001' });

    expect(await storedStatus(shipped.itemId)).toBe('shipped');
  });

  it('leaves a sale that has not shipped, and the item of an undone one, as they were', async () => {
    const opened = await api.call('getItem', { token, params: { itemId: unshipped.itemId } });
    expect(opened.body.status).toBe('sold');
    expect(opened.body.saleSummary).toMatchObject({ saleStatus: 'detected' });

    // A return takes a shipped item out of sold, as before: it is the seller's to relist.
    const again = await sold('Canvas tote');
    await api.call('markSaleShipped', { token, params: { saleId: again.saleId }, body: {} });
    const returned = await api.call('recordSaleReturn', {
      token,
      params: { saleId: again.saleId },
    });
    expect(returned.status).toBe(200);
    const after = await api.call('getItem', { token, params: { itemId: again.itemId } });
    expect(after.body.status).toBe(await storedStatus(again.itemId));
    expect(after.body.status).not.toBe('sold');
  });
});
