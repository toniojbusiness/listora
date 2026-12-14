/**
 * Client updates against a real Postgres (docs/features/client-updates.md): the update written
 * from a client's sales, statement, and items; the way it goes to them; the sent log; who is
 * due; and other accounts kept out. Every client, item, and amount is invented.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'updates.owner@example.com';
const STRANGER = 'updates.stranger@example.com';
const NEW_YORK = 'America/New_York';
const ZONE = { timeZone: NEW_YORK };
/** The seller's today: Sunday, December 13, 2026 in New York. */
const NOW = Date.parse('2026-12-13T20:00:00Z');

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('client updates (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  let strangerToken: string;
  let letters = 0;
  let order = 0;

  beforeAll(async () => {
    api = await createTestApi('client_updates');
    token = await api.signIn(OWNER);
    accountId = (await api.tenantOf(OWNER)).accountId;
    strangerToken = await api.signIn(STRANGER);
    const named = await api.call('replaceProfile', { token, body: { displayName: 'Sam Rivera' } });
    expect(named.status).toBe(200);
  });

  beforeEach(() => {
    api.clock.now = NOW;
  });

  /** Moves the seller's clock to `at` and signs in again: a session does not outlast days. */
  async function later(at: string, email = OWNER): Promise<string> {
    api.clock.now = Date.parse(at);
    return api.signIn(email);
  }

  afterAll(async () => {
    await api.close();
  });

  /**
   * A client with letters of its own (AA, AB, ...), added on an invented day so that nothing
   * here depends on the day the test runs.
   */
  async function client(
    name: string,
    profile: {
      phone?: string;
      email?: string;
      updateCadence?: 'weekly' | 'before_payday';
      since?: string;
    } = {},
    as = token,
  ) {
    const codeLetters = `${String.fromCharCode(65 + Math.floor(letters / 26))}${String.fromCharCode(65 + (letters % 26))}`;
    letters += 1;
    const { since = '2026-09-01T15:00:00Z', ...contact } = profile;
    const created = await api.call('createClient', {
      token: as,
      body: {
        name,
        codeLetters,
        payoutMethod: { label: 'Venmo', handle: '@invented' },
        ...contact,
      },
    });
    expect(created.status).toBe(201);
    await sql`update client set created_at = ${new Date(since)} where id = ${created.body.id}`.execute(
      api.db,
    );
    return created.body;
  }

  async function pickup(clientId: string, pickedUpOn: string) {
    const created = await api.call('createClientPickup', {
      token,
      params: { clientId },
      body: { pickedUpOn },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  /** A client's item, in a pickup when one is named, with the status the test needs. */
  async function item(
    clientId: string,
    title: string,
    options: { pickupId?: string; status?: 'draft' | 'ready' | 'listed' | 'sold' } = {},
  ) {
    const created = await api.call('createItem', {
      token,
      body: {
        details: { title },
        owner: {
          ownership: 'client',
          clientId,
          ...(options.pickupId === undefined ? {} : { pickupId: options.pickupId }),
        },
      },
    });
    expect(created.status).toBe(201);
    if (options.status !== undefined && options.status !== 'draft') {
      await api.db
        .updateTable('inventory_item')
        .set({ status: options.status })
        .where('id', '=', created.body.id)
        .execute();
    }
    return created.body;
  }

  /** A sale of one item, as the intake leaves it; the fee is the marketplace's own unless estimated. */
  async function sale(options: {
    itemId: string;
    soldAt: string;
    priceCents: number;
    feeCents: number;
    estimated?: boolean;
  }): Promise<string> {
    const soldAt = new Date(options.soldAt);
    order += 1;
    const row = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        external_order_id: `invented-update-order-${String(order)}`,
        sold_at: soldAt,
        shipping_charged_cents: 0,
        shipping_cost_cents: null,
        detection_source: 'manual',
        status: 'confirmed',
        confirmed_at: soldAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: accountId,
        sale_id: row.id,
        marketplace: 'depop',
        item_id: options.itemId,
        sale_price_cents: options.priceCents,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: accountId,
        sale_id: row.id,
        kind: 'marketplace',
        amount_cents: options.feeCents,
        source: options.estimated === true ? 'estimated' : 'actual',
      })
      .execute();
    await api.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', '=', options.itemId)
      .execute();
    return row.id;
  }

  const update = (clientId: string, as = token) =>
    api.call('getClientUpdate', { token: as, params: { clientId }, query: ZONE });

  const list = (as = token) => api.call('listClientUpdates', { token: as, query: ZONE });

  const sent = (clientId: string, via: 'text' | 'email' | 'other', as = token) =>
    api.call('recordClientUpdateSent', {
      token: as,
      params: { clientId },
      query: ZONE,
      body: { via },
    });

  const setChannel = (clientId: string, channel: 'text' | 'email', as = token) =>
    api.call('setClientUpdateChannel', {
      token: as,
      params: { clientId },
      query: ZONE,
      body: { channel },
    });

  describe('the update written for a client', () => {
    it('says what sold, the share, what is listed, and what is due back, as a text and an email', async () => {
      const jane = await client('Jane Roe', {
        phone: '+1 555 010 0199',
        email: 'jane.roe@example.com',
        updateCadence: 'weekly',
      });
      // Picked up 80 days before December 13: its unsold items go back on December 23.
      const bag = await pickup(jane.id, '2026-09-24');
      const coat = await item(jane.id, 'Invented wool coat', { pickupId: bag.id });
      await item(jane.id, 'Invented scarf', { pickupId: bag.id, status: 'listed' });
      await item(jane.id, 'Invented boots', { pickupId: bag.id, status: 'listed' });
      await item(jane.id, 'Invented hat', { pickupId: bag.id, status: 'ready' });
      await sale({
        itemId: coat.id,
        soldAt: '2026-12-03T15:00:00Z',
        priceCents: 100_00,
        feeCents: 10_00,
      });

      const result = await update(jane.id);
      expect(result.status).toBe(200);
      const text = [
        "Hi Jane, here's this week's update on your items.",
        '',
        'Sold so far: 1',
        '- Invented wool coat, $100.00',
        'Your share so far: $36.00',
        '',
        'Listed now: 2',
        'Not listed yet: 1',
        'Due back soon: 3 items on Dec 23',
      ].join('\n');
      expect(result.body).toEqual({
        client: {
          id: jane.id,
          number: jane.number,
          name: 'Jane Roe',
          codeLetters: jane.codeLetters,
          color: jane.color,
        },
        cadence: 'weekly',
        // Added on September 1 and never sent one: due since September 8.
        due: { due: true, dueOn: '2026-09-08', label: 'Due 96 days ago' },
        summary: '2 listed, 1 sold, $36.00 owed',
        channel: 'text',
        reach: [
          { channel: 'text', address: '+1 555 010 0199' },
          { channel: 'email', address: 'jane.roe@example.com' },
        ],
        text,
        email: {
          subject: 'Update on your items, Dec 13',
          body: [
            "Hi Jane, here's this week's update on your items.",
            '',
            'Sold so far: 1',
            `- Invented wool coat (${coat.clientCode ?? ''}), sold Dec 3 for $100.00`,
            'Your share so far: $36.00',
            '',
            'Listed now: 2',
            'Not listed yet: 1',
            'Due back soon: 3 items on Dec 23',
            '',
            'Thanks,',
            'Sam Rivera',
          ].join('\n'),
        },
        facts: {
          soldCount: 1,
          returnedCount: 0,
          owed: usd(36_00),
          owedEstimated: false,
          listedCount: 2,
          toListCount: 1,
          dueBackNowCount: 0,
          dueBackSoonCount: 3,
          dueBackSoonOn: '2026-12-23',
        },
        sent: [],
      });
    });

    it('owes what the statement owes, "about" while a fee is an estimate, and less after a payout', async () => {
      const jane = await client('Jane Roe', { phone: '+1 555 010 0100' });
      const coat = await item(jane.id, 'Invented coat');
      const dress = await item(jane.id, 'Invented dress');
      await sale({
        itemId: coat.id,
        soldAt: '2026-11-20T15:00:00Z',
        priceCents: 100_00,
        feeCents: 10_00,
      });
      const estimated = await sale({
        itemId: dress.id,
        soldAt: '2026-12-02T15:00:00Z',
        priceCents: 50_00,
        feeCents: 5_00,
        estimated: true,
      });

      const before = await update(jane.id);
      expect(before.body.facts).toMatchObject({
        soldCount: 2,
        owed: usd(54_00),
        owedEstimated: true,
      });
      expect(before.body.text).toContain(
        "Your share so far: about $54.00 (final once the site's fees are in)",
      );
      expect(before.body.summary).toBe('0 listed, 2 sold, about $54.00 owed');
      const statement = await api.call('getClientStatement', {
        token,
        params: { clientId: jane.id, month: '2026-12' },
        query: ZONE,
      });
      expect(statement.body.totals.clientTotal).toEqual(before.body.facts.owed);

      // The seller types the payout the site showed, then pays the statement: nothing is owed,
      // and the update says so since that payout.
      const typed = await api.call('setSaleSitePayout', {
        token,
        params: { saleId: estimated },
        query: ZONE,
        body: { payout: usd(45_00) },
      });
      expect(typed.status).toBe(200);
      const paid = await api.call('payClientStatement', {
        token,
        params: { clientId: jane.id, month: '2026-12' },
        body: { paidOn: '2026-12-13', ...ZONE, expectedTotal: usd(54_00) },
      });
      expect(paid.status).toBe(201);
      const after = await update(jane.id);
      expect(after.body.facts).toMatchObject({
        soldCount: 0,
        owed: usd(0),
        owedEstimated: false,
        lastPaidOn: '2026-12-13',
      });
      expect(after.body.text).toContain('Nothing has sold since your last payout.');
      expect(after.body.text).not.toContain('Your share');
    });

    it('counts an item whose 90 days are over as due back now, until it is given back', async () => {
      const jane = await client('Jane Roe');
      const old = await pickup(jane.id, '2026-09-14');
      const kept = await item(jane.id, 'Invented vest', { pickupId: old.id, status: 'listed' });
      await item(jane.id, 'Invented belt', { pickupId: old.id, status: 'listed' });

      const before = await update(jane.id);
      expect(before.body.facts).toMatchObject({ dueBackNowCount: 2, dueBackSoonCount: 0 });
      expect(before.body.text).toContain('Due back to you now: 2 items (their 90 days are up)');
      expect(before.body.summary).toBe('2 listed, 0 sold, 2 due back');

      await api.db
        .updateTable('inventory_item')
        .set({ returned_on: '2026-12-13' })
        .where('id', '=', kept.id)
        .execute();
      const after = await update(jane.id);
      expect(after.body.facts).toMatchObject({ dueBackNowCount: 1, listedCount: 1 });
    });

    it('counts days in the time zone asked for, and refuses one it does not know', async () => {
      const jane = await client('Jane Roe', { updateCadence: 'weekly' });
      await item(jane.id, 'Invented shirt', { status: 'listed' });
      // 03:00 UTC on December 14 is still December 13 in New York, and already the 14th in Paris.
      api.clock.now = Date.parse('2026-12-14T03:00:00Z');
      expect((await update(jane.id)).body.email.subject).toBe('Update on your items, Dec 13');
      const paris = await api.call('getClientUpdate', {
        token,
        params: { clientId: jane.id },
        query: { timeZone: 'Europe/Paris' },
      });
      expect(paris.body.email.subject).toBe('Update on your items, Dec 14');
      const unknown = await api.call('getClientUpdate', {
        token,
        params: { clientId: jane.id },
        query: { timeZone: 'Mars/Olympus' },
      });
      expect(unknown.status).toBe(422);
      expect(fieldsOf(unknown)).toEqual(['timeZone']);
    });
  });

  describe('how the update goes to a client', () => {
    it('is a text when they have a phone number, else an email, else only a copy', async () => {
      const both = await client('Both Ways', {
        phone: '+1 555 010 0101',
        email: 'both@example.com',
      });
      const mail = await client('Mail Only', { email: 'mail.only@example.com' });
      const none = await client('No Contact');
      expect((await update(both.id)).body.channel).toBe('text');
      const mailUpdate = await update(mail.id);
      expect(mailUpdate.body.channel).toBe('email');
      expect(mailUpdate.body.reach).toEqual([
        { channel: 'email', address: 'mail.only@example.com' },
      ]);
      const noneUpdate = await update(none.id);
      expect(noneUpdate.body).not.toHaveProperty('channel');
      expect(noneUpdate.body.reach).toEqual([]);
      // The words are there all the same, for Copy.
      expect(noneUpdate.body.text).toContain('Hi No,');
    });

    it('keeps the way the seller chose, and refuses one the profile cannot reach', async () => {
      const both = await client('Both Ways', {
        phone: '+1 555 010 0102',
        email: 'both.ways@example.com',
      });
      const chosen = await setChannel(both.id, 'email');
      expect(chosen.status).toBe(200);
      expect(chosen.body.channel).toBe('email');
      expect((await update(both.id)).body.channel).toBe('email');
      const listed = (await list()).body.data.find((row) => row.client.id === both.id);
      expect(listed?.channel).toBe('email');
      // Chosen again, it is replaced, not added.
      expect((await setChannel(both.id, 'text')).body.channel).toBe('text');

      const mail = await client('Mail Only', { email: 'only.mail@example.com' });
      const refused = await setChannel(mail.id, 'text');
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual(['channel']);
      expect(refused.error.message).toBe(
        `Client ${String(mail.number)} has no phone number. Add one on their profile first.`,
      );
      const unknown = await api.call('setClientUpdateChannel', {
        token,
        params: { clientId: mail.id },
        query: ZONE,
        body: { channel: 'carrier_pigeon' },
      });
      expect(unknown.status).toBe(422);
    });

    it('falls back when the chosen address leaves the profile, and comes back with it', async () => {
      const both = await client('Both Ways', {
        phone: '+1 555 010 0103',
        email: 'ways.both@example.com',
      });
      await setChannel(both.id, 'email');
      const replace = (email?: string) =>
        api.call('replaceClient', {
          token,
          params: { clientId: both.id },
          body: {
            name: both.name,
            codeLetters: both.codeLetters,
            color: both.color,
            updateCadence: 'weekly',
            phone: '+1 555 010 0103',
            ...(email === undefined ? {} : { email }),
          },
        });
      expect((await replace()).status).toBe(200);
      expect((await update(both.id)).body.channel).toBe('text');
      expect((await replace('ways.both@example.com')).status).toBe(200);
      expect((await update(both.id)).body.channel).toBe('email');
    });
  });

  describe('the sent log', () => {
    it('records the day and the way, settles the due update, and can be undone', async () => {
      const jane = await client('Jane Roe', { phone: '+1 555 010 0104', updateCadence: 'weekly' });
      await item(jane.id, 'Invented skirt', { status: 'listed' });
      expect((await update(jane.id)).body.due.due).toBe(true);

      const recorded = await sent(jane.id, 'text');
      expect(recorded.status).toBe(201);
      expect(recorded.body.due).toEqual({
        due: false,
        dueOn: '2026-12-20',
        label: 'Next due Dec 20',
      });
      expect(recorded.body.sent).toHaveLength(1);
      const line = recorded.body.sent[0];
      expect(line).toMatchObject({ sentOn: '2026-12-13', via: 'text' });

      // A week later it is due again; a second line goes on top of the log.
      const nextWeek = await later('2026-12-20T20:00:00Z');
      expect((await update(jane.id, nextWeek)).body.due).toMatchObject({
        due: true,
        label: 'Due today',
      });
      const again = await sent(jane.id, 'other', nextWeek);
      expect(again.body.sent.map((entry) => [entry.sentOn, entry.via])).toEqual([
        ['2026-12-20', 'other'],
        ['2026-12-13', 'text'],
      ]);
      const listed = (await list(nextWeek)).body.data.find((row) => row.client.id === jane.id);
      expect(listed?.lastSent).toMatchObject({ sentOn: '2026-12-20', via: 'other' });

      // Marked by mistake: taking the line off makes the update due as if it never went.
      const latest = again.body.sent[0];
      const undone = await api.call('deleteClientUpdateSent', {
        token: nextWeek,
        params: { clientId: jane.id, sentId: latest?.id ?? '' },
      });
      expect(undone.status).toBe(204);
      const after = await update(jane.id, nextWeek);
      expect(after.body.due.due).toBe(true);
      expect(after.body.sent).toHaveLength(1);
      // The same line twice is gone the second time.
      expect(
        (
          await api.call('deleteClientUpdateSent', {
            token: nextWeek,
            params: { clientId: jane.id, sentId: latest?.id ?? '' },
          })
        ).status,
      ).toBe(404);
    });

    it('adds one line for a request sent twice with the same key', async () => {
      const jane = await client('Jane Roe', { email: 'jane.twice@example.com' });
      const request = {
        token,
        params: { clientId: jane.id },
        query: ZONE,
        body: { via: 'email' },
        idempotencyKey: '0190a8f0-0000-7000-8000-00000000c1d7',
      };
      const first = await api.call('recordClientUpdateSent', request);
      const second = await api.call('recordClientUpdateSent', request);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect((await update(jane.id)).body.sent).toHaveLength(1);
    });

    it('keeps the day and the way and none of the words', async () => {
      const jane = await client('Jane Roe', { phone: '+1 555 010 0105' });
      await sent(jane.id, 'text');
      const rows = await api.db
        .selectFrom('client_update_sent')
        .selectAll()
        .where('client_id', '=', jane.id)
        .execute();
      expect(rows).toHaveLength(1);
      expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
        'account_id',
        'client_id',
        'created_at',
        'id',
        'sent_on',
        'via',
      ]);
    });

    it('refuses a way it does not know, and goes with its client', async () => {
      const jane = await client('Jane Roe', { email: 'jane.gone@example.com' });
      const unknown = await api.call('recordClientUpdateSent', {
        token,
        params: { clientId: jane.id },
        query: ZONE,
        body: { via: 'fax' },
      });
      expect(unknown.status).toBe(422);
      expect((await sent(jane.id, 'other')).status).toBe(201);
      expect((await setChannel(jane.id, 'email')).status).toBe(200);

      // A client with no item can be deleted; their log and their chosen way go with them.
      const deleted = await api.call('deleteClient', { token, params: { clientId: jane.id } });
      expect(deleted.status).toBe(204);
      for (const table of ['client_update_sent', 'client_update_preference'] as const) {
        const left = await api.db
          .selectFrom(table)
          .select('client_id')
          .where('client_id', '=', jane.id)
          .execute();
        expect(left).toEqual([]);
      }
    });
  });

  describe('who is due an update', () => {
    it('lists the due clients first, the longest due on top, and counts them', async () => {
      const ownToken = await api.signIn('updates.list@example.com');
      const ownAccount = (await api.tenantOf('updates.list@example.com')).accountId;
      const make = async (
        name: string,
        updateCadence: 'weekly' | 'before_payday',
        since: string,
        withItem = true,
      ) => {
        const made = await client(name, { updateCadence, since }, ownToken);
        if (withItem) {
          const created = await api.call('createItem', {
            token: ownToken,
            body: {
              details: { title: `Invented item of ${name}` },
              owner: { ownership: 'client', clientId: made.id },
            },
          });
          expect(created.status).toBe(201);
        }
        return made;
      };
      // Sunday, December 13: the weekly clients added on the 1st and the 4th are due; the one
      // added on the 10th is not yet; the before-payday ones wait for the last week.
      const fourth = await make('Weekly Fourth', 'weekly', '2026-12-04T15:00:00Z');
      const first = await make('Weekly First', 'weekly', '2026-12-01T15:00:00Z');
      const tenth = await make('Weekly Tenth', 'weekly', '2026-12-10T15:00:00Z');
      const monthly = await make('Monthly', 'before_payday', '2026-12-01T15:00:00Z');
      const empty = await make('Empty', 'weekly', '2026-11-01T15:00:00Z', false);
      expect(ownAccount).not.toBe(accountId);

      const listed = await api.call('listClientUpdates', { token: ownToken, query: ZONE });
      expect(listed.status).toBe(200);
      expect(listed.body.dueCount).toBe(2);
      expect(
        listed.body.data.map((row) => [row.client.id, row.due.due, row.due.label, row.summary]),
      ).toEqual([
        [first.id, true, 'Due 5 days ago', '0 listed, 0 sold'],
        [fourth.id, true, 'Due 2 days ago', '0 listed, 0 sold'],
        [tenth.id, false, 'Next due Dec 17', '0 listed, 0 sold'],
        [monthly.id, false, 'Next due Dec 25', '0 listed, 0 sold'],
        [empty.id, false, 'No items yet', '0 listed, 0 sold'],
      ]);
      expect(listed.body.data[0]).not.toHaveProperty('lastSent');
      expect(listed.body.data[0]).not.toHaveProperty('channel');

      // Christmas Day: the last week of December began, so the before-payday client is due.
      const christmasToken = await later('2026-12-25T20:00:00Z', 'updates.list@example.com');
      const christmas = await api.call('listClientUpdates', {
        token: christmasToken,
        query: ZONE,
      });
      expect(christmas.body.dueCount).toBe(4);
      expect(christmas.body.data.find((row) => row.client.id === monthly.id)?.due).toEqual({
        due: true,
        dueOn: '2026-12-25',
        label: 'Due today',
      });
    });

    it('stops asking for a before-payday update once that month is paid', async () => {
      const jane = await client('Jane Roe', {
        updateCadence: 'before_payday',
        since: '2026-10-01T15:00:00Z',
      });
      const coat = await item(jane.id, 'Invented coat');
      await sale({
        itemId: coat.id,
        soldAt: '2026-11-20T15:00:00Z',
        priceCents: 100_00,
        feeCents: 10_00,
      });
      // December 13, November's update never sent and November not paid: still due.
      expect((await update(jane.id)).body.due).toEqual({
        due: true,
        dueOn: '2026-11-24',
        label: 'Due 19 days ago',
      });
      expect((await update(jane.id)).body.text).toContain("I'll send it by Venmo.");
      const paid = await api.call('payClientStatement', {
        token,
        params: { clientId: jane.id, month: '2026-11' },
        body: { paidOn: '2026-12-13', ...ZONE, expectedTotal: usd(36_00) },
      });
      expect(paid.status).toBe(201);
      expect((await update(jane.id)).body.due).toEqual({
        due: false,
        dueOn: '2026-12-25',
        label: 'Next due Dec 25',
      });
    });
  });

  describe('other accounts', () => {
    it("cannot read, change, or log another account's client update", async () => {
      const jane = await client('Jane Roe', { phone: '+1 555 010 0106' });
      const line = (await sent(jane.id, 'text')).body.sent[0];
      expect((await update(jane.id, strangerToken)).status).toBe(404);
      expect((await setChannel(jane.id, 'text', strangerToken)).status).toBe(404);
      expect((await sent(jane.id, 'text', strangerToken)).status).toBe(404);
      expect(
        (
          await api.call('deleteClientUpdateSent', {
            token: strangerToken,
            params: { clientId: jane.id, sentId: line?.id ?? '' },
          })
        ).status,
      ).toBe(404);
      expect((await list(strangerToken)).body).toEqual({ data: [], dueCount: 0 });
      expect((await update(jane.id)).body.sent).toHaveLength(1);
      expect((await api.call('listClientUpdates', { query: ZONE })).status).toBe(401);
    });

    it("cannot take a line off one client's log through another client", async () => {
      const jane = await client('Jane Roe');
      const sam = await client('Sam Poe');
      const line = (await sent(jane.id, 'other')).body.sent[0];
      const wrong = await api.call('deleteClientUpdateSent', {
        token,
        params: { clientId: sam.id, sentId: line?.id ?? '' },
      });
      expect(wrong.status).toBe(404);
      expect((await update(jane.id)).body.sent).toHaveLength(1);
    });
  });
});
