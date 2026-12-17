/**
 * Consignment money against a real Postgres (docs/features/consignment.md): a sale's split, a
 * bundle, estimated fees and the payout typed for them, a month's statement with what earlier
 * months left unpaid, marking it paid and its lines frozen, a return after payout on the next
 * statement, undoing a payout, an item with a paid-out sale staying its client's, the deal's
 * versions, payday, the supplies log, take-home, and other accounts kept out. Every client,
 * item, and amount is invented.
 */
import type { Marketplace, SaleStatus } from '@listora/db';
import { replaceWithActualFees } from '@listora/sales';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'consignment.owner@example.com';
const BOOKS = 'consignment.books@example.com';
const STRANGER = 'consignment.stranger@example.com';
const NEW_YORK = 'America/New_York';
/** The seller's today: December 13, 2026 in New York. */
const NOW = Date.parse('2026-12-13T20:00:00Z');
const ZONE = { timeZone: NEW_YORK };

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('consignment money (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  let booksToken: string;
  let booksAccountId: string;
  let strangerToken: string;
  let letters = 0;
  let order = 0;

  beforeAll(async () => {
    api = await createTestApi('consignment');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    accountId = (await api.tenantOf(OWNER)).accountId;
    booksToken = await api.signIn(BOOKS);
    booksAccountId = (await api.tenantOf(BOOKS)).accountId;
    strangerToken = await api.signIn(STRANGER);
  });

  afterAll(async () => {
    await api.close();
  });

  /**
   * Makes a client one added on `day`. A sale counts for a client only when it sold on or after
   * the client was added, and the sales here are dated in the past.
   */
  async function addedOn(clientId: string, day = '2026-01-01'): Promise<void> {
    await sql`update client set created_at = ${`${day}T00:00:00Z`}::timestamptz where id = ${clientId}`.execute(
      api.db,
    );
  }

  /** A client with letters of its own (AA, AB, AC, and so on), added before every sale here. */
  async function client(name: string, as = token) {
    const codeLetters = `${String.fromCharCode(65 + Math.floor(letters / 26))}${String.fromCharCode(65 + (letters % 26))}`;
    letters += 1;
    const created = await api.call('createClient', {
      token: as,
      body: { name, codeLetters, payoutMethod: { label: 'Venmo', handle: '@invented' } },
    });
    expect(created.status).toBe(201);
    await addedOn(created.body.id);
    return created.body;
  }

  async function item(
    title: string,
    owner: { ownership: 'own' } | { ownership: 'client'; clientId: string } | undefined,
    as = token,
  ) {
    const created = await api.call('createItem', {
      token: as,
      body: { details: { title }, ...(owner === undefined ? {} : { owner }) },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  const clientItem = (clientId: string, title: string, as = token) =>
    item(title, { ownership: 'client', clientId }, as);

  /** A sale written as the intake leaves it; fees are the marketplace's own unless estimated. */
  async function sale(options: {
    soldAt: string;
    lines: { itemId: string; priceCents: number }[];
    fees?: { amountCents: number; estimated?: boolean; label?: boolean }[];
    shippingChargedCents?: number;
    shippingCostCents?: number;
    marketplace?: Marketplace;
    account?: string;
  }): Promise<string> {
    const account = options.account ?? accountId;
    const marketplace = options.marketplace ?? 'depop';
    const soldAt = new Date(options.soldAt);
    order += 1;
    const row = await api.db
      .insertInto('sale')
      .values({
        account_id: account,
        marketplace,
        external_order_id: `invented-order-${String(order)}`,
        sold_at: soldAt,
        shipping_charged_cents: options.shippingChargedCents ?? 0,
        shipping_cost_cents: options.shippingCostCents ?? null,
        detection_source: 'manual',
        status: 'confirmed',
        confirmed_at: soldAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values(
        options.lines.map((line) => ({
          account_id: account,
          sale_id: row.id,
          marketplace,
          item_id: line.itemId,
          sale_price_cents: line.priceCents,
        })),
      )
      .execute();
    for (const fee of options.fees ?? []) {
      await api.db
        .insertInto('fee_line')
        .values({
          account_id: account,
          sale_id: row.id,
          kind: fee.label === true ? 'shipping_label' : 'marketplace',
          amount_cents: fee.amountCents,
          source: fee.estimated === true ? 'estimated' : 'actual',
        })
        .execute();
    }
    return row.id;
  }

  /** One client's item sold alone for a price, with the marketplace's own fee. */
  async function soldItem(
    clientId: string,
    title: string,
    soldAt: string,
    priceCents: number,
    feeCents: number,
  ) {
    const made = await clientItem(clientId, title);
    const saleId = await sale({
      soldAt,
      lines: [{ itemId: made.id, priceCents }],
      fees: [{ amountCents: feeCents }],
    });
    return { item: made, saleId };
  }

  async function undo(
    saleId: string,
    status: Extract<SaleStatus, 'returned' | 'canceled'>,
    at: string,
  ) {
    await api.db
      .updateTable('sale')
      .set(
        status === 'returned'
          ? { status, returned_at: new Date(at) }
          : { status, canceled_at: new Date(at) },
      )
      .where('id', '=', saleId)
      .execute();
  }

  const statement = (clientId: string, month: string, as = token) =>
    api.call('getClientStatement', { token: as, params: { clientId, month }, query: ZONE });

  const pay = (
    clientId: string,
    month: string,
    expectedCents: number,
    more: Record<string, unknown> = {},
  ) =>
    api.call('payClientStatement', {
      token,
      params: { clientId, month },
      body: { paidOn: '2026-12-05', ...ZONE, expectedTotal: usd(expectedCents), ...more },
    });

  const undoPayout = (clientId: string, month: string) =>
    api.call('undoClientStatementPayout', { token, params: { clientId, month } });

  const split = (saleId: string, as = token) =>
    api.call('getSaleSplit', { token: as, params: { saleId }, query: ZONE });

  describe("a sale's split", () => {
    it('takes fees off first, then gives the client 40% and the seller 60%: the $100 example', async () => {
      const jane = await client('Jane Roe');
      const { item: coat, saleId } = await soldItem(
        jane.id,
        'Invented wool coat',
        '2026-11-20T15:00:00Z',
        100_00,
        10_00,
      );
      const result = await split(saleId);
      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        saleId,
        lines: [
          {
            kind: 'sale',
            clientId: jane.id,
            saleId,
            itemId: coat.id,
            occurredOn: '2026-11-20',
            marketplace: 'depop',
            clientCode: coat.clientCode,
            title: 'Invented wool coat',
            salePrice: usd(100_00),
            shippingCharged: usd(0),
            fees: usd(10_00),
            shipping: usd(0),
            net: usd(90_00),
            clientShareBasisPoints: 4000,
            clientShare: usd(36_00),
            sellerShare: usd(54_00),
            basis: 'marketplace',
          },
        ],
        sitePayoutNeeded: false,
        sitePayoutAllowed: false,
      });
    });

    it('shares an item sold for over $150 half and half, and keeps exactly $150 at 60/40', async () => {
      const jane = await client('Jane Roe');
      const over = await soldItem(jane.id, 'Invented boots', '2026-11-20T15:00:00Z', 200_00, 20_00);
      expect((await split(over.saleId)).body.lines[0]).toMatchObject({
        clientShareBasisPoints: 5000,
        clientShare: usd(90_00),
        sellerShare: usd(90_00),
      });
      const exactly = await soldItem(
        jane.id,
        'Invented bag',
        '2026-11-20T15:00:00Z',
        150_00,
        15_00,
      );
      expect((await split(exactly.saleId)).body.lines[0]).toMatchObject({
        clientShareBasisPoints: 4000,
        clientShare: usd(54_00),
        sellerShare: usd(81_00),
      });
      const cent = await soldItem(jane.id, 'Invented belt', '2026-11-20T15:00:00Z', 150_01, 15_00);
      expect((await split(cent.saleId)).body.lines[0]).toMatchObject({
        clientShareBasisPoints: 5000,
        net: usd(135_01),
        clientShare: usd(67_51),
        sellerShare: usd(67_50),
      });
    });

    it("tests each item of a bundle by itself, and leaves out the seller's own item", async () => {
      const jane = await client('Jane Roe');
      const sam = await client('Sam Poe');
      const first = await clientItem(jane.id, 'Invented skirt');
      const second = await clientItem(sam.id, 'Invented vest');
      const mine = await item('Invented tee', { ownership: 'own' });
      // $90, $80, and $30 in one $200 order with $20 of fees: no item is over $150.
      const saleId = await sale({
        soldAt: '2026-11-21T15:00:00Z',
        lines: [
          { itemId: first.id, priceCents: 90_00 },
          { itemId: second.id, priceCents: 80_00 },
          { itemId: mine.id, priceCents: 30_00 },
        ],
        fees: [{ amountCents: 20_00 }],
      });
      const { lines } = (await split(saleId)).body;
      expect(lines.map((line) => line.clientId).sort()).toEqual([jane.id, sam.id].sort());
      const byClient = new Map(lines.map((line) => [line.clientId, line]));
      expect(byClient.get(jane.id)).toMatchObject({
        fees: usd(9_00),
        net: usd(81_00),
        clientShareBasisPoints: 4000,
        clientShare: usd(32_40),
        sellerShare: usd(48_60),
      });
      expect(byClient.get(sam.id)).toMatchObject({
        fees: usd(8_00),
        net: usd(72_00),
        clientShareBasisPoints: 4000,
        clientShare: usd(28_80),
        sellerShare: usd(43_20),
      });
    });

    it('gives the client nothing of a sale that lost money', async () => {
      const jane = await client('Jane Roe');
      const made = await clientItem(jane.id, 'Invented scarf');
      const saleId = await sale({
        soldAt: '2026-11-21T15:00:00Z',
        lines: [{ itemId: made.id, priceCents: 5_00 }],
        fees: [{ amountCents: 1_25 }],
        shippingCostCents: 8_00,
      });
      expect((await split(saleId)).body.lines[0]).toMatchObject({
        shipping: usd(8_00),
        net: usd(-4_25),
        clientShare: usd(0),
        sellerShare: usd(-4_25),
      });
    });

    it('is empty for a sale with no client item, and for one canceled before it was paid out', async () => {
      const jane = await client('Jane Roe');
      const mine = await item('Invented tee', { ownership: 'own' });
      const own = await sale({
        soldAt: '2026-11-21T15:00:00Z',
        lines: [{ itemId: mine.id, priceCents: 30_00 }],
        fees: [{ amountCents: 3_00 }],
      });
      expect((await split(own)).body).toEqual({
        saleId: own,
        lines: [],
        sitePayoutNeeded: false,
        sitePayoutAllowed: false,
      });
      const gone = await soldItem(jane.id, 'Invented hat', '2026-11-21T15:00:00Z', 40_00, 4_00);
      await undo(gone.saleId, 'canceled', '2026-11-22T15:00:00Z');
      expect((await split(gone.saleId)).body.lines).toEqual([]);
      expect((await statement(jane.id, '2026-11')).body.lines).toEqual([]);
    });

    it('answers 404 for a sale the account does not have, and 422 for a zone it does not know', async () => {
      const jane = await client('Jane Roe');
      const { saleId } = await soldItem(
        jane.id,
        'Invented hat',
        '2026-11-21T15:00:00Z',
        40_00,
        4_00,
      );
      expect((await split(saleId, strangerToken)).status).toBe(404);
      expect((await split('0197a3c0-0000-7000-8000-000000000000')).status).toBe(404);
      const badZone = await api.call('getSaleSplit', {
        token,
        params: { saleId },
        query: { timeZone: 'Mars/Olympus' },
      });
      expect(badZone.status).toBe(422);
      expect(fieldsOf(badZone)).toEqual(['timeZone']);
    });
  });

  describe('an item that sold before its client was added', () => {
    const OLD_STOCK = 'consignment.old-stock@example.com';
    let oldToken: string;
    let oldAccountId: string;
    let jane: Awaited<ReturnType<typeof client>>;
    let coatSaleId: string;

    beforeAll(async () => {
      oldToken = await api.signIn(OLD_STOCK);
      oldAccountId = (await api.tenantOf(OLD_STOCK)).accountId;
      // A coat not sorted yet, bought for $5.00, sold for $100.00 with $10.00 of fees on
      // November 10.
      const coat = await item('Invented coat', undefined, oldToken);
      await api.db
        .updateTable('inventory_item')
        .set({ cost_cents: 5_00 })
        .where('id', '=', coat.id)
        .execute();
      coatSaleId = await sale({
        account: oldAccountId,
        soldAt: '2026-11-10T15:00:00Z',
        lines: [{ itemId: coat.id, priceCents: 100_00 }],
        fees: [{ amountCents: 10_00 }],
      });
      // The client is added on November 15, and the sold coat is sorted to them.
      jane = await client('Jane Roe', oldToken);
      await addedOn(jane.id, '2026-11-15');
      const sorted = await api.call('setItemsOwner', {
        token: oldToken,
        body: { itemIds: [coat.id], owner: { ownership: 'client', clientId: jane.id } },
      });
      expect(sorted.status).toBe(200);
    });

    it("stays the seller's own sale: no split, nothing owed, the whole net is hers", async () => {
      expect((await split(coatSaleId, oldToken)).body.lines).toEqual([]);
      const november = await statement(jane.id, '2026-11', oldToken);
      expect(november.body.lines).toEqual([]);
      expect(november.body.totals).toMatchObject({ lineCount: 0, clientTotal: usd(0) });
      const payday = await api.call('getPayday', {
        token: oldToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(payday.body).toMatchObject({ owedTotal: usd(0), paidTotal: usd(0) });
      const takeHome = await api.call('getTakeHome', {
        token: oldToken,
        query: { month: '2026-11', ...ZONE },
      });
      // $100.00 less $10.00 of fees and the $5.00 it cost her, all of it hers, as it was the
      // day it sold.
      expect(takeHome.body).toMatchObject({
        clientItemsSold: 0,
        clientShare: usd(0),
        sellerShare: usd(0),
        ownItemsSold: 1,
        ownProfit: usd(85_00),
        takeHome: usd(85_00),
      });
    });

    it('is her own on the profit dashboard, in Reports, and in Today too, at its own cost', async () => {
      const profit = await api.call('getProfit', {
        token: oldToken,
        query: { from: '2026-11-01', to: '2026-11-30', ...ZONE },
      });
      expect(profit.status).toBe(200);
      expect(profit.body.summary).toMatchObject({
        revenue: usd(100_00),
        fees: usd(10_00),
        // Its cost counts: an item sold for a client would cost her nothing.
        costOfGoods: usd(5_00),
        missingCostCount: 0,
        netProfit: usd(85_00),
        keep: { amount: usd(85_00) },
      });
      const year = await api.call('getYearReport', {
        token: oldToken,
        query: { year: 2026, ...ZONE },
      });
      expect(year.status).toBe(200);
      expect(year.body.total).toMatchObject({
        netProfit: usd(85_00),
        keep: { amount: usd(85_00) },
      });
      const file = await api.call('exportSales', {
        token: oldToken,
        query: { year: 2026, ...ZONE },
      });
      expect(file.status).toBe(200);
      expect(file.body.rowCount).toBe(1);
      const today = await api.call('getToday', { token: oldToken, query: ZONE });
      expect(today.status).toBe(200);
    });

    it('a sale on or after the day the client was added is theirs, split as usual', async () => {
      const scarf = await clientItem(jane.id, 'Invented scarf', oldToken);
      const scarfSaleId = await sale({
        account: oldAccountId,
        soldAt: '2026-11-20T15:00:00Z',
        lines: [{ itemId: scarf.id, priceCents: 100_00 }],
        fees: [{ amountCents: 10_00 }],
      });
      expect((await split(scarfSaleId, oldToken)).body.lines).toMatchObject([
        { clientId: jane.id, net: usd(90_00), clientShare: usd(36_00), sellerShare: usd(54_00) },
      ]);
      const november = await statement(jane.id, '2026-11', oldToken);
      // The scarf's line alone: the coat's sale is still not on the statement.
      expect(november.body.lines.map((line) => line.itemId)).toEqual([scarf.id]);
      expect(november.body.totals).toMatchObject({ lineCount: 1, clientTotal: usd(36_00) });
      const takeHome = await api.call('getTakeHome', {
        token: oldToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(takeHome.body).toMatchObject({
        clientItemsSold: 1,
        clientShare: usd(36_00),
        sellerShare: usd(54_00),
        ownItemsSold: 1,
        ownProfit: usd(85_00),
        takeHome: usd(139_00),
      });
      // The dashboard agrees: her $85.00 and her $54.00 of the scarf.
      const profit = await api.call('getProfit', {
        token: oldToken,
        query: { from: '2026-11-01', to: '2026-11-30', ...ZONE },
      });
      expect(profit.body.summary).toMatchObject({
        netProfit: usd(175_00),
        keep: { amount: usd(139_00) },
      });
    });

    it("counts from the moment the client was added: a sale a second earlier is the seller's", async () => {
      const sam = await client('Sam Poe', oldToken);
      await sql`
        update client set created_at = '2026-11-25T12:00:00Z'::timestamptz where id = ${sam.id}
      `.execute(api.db);
      const early = await clientItem(sam.id, 'Invented hat', oldToken);
      const onTime = await clientItem(sam.id, 'Invented gloves', oldToken);
      const earlySaleId = await sale({
        account: oldAccountId,
        soldAt: '2026-11-25T11:59:59Z',
        lines: [{ itemId: early.id, priceCents: 40_00 }],
      });
      const onTimeSaleId = await sale({
        account: oldAccountId,
        soldAt: '2026-11-25T12:00:00Z',
        lines: [{ itemId: onTime.id, priceCents: 40_00 }],
      });
      expect((await split(earlySaleId, oldToken)).body.lines).toEqual([]);
      expect((await split(onTimeSaleId, oldToken)).body.lines.map((line) => line.itemId)).toEqual([
        onTime.id,
      ]);
      const november = await statement(sam.id, '2026-11', oldToken);
      expect(november.body.lines.map((line) => line.itemId)).toEqual([onTime.id]);
    });

    it('splits a bundle by item: the one that sold before its client was added is left out', async () => {
      // Two clients' items in one order on November 18: Jane was added on the 15th, Sam on the 25th.
      const sam = await client('Sam Poe', oldToken);
      await addedOn(sam.id, '2026-11-25');
      const skirt = await clientItem(jane.id, 'Invented skirt', oldToken);
      const vest = await clientItem(sam.id, 'Invented vest', oldToken);
      const saleId = await sale({
        account: oldAccountId,
        soldAt: '2026-11-18T15:00:00Z',
        lines: [
          { itemId: skirt.id, priceCents: 60_00 },
          { itemId: vest.id, priceCents: 40_00 },
        ],
        fees: [{ amountCents: 10_00 }],
      });
      // Each item still takes its own share of the order's fees: $6.00 and $4.00.
      expect((await split(saleId, oldToken)).body.lines).toMatchObject([
        {
          clientId: jane.id,
          itemId: skirt.id,
          fees: usd(6_00),
          net: usd(54_00),
          clientShare: usd(21_60),
        },
      ]);
      expect((await statement(sam.id, '2026-11', oldToken)).body.lines).toEqual([]);
    });
  });

  describe('estimated fees', () => {
    it('show the line as estimated and keep its statement from being paid until the payout is typed', async () => {
      const pat = await client('Pat Doe');
      const made = await clientItem(pat.id, 'Invented jacket');
      const saleId = await sale({
        soldAt: '2026-11-18T15:00:00Z',
        marketplace: 'poshmark',
        lines: [{ itemId: made.id, priceCents: 100_00 }],
        fees: [{ amountCents: 10_00, estimated: true }],
      });

      const estimated = await split(saleId);
      expect(estimated.body).toMatchObject({ sitePayoutNeeded: true, sitePayoutAllowed: true });
      expect(estimated.body.lines[0]).toMatchObject({
        basis: 'estimated',
        net: usd(90_00),
        clientShare: usd(36_00),
      });
      expect(estimated.body.sitePayout).toBeUndefined();

      const open = await statement(pat.id, '2026-11');
      expect(open.body.totals).toMatchObject({ lineCount: 1, estimatedCount: 1 });
      expect(open.body.payBlocker).toBe('estimated_lines');
      expect(open.body.payBlockerMessage).toBe(
        '1 item on this statement still has estimated fees. Type the payout the site showed for its sale, then mark the statement paid.',
      );
      const refused = await pay(pat.id, '2026-11', 36_00);
      expect(refused.status).toBe(409);
      expect(refused.error.code).toBe('invalid_state_transition');
      expect(refused.error.message).toBe(open.body.payBlockerMessage);

      // The site paid $88.25, not the $90.00 the estimate came to.
      const typed = await api.call('setSaleSitePayout', {
        token,
        params: { saleId },
        query: ZONE,
        body: { payout: usd(88_25) },
      });
      expect(typed.status).toBe(200);
      expect(typed.body).toMatchObject({
        sitePayout: usd(88_25),
        sitePayoutNeeded: false,
        sitePayoutAllowed: true,
      });
      expect(typed.body.lines[0]).toMatchObject({
        basis: 'entered',
        fees: usd(11_75),
        net: usd(88_25),
        clientShare: usd(35_30),
        sellerShare: usd(52_95),
      });

      // The sale's own fees follow, so the sale screen and Reports agree with the statement.
      const final = await api.call('getSale', { token, params: { saleId } });
      expect(final.body).toMatchObject({
        feesEstimated: false,
        netProceeds: usd(88_25),
        fees: [
          {
            type: 'marketplace',
            source: 'actual',
            amount: usd(11_75),
            description: 'Fees, from the payout you typed',
          },
        ],
      });

      // Cleared, it is the fee table's estimate again (Poshmark's 20%); typed again, it is final.
      expect((await api.call('clearSaleSitePayout', { token, params: { saleId } })).status).toBe(
        204,
      );
      const cleared = await split(saleId);
      expect(cleared.body).toMatchObject({ sitePayoutNeeded: true, sitePayoutAllowed: true });
      expect(cleared.body.sitePayout).toBeUndefined();
      expect(cleared.body.lines[0]).toMatchObject({ basis: 'estimated', fees: usd(20_00) });
      expect((await api.call('getSale', { token, params: { saleId } })).body).toMatchObject({
        feesEstimated: true,
        netProceeds: usd(80_00),
      });
      // Clearing what is not there changes nothing.
      expect((await api.call('clearSaleSitePayout', { token, params: { saleId } })).status).toBe(
        204,
      );
      expect((await split(saleId)).body.lines[0]).toMatchObject({ fees: usd(20_00) });
      await api.call('setSaleSitePayout', {
        token,
        params: { saleId },
        query: ZONE,
        body: { payout: usd(88_25) },
      });

      const ready = await statement(pat.id, '2026-11');
      expect(ready.body.payBlocker).toBeUndefined();
      const paid = await pay(pat.id, '2026-11', 35_30);
      expect(paid.status).toBe(201);
      expect(paid.body.lines[0]).toMatchObject({ basis: 'entered', clientShare: usd(35_30) });

      // Once paid, the payout it was paid with stays.
      const late = await api.call('setSaleSitePayout', {
        token,
        params: { saleId },
        query: ZONE,
        body: { payout: usd(80_00) },
      });
      expect(late.status).toBe(409);
      expect(late.error.message).toBe(
        'This sale is on a statement you already marked paid. Undo that payout to change it.',
      );
      expect((await api.call('clearSaleSitePayout', { token, params: { saleId } })).status).toBe(
        409,
      );
      expect((await split(saleId)).body).toMatchObject({
        sitePayout: usd(88_25),
        sitePayoutAllowed: false,
      });
    });

    it('count a sale with no fee line at all as estimated too', async () => {
      const pat = await client('Pat Doe');
      const made = await clientItem(pat.id, 'Invented romper');
      const saleId = await sale({
        soldAt: '2026-11-18T15:00:00Z',
        marketplace: 'vinted',
        lines: [{ itemId: made.id, priceCents: 24_00 }],
      });
      expect((await split(saleId)).body).toMatchObject({ sitePayoutNeeded: true });
      const typed = await api.call('setSaleSitePayout', {
        token,
        params: { saleId },
        query: ZONE,
        body: { payout: usd(24_00) },
      });
      expect(typed.body.lines[0]).toMatchObject({
        basis: 'entered',
        fees: usd(0),
        clientShare: usd(9_60),
      });
      // The sale has its fees now, which are none: its payout is everything the buyer paid.
      expect((await api.call('getSale', { token, params: { saleId } })).body).toMatchObject({
        feesEstimated: false,
        netProceeds: usd(24_00),
      });
    });

    it("split a bundle's typed payout by sale price, as the sale screen splits its fees", async () => {
      const pat = await client('Pat Doe');
      const blazer = await clientItem(pat.id, 'Invented blazer');
      const scarf = await clientItem(pat.id, 'Invented scarf');
      const saleId = await sale({
        soldAt: '2026-11-18T15:00:00Z',
        marketplace: 'poshmark',
        lines: [
          { itemId: blazer.id, priceCents: 90_00 },
          { itemId: scarf.id, priceCents: 30_00 },
        ],
        fees: [{ amountCents: 24_00, estimated: true }],
        shippingChargedCents: 6_00,
        shippingCostCents: 5_00,
      });
      // The buyer paid $126.00 and the site paid out $110.00: $16.00 of fees, $12.00 and $4.00.
      const typed = await api.call('setSaleSitePayout', {
        token,
        params: { saleId },
        query: ZONE,
        body: { payout: usd(110_00) },
      });
      expect(typed.status).toBe(200);
      expect(typed.body.lines.map((line) => [line.basis, line.fees, line.net])).toEqual([
        ['entered', usd(12_00), usd(78_75)],
        ['entered', usd(4_00), usd(26_25)],
      ]);
      const shown = await api.call('getSale', { token, params: { saleId } });
      expect(shown.body.netProceeds).toEqual(usd(110_00));
      expect(shown.body.items.map((item) => item.fees)).toEqual([usd(12_00), usd(4_00)]);
    });

    it("give way to the marketplace's own fees once it reports them", async () => {
      const pat = await client('Pat Doe');
      const made = await clientItem(pat.id, 'Invented cardigan');
      const saleId = await sale({
        soldAt: '2026-11-18T15:00:00Z',
        lines: [{ itemId: made.id, priceCents: 100_00 }],
        fees: [{ amountCents: 10_00, estimated: true }],
      });
      await api.call('setSaleSitePayout', {
        token,
        params: { saleId },
        query: ZONE,
        body: { payout: usd(88_25) },
      });
      // What the fee check does when the marketplace answers.
      await replaceWithActualFees(api.db, accountId, saleId, [
        {
          kind: 'marketplace',
          description: 'Invented selling fee',
          amountCents: 12_00,
          currency: 'USD',
        },
      ]);
      const reported = await split(saleId);
      expect(reported.body).toMatchObject({ sitePayoutNeeded: false, sitePayoutAllowed: false });
      expect(reported.body.sitePayout).toBeUndefined();
      expect(reported.body.lines[0]).toMatchObject({
        basis: 'marketplace',
        fees: usd(12_00),
        net: usd(88_00),
      });
      // Clearing the payout that no longer counts leaves the marketplace's fees alone.
      expect((await api.call('clearSaleSitePayout', { token, params: { saleId } })).status).toBe(
        204,
      );
      expect((await split(saleId)).body.lines[0]).toMatchObject({
        basis: 'marketplace',
        fees: usd(12_00),
      });
    });

    it('refuse a payout the sale cannot take', async () => {
      const pat = await client('Pat Doe');
      const made = await clientItem(pat.id, 'Invented jacket');
      const saleId = await sale({
        soldAt: '2026-11-18T15:00:00Z',
        lines: [{ itemId: made.id, priceCents: 100_00 }],
        fees: [{ amountCents: 10_00, estimated: true }],
        shippingChargedCents: 6_00,
      });
      const put = (id: string, amountCents: number, as = token) =>
        api.call('setSaleSitePayout', {
          token: as,
          params: { saleId: id },
          query: ZONE,
          body: { payout: usd(amountCents) },
        });

      // More than the buyer paid ($100.00 and $6.00 of shipping), or less than nothing.
      const tooMuch = await put(saleId, 106_01);
      expect(tooMuch.status).toBe(422);
      expect(tooMuch.error.fieldErrors).toEqual([
        { field: 'payout.amountCents', message: 'must be at most $106.00, what the buyer paid' },
      ]);
      expect(fieldsOf(await put(saleId, -1))).toEqual(['payout.amountCents']);
      expect((await put(saleId, 106_00)).status).toBe(200);

      expect((await put(saleId, 90_00, strangerToken)).status).toBe(404);

      const reported = await soldItem(pat.id, 'Invented hat', '2026-11-18T15:00:00Z', 40_00, 4_00);
      const final = await put(reported.saleId, 36_00);
      expect(final.status).toBe(409);
      expect(final.error.message).toBe(
        "The marketplace reported this sale's fees itself, so its split is already final.",
      );

      const mine = await item('Invented tee', { ownership: 'own' });
      const own = await sale({
        soldAt: '2026-11-18T15:00:00Z',
        lines: [{ itemId: mine.id, priceCents: 30_00 }],
        fees: [{ amountCents: 3_00, estimated: true }],
      });
      const none = await put(own, 27_00);
      expect(none.status).toBe(409);
      expect(none.error.message).toBe(
        "None of this sale's items is a client's, so there is no split to settle.",
      );

      await undo(saleId, 'returned', '2026-11-25T15:00:00Z');
      const returned = await put(saleId, 90_00);
      expect(returned.status).toBe(409);
      expect(returned.error.message).toBe(
        'This sale was canceled or returned, so it has no split.',
      );
    });
  });

  describe("a client's statement", () => {
    it('holds the month, carries what earlier months left unpaid, and is frozen once paid', async () => {
      const jane = await client('Jane Roe');
      const october = await soldItem(
        jane.id,
        'Invented cardigan',
        '2026-10-28T15:00:00Z',
        40_00,
        4_00,
      );
      const november = await soldItem(
        jane.id,
        'Invented coat',
        '2026-11-20T15:00:00Z',
        100_00,
        10_00,
      );
      // 10 pm on November 30 in New York, already December in UTC.
      const lastNight = await soldItem(
        jane.id,
        'Invented gloves',
        '2026-12-01T03:00:00Z',
        20_00,
        2_00,
      );
      const december = await soldItem(
        jane.id,
        'Invented boots',
        '2026-12-02T15:00:00Z',
        200_00,
        20_00,
      );

      const open = await statement(jane.id, '2026-11');
      expect(open.status).toBe(200);
      expect(open.body).toMatchObject({
        client: { id: jane.id, number: jane.number, name: 'Jane Roe' },
        month: '2026-11',
        status: 'open',
        totals: {
          lineCount: 3,
          estimatedCount: 0,
          salePrice: usd(160_00),
          deductions: usd(16_00),
          net: usd(144_00),
          clientTotal: usd(57_60),
          sellerTotal: usd(86_40),
          carriedClientTotal: usd(14_40),
        },
      });
      expect(open.body.payBlocker).toBeUndefined();
      expect(
        open.body.lines.map((line) => [line.itemId, line.occurredOn, line.carriedOver]),
      ).toEqual([
        [october.item.id, '2026-10-28', true],
        [november.item.id, '2026-11-20', false],
        [lastNight.item.id, '2026-11-30', false],
      ]);

      // December so far holds everything unpaid through it.
      const soFar = await statement(jane.id, '2026-12');
      expect(soFar.body.totals).toMatchObject({
        lineCount: 4,
        clientTotal: usd(147_60),
        carriedClientTotal: usd(57_60),
      });

      const listed = await api.call('listClientStatements', {
        token,
        params: { clientId: jane.id },
        query: ZONE,
      });
      expect(listed.body.data.map((entry) => [entry.month, entry.status])).toEqual([
        ['2026-12', 'open'],
        ['2026-11', 'open'],
        ['2026-10', 'open'],
      ]);

      // The total she saw must still be the total.
      const stale = await pay(jane.id, '2026-11', 50_00);
      expect(stale.status).toBe(409);
      expect(stale.error.code).toBe('version_conflict');
      expect(stale.error.message).toBe(
        'This statement changed since you opened it: it now comes to $57.60. Check it, then mark it paid.',
      );

      const paid = await pay(jane.id, '2026-11', 57_60, { note: '  Sent  by Venmo ' });
      expect(paid.status).toBe(201);
      expect(paid.body).toMatchObject({
        month: '2026-11',
        status: 'paid',
        totals: { lineCount: 3, clientTotal: usd(57_60) },
        payout: {
          paidOn: '2026-12-05',
          amount: usd(57_60),
          method: { label: 'Venmo', handle: '@invented' },
          note: 'Sent by Venmo',
        },
      });
      expect(paid.body.lines.every((line) => line.paidWith?.month === '2026-11')).toBe(true);

      // A second tap, and a month the payout already covered.
      const twice = await pay(jane.id, '2026-11', 57_60);
      expect(twice.status).toBe(409);
      expect(twice.error.code).toBe('already_exists');
      const earlier = await pay(jane.id, '2026-10', 14_40);
      expect(earlier.status).toBe(409);
      expect(earlier.error.message).toBe(
        `Client ${String(jane.number)}'s statement for October 2026 was settled with the payout for November 2026.`,
      );
      expect((await statement(jane.id, '2026-10')).body).toMatchObject({
        status: 'settled',
        settledByMonth: '2026-11',
        lines: [],
        totals: { lineCount: 0, clientTotal: usd(0) },
      });

      // Frozen: the sale's fees and the client's payout method change, the paid statement not.
      await api.db
        .updateTable('fee_line')
        .set({ amount_cents: 50_00 })
        .where('sale_id', '=', november.saleId)
        .execute();
      await api.call('replaceClient', {
        token,
        params: { clientId: jane.id },
        body: { name: 'Jane Roe', codeLetters: jane.codeLetters, payoutMethod: { label: 'Cash' } },
      });
      const again = await statement(jane.id, '2026-11');
      expect(again.body.totals.clientTotal).toEqual(usd(57_60));
      expect(again.body.payout?.method).toEqual({ label: 'Venmo', handle: '@invented' });
      expect((await split(november.saleId)).body.lines).toEqual([
        expect.objectContaining({
          fees: usd(10_00),
          clientShare: usd(36_00),
          paidWith: { month: '2026-11', paidOn: '2026-12-05' },
        }),
      ]);

      // December now holds only its own sale.
      const next = await statement(jane.id, '2026-12');
      expect(next.body.totals).toMatchObject({
        lineCount: 1,
        clientTotal: usd(90_00),
        carriedClientTotal: usd(0),
      });
      expect(next.body.lines[0]?.itemId).toBe(december.item.id);
      const after = await api.call('listClientStatements', {
        token,
        params: { clientId: jane.id },
        query: ZONE,
      });
      expect(after.body.data.map((entry) => [entry.month, entry.status])).toEqual([
        ['2026-12', 'open'],
        ['2026-11', 'paid'],
      ]);
    });

    it('carries a sale recorded late, for a month already paid, onto the next statement', async () => {
      const jane = await client('Jane Roe');
      await soldItem(jane.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(jane.id, '2026-11', 36_00)).status).toBe(201);
      const late = await soldItem(
        jane.id,
        'Invented cardigan',
        '2026-11-25T15:00:00Z',
        40_00,
        4_00,
      );
      const december = await statement(jane.id, '2026-12');
      expect(december.body.lines.map((line) => [line.itemId, line.carriedOver])).toEqual([
        [late.item.id, true],
      ]);
      expect(december.body.totals.clientTotal).toEqual(usd(14_40));
      expect((await statement(jane.id, '2026-11')).body.totals.lineCount).toBe(1);
    });

    it('checks the month, the day paid, and the zone', async () => {
      const jane = await client('Jane Roe');
      await soldItem(jane.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      const future = await statement(jane.id, '2027-01');
      expect(future.status).toBe(422);
      expect(future.error.fieldErrors).toEqual([
        { field: 'month', message: 'must not be after this month' },
      ]);
      expect((await statement(jane.id, '2026-13')).status).toBe(404);
      expect(fieldsOf(await statement(jane.id, '1999-12'))).toEqual(['month']);
      expect(fieldsOf(await pay(jane.id, '2027-01', 36_00))).toEqual(['month']);
      const tomorrow = await pay(jane.id, '2026-11', 36_00, { paidOn: '2026-12-14' });
      expect(tomorrow.status).toBe(422);
      expect(tomorrow.error.fieldErrors).toEqual([
        { field: 'paidOn', message: 'must not be after today' },
      ]);
      expect(fieldsOf(await pay(jane.id, '2026-11', 36_00, { timeZone: 'Mars/Olympus' }))).toEqual([
        'timeZone',
      ]);
      // Nothing was paid along the way.
      expect((await statement(jane.id, '2026-11')).body.status).toBe('open');
    });

    it('has nothing to pay when it is empty', async () => {
      const jane = await client('Jane Roe');
      const empty = await statement(jane.id, '2026-12');
      expect(empty.body).toMatchObject({
        status: 'open',
        lines: [],
        payBlocker: 'no_lines',
        payBlockerMessage: 'Nothing is on this statement, so there is nothing to pay.',
      });
      expect((await pay(jane.id, '2026-12', 0)).status).toBe(409);
      const listed = await api.call('listClientStatements', {
        token,
        params: { clientId: jane.id },
        query: ZONE,
      });
      expect(listed.body.data.map((entry) => entry.month)).toEqual(['2026-12']);
    });

    it("is another account's to read as 404, and its payout too", async () => {
      const jane = await client('Jane Roe');
      await soldItem(jane.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await statement(jane.id, '2026-11', strangerToken)).status).toBe(404);
      expect(
        (
          await api.call('listClientStatements', {
            token: strangerToken,
            params: { clientId: jane.id },
            query: ZONE,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await api.call('payClientStatement', {
            token: strangerToken,
            params: { clientId: jane.id, month: '2026-11' },
            body: { paidOn: '2026-12-05', ...ZONE, expectedTotal: usd(36_00) },
          })
        ).status,
      ).toBe(404);
      expect((await statement(jane.id, '2026-11')).body.status).toBe('open');
    });

    it('keeps a paid line when its sale goes with its marketplace, and keeps the client', async () => {
      const jane = await client('Jane Roe');
      const sold = await soldItem(jane.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(jane.id, '2026-11', 36_00)).status).toBe(201);
      // What unlinking the marketplace does to its sales.
      await api.db.deleteFrom('sale').where('id', '=', sold.saleId).execute();
      const kept = await statement(jane.id, '2026-11');
      expect(kept.body.lines).toHaveLength(1);
      expect(kept.body.lines[0]).toMatchObject({
        itemId: sold.item.id,
        title: 'Invented coat',
        clientShare: usd(36_00),
      });
      expect(kept.body.lines[0]?.saleId).toBeUndefined();

      // The item goes too (an unlink deletes the items only its import brought in): the line
      // still stands, and the client it was paid to cannot be deleted.
      await api.db.deleteFrom('inventory_item').where('id', '=', sold.item.id).execute();
      const bare = await statement(jane.id, '2026-11');
      expect(bare.body.lines[0]).toMatchObject({ clientShare: usd(36_00) });
      expect(bare.body.lines[0]?.itemId).toBeUndefined();
      const removed = await api.call('deleteClient', { token, params: { clientId: jane.id } });
      expect(removed.status).toBe(409);
      expect(removed.error.message).toBe(
        `Client ${String(jane.number)} has records in Listora, so they stay.`,
      );
    });

    it('is paid once when two payouts of it race', async () => {
      const jane = await client('Jane Roe');
      await soldItem(jane.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      const results = await Promise.all([
        pay(jane.id, '2026-11', 36_00),
        pay(jane.id, '2026-11', 36_00),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      const rows = await api.db
        .selectFrom('consignment_statement_line')
        .select('id')
        .where('client_id', '=', jane.id)
        .execute();
      expect(rows).toHaveLength(1);
    });

    it('never freezes a line while its item is moved to another client', async () => {
      const jane = await client('Jane Roe');
      const sam = await client('Sam Poe');
      const sold = await soldItem(jane.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      const [paid, moved] = await Promise.all([
        pay(jane.id, '2026-11', 36_00),
        api.call('setItemsOwner', {
          token,
          body: { itemIds: [sold.item.id], owner: { ownership: 'client', clientId: sam.id } },
        }),
      ]);
      // Either the payout came first and the move was refused, or the move came first and
      // there was nothing left to pay; never a payout to a client the item has left.
      const owner = (await api.call('getItem', { token, params: { itemId: sold.item.id } })).body
        .client?.id;
      if (paid.status === 201) {
        expect(moved.status).toBe(409);
        expect(owner).toBe(jane.id);
      } else {
        expect(paid.status).toBe(409);
        expect(moved.status).toBe(200);
        expect(owner).toBe(sam.id);
        expect((await statement(sam.id, '2026-11')).body.totals.clientTotal).toEqual(usd(36_00));
      }
    });
  });

  describe("a paid statement's day and note", () => {
    const correctPayout = (
      clientId: string,
      month: string,
      body: Record<string, unknown>,
      as = token,
    ) =>
      api.call('correctClientStatementPayout', {
        token: as,
        params: { clientId, month },
        body: { ...ZONE, ...body },
      });

    it('are corrected without undoing the payout; the amount, the method, and the lines stay', async () => {
      const ada = await client('Ada Vale');
      await soldItem(ada.id, 'Invented lamp', '2026-11-12T15:00:00Z', 100_00, 10_00);
      const paid = await pay(ada.id, '2026-11', 36_00, { note: 'Venmo sent' });
      expect(paid.status).toBe(201);

      const corrected = await correctPayout(ada.id, '2026-11', {
        paidOn: '2026-12-03',
        note: '  Paid by check   1042 ',
      });
      expect(corrected.status).toBe(200);
      expect(corrected.body.payout).toEqual({
        ...paid.body.payout,
        paidOn: '2026-12-03',
        note: 'Paid by check 1042',
      });
      // Each line is as it was paid; the day it names is the corrected one.
      expect(corrected.body.lines).toEqual(
        paid.body.lines.map((line) => ({
          ...line,
          ...(line.paidWith === undefined
            ? {}
            : { paidWith: { ...line.paidWith, paidOn: '2026-12-03' } }),
        })),
      );
      expect(corrected.body.totals).toEqual(paid.body.totals);
      expect(corrected.body.status).toBe('paid');

      // Only what is sent changes; an empty note removes the note.
      const day = await correctPayout(ada.id, '2026-11', { paidOn: '2026-12-04' });
      expect(day.body.payout).toMatchObject({ paidOn: '2026-12-04', note: 'Paid by check 1042' });
      const noNote = await correctPayout(ada.id, '2026-11', { note: '' });
      expect(noNote.status).toBe(200);
      expect(noNote.body.payout).toEqual({
        paidOn: '2026-12-04',
        amount: usd(36_00),
        method: paid.body.payout?.method,
        markedAt: paid.body.payout?.markedAt,
      });
      // The statement is still the one she paid: reading it again says the same.
      expect((await statement(ada.id, '2026-11')).body).toEqual(noNote.body);
    });

    it('refuse a day after today, a month that is not paid, and another account', async () => {
      const bea = await client('Bea Lund');
      await soldItem(bea.id, 'Invented vase', '2026-11-14T15:00:00Z', 100_00, 10_00);
      const open = await correctPayout(bea.id, '2026-11', { note: 'Too early' });
      expect(open.status).toBe(404);
      expect((await pay(bea.id, '2026-11', 36_00)).status).toBe(201);

      const future = await correctPayout(bea.id, '2026-11', { paidOn: '2026-12-14' });
      expect(future.status).toBe(422);
      expect(fieldsOf(future)).toEqual(['paidOn']);
      const nothing = await correctPayout(bea.id, '2026-11', {});
      expect(nothing.status).toBe(422);
      const stranger = await correctPayout(bea.id, '2026-11', { note: 'Not mine' }, strangerToken);
      expect(stranger.status).toBe(404);
      expect((await statement(bea.id, '2026-11')).body.payout).toMatchObject({
        paidOn: '2026-12-05',
        amount: usd(36_00),
      });
    });
  });

  describe('a return after payout', () => {
    it("comes off the client's next statement, once, and is frozen with it", async () => {
      const sam = await client('Sam Poe');
      const coat = await soldItem(sam.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(sam.id, '2026-11', 36_00)).status).toBe(201);
      await undo(coat.saleId, 'returned', '2026-12-10T15:00:00Z');

      // Alone on December, the return leaves nothing to pay and carries on.
      const alone = await statement(sam.id, '2026-12');
      expect(alone.body.lines).toEqual([
        expect.objectContaining({
          kind: 'return',
          itemId: coat.item.id,
          occurredOn: '2026-12-10',
          salePrice: usd(-100_00),
          fees: usd(-10_00),
          net: usd(-90_00),
          clientShare: usd(-36_00),
          sellerShare: usd(-54_00),
          basis: 'marketplace',
        }),
      ]);
      expect(alone.body).toMatchObject({
        totals: { clientTotal: usd(-36_00) },
        payBlocker: 'nothing_owed',
        payBlockerMessage:
          'Nothing to pay: returns outweigh what sold by $36.00, which carries to the next statement.',
      });
      const refused = await pay(sam.id, '2026-12', -36_00);
      expect(refused.status).toBe(409);
      expect(refused.error.code).toBe('invalid_state_transition');
      // The paid November statement is as it was paid.
      expect((await statement(sam.id, '2026-11')).body.totals.clientTotal).toEqual(usd(36_00));

      // A December sale of $200 ($90.00 to the client) pays the return back.
      const boots = await soldItem(sam.id, 'Invented boots', '2026-12-02T15:00:00Z', 200_00, 20_00);
      const december = await statement(sam.id, '2026-12');
      expect(december.body.lines.map((line) => [line.kind, line.itemId])).toEqual([
        ['sale', boots.item.id],
        ['return', coat.item.id],
      ]);
      expect(december.body.totals.clientTotal).toEqual(usd(54_00));
      expect(december.body.payBlocker).toBeUndefined();
      expect((await pay(sam.id, '2026-12', 54_00)).status).toBe(201);

      // The sale shows what was paid and what came back, each with its statement.
      expect(
        (await split(coat.saleId)).body.lines.map((line) => [line.kind, line.paidWith?.month]),
      ).toEqual([
        ['sale', '2026-11'],
        ['return', '2026-12'],
      ]);
      // Nothing is left open: the return was taken off once.
      const listed = await api.call('listClientStatements', {
        token,
        params: { clientId: sam.id },
        query: ZONE,
      });
      expect(listed.body.data.map((entry) => [entry.month, entry.status])).toEqual([
        ['2026-12', 'paid'],
        ['2026-11', 'paid'],
      ]);

      // Only the latest payout can be undone; then the one before it.
      const early = await undoPayout(sam.id, '2026-11');
      expect(early.status).toBe(409);
      expect(early.error.message).toBe(
        "Undo the payout for December 2026 first: only a client's latest paid statement can be undone.",
      );
      expect((await undoPayout(sam.id, '2026-12')).status).toBe(204);
      expect((await undoPayout(sam.id, '2026-12')).status).toBe(404);
      expect((await statement(sam.id, '2026-12')).body).toMatchObject({
        status: 'open',
        totals: { lineCount: 2, clientTotal: usd(54_00) },
      });
      expect((await undoPayout(sam.id, '2026-11')).status).toBe(204);
      // With November open again the returned sale was never paid, so it is simply gone.
      expect((await statement(sam.id, '2026-11')).body.lines).toEqual([]);
      expect((await statement(sam.id, '2026-12')).body.totals).toMatchObject({
        lineCount: 1,
        clientTotal: usd(90_00),
      });
    });

    it('takes back a canceled sale the same way', async () => {
      const sam = await client('Sam Poe');
      const coat = await soldItem(sam.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(sam.id, '2026-11', 36_00)).status).toBe(201);
      await undo(coat.saleId, 'canceled', '2026-12-03T15:00:00Z');
      expect((await statement(sam.id, '2026-12')).body.lines).toEqual([
        expect.objectContaining({
          kind: 'return',
          occurredOn: '2026-12-03',
          clientShare: usd(-36_00),
        }),
      ]);
    });
  });

  describe('an item with a paid-out sale', () => {
    it("stays its client's, with a sentence that says why; an unpaid sale moves with its item", async () => {
      const kim = await client('Kim Low');
      const lee = await client('Lee Fox');
      const paidOut = await soldItem(
        kim.id,
        'Invented coat',
        '2026-11-20T15:00:00Z',
        100_00,
        10_00,
      );
      expect((await pay(kim.id, '2026-11', 36_00)).status).toBe(201);
      const unpaid = await soldItem(
        kim.id,
        'Invented boots',
        '2026-12-02T15:00:00Z',
        200_00,
        20_00,
      );
      const move = (itemIds: string[], owner: Record<string, unknown>) =>
        api.call('setItemsOwner', { token, body: { itemIds, owner } });

      const refused = await move([paidOut.item.id], { ownership: 'client', clientId: lee.id });
      expect(refused.status).toBe(409);
      expect(refused.error.code).toBe('invalid_state_transition');
      expect(refused.error.message).toBe(
        `${String(paidOut.item.clientCode)} has a sale that was already paid out to Client ${String(kim.number)}, so it stays theirs. To move it, undo that payout first.`,
      );
      expect((await move([paidOut.item.id], { ownership: 'own' })).status).toBe(409);
      // One refused item refuses the whole move.
      expect(
        (await move([unpaid.item.id, paidOut.item.id], { ownership: 'client', clientId: lee.id }))
          .status,
      ).toBe(409);
      const still = await api.call('getItem', { token, params: { itemId: paidOut.item.id } });
      expect(still.body.client?.id).toBe(kim.id);
      expect(still.body.clientCode).toBe(paidOut.item.clientCode);
      const untouched = await api.call('getItem', { token, params: { itemId: unpaid.item.id } });
      expect(untouched.body.client?.id).toBe(kim.id);

      // Within its client it still moves (to a pickup).
      const pickup = await api.call('createClientPickup', {
        token,
        params: { clientId: kim.id },
        body: { pickedUpOn: '2026-11-01' },
      });
      const within = await move([paidOut.item.id], {
        ownership: 'client',
        clientId: kim.id,
        pickupId: pickup.body.id,
      });
      expect(within.status).toBe(200);

      // The sale not paid yet goes with its item: off Kim's statement, onto Lee's.
      expect((await move([unpaid.item.id], { ownership: 'client', clientId: lee.id })).status).toBe(
        200,
      );
      expect((await statement(kim.id, '2026-12')).body.lines).toEqual([]);
      expect((await statement(lee.id, '2026-12')).body.lines).toEqual([
        expect.objectContaining({ itemId: unpaid.item.id, clientShare: usd(90_00) }),
      ]);

      // Undoing the payout frees the item.
      expect((await undoPayout(kim.id, '2026-11')).status).toBe(204);
      expect(
        (await move([paidOut.item.id], { ownership: 'client', clientId: lee.id })).status,
      ).toBe(200);
    });

    it('is held by the database whatever writes the row', async () => {
      const kim = await client('Kim Low');
      const sold = await soldItem(kim.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(kim.id, '2026-11', 36_00)).status).toBe(201);
      await expect(
        api.db
          .updateTable('inventory_item')
          .set({ ownership: 'own', client_id: null, client_code: null })
          .where('id', '=', sold.item.id)
          .execute(),
      ).rejects.toMatchObject({ code: '23514', constraint: 'inventory_item_paid_out_stays' });
    });
  });

  describe("the deal's terms", () => {
    const terms = (as = token) => api.call('listConsignmentTerms', { token: as, query: ZONE });

    it('start as the standard deal and take a new version from its day on', async () => {
      const dee = await client('Dee Ash');
      const before = await soldItem(dee.id, 'Invented coat', '2026-11-30T15:00:00Z', 100_00, 10_00);
      const onTheDay = await soldItem(
        dee.id,
        'Invented hat',
        '2026-12-01T15:00:00Z',
        100_00,
        10_00,
      );

      expect((await terms()).body.data).toEqual([
        {
          standard: true,
          inEffect: true,
          clientShareBasisPoints: 4000,
          highValueThreshold: usd(150_00),
          highValueClientShareBasisPoints: 5000,
          returnAfterPayout: 'deduct_from_next',
        },
      ]);

      const created = await api.call('createConsignmentTerms', {
        token,
        query: ZONE,
        body: {
          effectiveFrom: '2026-12-01',
          clientShareBasisPoints: 4500,
          highValueThreshold: usd(120_00),
          highValueClientShareBasisPoints: 5500,
        },
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        effectiveFrom: '2026-12-01',
        standard: false,
        inEffect: true,
        clientShareBasisPoints: 4500,
        returnAfterPayout: 'deduct_from_next',
      });
      try {
        expect((await terms()).body.data.map((entry) => [entry.standard, entry.inEffect])).toEqual([
          [true, false],
          [false, true],
        ]);
        // The item sold the day before keeps the terms it sold under.
        expect((await split(before.saleId)).body.lines[0]).toMatchObject({
          clientShareBasisPoints: 4000,
          clientShare: usd(36_00),
        });
        expect((await split(onTheDay.saleId)).body.lines[0]).toMatchObject({
          clientShareBasisPoints: 4500,
          clientShare: usd(40_50),
        });

        const sameDay = await api.call('createConsignmentTerms', {
          token,
          query: ZONE,
          body: {
            effectiveFrom: '2026-12-01',
            clientShareBasisPoints: 5000,
            highValueThreshold: usd(150_00),
            highValueClientShareBasisPoints: 5000,
          },
        });
        expect(sameDay.status).toBe(409);
        expect(sameDay.error.code).toBe('already_exists');

        // Not yet in effect: a version from a day still to come.
        const later = await api.call('createConsignmentTerms', {
          token,
          query: ZONE,
          body: {
            effectiveFrom: '2027-02-01',
            clientShareBasisPoints: 5000,
            highValueThreshold: usd(150_00),
            highValueClientShareBasisPoints: 5000,
          },
        });
        expect(later.body.inEffect).toBe(false);
        expect(
          (
            await api.call('deleteConsignmentTerms', {
              token,
              params: { termsId: String(later.body.id) },
            })
          ).status,
        ).toBe(204);

        // Another account never sees them, and cannot delete them.
        expect((await terms(strangerToken)).body.data).toHaveLength(1);
        expect(
          (
            await api.call('deleteConsignmentTerms', {
              token: strangerToken,
              params: { termsId: String(created.body.id) },
            })
          ).status,
        ).toBe(404);
      } finally {
        await api.call('deleteConsignmentTerms', {
          token,
          params: { termsId: String(created.body.id) },
        });
      }
      // Deleted, the unpaid item is back under the standard deal.
      expect((await split(onTheDay.saleId)).body.lines[0]).toMatchObject({
        clientShareBasisPoints: 4000,
      });
      expect((await terms()).body.data).toHaveLength(1);
    });

    it("can make a return after payout the seller's to cover, from a day on", async () => {
      const dee = await client('Dee Ash');
      const coat = await soldItem(dee.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(dee.id, '2026-11', 36_00)).status).toBe(201);
      await undo(coat.saleId, 'returned', '2026-12-10T15:00:00Z');
      const created = await api.call('createConsignmentTerms', {
        token,
        query: ZONE,
        body: {
          effectiveFrom: '2026-12-01',
          clientShareBasisPoints: 4000,
          highValueThreshold: usd(150_00),
          highValueClientShareBasisPoints: 5000,
          returnAfterPayout: 'seller_covers',
        },
      });
      try {
        const covered = await statement(dee.id, '2026-12');
        expect(covered.body.lines).toEqual([
          expect.objectContaining({
            kind: 'return',
            net: usd(-90_00),
            clientShare: usd(0),
            sellerShare: usd(-90_00),
          }),
        ]);
        expect(covered.body.payBlockerMessage).toBe(
          'Nothing is owed on this statement: its returns take off exactly what sold. It carries to the next statement.',
        );
      } finally {
        await api.call('deleteConsignmentTerms', {
          token,
          params: { termsId: String(created.body.id) },
        });
      }
      expect((await statement(dee.id, '2026-12')).body.totals.clientTotal).toEqual(usd(-36_00));
    });

    it('refuse a day, a threshold, or a zone that cannot be', async () => {
      const bad = await api.call('createConsignmentTerms', {
        token,
        query: ZONE,
        body: {
          effectiveFrom: '1999-12-31',
          clientShareBasisPoints: 4000,
          highValueThreshold: usd(-1),
          highValueClientShareBasisPoints: 5000,
        },
      });
      expect(bad.status).toBe(422);
      expect(fieldsOf(bad)).toEqual(['effectiveFrom', 'highValueThreshold.amountCents']);
      const tooMuch = await api.call('createConsignmentTerms', {
        token,
        query: ZONE,
        body: {
          effectiveFrom: '2026-12-01',
          clientShareBasisPoints: 10_001,
          highValueThreshold: usd(150_00),
          highValueClientShareBasisPoints: 5000,
        },
      });
      expect(tooMuch.status).toBe(422);
      expect(
        fieldsOf(await api.call('listConsignmentTerms', { token, query: { timeZone: 'Nowhere' } })),
      ).toEqual(['timeZone']);
    });
  });

  describe('payday, supplies, and take-home', () => {
    it('line up what every client is owed, the supplies bought, and what the seller keeps', async () => {
      const first = await client('Jane Roe', booksToken);
      const second = await client('Sam Poe', booksToken);
      const coat = await clientItem(first.id, 'Invented coat', booksToken);
      await sale({
        account: booksAccountId,
        soldAt: '2026-11-20T15:00:00Z',
        lines: [{ itemId: coat.id, priceCents: 100_00 }],
        fees: [{ amountCents: 10_00 }],
      });
      const vest = await clientItem(second.id, 'Invented vest', booksToken);
      await sale({
        account: booksAccountId,
        soldAt: '2026-11-21T15:00:00Z',
        marketplace: 'poshmark',
        lines: [{ itemId: vest.id, priceCents: 50_00 }],
        fees: [{ amountCents: 5_00, estimated: true }],
      });
      // The seller's own item ($5.00 cost) and one not sorted yet.
      const own = await item('Invented tee', { ownership: 'own' }, booksToken);
      await api.db
        .updateTable('inventory_item')
        .set({ cost_cents: 5_00 })
        .where('id', '=', own.id)
        .execute();
      await sale({
        account: booksAccountId,
        soldAt: '2026-11-22T15:00:00Z',
        lines: [{ itemId: own.id, priceCents: 30_00 }],
        fees: [{ amountCents: 3_00 }],
      });
      const unsorted = await item('Invented cap', undefined, booksToken);
      await sale({
        account: booksAccountId,
        soldAt: '2026-11-23T15:00:00Z',
        lines: [{ itemId: unsorted.id, priceCents: 10_00 }],
        fees: [{ amountCents: 1_00 }],
      });

      const expense = (body: Record<string, unknown>) =>
        api.call('createExpense', { token: booksToken, body });
      await expense({ incurredOn: '2026-10-20', category: 'Supplies', amount: usd(8_00) });
      const mailers = await expense({
        incurredOn: '2026-11-03',
        category: 'Supplies',
        description: 'Invented poly mailers',
        amount: usd(12_50),
      });
      const tape = await expense({
        incurredOn: '2026-11-17',
        category: 'supplies',
        amount: usd(6_25),
      });
      await expense({ incurredOn: '2026-11-05', category: 'Parking', amount: usd(4_00) });
      await expense({ incurredOn: '2026-11-06', category: 'Supplies', miles: 12 });

      const payday = await api.call('getPayday', {
        token: booksToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(payday.status).toBe(200);
      expect(payday.body).toMatchObject({
        month: '2026-11',
        owedTotal: usd(54_00),
        paidTotal: usd(0),
        estimatedCount: 1,
      });
      expect(
        payday.body.clients.map((row) => [
          row.client.number,
          row.payoutMethod?.label,
          row.statement.status,
          row.statement.totals.clientTotal.amountCents,
          row.statement.payBlocker,
        ]),
      ).toEqual([
        [1, 'Venmo', 'open', 36_00, undefined],
        [2, 'Venmo', 'open', 18_00, 'estimated_lines'],
      ]);

      const supplies = await api.call('getSuppliesLog', {
        token: booksToken,
        query: { month: '2026-11' },
      });
      expect(supplies.status).toBe(200);
      expect(supplies.body).toMatchObject({
        month: '2026-11',
        category: 'Supplies',
        total: usd(18_75),
        restockDays: 2,
        lastRestockedOn: '2026-11-17',
        // October 20, November 3, November 17: two weeks apart.
        averageDaysBetweenRestocks: 14,
      });
      expect(supplies.body.entries.map((entry) => entry.id)).toEqual([
        mailers.body.id,
        tape.body.id,
      ]);
      expect(supplies.body.entries[0]).toMatchObject({
        description: 'Invented poly mailers',
        amount: usd(12_50),
      });

      const takeHome = await api.call('getTakeHome', {
        token: booksToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(takeHome.status).toBe(200);
      expect(takeHome.body).toEqual({
        month: '2026-11',
        clientItemsSold: 2,
        // $54.00 of the coat and $27.00 of the vest.
        sellerShare: usd(81_00),
        clientShare: usd(54_00),
        ownItemsSold: 2,
        // $30.00 less $3.00 of fees and its $5.00 cost, and $10.00 less $1.00.
        ownProfit: usd(31_00),
        supplies: usd(18_75),
        takeHome: usd(93_25),
        estimated: true,
      });

      // Paying the first client moves their total from owed to paid; take-home is the same.
      const paid = await api.call('payClientStatement', {
        token: booksToken,
        params: { clientId: first.id, month: '2026-11' },
        body: { paidOn: '2026-12-01', ...ZONE, expectedTotal: usd(36_00) },
      });
      expect(paid.status).toBe(201);
      const after = await api.call('getPayday', {
        token: booksToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(after.body).toMatchObject({ owedTotal: usd(18_00), paidTotal: usd(36_00) });
      expect(after.body.clients[0]?.statement).toMatchObject({
        status: 'paid',
        payout: { paidOn: '2026-12-01', amount: usd(36_00) },
      });
      const same = await api.call('getTakeHome', {
        token: booksToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(same.body).toEqual(takeHome.body);

      // December: the month the first client's statement was paid in has nothing of its own.
      const december = await api.call('getPayday', {
        token: booksToken,
        query: { month: '2026-12', ...ZONE },
      });
      expect(
        december.body.clients.map((row) => row.statement.totals.clientTotal.amountCents),
      ).toEqual([0, 18_00]);
      expect(
        (
          await api.call('getTakeHome', {
            token: booksToken,
            query: { month: '2026-12', ...ZONE },
          })
        ).body,
      ).toMatchObject({ clientItemsSold: 0, takeHome: usd(0), estimated: false });

      // Another account's month is empty.
      const other = await api.call('getPayday', {
        token: strangerToken,
        query: { month: '2026-11', ...ZONE },
      });
      expect(other.body).toMatchObject({ clients: [], owedTotal: usd(0) });
      expect(
        (await api.call('getSuppliesLog', { token: strangerToken, query: { month: '2026-11' } }))
          .body.entries,
      ).toEqual([]);
    });

    it('take a paid sale returned later off the month it came back in', async () => {
      const sam = await client('Sam Poe');
      const before = await api.call('getTakeHome', { token, query: { month: '2026-12', ...ZONE } });
      const coat = await soldItem(sam.id, 'Invented coat', '2026-11-20T15:00:00Z', 100_00, 10_00);
      expect((await pay(sam.id, '2026-11', 36_00)).status).toBe(201);
      await undo(coat.saleId, 'returned', '2026-12-10T15:00:00Z');
      const after = await api.call('getTakeHome', { token, query: { month: '2026-12', ...ZONE } });
      expect(after.body.sellerShare.amountCents - before.body.sellerShare.amountCents).toBe(-54_00);
      expect(after.body.clientShare.amountCents - before.body.clientShare.amountCents).toBe(-36_00);
      expect(after.body.clientItemsSold).toBe(before.body.clientItemsSold);
    });

    it('refuse a month still to come', async () => {
      for (const operation of ['getPayday', 'getTakeHome'] as const) {
        const future = await api.call(operation, { token, query: { month: '2027-01', ...ZONE } });
        expect(future.status).toBe(422);
        expect(fieldsOf(future)).toEqual(['month']);
      }
      expect((await api.call('getSuppliesLog', { token, query: { month: '2026-1' } })).status).toBe(
        422,
      );
    });
  });
});
