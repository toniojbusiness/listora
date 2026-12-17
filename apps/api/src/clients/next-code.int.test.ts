/**
 * A client's next code against a real Postgres (docs/features/clients.md, "The next code"):
 * the code Edit Client shows, and the one the client's next item takes, follows the highest
 * code on the client's items. Every call is one the installed iPad app makes (To sort's Move
 * with "Next codes" or with the codes written down, the item sheet's code field and its move,
 * deleting an item), so the road here is a seller's own.
 */
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'next-code.owner@example.com';

const VARIANT = {
  title: 'Everlane Linen Button-Up Shirt',
  description: 'Relaxed linen shirt in white, worn twice.',
  price: { amountCents: 2800, currency: 'USD' },
} as const;

type Owner = { ownership: 'own' } | { ownership: 'client'; clientId: string };

describe("a client's next code (real Postgres)", () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;
  let letters = 0;

  beforeAll(async () => {
    api = await createTestApi('next_code');
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  /** A client added by hand, with letters no other test's client has: `QA`, `QB`, ... */
  async function newClient(codeLetters?: string) {
    const taken = codeLetters ?? `Q${String.fromCharCode(65 + letters)}`;
    if (codeLetters === undefined) letters += 1;
    const created = await api.call('createClient', {
      token,
      body: { name: `Client ${taken}`, codeLetters: taken },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  /** Items nobody has sorted yet, as they wait under "To sort". */
  async function unsorted(count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const created = await api.call('createItem', {
        token,
        body: { details: { title: `Garment ${String(index + 1)}` } },
      });
      expect(created.status).toBe(201);
      ids.push(created.body.id);
    }
    return ids;
  }

  /** To sort's Move: with `assignCodes` the items take the client's next codes, in order. */
  async function move(itemIds: string[], owner: Owner, assignCodes = false) {
    const moved = await api.call('setItemsOwner', {
      token,
      body: { itemIds, owner, ...(assignCodes ? { assignCodes: true } : {}) },
    });
    expect(moved.status).toBe(200);
    return moved.body.data.map((row) => row.clientCode);
  }

  /** The item sheet's code field: a code typed by hand, or the client's next one. */
  async function setCode(itemId: string, code?: string) {
    const set = await api.call('setItemClientCode', {
      token,
      params: { itemId },
      body: code === undefined ? {} : { code },
    });
    expect(set.status).toBe(200);
    return set.body.clientCode;
  }

  /** What Edit Client and the client's page show as the next code. */
  async function nextCode(clientId: string): Promise<string> {
    const [one, all] = await Promise.all([
      api.call('getClient', { token, params: { clientId } }),
      api.call('listClients', { token }),
    ]);
    expect(one.status).toBe(200);
    // The list and the client's own read never disagree.
    expect(all.body.data.find((client) => client.id === clientId)?.nextCode).toBe(
      one.body.nextCode,
    );
    return one.body.nextCode;
  }

  /** One item of the client with its next code, as a new item of a bag takes it. */
  async function newClientItem(clientId: string) {
    const created = await api.call('createItem', {
      token,
      body: { details: { title: 'New garment' }, owner: { ownership: 'client', clientId } },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  /** Every client and item of the account, whole, for a before and after. */
  async function everything() {
    const [clients, items] = await Promise.all([
      api.db
        .selectFrom('client')
        .selectAll()
        .where('account_id', '=', tenant.accountId)
        .orderBy('id')
        .execute(),
      api.db
        .selectFrom('inventory_item')
        .selectAll()
        .where('account_id', '=', tenant.accountId)
        .orderBy('id')
        .execute(),
    ]);
    return { clients, items };
  }

  it('is the code after the highest one her items have, once codes she gave were taken back: 67 coded items, 38 more coded and then moved to another client', async () => {
    const one = await newClient('JR');
    const two = await newClient('SP');

    // 67 items sorted to client 1 with the codes she had written down, typed one after another.
    const first = await unsorted(67);
    expect(await move(first, { ownership: 'client', clientId: one.id })).toEqual(
      first.map(() => undefined),
    );
    for (const [index, itemId] of first.entries()) {
      expect(await setCode(itemId, `jr ${String(index + 1)}`)).toBe(
        `JR${String(index + 1).padStart(3, '0')}`,
      );
    }
    expect(await nextCode(one.id)).toBe('JR068');

    // 38 more go to client 1 with "Next codes: JR068 to JR105".
    const more = await unsorted(38);
    const given = await move(more, { ownership: 'client', clientId: one.id }, true);
    expect(given[0]).toBe('JR068');
    expect(given.at(-1)).toBe('JR105');
    // The codes are on her items, so the next one is after them.
    expect(await nextCode(one.id)).toBe('JR106');

    // They were client 2's: moved there, they take client 2's codes and give client 1's back.
    const theirs = await move(more, { ownership: 'client', clientId: two.id }, true);
    expect(theirs[0]).toBe('SP001');
    expect(theirs.at(-1)).toBe('SP038');

    // Client 1's highest code is JR067 again.
    expect(await nextCode(one.id)).toBe('JR068');
    // Client 2 never had a code taken back.
    expect(await nextCode(two.id)).toBe('SP039');
    // And the next item is given the code the page showed.
    expect((await newClientItem(one.id)).clientCode).toBe('JR068');
    expect(await nextCode(one.id)).toBe('JR069');
  });

  describe('one code taken back from one item', () => {
    /** A client with `001` on one item and `002` on another; answers the second item. */
    async function twoCoded() {
      const client = await newClient();
      const [kept, other] = await unsorted(2);
      if (kept === undefined || other === undefined) throw new Error('no items');
      const codes = await move([kept, other], { ownership: 'client', clientId: client.id }, true);
      expect(codes).toEqual([`${client.codeLetters}001`, `${client.codeLetters}002`]);
      return { client, kept, other };
    }

    it('is the code after the second item while that item keeps its code', async () => {
      const { client } = await twoCoded();
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}003`);
    });

    it('is that code again once the item is moved to My own', async () => {
      const { client, other } = await twoCoded();
      await move([other], { ownership: 'own' });
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}002`);
    });

    it('is that code again once the item is moved to another client', async () => {
      const { client, other } = await twoCoded();
      const elsewhere = await newClient();
      await move([other], { ownership: 'client', clientId: elsewhere.id });
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}002`);
      expect(await nextCode(elsewhere.id)).toBe(`${elsewhere.codeLetters}001`);
    });

    it('is that code again once the item is deleted', async () => {
      const { client, other } = await twoCoded();
      const deleted = await api.call('deleteItem', { token, params: { itemId: other } });
      expect(deleted.status).toBe(204);
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}002`);
    });

    it('follows a code typed ahead while an item has it, and comes back when the item is given a lower one', async () => {
      const { client, other } = await twoCoded();
      expect(await setCode(other, `${client.codeLetters}200`)).toBe(`${client.codeLetters}200`);
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}201`);
      expect(await setCode(other, `${client.codeLetters}002`)).toBe(`${client.codeLetters}002`);
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}003`);
    });
  });

  it('counts a code whatever became of its item: sold, shipped, archived, or given back', async () => {
    const client = await newClient();
    const items = await unsorted(5);
    await move(items, { ownership: 'client', clientId: client.id }, true);
    const [, sold, shipped, archived, returned] = items;
    if (!sold || !shipped || !archived || !returned) throw new Error('no items');
    for (const [itemId, status] of [
      [sold, 'sold'],
      [shipped, 'shipped'],
    ] as const) {
      await api.db.updateTable('inventory_item').set({ status }).where('id', '=', itemId).execute();
    }
    const current = await api.call('getItem', { token, params: { itemId: archived } });
    const put = await api.call('replaceItem', {
      token,
      params: { itemId: archived },
      body: { expectedVersion: current.body.version, status: 'archived', details: {} },
    });
    expect(put.status).toBe(200);
    await api.db
      .updateTable('inventory_item')
      .set({ returned_on: '2026-12-01' })
      .where('id', '=', returned)
      .execute();
    expect(await nextCode(client.id)).toBe(`${client.codeLetters}006`);
  });

  describe('a code already in use', () => {
    it('is never offered while an item of another client has it under letters from before', async () => {
      const former = await newClient('FM');
      const items = await unsorted(2);
      await move(items, { ownership: 'client', clientId: former.id }, true);
      // The first client takes other letters; FM001 and FM002 stay on its items.
      const renamed = await api.call('replaceClient', {
        token,
        params: { clientId: former.id },
        body: {
          name: former.name,
          codeLetters: 'FMO',
          color: former.color,
          updateCadence: former.updateCadence,
        },
      });
      expect(renamed.status).toBe(200);
      const next = await newClient('FM');
      expect(await nextCode(next.id)).toBe('FM003');
      expect((await newClientItem(next.id)).clientCode).toBe('FM003');
      // The first client's numbers go on from its own highest.
      expect(await nextCode(former.id)).toBe('FMO003');
    });

    it('is never offered while a listing that was posted still carries it', async () => {
      const client = await newClient('PL');
      const item = await api.call('createItem', {
        token,
        body: {
          details: {
            title: 'Linen Button-Up Shirt',
            description: 'Relaxed linen shirt, worn twice.',
            brand: 'Everlane',
            condition: 'pre_owned_excellent',
            listPrice: { amountCents: 2800, currency: 'USD' },
          },
          owner: { ownership: 'client', clientId: client.id },
        },
      });
      expect(item.status).toBe(201);
      expect(item.body.clientCode).toBe('PL001');
      const uploadFileId = await api.uploads.add(tenant, {
        bytes: new Uint8Array(
          await sharp({
            create: { width: 640, height: 480, channels: 3, background: { r: 9, g: 40, b: 90 } },
          })
            .jpeg({ quality: 80 })
            .toBuffer(),
        ),
      });
      const photo = await api.call('addItemPhoto', {
        token,
        params: { itemId: item.body.id },
        body: { uploadFileId, role: 'front', width: 640, height: 480 },
      });
      expect(photo.status).toBe(201);
      await api.photoJobs.runAll();
      const draft = await api.call('createListing', {
        token,
        params: { itemId: item.body.id },
        body: { marketplace: 'poshmark', variant: VARIANT },
      });
      expect(draft.status).toBe(201);
      const published = await api.call('publishListing', {
        token,
        params: { listingId: draft.body.id },
      });
      expect(published.status).toBe(202);

      // Posted as PL001, then moved to My own: the listing on the marketplace still reads PL001.
      await move([item.body.id], { ownership: 'own' });
      const listing = await api.call('getListing', { token, params: { listingId: draft.body.id } });
      expect(listing.body.externalSku).toBe('PL001');
      expect(await nextCode(client.id)).toBe('PL002');
      expect((await newClientItem(client.id)).clientCode).toBe('PL002');
    });
  });

  it('changes nothing she has: an account whose stored number ran ahead reads right, and no client or item is rewritten', async () => {
    const one = await newClient('KR');
    const two = await newClient('KS');
    const first = await unsorted(3);
    await move(first, { ownership: 'client', clientId: one.id }, true);
    const second = await unsorted(2);
    await move(second, { ownership: 'client', clientId: two.id });
    await setCode(second[0] ?? '', 'KS041');
    const own = await unsorted(1);
    await move(own, { ownership: 'own' });
    // As the server before this change left client 1: a stored number far past its highest code.
    await api.db
      .updateTable('client')
      .set({ next_code_number: 106 })
      .where('id', '=', one.id)
      .execute();
    const before = await everything();

    expect(await nextCode(one.id)).toBe('KR004');
    expect(await nextCode(two.id)).toBe('KS042');
    // Reading wrote nothing: every client and every item is the row it was.
    expect(await everything()).toEqual(before);

    // The next item takes the code shown, and no row from before is touched by it.
    const added = await newClientItem(one.id);
    expect(added.clientCode).toBe('KR004');
    const after = await everything();
    expect(after.clients).toEqual(before.clients);
    expect(after.items.filter((row) => row.id !== added.id)).toEqual(before.items);
  });
});
