/**
 * Clients against a real Postgres (docs/features/clients.md): adding clients with numbers kept
 * for good and letters no two share, pickups, items created for a client with the next code,
 * sorting existing items, codes typed by hand and their clashes, the Inventory filters and
 * search, a batch's consecutive codes, the code in a listing (a draft follows it, a posted
 * listing keeps its line), and another account's clients out of reach.
 */
import type { ItemStatus } from '@listora/db';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'clients.owner@example.com';
const STRANGER = 'clients.stranger@example.com';

const VARIANT = {
  title: 'Everlane Linen Button-Up Shirt',
  description: 'Relaxed linen shirt in white, worn twice.',
  price: { amountCents: 2800, currency: 'USD' },
} as const;

async function jpeg(seed: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: seed % 256, g: 40, b: 90 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer(),
  );
}

describe('clients (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let strangerToken: string;
  let tenant: Tenant;
  let seed = 0;

  beforeAll(async () => {
    api = await createTestApi('clients');
    token = await api.signIn(OWNER);
    strangerToken = await api.signIn(STRANGER);
    tenant = await api.tenantOf(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  async function newClient(name: string, codeLetters: string, as = token) {
    const created = await api.call('createClient', { token: as, body: { name, codeLetters } });
    expect(created.status).toBe(201);
    return created.body;
  }

  async function newPickup(clientId: string, pickedUpOn = '2026-03-02') {
    const created = await api.call('createClientPickup', {
      token,
      params: { clientId },
      body: { pickedUpOn },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  async function newItem(
    title: string,
    owner?: { ownership: 'own' } | { ownership: 'client'; clientId: string; pickupId?: string },
  ) {
    const created = await api.call('createItem', {
      token,
      body: { details: { title }, ...(owner === undefined ? {} : { owner }) },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  async function item(itemId: string) {
    const response = await api.call('getItem', { token, params: { itemId } });
    expect(response.status).toBe(200);
    return response.body;
  }

  const setCode = (itemId: string, code?: string) =>
    api.call('setItemClientCode', {
      token,
      params: { itemId },
      body: code === undefined ? {} : { code },
    });

  // The clients the tests below share; each test that needs its own makes its own.
  let jane: Awaited<ReturnType<typeof newClient>>;
  let sam: Awaited<ReturnType<typeof newClient>>;

  describe('clients', () => {
    it('starts with no clients and nothing to sort', async () => {
      const listed = await api.call('listClients', { token });
      expect(listed.status).toBe(200);
      expect(listed.body).toEqual({ data: [], unsortedItemCount: 0, ownItemCount: 0 });
    });

    it('adds clients as Client 1 and Client 2, with a color each and their details kept one way', async () => {
      const created = await api.call('createClient', {
        token,
        body: {
          name: '  Jane   Roe ',
          codeLetters: 'jr',
          phone: ' +1 (555) 010-0199 ',
          email: ' jane@example.com ',
          updateCadence: 'weekly',
          payoutMethod: { label: ' Venmo ', handle: '@jane-roe' },
        },
      });
      expect(created.status).toBe(201);
      jane = created.body;
      expect(jane).toMatchObject({
        number: 1,
        name: 'Jane Roe',
        codeLetters: 'JR',
        color: 'coral',
        phone: '+1 (555) 010-0199',
        email: 'jane@example.com',
        updateCadence: 'weekly',
        payoutMethod: { label: 'Venmo', handle: '@jane-roe' },
        itemCount: 0,
        nextCode: 'JR001',
      });

      sam = await newClient('Sam Poe', 'SP');
      // The shade no client has yet, and the choice most clients make when none is said.
      expect(sam).toMatchObject({ number: 2, color: 'tangerine', updateCadence: 'before_payday' });
      expect(sam.phone).toBeUndefined();
      expect(sam.payoutMethod).toBeUndefined();

      const listed = await api.call('listClients', { token });
      expect(listed.body.data.map((client) => [client.number, client.name])).toEqual([
        [1, 'Jane Roe'],
        [2, 'Sam Poe'],
      ]);
    });

    it('refuses two clients with the same letters, whatever their case', async () => {
      const taken = await api.call('createClient', {
        token,
        body: { name: 'Jo Ray', codeLetters: 'jr' },
      });
      expect(taken.status).toBe(409);
      expect(taken.error.code).toBe('already_exists');
      expect(taken.error.message).toBe(
        'Client 1 already has the letters JR. Add a letter to tell them apart.',
      );

      const renamed = await api.call('replaceClient', {
        token,
        params: { clientId: sam.id },
        body: { name: 'Sam Poe', codeLetters: 'JR', color: 'tangerine', updateCadence: 'weekly' },
      });
      expect(renamed.status).toBe(409);
      expect(renamed.error.code).toBe('already_exists');

      // With one more letter the seller tells them apart.
      const apart = await newClient('Jo Ray', 'JRA');
      expect(apart).toMatchObject({ number: 3, codeLetters: 'JRA', nextCode: 'JRA001' });
    });

    it('suggests the initials, or one more letter once a client has them', async () => {
      const free = await api.call('suggestClientCodeLetters', {
        token,
        query: { name: 'Alex Moss' },
      });
      expect(free.body).toEqual({ initials: 'AM', letters: 'AM' });
      const taken = await api.call('suggestClientCodeLetters', {
        token,
        query: { name: 'Jane Roe' },
      });
      expect(taken.body).toEqual({ initials: 'JR', letters: 'JRO' });
    });

    it('names every field that cannot be saved', async () => {
      const refused = await api.call('createClient', {
        token,
        body: {
          name: '   ',
          codeLetters: 'J1',
          phone: 'call me',
          email: 'jane-at-example',
          payoutMethod: { label: '  ' },
        },
      });
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual([
        'name',
        'codeLetters',
        'phone',
        'email',
        'payoutMethod.label',
      ]);
      const unknown = await api.call('createClient', {
        token,
        // A shade the contract does not have.
        body: { name: 'Alex Moss', codeLetters: 'AM', color: 'beige' },
      });
      expect(unknown.status).toBe(422);
      expect(fieldsOf(unknown)).toEqual(['color']);
    });

    it('replaces the details as a whole and keeps the number', async () => {
      const replaced = await api.call('replaceClient', {
        token,
        params: { clientId: sam.id },
        body: { name: 'Sam Poe', codeLetters: 'sp', color: 'violet', updateCadence: 'weekly' },
      });
      expect(replaced.status).toBe(200);
      expect(replaced.body).toMatchObject({
        number: 2,
        color: 'violet',
        updateCadence: 'weekly',
        codeLetters: 'SP',
      });
      sam = replaced.body;
      const fetched = await api.call('getClient', { token, params: { clientId: sam.id } });
      expect(fetched.body).toEqual(sam);
    });

    it('deletes a client added by mistake and never gives the number out again', async () => {
      const mistake = await newClient('Typo Client', 'TC');
      expect(mistake.number).toBe(4);
      await newPickup(mistake.id);
      const deleted = await api.call('deleteClient', { token, params: { clientId: mistake.id } });
      expect(deleted.status).toBe(204);
      const gone = await api.call('getClient', { token, params: { clientId: mistake.id } });
      expect(gone.status).toBe(404);
      const next = await newClient('Alex Moss', 'AM');
      expect(next.number).toBe(5);
    });

    it('keeps a client who has items', async () => {
      const client = await newClient('Kept Client', 'KC');
      const theirs = await newItem('Wool coat', { ownership: 'client', clientId: client.id });
      const refused = await api.call('deleteClient', { token, params: { clientId: client.id } });
      expect(refused.status).toBe(409);
      expect(refused.error.code).toBe('invalid_state_transition');
      expect(refused.error.message).toBe(
        `Client ${String(client.number)} still has 1 item. Move them to another client or to your own first.`,
      );
      expect((await item(theirs.id)).client?.id).toBe(client.id);
    });

    it("reads another account's client as not found, and never moves items to one", async () => {
      for (const response of [
        await api.call('getClient', { token: strangerToken, params: { clientId: jane.id } }),
        await api.call('replaceClient', {
          token: strangerToken,
          params: { clientId: jane.id },
          body: { name: 'Mine now', codeLetters: 'MN', color: 'lime', updateCadence: 'weekly' },
        }),
        await api.call('deleteClient', { token: strangerToken, params: { clientId: jane.id } }),
        await api.call('listClientPickups', {
          token: strangerToken,
          params: { clientId: jane.id },
        }),
        await api.call('createClientPickup', {
          token: strangerToken,
          params: { clientId: jane.id },
          body: { pickedUpOn: '2026-03-02' },
        }),
      ]) {
        expect(response.status).toBe(404);
        expect(response.error.code).toBe('not_found');
      }
      const theirs = await api.call('listClients', { token: strangerToken });
      expect(theirs.body.data).toEqual([]);

      const created = await api.call('createItem', {
        token: strangerToken,
        body: { details: { title: 'Scarf' }, owner: { ownership: 'client', clientId: jane.id } },
      });
      expect(created.status).toBe(422);
      expect(fieldsOf(created)).toEqual(['owner.clientId']);
      // The stranger may use the same letters: they are per account.
      const own = await newClient('Jane Roe', 'JR', strangerToken);
      expect(own).toMatchObject({ number: 1, nextCode: 'JR001' });
      expect(
        (await item((await newItem('Still Jane 1', { ownership: 'client', clientId: jane.id })).id))
          .client?.name,
      ).toBe('Jane Roe');
    });
  });

  describe('pickups', () => {
    it('records a pickup day, lists the newest first, corrects and deletes one', async () => {
      const client = await newClient('Pickup Client', 'PC');
      const first = await newPickup(client.id, '2026-03-02');
      const second = await newPickup(client.id, '2026-04-10');
      expect(first).toMatchObject({ clientId: client.id, pickedUpOn: '2026-03-02', itemCount: 0 });

      const corrected = await api.call('replaceClientPickup', {
        token,
        params: { clientId: client.id, pickupId: first.id },
        body: { pickedUpOn: '2026-03-03' },
      });
      expect(corrected.body.pickedUpOn).toBe('2026-03-03');

      const theirs = await newItem('Silk blouse', {
        ownership: 'client',
        clientId: client.id,
        pickupId: second.id,
      });
      expect((await item(theirs.id)).pickup).toEqual({ id: second.id, pickedUpOn: '2026-04-10' });

      const listed = await api.call('listClientPickups', {
        token,
        params: { clientId: client.id },
      });
      expect(listed.body.data.map((pickup) => [pickup.pickedUpOn, pickup.itemCount])).toEqual([
        ['2026-04-10', 1],
        ['2026-03-03', 0],
      ]);

      const kept = await api.call('deleteClientPickup', {
        token,
        params: { clientId: client.id, pickupId: second.id },
      });
      expect(kept.status).toBe(409);
      expect(kept.error.message).toBe(
        '1 item came in this pickup. Move them to another pickup first.',
      );
      const deleted = await api.call('deleteClientPickup', {
        token,
        params: { clientId: client.id, pickupId: first.id },
      });
      expect(deleted.status).toBe(204);
    });

    it("refuses a day that is not a date, and another client's pickup", async () => {
      const refused = await api.call('createClientPickup', {
        token,
        params: { clientId: jane.id },
        body: { pickedUpOn: 'yesterday' },
      });
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual(['pickedUpOn']);

      const pickup = await newPickup(sam.id);
      const wrongClient = await api.call('replaceClientPickup', {
        token,
        params: { clientId: jane.id, pickupId: pickup.id },
        body: { pickedUpOn: '2026-03-05' },
      });
      expect(wrongClient.status).toBe(404);
      const created = await api.call('createItem', {
        token,
        body: {
          details: { title: 'Belt' },
          owner: { ownership: 'client', clientId: jane.id, pickupId: pickup.id },
        },
      });
      expect(created.status).toBe(422);
      expect(fieldsOf(created)).toEqual(['owner.pickupId']);
    });
  });

  describe("an item's owner and code", () => {
    it("gives each new item of a client the client's next code, and none to the seller's own", async () => {
      const client = await newClient('Code Client', 'CC');
      const first = await newItem('Denim jacket', { ownership: 'client', clientId: client.id });
      const second = await newItem('Corduroy cap', { ownership: 'client', clientId: client.id });
      expect(first).toMatchObject({
        ownership: 'client',
        clientCode: 'CC001',
        client: {
          id: client.id,
          number: client.number,
          name: 'Code Client',
          codeLetters: 'CC',
          color: client.color,
        },
      });
      expect(second.clientCode).toBe('CC002');
      // The system code is still there, for the machines.
      expect(first.sku).toMatch(/^[A-Z]{2,4}-\d{6}$/);

      const own = await newItem('My own tee', { ownership: 'own' });
      expect(own.ownership).toBe('own');
      expect(own.clientCode).toBeUndefined();
      expect(own.client).toBeUndefined();

      const unsaid = await newItem('From before clients');
      expect(unsaid.ownership).toBe('unsorted');

      const fetched = await api.call('getClient', { token, params: { clientId: client.id } });
      expect(fetched.body).toMatchObject({ itemCount: 2, nextCode: 'CC003' });
    });

    it("counts a client's items as two numbers, for sale and sold, as its page groups them, and only reads", async () => {
      const client = await newClient('Count Client', 'CT');
      const empty = await api.call('getClient', { token, params: { clientId: client.id } });
      expect(empty.body).toMatchObject({
        itemCount: 0,
        forSaleItemCount: 0,
        soldItemCount: 0,
        itemsNote: '0 for sale, 0 sold',
      });

      // One item of each kind a client's page knows: three still for sale, four that sold (one
      // of them given back before it sold), one hidden, and one given back unsold.
      const kinds: [title: string, status: ItemStatus, returnedOn: string | null][] = [
        ['Draft dress', 'draft', null],
        ['Ready dress', 'ready', null],
        ['Listed dress', 'listed', null],
        ['Sold dress', 'sold', null],
        ['Dress still ending elsewhere', 'sold_pending_delist', null],
        ['Shipped dress', 'shipped', null],
        ['Dress sold after a return', 'sold', '2026-03-01'],
        ['Hidden dress', 'archived', null],
        ['Dress given back', 'ready', '2026-03-10'],
      ];
      for (const [title, status, returnedOn] of kinds) {
        const made = await newItem(title, { ownership: 'client', clientId: client.id });
        await api.db
          .updateTable('inventory_item')
          .set({
            status,
            returned_on: returnedOn,
            // A hidden item keeps the status it had before.
            ...(status === 'archived' ? { pre_archive_status: 'ready' as const } : {}),
          })
          .where('id', '=', made.id)
          .execute();
      }
      // Another client's items and her own are no part of it.
      await newItem("Another client's dress", { ownership: 'client', clientId: sam.id });
      await newItem('Her own dress', { ownership: 'own' });
      const hers = () =>
        api.db
          .selectFrom('inventory_item')
          .selectAll()
          .where('account_id', '=', tenant.accountId)
          .orderBy('id')
          .execute();
      const before = await hers();

      const fetched = await api.call('getClient', { token, params: { clientId: client.id } });
      expect(fetched.body).toMatchObject({
        itemCount: 9,
        forSaleItemCount: 3,
        soldItemCount: 4,
        itemsNote: '3 for sale, 4 sold',
      });
      const listed = await api.call('listClients', { token });
      expect(listed.body.data.find((each) => each.id === client.id)).toMatchObject({
        itemCount: 9,
        forSaleItemCount: 3,
        soldItemCount: 4,
        itemsNote: '3 for sale, 4 sold',
      });

      // The numbers are the sizes of the groups her page shows, in the page's own order.
      const page = await api.call('listItems', {
        token,
        query: { ownership: 'client', clientId: client.id, sort: 'client_code', limit: '50' },
      });
      expect(page.status).toBe(200);
      const standing = page.body.data.map((each) =>
        ['sold', 'sold_pending_delist', 'shipped'].includes(each.status)
          ? 'sold'
          : each.returnedOn === undefined && each.status !== 'archived'
            ? 'for sale'
            : 'neither',
      );
      expect(standing).toEqual([
        ...Array<string>(3).fill('for sale'),
        ...Array<string>(4).fill('sold'),
        ...Array<string>(2).fill('neither'),
      ]);

      // Counting changed nothing she has.
      expect(await hers()).toEqual(before);
    });

    it('refuses an owner that does not add up', async () => {
      const noClient = await api.call('createItem', {
        token,
        body: { owner: { ownership: 'client' } },
      });
      expect(noClient.status).toBe(422);
      expect(fieldsOf(noClient)).toEqual(['owner.clientId']);
      const ownWithClient = await api.call('createItem', {
        token,
        body: { owner: { ownership: 'own', clientId: jane.id } },
      });
      expect(ownWithClient.status).toBe(422);
      expect(fieldsOf(ownWithClient)).toEqual(['owner.clientId']);
      const unsorted = await api.call('createItem', {
        token,
        // An item is never made unsorted on purpose.
        body: { owner: { ownership: 'unsorted' } },
      });
      expect(unsorted.status).toBe(422);
    });

    it('sorts existing items: to a client without codes, then the next code or one written down before', async () => {
      const client = await newClient('Sorted Client', 'SC');
      const pickup = await newPickup(client.id);
      const a = await newItem('Unsorted A');
      const b = await newItem('Unsorted B');
      const c = await newItem('Unsorted C');

      const moved = await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: [a.id, b.id, c.id],
          owner: { ownership: 'client', clientId: client.id, pickupId: pickup.id },
        },
      });
      expect(moved.status).toBe(200);
      expect(moved.body.data.map((row) => [row.id, row.ownership, row.clientCode])).toEqual([
        [a.id, 'client', undefined],
        [b.id, 'client', undefined],
        [c.id, 'client', undefined],
      ]);
      expect(moved.body.data[0]?.client).toMatchObject({ id: client.id, codeLetters: 'SC' });
      expect(moved.body.data[0]?.pickup).toEqual({ id: pickup.id, pickedUpOn: '2026-03-02' });
      // Each move is a new version and an entry in the item's history.
      expect((await item(a.id)).version).toBe(a.version + 1);

      // The code the seller already wrote down, typed loosely.
      const typed = await setCode(a.id, 'sc 44');
      expect(typed.status).toBe(200);
      expect(typed.body.clientCode).toBe('SC044');
      // The next code follows the highest one used.
      const next = await setCode(b.id);
      expect(next.body.clientCode).toBe('SC045');
      // Asking again keeps it.
      expect((await setCode(b.id)).body.clientCode).toBe('SC045');
      expect((await setCode(b.id)).body.version).toBe(next.body.version);

      const history = await api.db
        .selectFrom('audit_log')
        .select(['action', 'changes'])
        .where('item_id', '=', a.id)
        .where('action', 'in', ['item.owner_changed', 'item.code_changed'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      expect(history).toEqual([
        {
          action: 'item.owner_changed',
          changes: {
            owner: {
              from: { ownership: 'unsorted' },
              to: { ownership: 'client', clientNumber: client.number },
            },
          },
        },
        { action: 'item.code_changed', changes: { clientCode: { from: null, to: 'SC044' } } },
      ]);
    });

    it('refuses a typed code that clashes, is in other letters, or is no code', async () => {
      const client = await newClient('Clash Client', 'CL');
      const first = await newItem('First', { ownership: 'client', clientId: client.id });
      const second = await newItem('Second', { ownership: 'client', clientId: client.id });
      expect(first.clientCode).toBe('CL001');

      const clash = await setCode(second.id, 'cl1');
      expect(clash.status).toBe(409);
      expect(clash.error.code).toBe('already_exists');
      expect(clash.error.message).toBe(
        'Another item already has the code CL001. Type a different one, or take the next code.',
      );
      expect((await item(second.id)).clientCode).toBe('CL002');

      const otherLetters = await setCode(second.id, 'JR900');
      expect(otherLetters.status).toBe(422);
      expect(otherLetters.error.fieldErrors).toEqual([
        { field: 'code', message: "must start with this client's letters, such as CL044" },
      ]);
      const noCode = await setCode(second.id, 'CL');
      expect(noCode.status).toBe(422);
      expect(fieldsOf(noCode)).toEqual(['code']);

      // Its own code typed again is no clash and no change.
      const same = await setCode(second.id, 'CL002');
      expect(same.status).toBe(200);
      expect(same.body.version).toBe((await item(second.id)).version);
    });

    it('counts on from JR999 to JR1000 and JR1001', async () => {
      const client = await newClient('Thousand Client', 'TH');
      const first = await newItem('Nine nine nine', { ownership: 'client', clientId: client.id });
      expect((await setCode(first.id, 'TH999')).body.clientCode).toBe('TH999');
      const second = await newItem('One thousand', { ownership: 'client', clientId: client.id });
      const third = await newItem('And one', { ownership: 'client', clientId: client.id });
      expect([second.clientCode, third.clientCode]).toEqual(['TH1000', 'TH1001']);
    });

    it("only a client's item has a code", async () => {
      const own = await newItem('Mine', { ownership: 'own' });
      const refused = await setCode(own.id, 'JR500');
      expect(refused.status).toBe(409);
      expect(refused.error.code).toBe('invalid_state_transition');
      expect(refused.error.message).toBe(
        "Only a client's item has a code. Move this item to a client first.",
      );
      const missing = await setCode('0190a2b8-0000-7000-8000-000000000000');
      expect(missing.status).toBe(404);
    });

    it('moves items between clients and to the seller, dropping what the former client gave', async () => {
      const from = await newClient('From Client', 'FR');
      const to = await newClient('To Client', 'TO');
      const pickup = await newPickup(from.id);
      const moving = await newItem('Moving', {
        ownership: 'client',
        clientId: from.id,
        pickupId: pickup.id,
      });
      expect(moving.clientCode).toBe('FR001');

      // To another client, taking that client's next code in the same step.
      const moved = await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: [moving.id],
          owner: { ownership: 'client', clientId: to.id },
          assignCodes: true,
        },
      });
      expect(moved.body.data[0]).toMatchObject({ ownership: 'client', clientCode: 'TO001' });
      expect(moved.body.data[0]?.pickup).toBeUndefined();

      // Moving it where it already is changes nothing.
      const before = await item(moving.id);
      await api.call('setItemsOwner', {
        token,
        body: { itemIds: [moving.id], owner: { ownership: 'client', clientId: to.id } },
      });
      expect((await item(moving.id)).version).toBe(before.version);

      // To the seller's own: no client, no code.
      const mine = await api.call('setItemsOwner', {
        token,
        body: { itemIds: [moving.id], owner: { ownership: 'own' } },
      });
      expect(mine.body.data[0]?.ownership).toBe('own');
      expect(mine.body.data[0]?.clientCode).toBeUndefined();
      expect(mine.body.data[0]?.client).toBeUndefined();

      // FR001 went with the move, so no item of the client has it: it is the next code again.
      const again = await newItem('Next of from', { ownership: 'client', clientId: from.id });
      expect(again.clientCode).toBe('FR001');
    });

    it('gives a moved bag consecutive codes in the order named, and refuses unknown items', async () => {
      const client = await newClient('Bag Client', 'BG');
      const items = [await newItem('Bag 1'), await newItem('Bag 2'), await newItem('Bag 3')];
      // Named last to first: the codes follow the order the items are named in.
      const order = [items[2], items[0], items[1]].flatMap((row) => row?.id ?? []);
      const moved = await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: order,
          owner: { ownership: 'client', clientId: client.id },
          assignCodes: true,
        },
      });
      expect(moved.body.data.map((row) => [row.id, row.clientCode])).toEqual([
        [order[0], 'BG001'],
        [order[1], 'BG002'],
        [order[2], 'BG003'],
      ]);

      const strangerItem = await api.call('createItem', { token: strangerToken, body: {} });
      const refused = await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: [order[0] ?? '', strangerItem.body.id],
          owner: { ownership: 'own' },
        },
      });
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual(['itemIds[1]']);
      // Nothing moved.
      expect((await item(order[0] ?? '')).ownership).toBe('client');

      const codesForOwn = await api.call('setItemsOwner', {
        token,
        body: { itemIds: order, owner: { ownership: 'own' }, assignCodes: true },
      });
      expect(codesForOwn.status).toBe(422);
      expect(fieldsOf(codesForOwn)).toEqual(['assignCodes']);
    });

    it('keeps codes already given when a client takes new letters', async () => {
      const client = await newClient('Letters Client', 'LC');
      const first = await newItem('Before', { ownership: 'client', clientId: client.id });
      const replaced = await api.call('replaceClient', {
        token,
        params: { clientId: client.id },
        body: { name: 'Letters Client', codeLetters: 'LCX', color: 'sky', updateCadence: 'weekly' },
      });
      expect(replaced.body.nextCode).toBe('LCX002');
      const second = await newItem('After', { ownership: 'client', clientId: client.id });
      expect([(await item(first.id)).clientCode, second.clientCode]).toEqual(['LC001', 'LCX002']);
    });
  });

  describe('inventory lists', () => {
    it('filters by client, pickup, and kind, searches the code, and counts what is left to sort', async () => {
      const client = await newClient('List Client', 'LS');
      const pickup = await newPickup(client.id);
      const inPickup = await newItem('Listed A', {
        ownership: 'client',
        clientId: client.id,
        pickupId: pickup.id,
      });
      const noPickup = await newItem('Listed B', { ownership: 'client', clientId: client.id });
      const own = await newItem('Listed own', { ownership: 'own' });
      const unsorted = await newItem('Listed unsorted');

      const ids = async (query: Record<string, string>) => {
        const listed = await api.call('listItems', { token, query: { ...query, limit: 100 } });
        expect(listed.status).toBe(200);
        return listed.body.data.map((row) => row.id);
      };

      expect(await ids({ clientId: client.id })).toEqual([noPickup.id, inPickup.id]);
      expect(await ids({ pickupId: pickup.id })).toEqual([inPickup.id]);
      expect(await ids({ ownership: 'own' })).toContain(own.id);
      expect(await ids({ ownership: 'own' })).not.toContain(inPickup.id);
      expect(await ids({ ownership: 'unsorted' })).toContain(unsorted.id);
      expect(await ids({ ownership: 'client' })).toEqual(
        expect.arrayContaining([inPickup.id, noPickup.id]),
      );
      expect(await ids({ q: 'ls001' })).toEqual([inPickup.id]);
      // Another account's client matches nothing.
      const strangers = await api.call('listItems', {
        token: strangerToken,
        query: { clientId: client.id },
      });
      expect(strangers.body.data).toEqual([]);

      const summary = (
        await api.call('listItems', { token, query: { clientId: client.id, limit: 100 } })
      ).body.data.find((row) => row.id === inPickup.id);
      expect(summary).toMatchObject({
        ownership: 'client',
        clientCode: 'LS001',
        client: { id: client.id, number: client.number, name: 'List Client' },
        pickup: { id: pickup.id, pickedUpOn: '2026-03-02' },
      });

      const before = (await api.call('listClients', { token })).body;
      await api.call('setItemsOwner', {
        token,
        body: { itemIds: [unsorted.id], owner: { ownership: 'own' } },
      });
      const after = (await api.call('listClients', { token })).body;
      expect(after.unsortedItemCount).toBe(before.unsortedItemCount - 1);
      expect(after.ownItemCount).toBe(before.ownItemCount + 1);
    });
  });

  describe('batches', () => {
    it("gives a bag's items consecutive codes as they are added, once per position", async () => {
      const client = await newClient('Batch Client', 'BT');
      const pickup = await newPickup(client.id);
      const batch = await api.call('createItemBatch', { token });
      expect(batch.status).toBe(201);
      const owner = { ownership: 'client', clientId: client.id, pickupId: pickup.id } as const;
      const add = (position: number) =>
        api.call('addItemBatchItem', {
          token,
          params: { batchId: batch.body.id },
          body: { position, owner },
        });
      const added = [await add(0), await add(1), await add(2)];
      expect(added.map((response) => response.status)).toEqual([201, 201, 201]);
      expect(added.map((response) => response.body.item.clientCode)).toEqual([
        'BT001',
        'BT002',
        'BT003',
      ]);
      expect(added[0]?.body.item.pickup).toEqual({ id: pickup.id, pickedUpOn: '2026-03-02' });

      // A position sent again answers with its item: no second item, no code used up.
      const again = await add(1);
      expect(again.status).toBe(200);
      expect(again.body.item.clientCode).toBe('BT002');
      const fetched = await api.call('getItemBatch', { token, params: { batchId: batch.body.id } });
      expect(fetched.body.items.map((entry) => entry.item.clientCode)).toEqual([
        'BT001',
        'BT002',
        'BT003',
      ]);
      expect(
        (await api.call('getClient', { token, params: { clientId: client.id } })).body.nextCode,
      ).toBe('BT004');

      // Without an owner a batch item waits to be sorted, as before.
      const plain = await api.call('addItemBatchItem', {
        token,
        params: { batchId: batch.body.id },
        body: { position: 3 },
      });
      expect(plain.body.item.ownership).toBe('unsorted');
    });
  });

  describe('the code in a listing', () => {
    /** A client's or own item that can be listed: details and a processed photo. */
    async function readyItem(owner: Parameters<typeof newItem>[1]) {
      const created = await api.call('createItem', {
        token,
        body: {
          details: {
            title: 'Linen Button-Up Shirt',
            description: 'Relaxed linen shirt, worn twice.',
            brand: 'Everlane',
            condition: 'pre_owned_excellent',
            listPrice: { amountCents: 2800, currency: 'USD' },
          },
          ...(owner === undefined ? {} : { owner }),
        },
      });
      expect(created.status).toBe(201);
      seed += 1;
      const uploadFileId = await api.uploads.add(tenant, { bytes: await jpeg(seed) });
      const added = await api.call('addItemPhoto', {
        token,
        params: { itemId: created.body.id },
        body: { uploadFileId, role: 'front', width: 640, height: 480 },
      });
      expect(added.status).toBe(201);
      await api.photoJobs.runAll();
      return created.body;
    }

    async function draftListing(itemId: string) {
      const draft = await api.call('createListing', {
        token,
        params: { itemId },
        body: { marketplace: 'poshmark', variant: VARIANT },
      });
      expect(draft.status).toBe(201);
      return draft.body;
    }

    async function listing(listingId: string) {
      const response = await api.call('getListing', { token, params: { listingId } });
      expect(response.status).toBe(200);
      return response.body;
    }

    /** The code in the content the publish stored for the marketplace. */
    async function publishedCode(listingId: string): Promise<unknown> {
      const published = await api.call('publishListing', { token, params: { listingId } });
      expect(published.status).toBe(202);
      const operation = await api.db
        .selectFrom('marketplace_operation')
        .select('content')
        .where('listing_id', '=', listingId)
        .orderBy('created_at', 'desc')
        .executeTakeFirstOrThrow();
      const content = operation.content as { item?: { sku?: unknown } } | null;
      return content?.item?.sku;
    }

    it('lists an item with no client code under its system code', async () => {
      const own = await readyItem({ ownership: 'own' });
      const draft = await draftListing(own.id);
      expect(draft.externalSku).toBe(own.sku);
      expect(await publishedCode(draft.id)).toBe(own.sku);
      expect((await listing(draft.id)).externalSku).toBe(own.sku);
    });

    it("lists a client's item under its client code", async () => {
      const client = await newClient('Listing Client', 'LG');
      const theirs = await readyItem({ ownership: 'client', clientId: client.id });
      const draft = await draftListing(theirs.id);
      expect(draft.externalSku).toBe('LG001');
      expect(await publishedCode(draft.id)).toBe('LG001');
    });

    it('lets a draft follow the code, and a posted listing keep its line', async () => {
      const client = await newClient('Follow Client', 'FW');
      const sorted = await readyItem(undefined);
      const draft = await draftListing(sorted.id);
      expect(draft.externalSku).toBe(sorted.sku);

      // Sorted to a client with the next code: the draft, never posted, follows.
      await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: [sorted.id],
          owner: { ownership: 'client', clientId: client.id },
          assignCodes: true,
        },
      });
      expect((await listing(draft.id)).externalSku).toBe('FW001');
      // And follows a code typed over it.
      await setCode(sorted.id, 'FW020');
      expect((await listing(draft.id)).externalSku).toBe('FW020');

      // Posted: the line it went up with is how the listing is found again, so it stays.
      expect(await publishedCode(draft.id)).toBe('FW020');
      await setCode(sorted.id, 'FW021');
      expect((await item(sorted.id)).clientCode).toBe('FW021');
      expect((await listing(draft.id)).externalSku).toBe('FW020');
      await api.call('setItemsOwner', {
        token,
        body: { itemIds: [sorted.id], owner: { ownership: 'own' } },
      });
      expect((await item(sorted.id)).clientCode).toBeUndefined();
      expect((await listing(draft.id)).externalSku).toBe('FW020');
    });

    it('keeps the line of a listing posted before the item had a client code', async () => {
      const client = await newClient('Earlier Client', 'ER');
      const earlier = await readyItem(undefined);
      const draft = await draftListing(earlier.id);
      expect(await publishedCode(draft.id)).toBe(earlier.sku);

      await api.call('setItemsOwner', {
        token,
        body: {
          itemIds: [earlier.id],
          owner: { ownership: 'client', clientId: client.id },
          assignCodes: true,
        },
      });
      expect((await item(earlier.id)).clientCode).toBe('ER001');
      expect((await listing(draft.id)).externalSku).toBe(earlier.sku);
    });
  });
});
