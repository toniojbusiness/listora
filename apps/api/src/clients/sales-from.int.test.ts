/**
 * From when a client's sales count, on real Postgres (docs/features/consignment.md, "From when
 * a client's sales count"): a client the seller adds counts sales from the moment it was added,
 * as it always did; moving the day back makes the earlier sales its own on its statements, to
 * the cent; putting it back takes them off again; a move past a sale already paid out to the
 * client is refused; and nothing but that one client changes. Every client, item, and amount is
 * invented.
 */
import { ClientSalesFromError, setClientSalesFrom } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'sales-from.owner@example.com';
const NEW_YORK = 'America/New_York';
const ZONE = { timeZone: NEW_YORK };
/** The seller's today: December 15, 2026 in New York. */
const NOW = Date.parse('2026-12-15T22:00:00Z');
const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe("from when a client's sales count (real Postgres)", () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  let order = 0;

  beforeAll(async () => {
    api = await createTestApi('client_sales_from');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    accountId = (await api.tenantOf(OWNER)).accountId;
  });

  afterAll(async () => {
    await api.close();
  });

  /** A client the seller added at `addedAt`, as the app adds one. */
  async function client(name: string, codeLetters: string, addedAt: string) {
    const created = await api.call('createClient', { token, body: { name, codeLetters } });
    expect(created.status).toBe(201);
    await sql`
      update client set created_at = ${addedAt}::timestamptz where id = ${created.body.id}
    `.execute(api.db);
    return created.body;
  }

  /** A client's item sold for $100.00 with $10.00 of the marketplace's own fees. */
  async function sold(clientId: string, title: string, soldAt: string): Promise<string> {
    const item = await api.call('createItem', {
      token,
      body: { details: { title }, owner: { ownership: 'client', clientId } },
    });
    expect(item.status).toBe(201);
    order += 1;
    const at = new Date(soldAt);
    const sale = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        external_order_id: `invented-order-${String(order)}`,
        sold_at: at,
        shipping_charged_cents: 0,
        detection_source: 'history',
        status: 'confirmed',
        confirmed_at: at,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: accountId,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: item.body.id,
        sale_price_cents: 100_00,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: accountId,
        sale_id: sale.id,
        kind: 'marketplace',
        amount_cents: 10_00,
        source: 'actual',
      })
      .execute();
    return sale.id;
  }

  const view = async (clientId: string) =>
    (await api.call('getClient', { token, params: { clientId } })).body;

  const lines = async (clientId: string, month: string) =>
    (
      await api.call('getClientStatement', { token, params: { clientId, month }, query: ZONE })
    ).body.lines.map((line) => line.occurredOn);

  const months = async (clientId: string) =>
    (
      await api.call('listClientStatements', { token, params: { clientId }, query: ZONE })
    ).body.data.map((entry) => [entry.month, entry.totals.clientTotal.amountCents]);

  const move = (
    clientNumber: number,
    day: string | null,
    timeZone: string | undefined = NEW_YORK,
  ) => setClientSalesFrom(api.db, { accountId, clientNumber, day, timeZone });

  describe('a client the seller added', () => {
    let jane: Awaited<ReturnType<typeof client>>;

    beforeAll(async () => {
      // Added at 2:18 pm on December 15 in New York, with three sales of her items from
      // before that: two in November, and one an hour before she was added.
      jane = await client('Jane Roe', 'JR', '2026-12-15T19:18:00Z');
      await sold(jane.id, 'Invented coat', '2026-11-10T15:00:00Z');
      await sold(jane.id, 'Invented scarf', '2026-11-30T23:30:00Z');
      await sold(jane.id, 'Invented boots', '2026-12-15T18:17:00Z');
      await sold(jane.id, 'Invented hat', '2026-12-15T20:00:00Z');
    });

    it('counts sales from the moment it was added, as it always did, and says nothing of a day', async () => {
      expect(await lines(jane.id, '2026-12')).toEqual(['2026-12-15']);
      expect(await months(jane.id)).toEqual([['2026-12', 36_00]]);
      const shown = await view(jane.id);
      expect(shown).toMatchObject({ createdAt: '2026-12-15T19:18:00.000Z' });
      expect(shown).not.toHaveProperty('salesCountFrom');
      expect(shown).not.toHaveProperty('salesNote');
      // Nothing is stored for it: the rule reads the moment it was added.
      const row = await api.db
        .selectFrom('client')
        .select(['sales_count_from', 'sales_count_from_day'])
        .where('id', '=', jane.id)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({ sales_count_from: null, sales_count_from_day: null });
    });

    it('counts the month once its day is moved to the first: the sale earlier that day too, the month before not', async () => {
      const moved = await move(jane.number, '2026-12-01');
      expect(moved).toMatchObject({
        clientNumber: jane.number,
        before: { day: null },
        after: { day: '2026-12-01' },
        salesCounted: { before: 1, after: 2 },
      });
      expect(moved.before.at.toISOString()).toBe('2026-12-15T19:18:00.000Z');
      // Midnight on December 1 in New York.
      expect(moved.after.at.toISOString()).toBe('2026-12-01T05:00:00.000Z');

      expect(await lines(jane.id, '2026-12')).toEqual(['2026-12-15', '2026-12-15']);
      // $36.00 for each of the two December sales; November stays the seller's own.
      expect(await months(jane.id)).toEqual([['2026-12', 72_00]]);
      expect(await lines(jane.id, '2026-11')).toEqual([]);
      const takeHome = await api.call('getTakeHome', {
        token,
        query: { month: '2026-11', ...ZONE },
      });
      expect(takeHome.body).toMatchObject({ clientItemsSold: 0, ownItemsSold: 2 });
      // The page says the day; the day the client was added is as it was.
      expect(await view(jane.id)).toMatchObject({
        salesCountFrom: '2026-12-01',
        salesNote: "This client's sales count from December 1, 2026. Earlier sales stay yours.",
        createdAt: '2026-12-15T19:18:00.000Z',
      });
    });

    it('counts by the seller calendar: a sale at 6:30 pm on November 30 in New York is not December', async () => {
      // That sale is December 1 in UTC, and still the month before for the seller.
      expect(await lines(jane.id, '2026-11')).toEqual([]);
      // Moved to November 30, it counts; the November 10 sale still does not.
      await move(jane.number, '2026-11-30');
      expect(await lines(jane.id, '2026-11')).toEqual(['2026-11-30']);
      expect(await months(jane.id)).toEqual([
        ['2026-12', 108_00],
        ['2026-11', 36_00],
      ]);
    });

    it('takes them off again when the day is put back to the moment the client was added', async () => {
      const back = await move(jane.number, null, undefined);
      expect(back).toMatchObject({
        before: { day: '2026-11-30' },
        after: { day: null },
        salesCounted: { before: 3, after: 1 },
      });
      expect(back.after.at.toISOString()).toBe('2026-12-15T19:18:00.000Z');
      expect(await months(jane.id)).toEqual([['2026-12', 36_00]]);
      const shown = await view(jane.id);
      expect(shown).not.toHaveProperty('salesCountFrom');
      expect(shown).not.toHaveProperty('salesNote');
    });

    it('records each move on the account, by client number and day only', async () => {
      const records = await api.db
        .selectFrom('audit_log')
        .select(['actor_kind', 'item_id', 'changes'])
        .where('account_id', '=', accountId)
        .where('action', '=', 'client.sales_count_from_changed')
        .orderBy('id')
        .execute();
      expect(records).toEqual([
        {
          actor_kind: 'system',
          item_id: null,
          changes: { clientNumber: jane.number, from: null, to: '2026-12-01' },
        },
        {
          actor_kind: 'system',
          item_id: null,
          changes: { clientNumber: jane.number, from: '2026-12-01', to: '2026-11-30' },
        },
        {
          actor_kind: 'system',
          item_id: null,
          changes: { clientNumber: jane.number, from: '2026-11-30', to: null },
        },
      ]);
      expect(JSON.stringify(records)).not.toContain('Jane');
    });
  });

  describe('another client of the account', () => {
    it('is not touched by a move of the first, and a move names a client the account has', async () => {
      const sam = await client('Sam Poe', 'SP', '2026-12-10T15:00:00Z');
      await sold(sam.id, 'Invented vase', '2026-12-05T15:00:00Z');
      await sold(sam.id, 'Invented lamp', '2026-12-12T15:00:00Z');
      await move(1, '2026-12-01');
      // Sam's sales still count from the moment Sam was added.
      expect(await lines(sam.id, '2026-12')).toEqual(['2026-12-12']);
      expect(await view(sam.id)).not.toHaveProperty('salesCountFrom');
      await move(1, null, undefined);

      await expect(move(99, '2026-12-01')).rejects.toMatchObject({
        name: 'ClientSalesFromError',
        code: 'no_client',
        message: 'This account has no client 99.',
      });
      await expect(move(sam.number, '2026-02-30')).rejects.toMatchObject({ code: 'not_a_day' });
      await expect(move(sam.number, '2026-12-01', 'Mars/Olympus')).rejects.toMatchObject({
        code: 'unknown_time_zone',
      });
      // A day begins somewhere: without the seller's time zone it names no moment.
      await expect(
        setClientSalesFrom(api.db, { accountId, clientNumber: sam.number, day: '2026-12-01' }),
      ).rejects.toBeInstanceOf(ClientSalesFromError);
      // A refusal changes nothing.
      expect(await lines(sam.id, '2026-12')).toEqual(['2026-12-12']);
    });
  });

  describe('a client already paid for a sale', () => {
    it('cannot have its day moved past that sale, until the payout is undone', async () => {
      const tess = await client('Tess Wren', 'TW', '2026-11-01T15:00:00Z');
      await sold(tess.id, 'Invented rug', '2026-11-12T15:00:00Z');
      const november = await api.call('getClientStatement', {
        token,
        params: { clientId: tess.id, month: '2026-11' },
        query: ZONE,
      });
      expect(november.body.totals.clientTotal).toEqual(usd(36_00));
      const paid = await api.call('payClientStatement', {
        token,
        params: { clientId: tess.id, month: '2026-11' },
        body: { paidOn: '2026-12-05', ...ZONE, expectedTotal: usd(36_00) },
      });
      expect(paid.status).toBeLessThan(300);

      // To a day after the paid sale: the payout would be for a sale that is no longer theirs.
      await expect(move(tess.number, '2026-12-01')).rejects.toMatchObject({
        code: 'paid_out',
        message:
          `Client ${String(tess.number)} was already paid for a sale from before that day, ` +
          'so its sales cannot start counting later. Undo that payout first.',
      });
      expect(await view(tess.id)).not.toHaveProperty('salesCountFrom');
      // To a day before it: fine, and the paid statement is as it was paid.
      await move(tess.number, '2026-10-01');
      const after = await api.call('getClientStatement', {
        token,
        params: { clientId: tess.id, month: '2026-11' },
        query: ZONE,
      });
      expect(after.body).toMatchObject({ status: 'paid', totals: { clientTotal: usd(36_00) } });

      const undone = await api.call('undoClientStatementPayout', {
        token,
        params: { clientId: tess.id, month: '2026-11' },
      });
      expect(undone.status).toBeLessThan(300);
      await move(tess.number, '2026-12-01');
      expect(await lines(tess.id, '2026-11')).toEqual([]);
    });
  });
});
