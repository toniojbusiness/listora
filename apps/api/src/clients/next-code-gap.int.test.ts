/**
 * A next code that is higher than the seller expects, against a real Postgres
 * (docs/features/clients.md, "Where a next code comes from" and "A next code the seller set").
 * Reported on a live account: a client's Next code showed 21 while the highest code she saw on
 * the client's items for sale was 14.
 *
 * The first part recreates every way that comes about, each through calls the installed iPad
 * app or an import makes, and says for each where the code is held (`clientCodeHolders`, what
 * the operator's `client-codes` prints) and whether she can find it: Check codes on the
 * client's page reads the client's items with no filter (`listItems` with `clientId`), so an
 * item of the client is found there whatever its status. The second part is the seller setting
 * the next code herself. Every client, item, and listing is invented.
 */
import { clientCodeHolders, createInventoryItem, jsonb, type ClientCodeHolder } from '@listora/db';
import sharp from 'sharp';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'next-code-gap.owner@example.com';
const NEW_YORK = 'America/New_York';
const usd = (amountCents: number) => ({ amountCents, currency: 'USD' }) as const;

const VARIANT = {
  title: 'Invented linen shirt',
  description: 'An invented shirt, worn twice.',
  price: usd(2800),
} as const;

describe('a next code higher than she expects (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;
  let letters = 0;

  beforeAll(async () => {
    api = await createTestApi('next_code_gap');
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  /** A client added by hand, with letters no other test's client has: `GA`, `GB`, ... */
  async function newClient(codeLetters?: string) {
    const taken = codeLetters ?? `G${String.fromCharCode(65 + letters)}`;
    if (codeLetters === undefined) letters += 1;
    const created = await api.call('createClient', {
      token,
      body: { name: `Client ${taken}`, codeLetters: taken },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  /** `count` new items of the client, which take its next codes in order. */
  async function clientItems(clientId: string, count: number) {
    const items = [];
    for (let index = 0; index < count; index += 1) {
      const created = await api.call('createItem', {
        token,
        body: {
          details: {
            title: `Invented garment ${String(index + 1)}`,
            description: 'An invented garment.',
            brand: 'Invented',
            condition: 'pre_owned_excellent',
            listPrice: usd(2800),
          },
          owner: { ownership: 'client', clientId },
        },
      });
      expect(created.status).toBe(201);
      items.push(created.body);
    }
    return items;
  }

  /** An item nobody has sorted yet, as it waits under "To sort". */
  async function unsortedItem(): Promise<string> {
    const created = await api.call('createItem', {
      token,
      body: { details: { title: 'Invented unsorted garment' } },
    });
    expect(created.status).toBe(201);
    return created.body.id;
  }

  async function getClient(clientId: string) {
    const [one, all] = await Promise.all([
      api.call('getClient', { token, params: { clientId } }),
      api.call('listClients', { token }),
    ]);
    expect(one.status).toBe(200);
    // The list and the client's own read never disagree.
    expect(all.body.data.find((client) => client.id === clientId)).toEqual(one.body);
    return one.body;
  }

  const nextCode = async (clientId: string) => (await getClient(clientId)).nextCode;

  /** The codes Check codes shows on the client's page: every item of the client, by code. */
  async function checkCodes(clientId: string): Promise<string[]> {
    const listed = await api.call('listItems', {
      token,
      query: { ownership: 'client', clientId, sort: 'client_code', limit: 100 },
    });
    expect(listed.status).toBe(200);
    return listed.body.data.flatMap((item) => item.clientCode ?? []);
  }

  /** Where the client's code numbers above `above` are held, as the operator's read says. */
  async function heldAbove(client: { id: string; codeLetters: string }, above: number) {
    const holders = await clientCodeHolders(api.db, tenant.accountId, {
      id: client.id,
      code_letters: client.codeLetters,
    });
    return holders.filter((holder) => holder.number > above);
  }

  const kinds = (holders: readonly ClientCodeHolder[]) =>
    holders.map((holder) => `${String(holder.number)} ${holder.held}`);

  /** The item's listing, posted under the item's code: a draft, then Publish. */
  async function posted(itemId: string): Promise<string> {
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
      params: { itemId },
      body: { uploadFileId, role: 'front', width: 640, height: 480 },
    });
    expect(photo.status).toBe(201);
    await api.photoJobs.runAll();
    const draft = await api.call('createListing', {
      token,
      params: { itemId },
      body: { marketplace: 'poshmark', variant: VARIANT },
    });
    expect(draft.status).toBe(201);
    const published = await api.call('publishListing', {
      token,
      params: { listingId: draft.body.id },
    });
    expect(published.status).toBe(202);
    return draft.body.id;
  }

  /** Every client, item, and listing of the account, whole, for a before and after. */
  async function everything() {
    const rows = (table: 'client' | 'inventory_item' | 'marketplace_listing') =>
      api.db
        .selectFrom(table)
        .selectAll()
        .where('account_id', '=', tenant.accountId)
        .orderBy('id')
        .execute();
    return {
      clients: await rows('client'),
      items: await rows('inventory_item'),
      listings: await rows('marketplace_listing'),
    };
  }

  describe('every way it comes about, and where the code is held', () => {
    it('an item of the client that sold holds the code: the number is right, and Check codes shows it', async () => {
      const client = await newClient();
      const items = await clientItems(client.id, 3);
      const sale = await api.call('createSale', {
        token,
        body: {
          marketplace: 'mercari',
          items: [{ itemId: items[2]?.id ?? '', salePrice: usd(3000) }],
        },
      });
      expect(sale.status).toBe(201);
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}004`);
      const held = await heldAbove(client, 2);
      expect(kinds(held)).toEqual(['3 item']);
      expect(held[0]).toMatchObject({ status: expect.stringMatching(/^sold/) as string });
      expect(await checkCodes(client.id)).toContain(`${client.codeLetters}003`);
    });

    it('an item of the client she archived holds the code: the number is right, and Check codes shows it', async () => {
      const client = await newClient();
      const items = await clientItems(client.id, 3);
      const last = items[2];
      if (!last) throw new Error('no item');
      const archived = await api.call('replaceItem', {
        token,
        params: { itemId: last.id },
        body: { expectedVersion: last.version, status: 'archived', details: {} },
      });
      expect(archived.status).toBe(200);
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}004`);
      expect(await heldAbove(client, 2)).toMatchObject([
        { held: 'item', number: 3, status: 'archived' },
      ]);
      expect(await checkCodes(client.id)).toContain(`${client.codeLetters}003`);
    });

    it('an item given back to the client holds the code: the number is right, and Check codes shows it', async () => {
      const client = await newClient();
      const items = await clientItems(client.id, 3);
      const back = await api.call('returnItem', {
        token,
        params: { itemId: items[2]?.id ?? '' },
        query: { timeZone: NEW_YORK },
        body: {},
      });
      expect(back.status).toBe(200);
      expect(await nextCode(client.id)).toBe(`${client.codeLetters}004`);
      expect(await heldAbove(client, 2)).toMatchObject([
        { held: 'item', number: 3, returned: true },
      ]);
      expect(await checkCodes(client.id)).toContain(`${client.codeLetters}003`);
    });

    it('a code under letters the client had before counts: the number is right, and Check codes shows it', async () => {
      const client = await newClient('GYA');
      await clientItems(client.id, 3);
      const renamed = await api.call('replaceClient', {
        token,
        params: { clientId: client.id },
        body: {
          name: client.name,
          codeLetters: 'GYB',
          color: client.color,
          updateCadence: client.updateCadence,
        },
      });
      expect(renamed.status).toBe(200);
      expect(await nextCode(client.id)).toBe('GYB004');
      expect(await heldAbove({ id: client.id, codeLetters: 'GYB' }, 0)).toMatchObject([
        { held: 'item', number: 1, formerLetters: true },
        { held: 'item', number: 2, formerLetters: true },
        { held: 'item', number: 3, formerLetters: true },
      ]);
      expect(await checkCodes(client.id)).toEqual(['GYA001', 'GYA002', 'GYA003']);
    });

    it("another client's item holds a code in these letters: passed over, a real item, on that client's page", async () => {
      const former = await newClient('GZA');
      await clientItems(former.id, 2);
      await api.call('replaceClient', {
        token,
        params: { clientId: former.id },
        body: {
          name: former.name,
          codeLetters: 'GZB',
          color: former.color,
          updateCadence: former.updateCadence,
        },
      });
      const next = await newClient('GZA');
      expect(await getClient(next.id)).toMatchObject({
        nextCode: 'GZA003',
        nextCodeNote: 'GZA001 to GZA002 are already in use, so the next code is GZA003.',
      });
      expect(kinds(await heldAbove(next, 0))).toEqual(['1 other_item', '2 other_item']);
      expect(await checkCodes(next.id)).toEqual([]);
      expect(await checkCodes(former.id)).toEqual(['GZA001', 'GZA002']);
    });

    it('a listing posted under the code still carries it after its item was moved away: passed over, and no item she can find has it', async () => {
      const client = await newClient();
      const [first, second] = await clientItems(client.id, 2);
      if (!first || !second) throw new Error('no items');
      const listingId = await posted(second.id);
      const moved = await api.call('setItemsOwner', {
        token,
        body: { itemIds: [second.id], owner: { ownership: 'own' } },
      });
      expect(moved.status).toBe(200);
      const listing = await api.call('getListing', { token, params: { listingId } });
      expect(listing.body.externalSku).toBe(`${client.codeLetters}002`);
      // The highest code on her items is 001, and the next code is 003: 002 is passed over.
      expect(await getClient(client.id)).toMatchObject({
        nextCode: `${client.codeLetters}003`,
        nextCodeNote:
          `${client.codeLetters}002 is not on any item, but a listing in your shops still shows it, ` +
          `so the next code is ${client.codeLetters}003. Change the code on that listing in the ` +
          "shop's app and it is free again.",
      });
      expect(await heldAbove(client, 1)).toMatchObject([
        {
          held: 'listing',
          number: 2,
          marketplace: 'poshmark',
          item: { ownership: 'own', sameClient: false, codeNumber: null },
        },
      ]);
      expect(await checkCodes(client.id)).toEqual([`${client.codeLetters}001`]);
      // Moved back with "Next codes", the item takes the code its own listing carries, not a
      // new one: the garment is one code in Listora and on the marketplace again.
      const back = await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: [second.id],
          owner: { ownership: 'client', clientId: client.id },
          assignCodes: true,
        },
      });
      expect(back.body.data.map((item) => item.clientCode)).toEqual([`${client.codeLetters}002`]);
      expect(await heldAbove(client, 1)).toMatchObject([{ held: 'item', number: 2 }]);
      const after = await getClient(client.id);
      expect(after.nextCode).toBe(`${client.codeLetters}003`);
      expect(after.nextCodeNote).toBeUndefined();
    });

    it('a second copy she answered "same item" about: its code is in the listing only, and the item she kept takes that code, not a new one', async () => {
      const client = await newClient('GS');
      const [one] = await clientItems(client.id, 1);
      expect(one?.clientCode).toBe('GS001');
      const cookie = {
        name: '_web_session',
        value: 'signed-in',
        domain: '.poshmark.com',
        path: '/',
        expires: Math.floor(Date.now() / 1000) + 86_400,
        httpOnly: false,
        secure: true,
        sameSite: 'lax' as const,
      };
      const linked = await api.call('linkMarketplaceSession', {
        token,
        params: { marketplace: 'poshmark' },
        body: { cookies: [cookie] },
      });
      expect(linked.status).toBeLessThan(300);
      await sql`
        update listing_import set status = 'finished', read_at = now(), finished_at = now()
        where account_id = ${tenant.accountId} and status <> 'finished'
      `.execute(api.db);
      await sql`delete from graphile_worker._private_jobs`.execute(api.db);
      await sql`delete from phone_work where account_id = ${tenant.accountId}`.execute(api.db);
      const connection = await api.db
        .selectFrom('marketplace_connection')
        .select('id')
        .where('account_id', '=', tenant.accountId)
        .where('marketplace', '=', 'poshmark')
        .executeTakeFirstOrThrow();
      // The garment she had first, which she sorted to the client by hand and typed no code on.
      const first = await unsortedItem();
      const sorted = await api.call('setItemsOwner', {
        token,
        body: { itemIds: [first], owner: { ownership: 'client', clientId: client.id } },
      });
      expect(sorted.body.data.map((item) => item.clientCode)).toEqual([undefined]);
      // The item an import made of the same garment's Poshmark listing, whose SKU reads GS005.
      const copy = await createInventoryItem(api.db, tenant.accountId, {
        title: 'Invented plaid skirt',
        status: 'listed',
        ownership: 'client',
        client_id: client.id,
        client_code: 'GS005',
      });
      await api.db
        .insertInto('marketplace_listing')
        .values({
          account_id: tenant.accountId,
          item_id: copy.id,
          marketplace: 'poshmark',
          connection_id: connection.id,
          status: 'active',
          external_listing_id: 'p-invented-skirt',
          external_sku: 'GS005',
          title: 'Invented plaid skirt',
          description: 'An invented skirt.',
          price_cents: 3000,
        })
        .execute();
      await api.db
        .insertInto('import_double')
        .values({
          account_id: tenant.accountId,
          item_id: copy.id,
          candidate_item_id: first,
          reason: 'near',
          position: 0,
        })
        .execute();
      const closet = await api.db
        .insertInto('listing_import')
        .values({
          account_id: tenant.accountId,
          connection_id: connection.id,
          marketplace: 'poshmark',
          host: 'phone',
          status: 'finished',
          read_at: new Date(),
          finished_at: new Date(),
          pages_read: 1,
          listings_read: 1,
          needs_you: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const question = await api.db
        .insertInto('listing_import_entry')
        .values({
          account_id: tenant.accountId,
          import_id: closet.id,
          marketplace: 'poshmark',
          external_listing_id: 'p-invented-skirt',
          outcome: 'needs_you',
          settled_at: new Date(),
          item_id: copy.id,
          candidates: jsonb([{ itemId: first, reason: 'near' }]),
          listing: jsonb({
            found: true,
            externalListingId: 'p-invented-skirt',
            externalUrl: 'https://poshmark.com/listing/p-invented-skirt',
            status: 'active',
            title: 'Invented plaid skirt',
            description: 'An invented skirt.',
            priceCents: 3000,
            currency: 'USD',
            revision: 1_761_000_000_000,
            details: {
              photoUrls: [],
              brand: null,
              size: 'M',
              condition: 'pre_owned_good',
              categoryRef: null,
              categoryPath: [],
              colors: [],
              originalPriceCents: null,
              sku: 'GS005',
            },
          }),
          double_item_id: copy.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      expect(await nextCode(client.id)).toBe('GS006');

      // "It is that item": the copy is archived without its code, and its listing is the
      // first item's.
      const joined = await api.call('answerListingImportQuestion', {
        token,
        params: { importId: closet.id, questionId: question.id },
        body: { answer: 'same_item', itemId: first },
      });
      expect(joined.status).toBe(200);
      // The highest code on her items is GS001 again, and GS005 is in the listing's text only.
      expect(await checkCodes(client.id)).toEqual(['GS001']);
      expect(await heldAbove(client, 1)).toMatchObject([
        {
          held: 'listing',
          number: 5,
          posted: true,
          item: { sameClient: true, codeNumber: null },
        },
      ]);
      expect(await nextCode(client.id)).toBe('GS002');

      // The item she kept has no code yet. Taking "the next code" for it in the item sheet
      // gives it the code its listing shows, GS005, not GS002.
      const coded = await api.call('setItemClientCode', {
        token,
        params: { itemId: first },
        body: {},
      });
      expect(coded.body.clientCode).toBe('GS005');
      expect(await checkCodes(client.id)).toEqual(['GS001', 'GS005']);
      expect(await nextCode(client.id)).toBe('GS006');
    });
  });

  describe('the next code she set', () => {
    /** A client with codes 1 to 14 on items for sale and 20 on an item that sold. */
    async function fourteenAndTwenty(codeLetters: string) {
      const client = await newClient(codeLetters);
      const items = await clientItems(client.id, 15);
      const last = items[14];
      if (!last) throw new Error('no item');
      const typed = await api.call('setItemClientCode', {
        token,
        params: { itemId: last.id },
        body: { code: `${codeLetters}020` },
      });
      expect(typed.body.clientCode).toBe(`${codeLetters}020`);
      const sale = await api.call('createSale', {
        token,
        body: { marketplace: 'mercari', items: [{ itemId: last.id, salePrice: usd(3000) }] },
      });
      expect(sale.status).toBe(201);
      return client;
    }

    const setNext = (clientId: string, code?: string) =>
      api.call('setClientNextCode', {
        token,
        params: { clientId },
        body: code === undefined ? {} : { code },
      });

    it('goes on from the code she set: the first unused code at or after it, never one in use, and back to the highest code when she takes it away', async () => {
      const client = await fourteenAndTwenty('NS');
      // Nothing set: the code after the highest one, which the sold item has.
      const before = await getClient(client.id);
      expect(before.nextCode).toBe('NS021');
      expect(before.nextCodeSet).toBeUndefined();

      const set = await setNext(client.id, 'ns 15');
      expect(set.status).toBe(200);
      expect(set.body).toMatchObject({ nextCode: 'NS015', nextCodeSet: 'NS015' });
      expect(set.body.nextCodeNote).toBeUndefined();
      expect(await getClient(client.id)).toEqual(set.body);

      // The next items take 15 to 19, the code in use (20) is passed over, and it goes on at 21.
      const given = (await clientItems(client.id, 7)).map((item) => item.clientCode);
      expect(given).toEqual(['NS015', 'NS016', 'NS017', 'NS018', 'NS019', 'NS021', 'NS022']);
      expect(await getClient(client.id)).toMatchObject({ nextCode: 'NS023', nextCodeSet: 'NS015' });

      // Set to a code in use: the first unused one after it, and the page says why.
      const taken = await setNext(client.id, '20');
      expect(taken.body).toMatchObject({
        nextCode: 'NS023',
        nextCodeSet: 'NS020',
        nextCodeNote: 'NS020 to NS022 are already in use, so the next code is NS023.',
      });

      // Set ahead: the codes go on from there.
      expect((await setNext(client.id, 'NS100')).body).toMatchObject({
        nextCode: 'NS100',
        nextCodeSet: 'NS100',
      });
      expect((await clientItems(client.id, 1))[0]?.clientCode).toBe('NS100');
      expect(await nextCode(client.id)).toBe('NS101');

      // Taken away: the next code follows the highest code on her items again.
      const cleared = await setNext(client.id);
      expect(cleared.status).toBe(200);
      expect(cleared.body.nextCode).toBe('NS101');
      expect(cleared.body.nextCodeSet).toBeUndefined();
      const stored = await api.db
        .selectFrom('client')
        .select('next_code_from')
        .where('id', '=', client.id)
        .executeTakeFirstOrThrow();
      expect(stored.next_code_from).toBeNull();
    });

    it('stays when the installed app saves Edit client, which does not know it', async () => {
      const client = await newClient('NK');
      await clientItems(client.id, 3);
      expect((await setNext(client.id, 'NK010')).body.nextCode).toBe('NK010');
      // What the iPad build sends: the details as a whole, without a next code.
      const saved = await api.call('replaceClient', {
        token,
        params: { clientId: client.id },
        body: {
          name: 'Client NK again',
          codeLetters: 'NK',
          color: client.color,
          updateCadence: 'weekly',
        },
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ nextCode: 'NK010', nextCodeSet: 'NK010' });
      // New letters keep the number.
      const renamed = await api.call('replaceClient', {
        token,
        params: { clientId: client.id },
        body: {
          name: 'Client NK again',
          codeLetters: 'NKX',
          color: client.color,
          updateCadence: 'weekly',
        },
      });
      expect(renamed.body).toMatchObject({ nextCode: 'NKX010', nextCodeSet: 'NKX010' });
    });

    it('refuses a code that is not one of this client, in words she can read, and changes nothing', async () => {
      const client = await newClient('NR');
      const other = await newClient('NQ');
      await clientItems(client.id, 2);
      for (const [code, message] of [
        ['NQ015', "must start with this client's letters, such as NR044"],
        ['fifteen', 'must be letters and a number, such as NR044'],
        ['0', 'must have a number from 1 to 999999, such as NR044'],
        ['NR1000000', 'must have a number from 1 to 999999, such as NR044'],
      ] as const) {
        const refused = await setNext(client.id, code);
        expect(refused.status, code).toBe(422);
        expect(JSON.stringify(refused.body), code).toContain(message);
      }
      expect((await setNext('00000000-0000-7000-8000-00000000dead', 'NR015')).status).toBe(404);
      expect(await getClient(client.id)).toMatchObject({ nextCode: 'NR003' });
      expect((await getClient(client.id)).nextCodeSet).toBeUndefined();
      expect((await getClient(other.id)).nextCodeSet).toBeUndefined();
    });

    it('changes nothing she has: setting, reading, and taking away a next code rewrites no item, code, listing, or other client', async () => {
      const client = await fourteenAndTwenty('NU');
      const other = await newClient('NV');
      const theirs = await clientItems(other.id, 2);
      await posted(theirs[1]?.id ?? '');
      const own = await unsortedItem();
      await api.call('setItemsOwner', {
        token,
        body: { itemIds: [own], owner: { ownership: 'own' } },
      });
      const before = await everything();
      const unchanged = (now: Awaited<ReturnType<typeof everything>>, from: number | null) => {
        // Every item and listing is the row it was, and so is every other client.
        expect(now.items).toEqual(before.items);
        expect(now.listings).toEqual(before.listings);
        expect(now.clients.filter((row) => row.id !== client.id)).toEqual(
          before.clients.filter((row) => row.id !== client.id),
        );
        // Of the client itself only the number she set differs (and when the row changed).
        const was = before.clients.find((row) => row.id === client.id);
        const is = now.clients.find((row) => row.id === client.id);
        expect({ ...is, updated_at: null }).toEqual({
          ...was,
          updated_at: null,
          next_code_from: from,
        });
      };

      expect((await setNext(client.id, 'NU015')).body.nextCode).toBe('NU015');
      await getClient(client.id);
      unchanged(await everything(), 15);
      expect((await setNext(client.id, 'NU015')).body.nextCode).toBe('NU015');
      unchanged(await everything(), 15);
      expect((await setNext(client.id)).body.nextCode).toBe('NU021');
      unchanged(await everything(), null);
    });
  });
});
