/**
 * Taking a listing off its shop (docs/features/shop-removal.md), against real Postgres: the one
 * place every operation is queued refuses an end or a mark-sold whose cause is not a sale
 * Listora recorded as it happened, or the seller's own tap; and after a sale, a listing that is
 * not certainly the garment that sold is never ended by itself. A task asks her instead.
 */
import {
  enqueueOperation,
  onShopRemovalRefused,
  ShopRemovalRefusedError,
  type NewOperation,
  type RefusedRemoval,
} from '@listora/operations';
import { insertMember } from '@listora/db/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startAutoDelist } from './fan-out.ts';
import { runDelistSla } from './sla.ts';
import { createDelistHarness, type DelistHarness } from './test-support.ts';

describe('a listing leaves its shop only for a recorded sale or her own tap (real Postgres)', () => {
  let harness: DelistHarness;
  let ebay: string;
  let depop: string;
  let seller: string;
  let refused: RefusedRemoval[];
  let before: ReturnType<typeof onShopRemovalRefused>;

  beforeAll(async () => {
    harness = await createDelistHarness('shop_removal');
    ebay = await harness.connection('ebay');
    depop = await harness.connection('depop');
    seller = await insertMember(harness.db, harness.accountId);
  });
  afterAll(async () => {
    await harness.close();
  });
  beforeEach(() => {
    refused = [];
    before = onShopRemovalRefused((refusal) => refused.push(refusal));
  });
  afterEach(() => {
    onShopRemovalRefused(before);
  });

  const operations = (listingId: string) =>
    harness.db
      .selectFrom('marketplace_operation')
      .select(['kind', 'origin', 'status'])
      .where('listing_id', '=', listingId)
      .orderBy('created_at')
      .execute();
  const endTasks = (listingId: string) =>
    harness.db
      .selectFrom('user_task')
      .select(['kind', 'status', 'operation_id', 'sale_id', 'payload'])
      .where('listing_id', '=', listingId)
      .orderBy('id')
      .execute();
  const joined = (listingId: string, by: 'sku' | 'code' | 'seller' | 'title_photos') =>
    harness.db
      .updateTable('marketplace_listing')
      .set({ joined_by: by })
      .where('id', '=', listingId)
      .execute();
  /** An item on eBay and Depop, both by API. */
  async function onTwoShops() {
    const item = await harness.item('Corduroy jacket');
    return {
      item,
      ebay: await harness.listing(item.id, 'ebay', { connectionId: ebay }),
      depop: await harness.listing(item.id, 'depop', { connectionId: depop }),
    };
  }
  const sells = async (
    listed: { item: { id: string }; ebay: string },
    detectionSource: 'webhook' | 'history' = 'webhook',
  ) => {
    const saleId = await harness.sale('ebay', [{ itemId: listed.item.id, listingId: listed.ebay }]);
    await harness.db
      .updateTable('sale')
      .set({ detection_source: detectionSource })
      .where('id', '=', saleId)
      .execute();
    const [start] = await startAutoDelist(
      harness.db,
      {
        accountId: harness.accountId,
        saleId,
        marketplace: 'ebay',
        detectionSource,
        soldAt: new Date('2026-12-15T19:16:00Z'),
        items: [{ itemId: listed.item.id, listingId: listed.ebay }],
      },
      { adapters: harness.adapters },
    );
    return { saleId, start };
  };

  describe('where every operation is queued', () => {
    const end = (listingId: string, key: string) => ({
      accountId: harness.accountId,
      listingId,
      kind: 'end' as const,
      desired: { status: 'ended' as const },
      idempotencyKey: key,
    });

    it('refuses an end or a mark-sold with no cause, or a cause that is on no list, and says so for the owner', async () => {
      const listed = await onTwoShops();
      for (const [kind, cause] of [
        ['end', undefined],
        ['mark_sold', undefined],
        ['end', { type: 'import_answer', entryId: crypto.randomUUID() }],
        ['end', { type: 'archive', userId: seller }],
        ['end', { type: 'job' }],
        ['end', { type: 'seller_tap' }],
        ['end', 'seller_tap'],
      ] as const) {
        const asked = {
          ...end(listed.depop, crypto.randomUUID()),
          kind,
          desired: { status: kind === 'end' ? 'ended' : 'sold' },
          origin: 'user',
          ...(cause === undefined ? {} : { cause }),
        } as unknown as NewOperation;
        await expect(enqueueOperation(harness.db, asked)).rejects.toBeInstanceOf(
          ShopRemovalRefusedError,
        );
      }
      expect(await operations(listed.depop)).toEqual([]);
      // Each refusal is reported: ids, kinds, and Listora's own reason word, nothing of hers.
      expect(refused).toHaveLength(7);
      expect(refused[0]).toEqual({
        accountId: harness.accountId,
        listingId: listed.depop,
        kind: 'end',
        origin: 'user',
        cause: null,
        refusal: 'no_cause',
      });
      expect(refused.map((refusal) => [refusal.cause, refusal.refusal])).toEqual([
        [null, 'no_cause'],
        [null, 'no_cause'],
        ['import_answer', 'no_cause'],
        ['archive', 'no_cause'],
        ['job', 'no_cause'],
        ['seller_tap', 'no_cause'],
        [null, 'no_cause'],
      ]);
    });

    it("takes her own tap only from a member of the account, and never as a job's", async () => {
      const listed = await onTwoShops();
      const other = await harness.db
        .insertInto('app_user')
        .values({ auth_provider: 'dev', auth_subject: `stranger-${crypto.randomUUID()}` })
        .returning('id')
        .executeTakeFirstOrThrow();
      await expect(
        enqueueOperation(harness.db, {
          ...end(listed.depop, 'stranger'),
          origin: 'user',
          cause: { type: 'seller_tap', userId: other.id },
        }),
      ).rejects.toBeInstanceOf(ShopRemovalRefusedError);
      await expect(
        enqueueOperation(harness.db, {
          ...end(listed.depop, 'refresh'),
          origin: 'auto_refresh',
          cause: { type: 'seller_tap', userId: seller },
        }),
      ).rejects.toBeInstanceOf(ShopRemovalRefusedError);
      expect(refused.map((refusal) => refusal.refusal)).toEqual(['not_a_member', 'cause_mismatch']);
      expect(await operations(listed.depop)).toEqual([]);

      const { created } = await enqueueOperation(harness.db, {
        ...end(listed.depop, 'her-tap'),
        origin: 'user',
        cause: { type: 'seller_tap', userId: seller },
      });
      expect(created).toBe(true);
      expect(await operations(listed.depop)).toEqual([
        { kind: 'end', origin: 'user', status: 'queued' },
      ]);
      // Why it was queued stays in its history.
      const [event] = await harness.db
        .selectFrom('operation_event as event')
        .innerJoin('marketplace_operation as operation', 'operation.id', 'event.operation_id')
        .select('event.detail')
        .where('operation.listing_id', '=', listed.depop)
        .execute();
      expect(event?.detail).toMatchObject({ cause: { type: 'seller_tap', userId: seller } });
    });

    it('takes a recorded sale only with its own delist run, never a sale from her history, and never for a listing that is not certainly that garment', async () => {
      const listed = await onTwoShops();
      const saleId = await harness.sale('ebay', [
        { itemId: listed.item.id, listingId: listed.ebay },
      ]);
      const run = await harness.db
        .insertInto('delist_run')
        .values({ account_id: harness.accountId, sale_id: saleId, item_id: listed.item.id })
        .returning('id')
        .executeTakeFirstOrThrow();
      const afterSale = (key: string, cause: { type: 'recorded_sale'; saleId: string }) =>
        enqueueOperation(harness.db, {
          ...end(listed.depop, key),
          origin: 'auto_delist',
          delistRunId: run.id,
          cause,
        });

      // Another sale's id.
      await expect(
        afterSale('other-sale', { type: 'recorded_sale', saleId: crypto.randomUUID() }),
      ).rejects.toBeInstanceOf(ShopRemovalRefusedError);
      // The listing to end joined its item on her "same item" answer.
      await joined(listed.depop, 'seller');
      await expect(afterSale('unsure', { type: 'recorded_sale', saleId })).rejects.toBeInstanceOf(
        ShopRemovalRefusedError,
      );
      // The listing that sold joined by its looks.
      await harness.db
        .updateTable('marketplace_listing')
        .set({ joined_by: null })
        .where('id', '=', listed.depop)
        .execute();
      await joined(listed.ebay, 'title_photos');
      await expect(
        afterSale('unsure-sold', { type: 'recorded_sale', saleId }),
      ).rejects.toBeInstanceOf(ShopRemovalRefusedError);
      // A sale from her sales history.
      await joined(listed.ebay, 'code');
      await harness.db
        .updateTable('sale')
        .set({ detection_source: 'history' })
        .where('id', '=', saleId)
        .execute();
      await expect(afterSale('history', { type: 'recorded_sale', saleId })).rejects.toBeInstanceOf(
        ShopRemovalRefusedError,
      );
      expect(refused.map((refusal) => refusal.refusal)).toEqual([
        'cause_mismatch',
        'not_certainly_one_garment',
        'not_certainly_one_garment',
        'history_sale',
      ]);
      expect(await operations(listed.depop)).toEqual([]);

      // The one case she relies on: a sale recorded as it happened, both listings certain.
      await harness.db
        .updateTable('sale')
        .set({ detection_source: 'poll' })
        .where('id', '=', saleId)
        .execute();
      await afterSale('certain', { type: 'recorded_sale', saleId });
      expect(await operations(listed.depop)).toEqual([
        { kind: 'end', origin: 'auto_delist', status: 'queued' },
      ]);
    });

    it('asks nothing of an operation that takes no listing off a shop', async () => {
      const listed = await onTwoShops();
      await enqueueOperation(harness.db, {
        accountId: harness.accountId,
        listingId: listed.depop,
        kind: 'price',
        desired: { priceCents: 2500, currency: 'USD' },
        idempotencyKey: crypto.randomUUID(),
        origin: 'user',
      });
      expect(refused).toEqual([]);
    });
  });

  describe('after a sale', () => {
    it('ends the same item on the other shop by itself where both listings are certainly one garment: Listora posted them, or they joined by her code', async () => {
      const posted = await onTwoShops();
      const first = await sells(posted);
      expect(first.start).toMatchObject({ type: 'delist_started', delists: 1, asked: 0 });
      expect(await endTasks(posted.depop)).toEqual([]);

      const byCode = await onTwoShops();
      await joined(byCode.depop, 'code');
      const second = await sells(byCode);
      expect(second.start).toMatchObject({ type: 'delist_started', delists: 1, asked: 0 });
      expect(await operations(byCode.depop)).toMatchObject([
        { origin: 'auto_delist', status: 'queued' },
      ]);
      expect(refused).toEqual([]);
    });

    it.each(['seller', 'title_photos'] as const)(
      'ends nothing by itself where the other listing joined by %s: a task asks her, and her yes makes it certain from then on',
      async (by) => {
        const listed = await onTwoShops();
        await joined(listed.depop, by);
        const { saleId, start } = await sells(listed);
        expect(start).toMatchObject({ type: 'delist_started', delists: 0, asked: 1 });
        // Nothing queued for the shop; one task, about that listing and that sale.
        expect(await operations(listed.depop)).toEqual([]);
        expect(await endTasks(listed.depop)).toEqual([
          {
            kind: 'delist_manually',
            status: 'open',
            operation_id: null,
            sale_id: saleId,
            payload: {
              ask: 'end_still_for_sale',
              soldOn: 'ebay',
              soldAt: '2026-12-15T19:16:00.000Z',
              // Why she is asked: nothing on the two listings says they are one garment.
              sku: { result: 'missing', sold: null, listed: null },
            },
          },
        ]);
        // The item is sold, with no delist left to wait for.
        const item = await harness.db
          .selectFrom('inventory_item')
          .select('status')
          .where('id', '=', listed.item.id)
          .executeTakeFirstOrThrow();
        expect(item.status).toBe('sold');
        // Recording the sale again asks nothing twice.
        await startAutoDelist(
          harness.db,
          {
            accountId: harness.accountId,
            saleId,
            marketplace: 'ebay',
            detectionSource: 'webhook',
            soldAt: new Date('2026-12-15T19:16:00Z'),
            items: [{ itemId: listed.item.id, listingId: listed.ebay }],
          },
          { adapters: harness.adapters },
        );
        expect(await endTasks(listed.depop)).toHaveLength(1);

        // Once she has said again that the pair is one garment, the next sale ends it.
        const confirmed = await onTwoShops();
        await joined(confirmed.depop, by);
        await harness.db
          .updateTable('marketplace_listing')
          .set({ join_confirmed_at: new Date() })
          .where('id', '=', confirmed.depop)
          .execute();
        expect((await sells(confirmed)).start).toMatchObject({ delists: 1, asked: 0 });
      },
    );

    it('ends nothing by itself where the listing that sold is the uncertain one', async () => {
      const listed = await onTwoShops();
      await joined(listed.ebay, 'seller');
      expect((await sells(listed)).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(listed.depop)).toEqual([]);
      expect(await endTasks(listed.depop)).toHaveLength(1);
    });

    it('ends nothing after a sale from her sales history, however the listings joined', async () => {
      const listed = await onTwoShops();
      expect((await sells(listed, 'history')).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(listed.depop)).toEqual([]);
      expect(await endTasks(listed.depop)).toMatchObject([
        { kind: 'delist_manually', status: 'open', operation_id: null },
      ]);
      expect(refused).toEqual([]);
    });
  });

  /**
   * The seller's own rule (2026-12-31): exactly the same SKU on the same item is enough to end
   * the other listing by itself, however the two were joined; a SKU that is missing, different,
   * or on another of her items too is not.
   */
  describe('after a sale, by the SKU the two listings show', () => {
    /** What a listing shows: its reference, and its own words. */
    const shows = (
      listingId: string,
      values: { external_sku?: string; title?: string; description?: string },
    ) =>
      harness.db
        .updateTable('marketplace_listing')
        .set(values)
        .where('id', '=', listingId)
        .execute();
    const askedAbout = async (listingId: string) =>
      (await endTasks(listingId)).map((task) => (task.payload as { sku?: unknown }).sku);
    /** Two listings Listora may not treat as one garment for how they joined. */
    async function unsurePair(by: 'seller' | 'title_photos' = 'seller') {
      const listed = await onTwoShops();
      await joined(listed.depop, by);
      return listed;
    }

    it.each(['seller', 'title_photos'] as const)(
      'ends the listing by itself where both show the same code, though it joined by %s, and keeps which code matched',
      async (by) => {
        const code = by === 'seller' ? 'JR044' : 'JR045';
        const listed = await unsurePair(by);
        // One shows it as its reference, the other on a line of its own text, in small letters.
        await shows(listed.ebay, { external_sku: code });
        await shows(listed.depop, { description: `Barely worn.\n\n${code.toLowerCase()}` });
        const { saleId, start } = await sells(listed);
        expect(start).toMatchObject({ type: 'delist_started', delists: 1, asked: 0 });
        expect(await operations(listed.depop)).toMatchObject([
          { origin: 'auto_delist', status: 'queued' },
        ]);
        expect(await endTasks(listed.depop)).toEqual([]);
        // The history of the end says why, and so does the item's.
        const sku = { result: 'match', sold: code, listed: code };
        const event = await harness.db
          .selectFrom('operation_event as event')
          .innerJoin('marketplace_operation as operation', 'operation.id', 'event.operation_id')
          .select('event.detail')
          .where('operation.listing_id', '=', listed.depop)
          .executeTakeFirstOrThrow();
        expect(event.detail).toMatchObject({
          cause: { type: 'recorded_sale', saleId },
          garment: { joined: false, sku },
        });
        const line = await harness.db
          .selectFrom('audit_log')
          .select('changes')
          .where('item_id', '=', listed.item.id)
          .where('action', '=', 'item.sold')
          .executeTakeFirstOrThrow();
        expect(line.changes).toMatchObject({ delists: [{ listingId: listed.depop, sku }] });
        expect(refused).toEqual([]);
      },
    );

    it('goes by the same rule after a sale found on Vinted, and for a Vinted listing after a sale elsewhere', async () => {
      const vinted = await harness.connection('vinted', 'automation');
      /** An item on Depop and Vinted, joined on her answer, whose listings show these codes. */
      const pair = async (onDepop: string, onVinted: string) => {
        const item = await harness.item('Linen dress');
        const listed = {
          item,
          depop: await harness.listing(item.id, 'depop', { connectionId: depop }),
          vinted: await harness.listing(item.id, 'vinted', { connectionId: vinted }),
        };
        await joined(listed.vinted, 'seller');
        await shows(listed.depop, { external_sku: onDepop });
        // Vinted has no field for a code: it is on a line of the listing's text.
        await shows(listed.vinted, { description: `Worn once.\n\n${onVinted}` });
        return listed;
      };
      const sellsOn = async (
        marketplace: 'depop' | 'vinted',
        listed: Awaited<ReturnType<typeof pair>>,
      ) => {
        const items = [{ itemId: listed.item.id, listingId: listed[marketplace] }];
        const [start] = await startAutoDelist(
          harness.db,
          {
            accountId: harness.accountId,
            saleId: await harness.sale(marketplace, items),
            marketplace,
            detectionSource: 'poll',
            soldAt: new Date(),
            items,
          },
          { adapters: harness.adapters },
        );
        return start;
      };

      const same = await pair('JR070', 'JR070');
      expect(await sellsOn('vinted', same)).toMatchObject({ delists: 1, asked: 0 });
      expect(await operations(same.depop)).toMatchObject([{ origin: 'auto_delist' }]);

      const differs = await pair('JR071', 'JR072');
      expect(await sellsOn('vinted', differs)).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(differs.depop)).toEqual([]);
      expect(await askedAbout(differs.depop)).toEqual([
        { result: 'different', sold: 'JR072', listed: 'JR071' },
      ]);

      const elsewhere = await pair('JR073', 'JR073');
      expect(await sellsOn('depop', elsewhere)).toMatchObject({ delists: 1, asked: 0 });
      expect(await operations(elsewhere.vinted)).toMatchObject([{ origin: 'auto_delist' }]);
      expect(refused).toEqual([]);
    });

    it("goes by the item's own code when the sale names no listing: her own Mark as sold", async () => {
      const listed = await unsurePair();
      await shows(listed.depop, { external_sku: listed.item.sku });
      const saleId = await harness.sale('ebay', [{ itemId: listed.item.id, listingId: null }]);
      const [start] = await startAutoDelist(
        harness.db,
        {
          accountId: harness.accountId,
          saleId,
          marketplace: 'ebay',
          detectionSource: 'manual',
          soldAt: new Date(),
          items: [{ itemId: listed.item.id, listingId: null }],
        },
        { adapters: harness.adapters },
      );
      expect(start).toMatchObject({ delists: 1, asked: 0 });
    });

    it('asks her where a code is missing, though title, brand, size, words, and photos are all the same', async () => {
      const listed = await unsurePair('title_photos');
      const words = {
        title: 'Vintage corduroy jacket size M',
        description: 'Brown corduroy jacket, size M. Barely worn.',
      };
      await shows(listed.ebay, { ...words, external_sku: 'JR050' });
      await shows(listed.depop, words);
      expect((await sells(listed)).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(listed.depop)).toEqual([]);
      expect(await askedAbout(listed.depop)).toEqual([
        { result: 'missing', sold: 'JR050', listed: null },
      ]);
    });

    it('asks her where the two codes differ', async () => {
      const listed = await unsurePair();
      await shows(listed.ebay, { external_sku: 'JR051' });
      await shows(listed.depop, { external_sku: 'JR052' });
      expect((await sells(listed)).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(listed.depop)).toEqual([]);
      expect(await askedAbout(listed.depop)).toEqual([
        { result: 'different', sold: 'JR051', listed: 'JR052' },
      ]);
    });

    it('asks her where another of her items has the code too, on the item or only in its listing', async () => {
      const onItem = await unsurePair();
      const other = await harness.item('Another jacket');
      await shows(onItem.ebay, { external_sku: other.sku });
      await shows(onItem.depop, { external_sku: other.sku });
      expect((await sells(onItem)).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await askedAbout(onItem.depop)).toEqual([
        { result: 'duplicated', sold: other.sku, listed: other.sku, duplicate: other.sku },
      ]);

      const inListing = await unsurePair();
      await shows(inListing.ebay, { external_sku: 'JR053' });
      await shows(inListing.depop, { external_sku: 'JR053' });
      const third = await harness.item('A third jacket');
      const elsewhere = await harness.listing(third.id, 'poshmark');
      await shows(elsewhere, { title: 'A third jacket', description: 'Soft.\nJR053' });
      expect((await sells(inListing)).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(inListing.depop)).toEqual([]);
      expect(await askedAbout(inListing.depop)).toEqual([
        { result: 'duplicated', sold: 'JR053', listed: 'JR053', duplicate: 'JR053' },
      ]);
      // The other item's listing is not touched, and not asked about.
      expect(await operations(elsewhere)).toEqual([]);
      expect(await endTasks(elsewhere)).toEqual([]);
    });

    // Pairs Listora is certain of by how they joined: it posted both (`onTwoShops`).
    it('asks her about a pair Listora posted where the two codes differ, or another item has one of them', async () => {
      const differ = await onTwoShops();
      await shows(differ.ebay, { external_sku: 'JR060' });
      await shows(differ.depop, { external_sku: 'JR061' });
      expect((await sells(differ)).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await askedAbout(differ.depop)).toEqual([
        { result: 'different', sold: 'JR060', listed: 'JR061' },
      ]);

      // Both show it, or only the one that sold does.
      for (const both of [true, false]) {
        const code = both ? 'JR062' : 'JR063';
        const shared = await onTwoShops();
        await shows(shared.ebay, { external_sku: code });
        if (both) await shows(shared.depop, { external_sku: code });
        const other = await harness.item('Another jacket');
        await shows(await harness.listing(other.id, 'poshmark'), { external_sku: code });
        expect((await sells(shared)).start).toMatchObject({ delists: 0, asked: 1 });
        expect(await operations(shared.depop)).toEqual([]);
        expect(await askedAbout(shared.depop)).toEqual([
          { result: 'duplicated', sold: code, listed: both ? code : null, duplicate: code },
        ]);
      }
      expect(refused).toEqual([]);
    });

    it("ends a pair Listora posted by itself where a code is missing, or the two are the item's own client code and system code", async () => {
      const missing = await onTwoShops();
      await shows(missing.depop, { external_sku: 'JR064' });
      expect((await sells(missing)).start).toMatchObject({ delists: 1, asked: 0 });

      const own = await onTwoShops();
      const client = await harness.db
        .insertInto('client')
        .values({
          account_id: harness.accountId,
          number: 1,
          name: 'Test client',
          code_letters: 'JR',
          color: 'teal',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await harness.db
        .updateTable('inventory_item')
        .set({ ownership: 'client', client_id: client.id, client_code: 'JR065' })
        .where('id', '=', own.item.id)
        .execute();
      await shows(own.ebay, { external_sku: own.item.sku });
      await shows(own.depop, { external_sku: 'JR065' });
      expect((await sells(own)).start).toMatchObject({ delists: 1, asked: 0 });
    });

    it('ends nothing for the same code without a recorded sale, or after one from her sales history', async () => {
      const listed = await unsurePair();
      await shows(listed.ebay, { external_sku: 'JR054' });
      await shows(listed.depop, { external_sku: 'JR054' });
      const saleId = await harness.sale('ebay', [
        { itemId: listed.item.id, listingId: listed.ebay },
      ]);
      // No delist run is that sale's: the code alone is no cause.
      for (const cause of [undefined, { type: 'same_sku', sku: 'JR054' }]) {
        await expect(
          enqueueOperation(harness.db, {
            accountId: harness.accountId,
            listingId: listed.depop,
            kind: 'end',
            desired: { status: 'ended' },
            idempotencyKey: crypto.randomUUID(),
            origin: 'user',
            ...(cause === undefined ? {} : { cause }),
          } as unknown as NewOperation),
        ).rejects.toBeInstanceOf(ShopRemovalRefusedError);
      }
      await harness.db.deleteFrom('sale').where('id', '=', saleId).execute();
      expect((await sells(listed, 'history')).start).toMatchObject({ delists: 0, asked: 1 });
      expect(await operations(listed.depop)).toEqual([]);
    });

    it('changes nothing she has when it lands: a sale from before keeps its question, and no item, code, listing, or join moves', async () => {
      // Sold before the rule: she was asked, and has not answered.
      const before = await unsurePair();
      const { saleId } = await sells(before);
      await shows(before.ebay, { external_sku: 'JR055' });
      await shows(before.depop, { external_sku: 'JR055' });
      // Not sold: two listings with the same code, joined on her answer.
      const forSale = await unsurePair();
      await shows(forSale.ebay, { external_sku: 'JR056' });
      await shows(forSale.depop, { external_sku: 'JR056' });
      const ids = [before.item.id, forSale.item.id];
      const everything = async () => ({
        items: await harness.db
          .selectFrom('inventory_item')
          .selectAll()
          .where('id', 'in', ids)
          .orderBy('id')
          .execute(),
        listings: await harness.db
          .selectFrom('marketplace_listing')
          .selectAll()
          .where('item_id', 'in', ids)
          .orderBy('id')
          .execute(),
        tasks: await harness.db
          .selectFrom('user_task')
          .selectAll()
          .where('item_id', 'in', ids)
          .orderBy('id')
          .execute(),
        operations: [...(await operations(before.depop)), ...(await operations(forSale.depop))],
      });
      const was = await everything();
      expect(was.tasks).toHaveLength(1);
      expect(was.operations).toEqual([]);

      // Everything that runs by itself: the same sale reported again, and the minute's job.
      await startAutoDelist(
        harness.db,
        {
          accountId: harness.accountId,
          saleId,
          marketplace: 'ebay',
          detectionSource: 'webhook',
          soldAt: new Date('2026-12-15T19:16:00Z'),
          items: [{ itemId: before.item.id, listingId: before.ebay }],
        },
        { adapters: harness.adapters },
      );
      await runDelistSla({ db: harness.db, logger: { info: () => undefined } });
      expect(await everything()).toEqual(was);

      // It applies from the next sale on.
      expect((await sells(forSale)).start).toMatchObject({ delists: 1, asked: 0 });
    });
  });
});
