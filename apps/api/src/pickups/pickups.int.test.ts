/**
 * Pickups and the 90-day clock against a real Postgres (docs/features/pickups.md): a pickup's
 * dates and tally on the seller's own day, the heads-up and Give back lists, giving an item
 * back (its listings ended through End listing, a read-only account left alone and said so),
 * a returned item never listed again, undoing a return, and another account's pickups out of
 * reach. Today's cards about a pickup are checked here too, through `getToday`.
 */
import type { ListingStatus, Marketplace } from '@listora/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'pickups.owner@example.com';
const STRANGER = 'pickups.stranger@example.com';
const NEW_YORK = 'America/New_York';

/** 10:00 in New York on 2027-03-01: day 90 of a pickup made on 2026-12-01. */
const NOW = new Date('2027-03-01T15:00:00.000Z');

const VARIANT = {
  title: 'Everlane Linen Button-Up Shirt',
  description: 'Relaxed linen shirt in white, worn twice.',
  price: { amountCents: 2800, currency: 'USD' },
} as const;

describe('pickups and the 90-day clock (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let strangerToken: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('pickups');
    api.clock.now = NOW.getTime();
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

  async function newPickup(clientId: string, pickedUpOn: string, as = token) {
    const created = await api.call('createClientPickup', {
      token: as,
      params: { clientId },
      body: { pickedUpOn },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  async function newItem(
    title: string,
    owner: { ownership: 'own' } | { ownership: 'client'; clientId: string; pickupId?: string },
    as = token,
  ) {
    const created = await api.call('createItem', {
      token: as,
      body: { details: { title, listPrice: { amountCents: 2800, currency: 'USD' } }, owner },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  /** A listing as a marketplace holds it, written straight to the tables. */
  async function listingOn(
    itemId: string,
    marketplace: Marketplace,
    options: { status?: ListingStatus; connectionId?: string } = {},
  ): Promise<string> {
    const status = options.status ?? 'active';
    const row = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: itemId,
        marketplace,
        status,
        connection_id: options.connectionId ?? null,
        external_listing_id: `ext-${itemId}-${marketplace}`,
        listed_at: new Date(NOW.getTime() - 3_600_000),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (status === 'active') await setStatus(itemId, 'listed');
    return row.id;
  }

  async function setStatus(itemId: string, status: 'listed' | 'sold' | 'ready'): Promise<void> {
    await api.db
      .updateTable('inventory_item')
      .set({ status })
      .where('account_id', '=', tenant.accountId)
      .where('id', '=', itemId)
      .execute();
  }

  async function endOperations(listingId: string) {
    return api.db
      .selectFrom('marketplace_operation')
      .select(['id', 'kind', 'status', 'origin'])
      .where('account_id', '=', tenant.accountId)
      .where('listing_id', '=', listingId)
      .where('kind', '=', 'end')
      .execute();
  }

  const clock = (query: { timeZone?: string; clientId?: string } = {}, as = token) =>
    api.call('getPickupClock', {
      token: as,
      query: { timeZone: NEW_YORK, ...query },
    });

  const giveBack = (
    itemId: string,
    options: { key?: string; returnedOn?: string; as?: string; timeZone?: string } = {},
  ) =>
    api.call('returnItem', {
      token: options.as ?? token,
      params: { itemId },
      query: { timeZone: options.timeZone ?? NEW_YORK },
      body: options.returnedOn === undefined ? {} : { returnedOn: options.returnedOn },
      ...(options.key === undefined ? {} : { idempotencyKey: options.key }),
    });

  it('starts with no pickups and nothing to give back', async () => {
    const empty = await clock();
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({
      today: '2027-03-01',
      pickups: [],
      headsUp: [],
      giveBack: [],
      stillListed: [],
    });
  });

  // The clients and items the tests below share.
  let jane: Awaited<ReturnType<typeof newClient>>;
  let sam: Awaited<ReturnType<typeof newClient>>;
  let day90: Awaited<ReturnType<typeof newPickup>>;
  let day75: Awaited<ReturnType<typeof newPickup>>;
  let day74: Awaited<ReturnType<typeof newPickup>>;
  let fresh: Awaited<ReturnType<typeof newPickup>>;
  let coat: Awaited<ReturnType<typeof newItem>>;
  let scarf: Awaited<ReturnType<typeof newItem>>;
  let boots: Awaited<ReturnType<typeof newItem>>;
  let belt: Awaited<ReturnType<typeof newItem>>;
  let dress: Awaited<ReturnType<typeof newItem>>;
  let coatListing: string;

  describe('the clock', () => {
    beforeAll(async () => {
      jane = await newClient('Jane Roe', 'JR');
      sam = await newClient('Sam Poe', 'SP');
      day90 = await newPickup(jane.id, '2026-12-01');
      day75 = await newPickup(jane.id, '2026-12-16');
      day74 = await newPickup(sam.id, '2026-12-17');
      fresh = await newPickup(sam.id, '2027-03-01');
      const of = (clientId: string, pickupId: string) =>
        ({ ownership: 'client', clientId, pickupId }) as const;
      coat = await newItem('Wool coat', of(jane.id, day90.id)); // JR001, listed
      scarf = await newItem('Silk scarf', of(jane.id, day90.id)); // JR002, to list
      boots = await newItem('Leather boots', of(jane.id, day90.id)); // JR003, sold
      belt = await newItem('Woven belt', of(jane.id, day75.id)); // JR004, heads-up
      dress = await newItem('Linen dress', of(sam.id, day74.id)); // SP001, on time
      await newItem('My own jacket', { ownership: 'own' });
      coatListing = await listingOn(coat.id, 'poshmark');
      await setStatus(boots.id, 'sold');
    });

    it('gives each pickup its dates, its days left in words, and its items counted', async () => {
      const { body } = await clock();
      expect(body.today).toBe('2027-03-01');
      // The pickups that still need the seller, the soonest to go back first.
      expect(body.pickups.map((pickup) => pickup.id)).toEqual([
        day90.id,
        day75.id,
        day74.id,
        fresh.id,
      ]);
      expect(body.pickups[0]).toEqual({
        id: day90.id,
        client: { id: jane.id, number: 1, name: 'Jane Roe', codeLetters: 'JR', color: jane.color },
        pickedUpOn: '2026-12-01',
        finishListingBy: '2026-12-15',
        headsUpOn: '2027-02-14',
        goesBackOn: '2027-03-01',
        day: 90,
        daysLeft: 0,
        daysOver: 0,
        daysLeftLabel: 'Goes back today',
        stage: 'give_back',
        open: true,
        // One item was never listed, but its 90 days ended: it goes back, so nothing is late
        // to list any more.
        listingOverdue: false,
        tally: { items: 3, toList: 1, listed: 1, archived: 0, sold: 1, returned: 0, out: 2 },
      });
      expect(body.pickups[1]).toMatchObject({
        id: day75.id,
        finishListingBy: '2026-12-30',
        goesBackOn: '2027-03-16',
        day: 75,
        daysLeft: 15,
        daysLeftLabel: '15 days left',
        stage: 'heads_up',
        listingOverdue: true,
      });
      expect(body.pickups[2]).toMatchObject({ id: day74.id, day: 74, stage: 'selling' });
      // A bag collected today: nothing in it yet, two weeks to list it.
      expect(body.pickups[3]).toMatchObject({
        id: fresh.id,
        client: { number: 2 },
        finishListingBy: '2027-03-15',
        goesBackOn: '2027-05-30',
        day: 0,
        daysLeft: 90,
        daysLeftLabel: '90 days left',
        stage: 'listing',
        open: true,
        listingOverdue: false,
        tally: { items: 0, out: 0 },
      });
    });

    it('puts what did not sell by day 90 on the Give back list, and day 75 on the heads-up', async () => {
      const { body } = await clock();
      expect(body.giveBack.map((item) => item.clientCode)).toEqual(['JR001', 'JR002']);
      expect(body.giveBack[0]).toEqual({
        id: coat.id,
        sku: coat.sku,
        clientCode: 'JR001',
        title: 'Wool coat',
        listPrice: { amountCents: 2800, currency: 'USD' },
        status: 'listed',
        state: 'listed',
        stage: 'give_back',
        client: { id: jane.id, number: 1, name: 'Jane Roe', codeLetters: 'JR', color: jane.color },
        pickup: { id: day90.id, pickedUpOn: '2026-12-01' },
        goesBackOn: '2027-03-01',
        daysLeft: 0,
        daysOver: 0,
        daysLeftLabel: 'Goes back today',
        liveOn: ['poshmark'],
      });
      expect(body.giveBack[1]).toMatchObject({ state: 'to_list', liveOn: [] });
      // Day 75 exactly is on the heads-up; day 74 is not, and neither is the seller's own item.
      expect(body.headsUp.map((item) => item.clientCode)).toEqual(['JR004']);
      expect(body.headsUp[0]).toMatchObject({
        stage: 'heads_up',
        daysLeft: 15,
        daysLeftLabel: '15 days left',
        goesBackOn: '2027-03-16',
      });
      expect(body.stillListed).toEqual([]);
    });

    it("counts the days on the seller's own calendar, not the server's", async () => {
      // 05:30 UTC on 2027-03-01 is still February 28 in Los Angeles: day 89 there.
      api.clock.now = new Date('2027-03-01T05:30:00.000Z').getTime();
      try {
        const east = await clock({ timeZone: NEW_YORK });
        expect(east.body.today).toBe('2027-03-01');
        expect(east.body.giveBack.map((item) => item.clientCode)).toEqual(['JR001', 'JR002']);
        const west = await clock({ timeZone: 'America/Los_Angeles' });
        expect(west.body.today).toBe('2027-02-28');
        expect(west.body.giveBack).toEqual([]);
        expect(west.body.headsUp.map((item) => item.clientCode)).toEqual(['JR001', 'JR002']);
        expect(west.body.pickups[0]).toMatchObject({
          day: 89,
          daysLeft: 1,
          daysLeftLabel: '1 day left',
          stage: 'heads_up',
        });
        // Day 74 for the second pickup there: no heads-up yet.
        expect(west.body.pickups[1]).toMatchObject({ day: 74, stage: 'selling' });
      } finally {
        api.clock.now = NOW.getTime();
      }
    });

    it('narrows to one client', async () => {
      const { body } = await clock({ clientId: sam.id });
      expect(body.pickups.map((pickup) => pickup.id)).toEqual([day74.id, fresh.id]);
      expect(body.giveBack).toEqual([]);
      expect(body.headsUp).toEqual([]);
    });

    it('refuses a time zone it does not know', async () => {
      const unknown = await clock({ timeZone: 'Mars/Olympus_Mons' });
      expect(unknown.status).toBe(422);
      expect(fieldsOf(unknown)).toEqual(['timeZone']);
    });

    it("shows one pickup's items: still out first, then sold", async () => {
      const detail = await api.call('getPickupClockPickup', {
        token,
        params: { pickupId: day90.id },
        query: { timeZone: NEW_YORK },
      });
      expect(detail.status).toBe(200);
      expect(detail.body.today).toBe('2027-03-01');
      expect(detail.body.pickup).toMatchObject({ id: day90.id, stage: 'give_back' });
      expect(
        detail.body.items.map((item) => [
          item.clientCode,
          item.state,
          item.stage,
          item.daysLeftLabel,
        ]),
      ).toEqual([
        ['JR001', 'listed', 'give_back', 'Goes back today'],
        ['JR002', 'to_list', 'give_back', 'Goes back today'],
        ['JR003', 'sold', 'done', 'Sold'],
      ]);
    });

    it("keeps another account's pickups out of reach", async () => {
      const theirs = await clock({}, strangerToken);
      expect(theirs.body).toMatchObject({ pickups: [], giveBack: [], headsUp: [] });
      const client = await clock({ clientId: jane.id }, strangerToken);
      expect(client.status).toBe(404);
      const pickup = await api.call('getPickupClockPickup', {
        token: strangerToken,
        params: { pickupId: day90.id },
        query: { timeZone: NEW_YORK },
      });
      expect(pickup.status).toBe(404);
      const returned = await giveBack(coat.id, { as: strangerToken });
      expect(returned.status).toBe(404);
      const undone = await api.call('undoItemReturn', {
        token: strangerToken,
        params: { itemId: coat.id },
      });
      expect(undone.status).toBe(404);
    });
  });

  describe("Today's cards", () => {
    const today = (timeZone?: string) =>
      api.call('getToday', { token, query: timeZone === undefined ? {} : { timeZone } });

    it('says what to give back, what to push once more, and what is still to list', async () => {
      const { body } = await today(NEW_YORK);
      const cards = body.cards.filter((card) => card.pickup !== undefined);
      expect(cards.map((card) => [card.kind, card.urgency, card.title])).toEqual([
        ['give_back', 'high', 'Give back 2 items to Client 1'],
        ['finish_listing', 'high', "1 of Client 2's items still to list"],
        ['pickup_heads_up', 'normal', "Client 1's items go back in 15 days"],
      ]);
      expect(cards[0]).toEqual({
        id: `give_back:${day90.id}`,
        kind: 'give_back',
        urgency: 'high',
        title: 'Give back 2 items to Client 1',
        detail:
          'Their 90 days end today. Mark each one returned when you hand it back, and its listing comes down.',
        action: { label: 'Open Give back list', destination: 'pickups', clientId: jane.id },
        pickup: {
          pickupId: day90.id,
          clientId: jane.id,
          clientNumber: 1,
          clientColor: jane.color,
          pickedUpOn: '2026-12-01',
          finishListingBy: '2026-12-15',
          goesBackOn: '2027-03-01',
          daysLeft: 0,
          itemCount: 2,
        },
      });
      expect(cards[1]).toMatchObject({
        detail: 'The 2 weeks to list this pickup ended 60 days ago.',
        action: { label: 'Open pickup', destination: 'pickups', clientId: sam.id },
        pickup: { pickupId: day74.id, itemCount: 1 },
      });
      expect(cards[2]).toMatchObject({
        detail: "1 hasn't sold. Drop its price or push it once more. 1 is not listed yet.",
        pickup: { pickupId: day75.id, daysLeft: 15, itemCount: 1 },
      });
    });

    it("reads the day in the seller's time zone, and without one in the zone their setting keeps", async () => {
      api.clock.now = new Date('2027-03-01T05:30:00.000Z').getTime();
      try {
        const kinds = async (timeZone?: string) =>
          (await today(timeZone)).body.cards.flatMap((card) =>
            card.pickup?.pickupId === day90.id ? [card.kind] : [],
          );
        expect(await kinds(NEW_YORK)).toEqual(['give_back']);
        expect(await kinds('America/Los_Angeles')).toEqual(['pickup_heads_up']);
        // No zone sent and none saved: UTC, where it is already March 1.
        expect(await kinds()).toEqual(['give_back']);
        const saved = await api.call('replaceTodaySettings', {
          token,
          body: { enabled: true, time: '08:00', timeZone: 'America/Los_Angeles' },
        });
        expect(saved.status).toBe(200);
        expect(await kinds()).toEqual(['pickup_heads_up']);
      } finally {
        api.clock.now = NOW.getTime();
      }
    });

    it('refuses a time zone it does not know', async () => {
      const unknown = await today('Mars/Olympus_Mons');
      expect(unknown.status).toBe(422);
      expect(fieldsOf(unknown)).toEqual(['timeZone']);
    });
  });

  describe('giving an item back', () => {
    it('records the day and ends its listing through End listing', async () => {
      const returned = await giveBack(coat.id, { key: 'return-coat' });
      expect(returned.status).toBe(200);
      expect(returned.body).toMatchObject({ itemId: coat.id, returnedOn: '2027-03-01' });
      expect(returned.body.listings).toHaveLength(1);
      const [listing] = returned.body.listings;
      expect(listing).toMatchObject({
        listingId: coatListing,
        marketplace: 'poshmark',
        outcome: 'ending',
        // Poshmark is assisted here: the seller ends it, and only they can say it is done.
        message: 'End its Poshmark listing yourself: the step is waiting in Tasks.',
      });
      const operations = await endOperations(coatListing);
      expect(operations).toEqual([
        { id: listing?.operationId, kind: 'end', status: 'queued', origin: 'user' },
      ]);

      const item = await api.call('getItem', { token, params: { itemId: coat.id } });
      expect(item.body.returnedOn).toBe('2027-03-01');
      const history = await api.db
        .selectFrom('audit_log')
        .select(['action', 'changes'])
        .where('item_id', '=', coat.id)
        .where('action', 'in', ['item.returned', 'listing.end_requested'])
        .orderBy('created_at')
        .orderBy('action')
        .execute();
      expect(history.map((entry) => entry.action).toSorted()).toEqual([
        'item.returned',
        'listing.end_requested',
      ]);
      // The history names the client by number and code, never by name.
      expect(history.find((entry) => entry.action === 'item.returned')?.changes).toEqual({
        returnedOn: '2027-03-01',
        clientNumber: 1,
        clientCode: 'JR001',
      });
      expect(
        history.find((entry) => entry.action === 'listing.end_requested')?.changes,
      ).toMatchObject({
        listingId: coatListing,
        reason: 'not_available',
      });
    });

    it('replays a retry instead of ending the listing twice', async () => {
      const again = await giveBack(coat.id, { key: 'return-coat' });
      expect(again.status).toBe(200);
      expect(again.body.listings[0]?.outcome).toBe('ending');
      expect(await endOperations(coatListing)).toHaveLength(1);
    });

    it('takes the item off the Give back list and counts it as returned', async () => {
      const { body } = await clock({ clientId: jane.id });
      expect(body.giveBack.map((item) => item.clientCode)).toEqual(['JR002']);
      expect(body.pickups[0]?.tally).toEqual({
        items: 3,
        toList: 1,
        listed: 0,
        archived: 0,
        sold: 1,
        returned: 1,
        out: 1,
      });
      // Its listing is still up until the seller ends it, so it is named until then.
      expect(body.stillListed.map((item) => [item.clientCode, item.state, item.liveOn])).toEqual([
        ['JR001', 'returned', ['poshmark']],
      ]);
      expect(body.stillListed[0]).toMatchObject({
        stage: 'done',
        daysLeftLabel: 'Returned',
        returnedOn: '2027-03-01',
      });
    });

    it('keeps the day of a first return, and does nothing more once the listing is ending', async () => {
      const second = await giveBack(coat.id, { returnedOn: '2027-02-20' });
      expect(second.status).toBe(200);
      expect(second.body.returnedOn).toBe('2027-03-01');
      // The first End listing is still under way: one change at a time, so the listing is
      // named as still up, never as down.
      expect(second.body.listings).toEqual([
        expect.objectContaining({ listingId: coatListing, outcome: 'left_up' }),
      ]);
      expect(await endOperations(coatListing)).toHaveLength(1);
    });

    it('gives back an item with no listing, on the day the seller names', async () => {
      const returned = await giveBack(scarf.id, { returnedOn: '2027-02-27' });
      expect(returned.status).toBe(200);
      expect(returned.body).toEqual({ itemId: scarf.id, returnedOn: '2027-02-27', listings: [] });
      const { body } = await clock({ clientId: jane.id });
      expect(body.giveBack).toEqual([]);
      // Everything of the pickup sold or went back: it is finished, and listed after the open one.
      expect(body.pickups.map((pickup) => [pickup.id, pickup.open])).toEqual([
        [day75.id, true],
        [day90.id, false],
      ]);
    });

    it('leaves a read-only account alone and says the listing is still up', async () => {
      const connection = await api.db
        .insertInto('marketplace_connection')
        .values({
          account_id: tenant.accountId,
          marketplace: 'depop',
          mode: 'assisted',
          read_only: true,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const listingId = await listingOn(belt.id, 'depop', { connectionId: connection.id });

      const returned = await giveBack(belt.id);
      expect(returned.status).toBe(200);
      expect(returned.body.returnedOn).toBe('2027-03-01');
      expect(returned.body.listings).toEqual([
        {
          listingId,
          marketplace: 'depop',
          outcome: 'left_up',
          statusDisplay: { tone: 'action_needed', label: 'Still up on Depop' },
          message: expect.stringMatching(
            /^Your Depop account is read only, so Listora won't change anything on it\..* Until then, take this listing down in the Depop app\.$/,
          ) as string,
        },
      ]);
      // Nothing was queued for the read-only account.
      expect(await endOperations(listingId)).toEqual([]);
      const { body } = await clock({ clientId: jane.id });
      expect(body.stillListed.map((item) => item.clientCode)).toContain('JR004');

      // Once the seller lets Listora change the account, taking it down again works.
      await api.db
        .updateTable('marketplace_connection')
        .set({ read_only: false })
        .where('id', '=', connection.id)
        .execute();
      const again = await giveBack(belt.id);
      expect(again.body.listings).toEqual([
        expect.objectContaining({ listingId, outcome: 'ending' }),
      ]);
      expect(await endOperations(listingId)).toHaveLength(1);
    });

    it('refuses an item that sold, one that is not a client’s, and a day that cannot be', async () => {
      const sold = await giveBack(boots.id);
      expect(sold.status).toBe(409);
      expect(sold.body).toMatchObject({
        error: {
          code: 'invalid_state_transition',
          message: 'JR003 sold, so there is nothing to give back.',
        },
      });
      const own = await newItem('My own scarf', { ownership: 'own' });
      const notClients = await giveBack(own.id);
      expect(notClients.status).toBe(409);
      expect(notClients.body).toMatchObject({
        error: { message: "Only a client's item can be given back. This one is not a client's." },
      });

      const tomorrow = await giveBack(dress.id, { returnedOn: '2027-03-02' });
      expect(tomorrow.status).toBe(422);
      expect(fieldsOf(tomorrow)).toEqual(['returnedOn']);
      const beforePickup = await giveBack(dress.id, { returnedOn: '2026-12-16' });
      expect(beforePickup.status).toBe(422);
      expect(fieldsOf(beforePickup)).toEqual(['returnedOn']);
      const zone = await giveBack(dress.id, { timeZone: 'Mars/Olympus_Mons' });
      expect(zone.status).toBe(422);
      const untouched = await api.call('getItem', { token, params: { itemId: dress.id } });
      expect(untouched.body.returnedOn).toBeUndefined();
    });

    it('never lists a returned item again, until the return is undone', async () => {
      const early = await giveBack(dress.id, { returnedOn: '2027-02-10' });
      expect(early.status).toBe(200);
      const create = () =>
        api.call('createListing', {
          token,
          params: { itemId: dress.id },
          body: { marketplace: 'poshmark', variant: VARIANT },
        });
      const refused = await create();
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({
        error: {
          code: 'invalid_state_transition',
          message: "SP001 was given back to its client, so it can't be listed.",
        },
      });

      const undone = await api.call('undoItemReturn', { token, params: { itemId: dress.id } });
      expect(undone.status).toBe(204);
      const item = await api.call('getItem', { token, params: { itemId: dress.id } });
      expect(item.body.returnedOn).toBeUndefined();
      // Undoing what was not returned changes nothing.
      const twice = await api.call('undoItemReturn', { token, params: { itemId: dress.id } });
      expect(twice.status).toBe(204);
      const history = await api.db
        .selectFrom('audit_log')
        .select('action')
        .where('item_id', '=', dress.id)
        .where('action', 'in', ['item.returned', 'item.return_undone'])
        .execute();
      expect(history.map((entry) => entry.action).toSorted()).toEqual([
        'item.return_undone',
        'item.returned',
      ]);

      const listed = await create();
      expect(listed.status).toBe(201);
      const { body } = await clock({ clientId: sam.id });
      expect(body.pickups[0]?.tally).toMatchObject({ returned: 0, out: 1 });
    });
  });

  describe('past day 90', () => {
    it('counts the days it is overdue, on the pickup and on each item', async () => {
      const lee = await newClient('Lee Fox', 'LF');
      const late = await newPickup(lee.id, '2026-11-28');
      await newItem('Corduroy jacket', {
        ownership: 'client',
        clientId: lee.id,
        pickupId: late.id,
      });
      const { body } = await clock({ clientId: lee.id });
      expect(body.pickups).toEqual([
        expect.objectContaining({
          goesBackOn: '2027-02-26',
          day: 93,
          daysLeft: 0,
          daysOver: 3,
          daysLeftLabel: 'Due back 3 days ago',
          stage: 'give_back',
        }),
      ]);
      expect(body.giveBack).toEqual([
        expect.objectContaining({
          clientCode: 'LF001',
          daysOver: 3,
          daysLeftLabel: 'Due back 3 days ago',
        }),
      ]);
      const today = await api.call('getToday', { token, query: { timeZone: NEW_YORK } });
      expect(today.body.cards.find((card) => card.pickup?.pickupId === late.id)).toMatchObject({
        kind: 'give_back',
        title: 'Give back 1 item to Client 3',
        detail:
          'Its 90 days ended 3 days ago. Mark it returned when you hand it back, and its listing comes down.',
      });
    });
  });
});
