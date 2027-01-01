import { DELIST_SLA } from '@listora/auto-delist';
import { jsonb, type ConnectionStatus, type Marketplace } from '@listora/db';
import { useMarketplaceFeatures } from '@listora/marketplaces';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import type { DelistCard, SalesUncheckedCard, ShipCard, SoldUnrecordedCard } from './cards.ts';
import { saveSummarySettings } from './settings.ts';
import { loadToday } from './summary.ts';
import { createTodayHarness, type TodayHarness } from './test-support.ts';

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

describe('the Today summary (real Postgres)', () => {
  let harness: TodayHarness;
  const now = () => new Date();
  const ago = (ms: number) => new Date(Date.now() - ms);

  beforeAll(async () => {
    harness = await createTodayHarness('today_summary');
  });

  afterAll(async () => {
    await harness.close();
  });

  it('is all caught up for a new account, with an empty money summary', async () => {
    const accountId = await harness.account();
    const summary = await loadToday(harness.db, accountId, now());
    expect(summary.cards).toEqual([]);
    expect(summary.money.thisWeek).toMatchObject({ sales: 0, salesCents: 0, profitCents: 0 });
    expect(summary.money.lastWeek).toMatchObject({ sales: 0, salesCents: 0, profitCents: 0 });
  });

  describe('ship', () => {
    it('lists each sold item with its ship-by date and storage location, soonest first', async () => {
      const accountId = await harness.account();
      const location = await harness.db
        .insertInto('storage_location')
        .values({ account_id: accountId, code: 'B-12', label: 'Garage shelf 3' })
        .returning('id')
        .executeTakeFirstOrThrow();
      const later = await harness.item(accountId, { status: 'listed', title: 'Later jacket' });
      const sooner = await harness.item(accountId, {
        status: 'listed',
        title: 'Sooner jeans',
        storage_location_id: location.id,
      });
      const undated = await harness.item(accountId, { status: 'listed', title: 'Undated tee' });
      await harness.sale(accountId, 'ebay', [{ itemId: later.id }], {
        shipBy: new Date(Date.now() + 5 * DAY),
      });
      const soonerSale = await harness.sale(accountId, 'ebay', [{ itemId: sooner.id }], {
        shipBy: new Date(Date.now() + 2 * HOUR),
      });
      await harness.sale(accountId, 'poshmark', [{ itemId: undated.id }], { shipBy: null });

      const { cards } = await loadToday(harness.db, accountId, now());
      const ship = cards.filter((card): card is ShipCard => card.kind === 'ship');
      // Equal urgency keeps the soonest ship-by first, and an undated sale last.
      expect(ship.map((card) => card.item.title)).toEqual([
        'Sooner jeans',
        'Later jacket',
        'Undated tee',
      ]);
      expect(ship[0]).toMatchObject({
        id: `ship:${soonerSale.saleItemIds[0] ?? ''}`,
        urgency: 'urgent',
        title: 'Ship Sooner jeans',
        detail: 'Sold on eBay',
        saleId: soonerSale.saleId,
        location: { code: 'B-12', label: 'Garage shelf 3' },
        action: { destination: 'sale', itemId: sooner.id, saleId: soonerSale.saleId },
      });
      // The urgent one leads the whole screen; the others follow by urgency.
      expect(cards[0]?.id).toBe(ship[0]?.id);
    });

    it('drops an item once it is shipped or archived, its sale is canceled or returned, or it is history', async () => {
      const accountId = await harness.account();
      const items = await Promise.all(
        ['shipped', 'archived', 'canceled', 'returned', 'history', 'kept'].map((title) =>
          harness.item(accountId, { status: 'listed', title }),
        ),
      );
      const sales = [];
      for (const item of items)
        sales.push(await harness.sale(accountId, 'ebay', [{ itemId: item.id }]));
      await harness.setItemStatus(accountId, items[0]?.id ?? '', 'shipped');
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'archived', pre_archive_status: 'sold' })
        .where('id', '=', items[1]?.id ?? '')
        .execute();
      await harness.db
        .updateTable('sale')
        .set({ status: 'canceled', canceled_at: new Date() })
        .where('id', '=', sales[2]?.saleId ?? '')
        .execute();
      await harness.db
        .updateTable('sale')
        .set({ status: 'returned', returned_at: new Date() })
        .where('id', '=', sales[3]?.saleId ?? '')
        .execute();
      // From the sales history (it sold before the connection's history ends): never one to ship.
      await harness.db
        .updateTable('sale')
        .set({ detection_source: 'history' })
        .where('id', '=', sales[4]?.saleId ?? '')
        .execute();

      const { cards } = await loadToday(harness.db, accountId, now());
      expect(cards.filter((card) => card.kind === 'ship').map((card) => card.title)).toEqual([
        'Ship kept',
      ]);
    });
  });

  describe('delist', () => {
    it('shows a delist that waits for the seller as urgent, and one Listora runs only once it takes too long', async () => {
      const accountId = await harness.account();
      const ebay = await harness.connection(accountId, 'ebay');
      const assisted = await harness.item(accountId, { status: 'listed', title: 'Assisted coat' });
      const poshmark = await harness.listing(accountId, assisted.id, 'poshmark');
      const sold = await harness.listing(accountId, assisted.id, 'depop');
      const automatic = await harness.item(accountId, { status: 'listed', title: 'API boots' });
      await harness.listing(accountId, automatic.id, 'ebay', { connectionId: ebay });
      const soldOn = await harness.listing(accountId, automatic.id, 'mercari');
      const first = await harness.sale(accountId, 'depop', [
        { itemId: assisted.id, listingId: sold },
      ]);
      await harness.sale(accountId, 'mercari', [{ itemId: automatic.id, listingId: soldOn }]);
      // The engine hands the assisted delist to the seller (an assisted step waits for them).
      await harness.db
        .updateTable('marketplace_operation')
        .set({ status: 'needs_user_action' })
        .where('listing_id', '=', poshmark)
        .execute();

      const delistsAt = async (at: Date) =>
        (await loadToday(harness.db, accountId, at)).cards.filter(
          (card): card is DelistCard => card.kind === 'delist',
        );
      // Listora ends the eBay listing by itself, so nothing about it is on Today yet.
      expect((await delistsAt(now())).map((card) => card.item.id)).toEqual([assisted.id]);
      const delists = await delistsAt(new Date(Date.now() + DELIST_SLA.realertAfterMs));
      expect(delists).toHaveLength(2);
      expect(delists[0]).toMatchObject({
        urgency: 'urgent',
        title: 'Assisted coat sold on Depop',
        detail: 'Your turn: end the listing on Poshmark',
        status: { tone: 'action_needed' },
        remaining: ['poshmark'],
        saleId: first.saleId,
        action: { label: 'Open item to finish', destination: 'item', itemId: assisted.id },
      });
      expect(delists[1]).toMatchObject({
        urgency: 'high',
        title: 'API boots sold on Mercari',
        status: { tone: 'in_progress' },
        remaining: ['ebay'],
      });
    });

    it('drops a delist once every listing is confirmed delisted', async () => {
      const accountId = await harness.account();
      const item = await harness.item(accountId, { status: 'listed', title: 'Done dress' });
      await harness.listing(accountId, item.id, 'poshmark');
      await harness.sale(accountId, 'ebay', [{ itemId: item.id }]);
      await harness.db
        .updateTable('marketplace_operation')
        .set({ status: 'needs_user_action' })
        .where('account_id', '=', accountId)
        .execute();
      expect(
        (await loadToday(harness.db, accountId, now())).cards.map((card) => card.kind),
      ).toContain('delist');

      // The seller confirms the assisted delist: the operation succeeds by their confirmation.
      await harness.db
        .updateTable('marketplace_operation')
        .set({ status: 'succeeded', success_evidence: 'user_confirmation' })
        .where('account_id', '=', accountId)
        .where('kind', '=', 'end')
        .execute();
      const kinds = (await loadToday(harness.db, accountId, now())).cards.map((card) => card.kind);
      expect(kinds).not.toContain('delist');
    });
  });

  it('asks to reconnect only the connections the seller has to fix', async () => {
    const accountId = await harness.account();
    await harness.connection(accountId, 'ebay', { status: 'reauth_required' });
    await harness.connection(accountId, 'depop', { status: 'degraded' });
    await harness.connection(accountId, 'mercari', { mode: 'assisted', status: 'connected' });
    const { cards } = await loadToday(harness.db, accountId, now());
    expect(cards.map((card) => card.title)).toEqual(['Link eBay again']);
  });

  it("never shows Listora's own sale-check problems, which are the owner's to fix", async () => {
    const accountId = await harness.account();
    const automation = async (marketplace: 'depop' | 'mercari') =>
      (
        await harness.db
          .insertInto('marketplace_connection')
          .values({
            account_id: accountId,
            marketplace,
            mode: 'automation',
            status: 'connected',
            token_ciphertext: Buffer.from('sealed session'),
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const failing = await automation('depop');
    const overdue = await automation('mercari');
    await harness.db
      .insertInto('sale_check_schedule')
      .values([
        {
          account_id: accountId,
          connection_id: failing,
          marketplace: 'depop',
          next_check_at: ago(HOUR),
          next_reason: 'retry',
          failures_in_a_row: 3,
          last_error_code: 'element_missing',
          last_error_message: "Depop's sold items page has changed, so Listora couldn't read it.",
          health: 'failing',
          unhealthy_since: ago(3 * HOUR),
        },
        {
          account_id: accountId,
          connection_id: overdue,
          marketplace: 'mercari',
          next_check_at: ago(DAY),
          next_reason: 'scheduled',
          health: 'overdue',
          unhealthy_since: ago(DAY),
        },
      ])
      .execute();
    const summary = await loadToday(harness.db, accountId, now());
    expect(summary.cards).toEqual([]);
  });

  describe('sales not checked for a day', () => {
    /** A shop linked by signing in, 30 days ago unless said, with what its checks recorded. */
    async function shop(
      accountId: string,
      marketplace: Marketplace,
      options: {
        checked?: Date | null;
        linked?: Date;
        status?: ConnectionStatus;
        readOnly?: boolean;
        /** The newest check failed with this code, this many times in a row. */
        failing?: { code: string; times: number };
        /** When the seller asked for its reads; `null` for a connection older than that record. */
        asked?: Date | null;
      } = {},
    ): Promise<string> {
      const status = options.status ?? 'connected';
      const working = status === 'connected' || status === 'degraded';
      const { id } = await harness.db
        .insertInto('marketplace_connection')
        .values({
          account_id: accountId,
          marketplace,
          mode: 'automation',
          status,
          token_ciphertext: working ? Buffer.from('sealed session') : null,
          read_only: options.readOnly ?? false,
          created_at: options.linked ?? ago(30 * DAY),
          reads_asked_at: options.asked === undefined ? ago(30 * DAY) : options.asked,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (options.checked === undefined) return id;
      const failing = options.failing;
      await harness.db
        .insertInto('sale_check_schedule')
        .values({
          account_id: accountId,
          connection_id: id,
          marketplace,
          next_check_at: ago(HOUR),
          next_reason: failing === undefined ? 'scheduled' : 'retry',
          last_succeeded_at: options.checked,
          ...(failing === undefined
            ? {}
            : {
                last_started_at: ago(2 * HOUR),
                last_finished_at: ago(2 * HOUR),
                last_outcome: 'failed' as const,
                failures_in_a_row: failing.times,
                last_error_code: failing.code,
                last_error_message: `internal words for ${failing.code}`,
                health: 'failing' as const,
                unhealthy_since: ago(2 * DAY),
              }),
        })
        .execute();
      return id;
    }

    const unchecked = async (accountId: string) =>
      (await loadToday(harness.db, accountId, now())).cards.filter(
        (card): card is SalesUncheckedCard => card.kind === 'sales_unchecked',
      );

    it('is one card per shop last checked more than a day ago, read-only or not, and none for a shop checked since', async () => {
      const accountId = await harness.account();
      const depop = await shop(accountId, 'depop', { checked: ago(2 * DAY + HOUR) });
      const poshmark = await shop(accountId, 'poshmark', {
        checked: ago(5 * DAY + HOUR),
        readOnly: true,
      });
      await shop(accountId, 'mercari', { checked: ago(23 * HOUR) });

      const cards = await unchecked(accountId);
      expect(cards.map((card) => [card.id, card.title, card.urgency])).toEqual([
        [`sales_unchecked:${depop}`, 'Depop sales were last checked 2 days ago', 'high'],
        [`sales_unchecked:${poshmark}`, 'Poshmark sales were last checked 5 days ago', 'high'],
      ]);
      expect(cards[0]).toMatchObject({
        detail:
          "If something sold on Depop since then, Listora doesn't know yet. Tap Sync now to check again, or open Marketplaces to see if Depop needs you.",
        action: { label: 'Open Marketplaces', destination: 'marketplaces', connectionId: depop },
        connectionId: depop,
        marketplace: 'depop',
      });
      // They are the only cards: nothing else of these shops needs the seller.
      expect((await loadToday(harness.db, accountId, now())).cards).toHaveLength(2);

      // Gone as soon as a check gets through, each shop by itself.
      await harness.db
        .updateTable('sale_check_schedule')
        .set({ last_succeeded_at: new Date() })
        .where('connection_id', '=', depop)
        .execute();
      expect((await unchecked(accountId)).map((card) => card.id)).toEqual([
        `sales_unchecked:${poshmark}`,
      ]);
      await harness.db
        .updateTable('sale_check_schedule')
        .set({ last_succeeded_at: new Date() })
        .where('connection_id', '=', poshmark)
        .execute();
      expect((await loadToday(harness.db, accountId, now())).cards).toEqual([]);
    });

    it('says a shop was never checked once it has been linked for a day, not before', async () => {
      const accountId = await harness.account();
      // Linked two days ago: one with no check on record at all, one whose checks never got through.
      const depop = await shop(accountId, 'depop', { linked: ago(2 * DAY) });
      const poshmark = await shop(accountId, 'poshmark', { linked: ago(2 * DAY), checked: null });
      // Linked this morning: its first check may still be on its way.
      await shop(accountId, 'mercari', { linked: ago(3 * HOUR), checked: null });

      const cards = await unchecked(accountId);
      expect(cards.map((card) => [card.id, card.title, card.lastCheckedAt])).toEqual([
        [`sales_unchecked:${depop}`, "Depop sales haven't been checked yet", null],
        [`sales_unchecked:${poshmark}`, "Poshmark sales haven't been checked yet", null],
      ]);
      expect(cards[0]?.detail).toBe(
        "Your Depop sales aren't in Listora yet. Tap Sync now to check again, or open Marketplaces to see if Depop needs you.",
      );
    });

    it("says the fact and never Listora's own problem behind it", async () => {
      const accountId = await harness.account();
      // Last checked at a moment whose own digits hold the count of failed checks, :40.400, as
      // one in twenty moments do: the card says when, and that is not the count.
      const checked = ago(3 * DAY + HOUR);
      checked.setUTCSeconds(40, 400);
      const failing = await shop(accountId, 'depop', {
        checked,
        failing: { code: 'element_missing', times: 40 },
      });
      const working = await harness.account();
      const fine = await shop(working, 'depop', { checked: ago(3 * DAY + HOUR) });

      const [told] = await unchecked(accountId);
      const [same] = await unchecked(working);
      expect(told).toMatchObject({
        id: `sales_unchecked:${failing}`,
        title: 'Depop sales were last checked 3 days ago',
      });
      // Word for word the card of a shop whose checks simply have not run.
      expect([told?.title, told?.detail, told?.action.label]).toEqual([
        same?.title,
        same?.detail,
        same?.action.label,
      ]);
      expect(same?.id).toBe(`sales_unchecked:${fine}`);
      // Everything the card holds but its own id, which is random, and the moment of the last
      // check, which is a time and no words: either can hold any digits, the count of failed
      // checks (40) among them, as in 01:42:40.988.
      expect(told?.lastCheckedAt).toEqual(checked);
      const words = JSON.stringify(told, (key, value: unknown) =>
        key === 'lastCheckedAt' ? undefined : value,
      ).replaceAll(failing, '');
      expect(words).not.toMatch(/element_missing|internal words|failing|40/);
    });

    it('has none for a shop that waits for the seller, one not linked by signing in, or sales Listora does not check', async () => {
      const accountId = await harness.account();
      const old = { checked: ago(4 * DAY) };
      // Its reconnect card already says what to do.
      await shop(accountId, 'depop', { ...old, status: 'reauth_required' });
      await shop(accountId, 'poshmark', { ...old, status: 'revoked' });
      // eBay through its API: polled on the server, with no record per connection.
      await harness.connection(accountId, 'ebay', { mode: 'api', status: 'connected' });
      await harness.connection(accountId, 'mercari', { mode: 'assisted', status: 'connected' });
      // eBay linked by signing in, on another account: its sales are not checked for sellers
      // (its sale checks have never run live).
      const other = await harness.account();
      const ebay = await shop(other, 'ebay', old);

      useMarketplaceFeatures('verified');
      onTestFinished(() => {
        useMarketplaceFeatures('all');
      });
      const { cards } = await loadToday(harness.db, accountId, now());
      expect(cards.map((card) => card.title)).toEqual(['Link Depop again', 'Link Poshmark again']);
      expect(await unchecked(other)).toEqual([]);

      // An account in Test mode is shown every built read, eBay's too.
      await harness.db
        .updateTable('account')
        .set({ test_mode: true })
        .where('id', '=', other)
        .execute();
      expect((await unchecked(other)).map((card) => card.id)).toEqual([`sales_unchecked:${ebay}`]);
    });

    it("shows a seller her Vinted's card like any shop's: its sales are checked for every seller", async () => {
      const accountId = await harness.account();
      const vinted = await shop(accountId, 'vinted', { checked: ago(2 * DAY + HOUR) });
      useMarketplaceFeatures('verified');
      onTestFinished(() => {
        useMarketplaceFeatures('all');
      });
      expect(
        (await unchecked(accountId)).map((card) => [card.id, card.title, card.urgency]),
      ).toEqual([
        [`sales_unchecked:${vinted}`, 'Vinted sales were last checked 2 days ago', 'high'],
      ]);
    });

    it('has none for a Vinted connection from before its reads went on: nothing is read there until she asks', async () => {
      const accountId = await harness.account();
      await shop(accountId, 'vinted', { asked: null });
      await shop(accountId, 'depop', { asked: null, checked: ago(2 * DAY + HOUR) });
      expect((await unchecked(accountId)).map((card) => card.title)).toEqual([
        'Depop sales were last checked 2 days ago',
      ]);
    });

    it("never shows another account's shops", async () => {
      const accountId = await harness.account();
      await shop(accountId, 'depop', { checked: ago(2 * DAY + HOUR) });
      const stranger = await harness.account();
      expect(await unchecked(stranger)).toEqual([]);
      expect(await unchecked(accountId)).toHaveLength(1);
    });
  });

  describe('sold, with no sale', () => {
    const MINUTE = 60_000;

    /** A linked Depop shop, and an item listed there whose listing was read as sold then. */
    async function soldListing(accountId: string, title: string, readAt: Date, ofItemId?: string) {
      const existing = await harness.db
        .selectFrom('marketplace_connection')
        .select('id')
        .where('account_id', '=', accountId)
        .where('marketplace', '=', 'depop')
        .executeTakeFirst();
      const connectionId =
        existing?.id ??
        (
          await harness.db
            .insertInto('marketplace_connection')
            .values({
              account_id: accountId,
              marketplace: 'depop',
              mode: 'automation',
              status: 'connected',
              token_ciphertext: Buffer.from('sealed session'),
            })
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id;
      const itemId = ofItemId ?? (await harness.item(accountId, { status: 'listed', title })).id;
      const listingId = await harness.listing(accountId, itemId, 'depop', {
        status: 'sold',
        connectionId,
      });
      await harness.db
        .updateTable('marketplace_listing')
        .set({ ended_at: readAt, sold_unrecorded_at: readAt })
        .where('id', '=', listingId)
        .execute();
      return { connectionId, itemId, listingId };
    }

    /** A sale check of the connection that got through, started at `startedAt`. */
    async function saleCheck(
      accountId: string,
      connectionId: string,
      startedAt: Date,
      outcome: 'succeeded' | 'failed' = 'succeeded',
    ): Promise<void> {
      await harness.db
        .insertInto('sale_check_run')
        .values({
          account_id: accountId,
          connection_id: connectionId,
          marketplace: 'depop',
          kind: 'scheduled',
          reason: 'sync',
          host: 'phone',
          started_at: startedAt,
          finished_at: startedAt,
          outcome,
          ...(outcome === 'succeeded'
            ? { orders_seen: 0, items_seen: 0, new_orders: 0 }
            : { error_code: 'element_missing', error_message: "Depop's page changed." }),
        })
        .execute();
    }

    const asked = async (accountId: string) =>
      (await loadToday(harness.db, accountId, now())).cards.filter(
        (card): card is SoldUnrecordedCard => card.kind === 'sold_unrecorded',
      );

    it("asks where it sold only once the marketplace's own sales were checked since and none waits to be recorded", async () => {
      const accountId = await harness.account();
      const skirt = await soldListing(accountId, 'Plaid skirt', ago(10 * MINUTE));
      // Depop's sales were last looked at before its page read sold: a buyer may have bought it.
      await saleCheck(accountId, skirt.connectionId, ago(20 * MINUTE));
      expect(await asked(accountId)).toEqual([]);
      // A check that did not get through says nothing either.
      await saleCheck(accountId, skirt.connectionId, ago(8 * MINUTE), 'failed');
      expect(await asked(accountId)).toEqual([]);
      // One that got through since found no sale of it: only the seller knows.
      await saleCheck(accountId, skirt.connectionId, ago(5 * MINUTE));
      expect(await asked(accountId)).toEqual([
        expect.objectContaining({
          id: `sold_unrecorded:${skirt.listingId}`,
          urgency: 'high',
          title: 'Where did Plaid skirt sell?',
          marketplace: 'depop',
          listingId: skirt.listingId,
          action: expect.objectContaining({ destination: 'item', itemId: skirt.itemId }) as unknown,
        }),
      ]);

      // A Depop sale a check handed over still waits to be recorded: it may be this one.
      const event = await harness.db
        .insertInto('inbound_event')
        .values({
          account_id: accountId,
          source: 'poll',
          marketplace: 'depop',
          provider_event_id: 'order:1001',
          payload: jsonb({}),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      expect(await asked(accountId)).toEqual([]);
      // One that has waited for over an hour no longer holds the question back.
      await sql`
        update inbound_event set created_at = ${ago(2 * HOUR)} where id = ${event.id}
      `.execute(harness.db);
      expect(await asked(accountId)).toHaveLength(1);
    });

    it('stops asking once the seller answers, or the listing or its item moves on', async () => {
      const accountId = await harness.account();
      const read = ago(10 * MINUTE);
      const answered = await soldListing(accountId, 'Answered tee', read);
      const relisted = await soldListing(accountId, 'Relisted tee', read);
      const endedSince = await soldListing(accountId, 'Sold again tee', read);
      const pickup = await harness.clientPickup(accountId, '2026-09-01');
      const clientItem = await harness.pickupItem(accountId, pickup, 'listed');
      const givenBack = await soldListing(accountId, 'Given back tee', read, clientItem.id);
      const archived = await soldListing(accountId, 'Archived tee', read);
      const open = await soldListing(accountId, 'Open tee', new Date(read.getTime() + MINUTE));
      await saleCheck(accountId, open.connectionId, ago(5 * MINUTE));
      // The longest sold first.
      expect((await asked(accountId)).map((card) => card.item.id)).toEqual([
        answered.itemId,
        relisted.itemId,
        endedSince.itemId,
        givenBack.itemId,
        archived.itemId,
        open.itemId,
      ]);

      // Mark as sold: a sale of the item recorded since, here on another marketplace.
      await harness.sale(accountId, 'poshmark', [{ itemId: answered.itemId }]);
      // Relisted: the listing is for sale again.
      await harness.db
        .updateTable('marketplace_listing')
        .set({ status: 'active', ended_at: null })
        .where('id', '=', relisted.listingId)
        .execute();
      // For sale again and sold since by a sale Listora recorded: the old read says nothing now.
      await harness.db
        .updateTable('marketplace_listing')
        .set({ ended_at: ago(MINUTE) })
        .where('id', '=', endedSince.listingId)
        .execute();
      await harness.db
        .updateTable('inventory_item')
        .set({ returned_on: '2026-12-01' })
        .where('id', '=', givenBack.itemId)
        .execute();
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'archived', pre_archive_status: 'listed' })
        .where('id', '=', archived.itemId)
        .execute();
      expect((await asked(accountId)).map((card) => card.item.id)).toEqual([open.itemId]);

      // A sale recorded since that was canceled still answered it: its own "Relist it?" asks.
      await harness.sale(accountId, 'poshmark', [{ itemId: open.itemId }]);
      await harness.db
        .updateTable('sale')
        .set({ status: 'canceled', canceled_at: new Date() })
        .where('account_id', '=', accountId)
        .execute();
      await harness.setItemStatus(accountId, open.itemId, 'ready');
      expect(await asked(accountId)).toEqual([]);
    });

    it('never asks about a listing Listora took down for a sale, or one no read found sold', async () => {
      const accountId = await harness.account();
      const connectionId = (await soldListing(accountId, 'Marker tee', ago(HOUR))).connectionId;
      await harness.db
        .deleteFrom('marketplace_listing')
        .where('account_id', '=', accountId)
        .execute();
      // Sold with no read that found it so (Listora marked it sold itself after a sale elsewhere,
      // and that sale was canceled since): the sale's own "Relist it?" covers it.
      const item = await harness.item(accountId, { status: 'ready', title: 'Delisted jeans' });
      const listingId = await harness.listing(accountId, item.id, 'depop', {
        status: 'sold',
        connectionId,
      });
      await harness.db
        .updateTable('marketplace_listing')
        .set({ ended_at: ago(HOUR) })
        .where('id', '=', listingId)
        .execute();
      await saleCheck(accountId, connectionId, ago(5 * MINUTE));
      expect(await asked(accountId)).toEqual([]);
    });
  });

  it('counts the drafts into one card', async () => {
    const accountId = await harness.account();
    await harness.item(accountId, { status: 'draft' });
    await harness.item(accountId, { status: 'draft' });
    await harness.item(accountId, { status: 'ready' });
    const { cards } = await loadToday(harness.db, accountId, now());
    expect(cards).toMatchObject([{ kind: 'review_drafts', count: 2, title: '2 drafts to review' }]);
  });

  it('sums this week and last week, profit only where fees and costs are known', async () => {
    const accountId = await harness.account();
    const costed = await harness.item(accountId, { status: 'listed', cost_cents: 1200 });
    const uncosted = await harness.item(accountId, { status: 'listed' });
    const lastWeek = await harness.item(accountId, { status: 'listed', cost_cents: 500 });
    const canceled = await harness.item(accountId, { status: 'listed', cost_cents: 100 });
    const known = await harness.sale(accountId, 'ebay', [{ itemId: costed.id, priceCents: 4000 }], {
      soldAt: ago(DAY),
      shippingCents: 500,
    });
    await harness.db
      .insertInto('fee_line')
      .values([
        {
          account_id: accountId,
          sale_id: known.saleId,
          kind: 'marketplace',
          amount_cents: 520,
          source: 'actual',
        },
        {
          account_id: accountId,
          sale_id: known.saleId,
          kind: 'payment',
          amount_cents: 130,
          source: 'actual',
        },
      ])
      .execute();
    await harness.sale(accountId, 'poshmark', [{ itemId: uncosted.id, priceCents: 2500 }], {
      soldAt: ago(2 * DAY),
    });
    const previous = await harness.sale(
      accountId,
      'ebay',
      [{ itemId: lastWeek.id, priceCents: 3000 }],
      {
        soldAt: ago(9 * DAY),
      },
    );
    await harness.db
      .insertInto('fee_line')
      .values({
        account_id: accountId,
        sale_id: previous.saleId,
        kind: 'marketplace',
        amount_cents: 400,
        source: 'estimated',
      })
      .execute();
    const undone = await harness.sale(
      accountId,
      'ebay',
      [{ itemId: canceled.id, priceCents: 9900 }],
      {
        soldAt: ago(DAY),
      },
    );
    await harness.db
      .updateTable('sale')
      .set({ status: 'canceled', canceled_at: new Date() })
      .where('id', '=', undone.saleId)
      .execute();

    // A shipped sale still counts, minus its label cost.
    const labeled = await harness.item(accountId, { status: 'listed', cost_cents: 300 });
    const shippedSale = await harness.sale(
      accountId,
      'ebay',
      [{ itemId: labeled.id, priceCents: 2000 }],
      { soldAt: ago(3 * DAY) },
    );
    await harness.db
      .updateTable('sale')
      .set({ status: 'shipped', shipped_at: ago(2 * DAY), shipping_cost_cents: 450 })
      .where('id', '=', shippedSale.saleId)
      .execute();
    await harness.db
      .insertInto('fee_line')
      .values({
        account_id: accountId,
        sale_id: shippedSale.saleId,
        kind: 'marketplace',
        amount_cents: 260,
        source: 'actual',
      })
      .execute();

    const { money } = await loadToday(harness.db, accountId, now());
    expect(money.thisWeek).toMatchObject({
      sales: 3,
      itemsSold: 3,
      salesCents: 8500,
      profitCents: 4000 + 500 - 520 - 130 - 1200 + (2000 - 260 - 450 - 300),
      profitPendingSales: 1,
    });
    expect(money.lastWeek).toMatchObject({
      sales: 1,
      salesCents: 3000,
      profitCents: 3000 - 400 - 500,
      profitPendingSales: 0,
    });
  });

  describe('pickups', () => {
    // 2027-03-01 is day 90 of a pickup made on 2026-12-01.
    const at = new Date('2027-03-01T15:00:00.000Z');
    const utc = { timeZone: 'UTC' };

    it('has a card per pickup with items still out: to give back, to push, to list', async () => {
      const accountId = await harness.account();
      const day90 = await harness.clientPickup(accountId, '2026-12-01');
      await harness.pickupItem(accountId, day90, 'listed');
      await harness.pickupItem(accountId, day90, 'ready');
      await harness.pickupItem(accountId, day90, 'sold');
      await harness.pickupItem(accountId, day90, 'listed', '2027-02-20');
      const day75 = await harness.clientPickup(accountId, '2026-12-16');
      await harness.pickupItem(accountId, day75, 'listed');
      const listing = await harness.clientPickup(accountId, '2027-02-16');
      await harness.pickupItem(accountId, listing, 'ready');
      await harness.pickupItem(accountId, listing, 'draft');
      // A pickup whose items all sold or went back, and one with nothing in it yet.
      const done = await harness.clientPickup(accountId, '2026-11-01');
      await harness.pickupItem(accountId, done, 'shipped');
      await harness.pickupItem(accountId, done, 'ready', '2027-02-01');
      await harness.clientPickup(accountId, '2027-03-01');

      const { cards } = await loadToday(harness.db, accountId, at, utc);
      // The two drafts of the third pickup also count in the drafts card.
      expect(cards.map((card) => [card.kind, card.urgency, card.title])).toEqual([
        ['give_back', 'high', 'Give back 2 items to Client 1'],
        ['finish_listing', 'normal', "2 of Client 3's items still to list"],
        ['pickup_heads_up', 'normal', "Client 2's items go back in 15 days"],
        ['review_drafts', 'normal', '1 draft to review'],
      ]);
      expect(cards[0]).toMatchObject({
        id: `give_back:${day90.pickupId}`,
        action: { destination: 'pickups', clientId: day90.clientId },
        pickup: {
          pickupId: day90.pickupId,
          clientNumber: 1,
          goesBackOn: '2027-03-01',
          daysLeft: 0,
          itemCount: 2,
        },
      });
      expect(cards[1]).toMatchObject({
        detail: 'The 2 weeks to list this pickup end tomorrow.',
        pickup: { finishListingBy: '2027-03-02', itemCount: 2 },
      });
    });

    it("reads the day in the seller's time zone: the one given, else their setting's, else UTC", async () => {
      const accountId = await harness.account();
      const pickup = await harness.clientPickup(accountId, '2026-12-01');
      await harness.pickupItem(accountId, pickup, 'listed');
      // 05:30 UTC on March 1 is still February 28 in Los Angeles: day 89 there.
      const early = new Date('2027-03-01T05:30:00.000Z');
      const kinds = async (options?: { timeZone: string }) =>
        (await loadToday(harness.db, accountId, early, options)).cards.map((card) => card.kind);
      expect(await kinds({ timeZone: 'America/New_York' })).toEqual(['give_back']);
      expect(await kinds({ timeZone: 'America/Los_Angeles' })).toEqual(['pickup_heads_up']);
      expect(await kinds()).toEqual(['give_back']);
      await saveSummarySettings(harness.db, accountId, {
        enabled: true,
        localTime: '08:00',
        timeZone: 'America/Los_Angeles',
      });
      expect(await kinds()).toEqual(['pickup_heads_up']);
    });

    it("has no card for the seller's own items, which have no clock", async () => {
      const accountId = await harness.account();
      await harness.item(accountId, { status: 'listed', ownership: 'own' });
      await harness.item(accountId, { status: 'listed' });
      const { cards } = await loadToday(harness.db, accountId, at, utc);
      expect(cards).toEqual([]);
    });
  });

  it("never shows another account's work", async () => {
    const accountId = await harness.account();
    const other = await harness.account('OT');
    const item = await harness.item(other, { status: 'listed' });
    await harness.sale(other, 'ebay', [{ itemId: item.id }]);
    await harness.item(other, { status: 'draft' });
    await harness.connection(other, 'ebay', { status: 'revoked' });
    const pickup = await harness.clientPickup(other, '2020-01-01');
    await harness.pickupItem(other, pickup, 'listed');
    const summary = await loadToday(harness.db, accountId, now());
    expect(summary.cards).toEqual([]);
    expect(summary.money.thisWeek.sales).toBe(0);
  });
});
