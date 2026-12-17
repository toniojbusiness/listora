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
});
