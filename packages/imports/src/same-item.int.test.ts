/**
 * Every "same item" answer can be undone when she asks for it, and is never asked about again, on
 * real Postgres (docs/features/shop-removal.md, "Undoing an answer"), and two sold items that look like one
 * garment are asked about and never joined by their looks (docs/features/imports.md, "Two sold
 * items, one garment").
 *
 * "Exactly what was there before" is compared as the database keeps it: every row of her items,
 * listings, posts, tasks, and sales, whole, before her answer and after she undid it, leaving
 * out only the counters that say a row was written (`updated_at`, `version`).
 *
 * Every listing, code, client, price, and order is invented.
 */
import {
  orderEventPayload,
  recordSaleOrder,
  SALE_ORDER_TASK,
  type AutomatedMarketplace,
} from '@listora/automation';
import { createInventoryItem, jsonb, type JsonObject } from '@listora/db';
import type { ListedListing, RemoteOrder } from '@listora/marketplaces';
import { listingSoldUnrecorded, recordSale } from '@listora/sales';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { questionFacts, questionWords, WHY_MAX_LENGTH } from './question-words.ts';
import { AnswerRefusedError, answerImportQuestion, type ImportAnswer } from './resolve.ts';
import {
  addSeparatedPhotos,
  isSeparatedPhotosPayload,
  SEPARATED_PHOTOS_TASK,
  undoSameItemAnswer,
} from './same-item.ts';
import { MAX_LOOK_ALIKES } from './look-alikes.ts';
import { soldItemMaker } from './sold.ts';
import { startListingImport } from './start.ts';
import { importHarness } from './test-support.ts';

const DAY = 24 * 3_600_000;
/** A photograph, and the same one as another shop crops it: sixteen bits apart. */
const SQUARE = '0000000000000000';
const UPRIGHT = '000000000000ffff';

describe('a "same item" answer, undone when she asks (real Postgres)', () => {
  const harness = importHarness('same_item_answers');

  const depop = (id: string, text: string, code: string | null = null) =>
    harness.listing(
      id,
      {
        title: null,
        description: `${text}${code === null ? '' : `\n\n${code}`}`,
        priceCents: 2800,
      },
      {},
      id,
    );
  const poshmark = (id: string, title: string, code: string | null = null) =>
    harness.listing(
      id,
      { title, description: `Lined.${code === null ? '' : `\n\n${code}`}`, priceCents: 3100 },
      {},
      id,
    );

  const itemOf = async (listing: string) =>
    (
      await harness.db
        .selectFrom('marketplace_listing')
        .select('item_id')
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', '=', listing)
        .executeTakeFirstOrThrow()
    ).item_id;

  const TABLES = [
    'inventory_item',
    'marketplace_listing',
    'marketplace_operation',
    'user_task',
    'photo',
    'client',
    'sale',
    'sale_item',
    'fee_line',
    'delist_run',
  ] as const;
  type Everything = Record<(typeof TABLES)[number], Record<string, unknown>[]>;

  /** Every row she has, whole, as the database keeps it, but for what only says "written". */
  async function everything(): Promise<Everything> {
    const read = await Promise.all(
      TABLES.map(async (table) => {
        const { rows } = await sql<{ row: Record<string, unknown> }>`
          select to_jsonb(each) - 'updated_at' - 'version' as row from ${sql.table(table)} as each
          where account_id = ${harness.accountId} order by id
        `.execute(harness.db);
        return [table, rows.map(({ row }) => row)] as const;
      }),
    );
    return Object.fromEntries(read) as Everything;
  }

  /** What `after` has of the rows there were in `before`, for a comparison that says which. */
  const ofThese = (before: Everything, after: Everything) =>
    Object.fromEntries(
      TABLES.map((table) => {
        const ids = new Set(before[table].map((row) => row['id']));
        return [table, after[table].filter((row) => ids.has(row['id']))];
      }),
    );
  const newIn = (before: Everything, after: Everything, table: (typeof TABLES)[number]) => {
    const ids = new Set(before[table].map((row) => row['id']));
    return after[table].filter((row) => !ids.has(row['id']));
  };

  /** The newest entry about the listing, in whichever import. */
  const entryOf = (listing: string) =>
    harness.db
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('account_id', '=', harness.accountId)
      .where('external_listing_id', '=', listing)
      .orderBy('id', 'desc')
      .executeTakeFirstOrThrow();
  /** The listings she is asked about now, in the newest import of each shop. */
  async function asked(): Promise<string[]> {
    const { rows } = await sql<{ listing: string }>`
      select entry.external_listing_id as listing from listing_import_entry as entry
      where entry.account_id = ${harness.accountId} and entry.outcome = 'needs_you'
        and entry.import_id in (
          select distinct on (connection_id) id from listing_import
          where account_id = ${harness.accountId}
          order by connection_id, created_at desc, id desc)
      order by 1
    `.execute(harness.db);
    return rows.map((row) => row.listing);
  }

  async function answers(listing: string, answer: ImportAnswer) {
    const entry = await entryOf(listing);
    await answerImportQuestion(
      harness.db,
      {
        accountId: harness.accountId,
        userId: harness.userId,
        importId: entry.import_id,
        entryId: entry.id,
      },
      answer,
      0,
    );
  }
  /** She asks to undo the answer about the listing. */
  async function undoes(listing: string) {
    const row = await harness.db
      .selectFrom('marketplace_listing')
      .select('id')
      .where('account_id', '=', harness.accountId)
      .where('external_listing_id', '=', listing)
      .executeTakeFirstOrThrow();
    return undoSameItemAnswer(harness.db, {
      accountId: harness.accountId,
      userId: harness.userId,
      listingId: row.id,
    });
  }
  async function refusal(listing: string): Promise<string> {
    try {
      await undoes(listing);
    } catch (error) {
      if (error instanceof AnswerRefusedError) return error.message;
      throw error;
    }
    throw new Error('the answer was undone');
  }
  /** The words the app shows under the first item of the newest import's question. */
  async function words(listing: string): Promise<string> {
    const entry = await entryOf(listing);
    const [candidate] = entry.candidates as { itemId: string; reason: 'near' }[];
    if (candidate === undefined) throw new Error('the question names no item');
    const facts = await questionFacts(
      harness.db,
      { accountId: harness.accountId, importId: entry.import_id },
      [candidate.itemId],
    );
    const why = questionWords(entry, candidate, facts);
    expect(why.length).toBeLessThanOrEqual(WHY_MAX_LENGTH);
    return why;
  }

  /** As an answer given before what it changed was kept. */
  const givenBefore = async () => {
    for (const table of ['same_item_answer', 'import_double'] as const) {
      await harness.db
        .updateTable(table)
        .set({ before: null })
        .where('account_id', '=', harness.accountId)
        .execute();
    }
  };
  /** The import's reading is over, and the worker settles what it read. */
  const finishes = async (importId: string) => {
    await harness.db
      .updateTable('listing_import')
      .set({ status: 'importing', read_at: sql<Date>`now()`, finished_at: null })
      .where('id', '=', importId)
      .execute();
    await harness.settled(importId);
  };
  /** A sync of a shop with nothing for sale: its import starts, reads nothing, and finishes. */
  const syncs = async (marketplace: AutomatedMarketplace) => {
    const started = await startListingImport(harness.db, {
      accountId: harness.accountId,
      marketplace,
    });
    await finishes(started.id);
  };

  const queuedPhotos = async () => {
    const { rows } = await sql<{ payload: unknown }>`
      select payload from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = ${SEPARATED_PHOTOS_TASK})
        and payload->>'accountId' = ${harness.accountId}
    `.execute(harness.db);
    return rows.map((row) => row.payload).filter(isSeparatedPhotosPayload);
  };

  /** Her skirt on Depop, with her code and price, and a Poshmark listing that asks about it. */
  async function askedAboutSkirt(status: 'listed' | 'sold' = 'listed') {
    await harness.run('depop', [depop('skirt', 'Plaid wool skirt lined', 'JR021')]);
    const skirt = await itemOf('skirt');
    await harness.db
      .updateTable('inventory_item')
      .set({ list_price_cents: 4400, title: 'My plaid skirt' })
      .where('id', '=', skirt)
      .execute();
    if (status === 'sold') {
      await harness.db
        .updateTable('marketplace_listing')
        .set({
          status: 'sold',
          ended_at: sql<Date>`now()`,
          marked_sold_at: sql<Date>`now()`,
          sold_unrecorded_at: sql<Date>`now()`,
        })
        .where('item_id', '=', skirt)
        .execute();
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', skirt)
        .execute();
    }
    const again = [poshmark('p-skirt', 'Plaid wool skirt', status === 'sold' ? 'JR021' : null)];
    await harness.db
      .updateTable('inventory_item')
      .set({ title: 'Plaid wool skirt' })
      .where('id', '=', skirt)
      .execute();
    const { entries } = await harness.run('poshmark', again);
    expect(entries).toMatchObject([{ outcome: 'needs_you', item_id: null }]);
    return { skirt, again };
  }

  describe('1. a listing that was no item yet', () => {
    it('is never asked about again: no later read of her shop puts a question about it', async () => {
      const { skirt, again } = await askedAboutSkirt();
      await answers('p-skirt', { answer: 'same_item', itemId: skirt });
      const joined = await everything();
      for (const old of [false, true]) {
        if (old) await givenBefore();
        await harness.db
          .updateTable('same_item_answer')
          .set({ answered_at: new Date(Date.now() - 30 * DAY) })
          .where('account_id', '=', harness.accountId)
          .execute();
        expect((await harness.run('poshmark', again)).row).toMatchObject({
          needs_you: 0,
          already_listed: 1,
        });
        await syncs('depop');
        expect(await asked()).toEqual([]);
      }
      expect((await everything()).inventory_item).toEqual(joined.inventory_item);
    });

    it('is undone when she asks: her item is exactly what it was before the answer, and the listing is an item of its own with its photos', async () => {
      const { skirt, again } = await askedAboutSkirt();
      const before = await everything();
      await answers('p-skirt', { answer: 'same_item', itemId: skirt });
      await undoes('p-skirt');

      const after = await everything();
      expect(ofThese(before, after)).toEqual(before);
      const [own, ...more] = newIn(before, after, 'inventory_item');
      expect(more).toEqual([]);
      expect(own).toMatchObject({
        title: 'Plaid wool skirt',
        status: 'listed',
        list_price_cents: 3100,
        ownership: 'own',
      });
      expect(newIn(before, after, 'marketplace_listing')).toMatchObject([
        {
          item_id: own?.['id'],
          external_listing_id: 'p-skirt',
          status: 'active',
          joined_by: null,
        },
      ]);
      // Nothing was asked of a shop.
      expect(after.marketplace_operation).toEqual([]);

      // Its photo follows, once, and an item with photos is left alone.
      const [payload] = await queuedPhotos();
      if (payload === undefined) throw new Error('no photos were asked for');
      expect(await addSeparatedPhotos(harness.deps, payload)).toBe(1);
      expect(await addSeparatedPhotos(harness.deps, payload)).toBe(0);

      // It is hers to have said: no later read asks about it, or joins it, again.
      const next = await harness.run('poshmark', again);
      expect(next.row).toMatchObject({ needs_you: 0, already_listed: 1, imported: 0, merged: 0 });
      expect(ofThese(before, await everything())).toEqual(before);
    });

    it('is undone once, and only where an answer of hers stands', async () => {
      const { skirt, again } = await askedAboutSkirt();
      expect(await refusal('skirt')).toBe(
        'This listing is already on its own item. Pull down to see it.',
      );
      await answers('p-skirt', { answer: 'same_item', itemId: skirt });
      await undoes('p-skirt');
      const undone = await everything();
      expect(await refusal('p-skirt')).toBe(
        'This listing is already on its own item. Pull down to see it.',
      );
      expect(await everything()).toEqual(undone);
      // Another account's listing is not hers to undo.
      const row = undone.marketplace_listing.find((each) => each['item_id'] === skirt);
      await expect(
        undoSameItemAnswer(harness.db, {
          accountId: await harness.otherAccount(),
          userId: harness.userId,
          listingId: String(row?.['id']),
        }),
      ).rejects.toBeInstanceOf(AnswerRefusedError);
      expect((await harness.run('poshmark', again)).row).toMatchObject({ needs_you: 0 });
    });

    it('is undone from an item that had sold: the item stays sold as she had it, and the task that asked to end the listing goes', async () => {
      const { skirt } = await askedAboutSkirt('sold');
      const before = await everything();
      await answers('p-skirt', { answer: 'same_item', itemId: skirt });
      expect((await everything()).user_task).toMatchObject([{ status: 'open', item_id: skirt }]);
      await undoes('p-skirt');
      const after = await everything();
      expect(ofThese(before, after)).toEqual(before);
      expect(after.user_task).toMatchObject([{ status: 'dismissed' }]);
    });

    it('keeps what she changed on her item since the answer', async () => {
      const { skirt } = await askedAboutSkirt();
      await answers('p-skirt', { answer: 'same_item', itemId: skirt });
      await harness.db
        .updateTable('inventory_item')
        .set({ title: 'Renamed by her', list_price_cents: 5900 })
        .where('id', '=', skirt)
        .execute();
      await undoes('p-skirt');
      expect((await everything()).inventory_item.find((row) => row['id'] === skirt)).toMatchObject({
        title: 'Renamed by her',
        list_price_cents: 5900,
        client_code: 'JR021',
        status: 'listed',
      });
    });
  });

  describe('2. what gave way to the listing', () => {
    /** An item she made whose own post to Depop did not go up, two days ago. */
    async function notUp(how: 'failed' | 'by_hand') {
      const connectionId = await harness.link('depop');
      const item = await createInventoryItem(harness.db, harness.accountId, {
        title: 'Rust trousers',
        description: 'Corduroy trousers in rust, high waist, wide leg.',
        status: how === 'failed' ? 'ready' : 'draft',
        ownership: 'own',
        created_at: new Date(Date.now() - 5 * DAY),
      });
      const record = await harness.db
        .insertInto('marketplace_listing')
        .values({
          account_id: harness.accountId,
          item_id: item.id,
          marketplace: 'depop',
          connection_id: connectionId,
          status: 'draft',
          description: 'Corduroy trousers in rust, high waist, wide leg.',
          price_cents: 3400,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const failed = how === 'failed';
      const post = await harness.db
        .insertInto('marketplace_operation')
        .values({
          account_id: harness.accountId,
          listing_id: record.id,
          kind: 'create',
          idempotency_key: `invented-${record.id}`,
          desired: jsonb({ status: 'active' }),
          content: jsonb({}),
          status: failed ? 'failed' : 'needs_user_action',
          attempts: 3,
          origin: 'user',
          ...(failed ? { error_code: 'form_not_kept', error_message: 'Invented failure.' } : {}),
          created_at: new Date(Date.now() - 2 * DAY),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await harness.db
        .insertInto('operation_event')
        .values({
          account_id: harness.accountId,
          operation_id: post.id,
          from_status: 'running',
          to_status: failed ? 'failed' : 'needs_user_action',
          attempt: 3,
          error_code: failed ? 'form_not_kept' : null,
          detail: jsonb(
            failed ? { error: { code: 'form_not_kept', message: 'Invented failure.' } } : {},
          ),
          created_at: new Date(Date.now() - 2 * DAY),
        })
        .execute();
      if (!failed) {
        await harness.db
          .insertInto('user_task')
          .values({
            account_id: harness.accountId,
            kind: 'list_manually',
            item_id: item.id,
            listing_id: record.id,
            operation_id: post.id,
          })
          .execute();
      }
      return item.id;
    }

    it.each([
      ['a post that failed', 'failed', false],
      ['a post that waited for her, with its task', 'by_hand', false],
      ['a post that failed, for an answer given before this was kept', 'failed', true],
      ['a post that waited for her, for an answer given before this was kept', 'by_hand', true],
    ] as const)('gives back %s, exactly as it was', async (_what, how, old) => {
      const trousers = await notUp(how);
      const cords = [depop('d-cords', 'Rust cords, so comfy, barely worn')];
      await harness.run('depop', cords);
      const before = await everything();
      await answers('d-cords', { answer: 'same_item', itemId: trousers });
      expect((await everything()).marketplace_operation).toMatchObject([{ status: 'canceled' }]);
      if (old) await givenBefore();
      await undoes('d-cords');

      const after = await everything();
      // An item she had as a draft was made ready by a listing; only what was kept of the
      // answer says that it was a draft.
      const draft = old && how === 'by_hand' ? { status: 'ready' } : {};
      expect(ofThese(before, after)).toEqual({
        ...before,
        inventory_item: before.inventory_item.map((row) => ({ ...row, ...draft })),
      });
      expect(await itemOf('d-cords')).not.toBe(trousers);
    });

    it.each([
      ['', false],
      [', but for its price, for an answer given before this was kept', true],
    ] as const)(
      'gives back a listing she had posted by hand, with no id on the shop, as it was%s',
      async (_what, old) => {
        const text = 'Linen shirt in white with a wide collar and pearl buttons, worn twice.';
        await harness.link('depop');
        const held = await createInventoryItem(harness.db, harness.accountId, {
          title: 'White linen shirt',
          description: text,
          status: 'listed',
          ownership: 'own',
          created_at: new Date(Date.now() - 5 * DAY),
        });
        await harness.db
          .insertInto('marketplace_listing')
          .values({
            account_id: harness.accountId,
            item_id: held.id,
            marketplace: 'depop',
            status: 'active',
            title: 'White linen shirt',
            description: text,
            price_cents: 3900,
            user_confirmed_at: new Date(Date.now() - DAY),
          })
          .execute();
        // The shop's listing has nearly the words: she is asked, and says it is that one.
        const shown = [depop('d-shirt', `${text} Message me first!`)];
        const { entries } = await harness.run('depop', shown);
        expect(entries).toMatchObject([{ outcome: 'needs_you' }]);
        const before = await everything();
        await answers('d-shirt', { answer: 'same_item', itemId: held.id });
        expect((await everything()).marketplace_listing).toMatchObject([
          { external_listing_id: 'd-shirt', price_cents: 2800 },
        ]);
        if (old) await givenBefore();
        await undoes('d-shirt');

        const after = await everything();
        expect(ofThese(before, after)).toEqual({
          ...before,
          marketplace_listing: before.marketplace_listing.map((row) => ({
            ...row,
            ...(old ? { price_cents: 2800 } : {}),
          })),
        });
        const [own] = newIn(before, after, 'marketplace_listing');
        expect(own).toMatchObject({
          external_listing_id: 'd-shirt',
          status: 'active',
          price_cents: 2800,
        });
        expect(own?.['item_id']).not.toBe(held.id);
      },
    );
  });

  const saleJob = () => ({
    db: harness.db,
    adapters: () => undefined,
    logger: harness.deps.logger,
    soldItems: soldItemMaker(harness.deps),
  });

  /** A sold Poshmark listing's order, sold a month ago and shipped, as a sale check finds it. */
  async function saleCheckFinds(
    listing: ListedListing,
    kind: 'history' | 'poll' = 'history',
  ): Promise<void> {
    const order: RemoteOrder = {
      externalOrderId: `P-${listing.externalListingId}`,
      soldAt: kind === 'history' ? new Date(Date.now() - 30 * DAY) : new Date(),
      shipped: kind === 'history',
      items: [
        {
          externalListingId: listing.externalListingId,
          title: listing.title,
          priceCents: 5200,
          currency: 'USD',
          listing: { ...listing, status: 'sold' },
        },
      ],
    };
    const event = await harness.db
      .insertInto('inbound_event')
      .values({
        account_id: harness.accountId,
        source: 'poll',
        marketplace: 'poshmark',
        provider_event_id: `history:order:${order.externalOrderId}`,
        signature_ok: null,
        payload: jsonb(orderEventPayload(await harness.link('poshmark'), order) as JsonObject),
        external_user_id: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await recordSaleOrder(saleJob(), { accountId: harness.accountId, inboundEventId: event.id });
  }
  /** Runs the sale jobs her answer asked for, as the worker would. */
  async function runSaleJobs() {
    const { rows } = await sql<{ payload: { inboundEventId: string } }>`
      delete from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = ${SALE_ORDER_TASK})
        and payload->>'accountId' = ${harness.accountId}
      returning payload
    `.execute(harness.db);
    for (const { payload } of rows) {
      await recordSaleOrder(saleJob(), {
        accountId: harness.accountId,
        inboundEventId: payload.inboundEventId,
      });
    }
  }
  /** The money every figure is made of: the sales that stand. */
  const counted = () =>
    harness.db
      .selectFrom('sale')
      .innerJoin('sale_item', 'sale_item.sale_id', 'sale.id')
      .select(['sale.marketplace', 'sale.detection_source', 'sale.status', 'sale.sold_at'])
      .select(['sale_item.item_id', 'sale_item.sale_price_cents'])
      .where('sale.account_id', '=', harness.accountId)
      .where('sale.status', 'not in', ['canceled', 'returned'])
      .orderBy('sale.sold_at')
      .execute();

  describe('3. a sold listing and its sale', () => {
    it.each(['history', 'poll'] as const)(
      'undone (%s): the item is for sale again as it was, and the sale is of a sold item of its own, with its price, fees, and day',
      async (kind) => {
        await harness.run('depop', [depop('vase', 'Blue glass vase', 'JR501')]);
        const vase = await itemOf('vase');
        await finishes(await harness.imported('poshmark', []));
        await saleCheckFinds(poshmark('p-vase', 'Blue glass vase', 'JR501'), kind);
        const before = await everything();
        await answers('p-vase', { answer: 'same_item', itemId: vase });
        await runSaleJobs();
        const sold = await everything();
        expect(sold.sale_item).toMatchObject([{ item_id: vase, sale_price_cents: 5200 }]);
        const [figures] = await counted();

        await undoes('p-vase');

        const after = await everything();
        expect(ofThese(before, after)).toEqual(before);
        const [own, ...more] = newIn(before, after, 'inventory_item');
        expect(more).toEqual([]);
        expect(own).toMatchObject({
          status: kind === 'history' ? 'shipped' : 'sold',
          title: 'Blue glass vase',
        });
        // Counted once, before and after, with the same price and day.
        expect(await counted()).toEqual([{ ...figures, item_id: own?.['id'] }]);
        expect(after.fee_line).toEqual(sold.fee_line);
        // Nothing asks to end her Depop listing any more. After a sale as it happened Listora
        // was about to end it by itself, since both carry one code: that is stopped.
        expect(after.user_task.filter((task) => task['status'] === 'open')).toEqual([]);
        expect(after.marketplace_operation).toMatchObject(
          kind === 'history' ? [] : [{ kind: 'end', status: 'canceled', delist_run_id: null }],
        );
        // Never asked about again.
        await syncs('poshmark');
        expect(await asked()).toEqual([]);
      },
    );

    it('is not undone once she paid a statement with that sale on it, and nothing changes', async () => {
      await harness.run('depop', [depop('vase', 'Blue glass vase', 'JR501')]);
      const vase = await itemOf('vase');
      await finishes(await harness.imported('poshmark', []));
      await saleCheckFinds(poshmark('p-vase', 'Blue glass vase', 'JR501'));
      await answers('p-vase', { answer: 'same_item', itemId: vase });
      await runSaleJobs();
      await paysStatementWith(vase);
      const before = await everything();
      expect(await refusal('p-vase')).toBe(
        'The sale of this listing is on a statement you already paid, so the two stay one item.',
      );
      expect(await everything()).toEqual(before);
    });
  });

  /** A paid statement of the item's client with the item's sale on it. */
  async function paysStatementWith(itemId: string) {
    const line = await harness.db
      .selectFrom('sale_item')
      .innerJoin('inventory_item as item', 'item.id', 'sale_item.item_id')
      .select(['sale_item.id', 'sale_item.sale_id', 'item.client_id'])
      .where('sale_item.item_id', '=', itemId)
      .executeTakeFirstOrThrow();
    if (line.client_id === null) throw new Error('the item is no client’s');
    const { rows } = await sql<{ id: string }>`
      insert into consignment_statement (account_id, client_id, month, time_zone)
      values (${harness.accountId}, ${line.client_id}, '2026-12', 'UTC')
      returning id
    `.execute(harness.db);
    await sql`
      insert into consignment_statement_line
        (account_id, statement_id, client_id, kind, sale_id, sale_item_id, item_id, occurred_on,
         marketplace, sale_price_cents, shipping_charged_cents, fees_cents, shipping_cents,
         net_cents, client_share_basis_points, client_share_cents, seller_share_cents, basis)
      values (${harness.accountId}, ${rows[0]?.id ?? null}, ${line.client_id}, 'sale',
        ${line.sale_id}, ${line.id}, ${itemId}, date '2026-12-01', 'poshmark', 5200, 0, 0, 0,
        5200, 5000, 2600, 2600, 'marketplace')
    `.execute(harness.db);
  }

  /** The item's one photo is this photograph, as the hash of its whole frame reads it. */
  const photographed = (itemId: string, phash: string) =>
    harness.db.updateTable('photo').set({ phash }).where('item_id', '=', itemId).execute();

  /** A Depop listing she marked as sold by hand on `day`: a sold item with no sale. */
  async function markedOnDepop(id: string, text: string, day: Date, code: string | null = null) {
    await harness.run('depop', [depop(id, text, code)]);
    const itemId = await itemOf(id);
    await harness.db
      .updateTable('marketplace_listing')
      .set({
        status: 'sold',
        ended_at: day,
        marked_sold_at: day,
        sold_unrecorded_at: sql<Date>`now()`,
      })
      .where('item_id', '=', itemId)
      .execute();
    await harness.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', '=', itemId)
      .execute();
    return itemId;
  }
  const marks = (listing: string) =>
    harness.db
      .selectFrom('marketplace_listing')
      .select(['marketplace', 'item_id', 'status', 'price_cents'])
      .select(['marked_sold_at', listingSoldUnrecorded('marketplace_listing').as('open')])
      .where('account_id', '=', harness.accountId)
      .where('external_listing_id', '=', listing)
      .executeTakeFirstOrThrow();
  /** She enters the item's sale herself: Mark as sold. */
  async function entersSale(itemId: string, priceCents: number, soldAt: Date) {
    const sold = await recordSale(
      harness.db,
      {
        accountId: harness.accountId,
        marketplace: 'depop',
        externalOrderId: null,
        soldAt,
        currency: 'USD',
        shippingChargedCents: 0,
        detectionSource: 'manual',
        inboundEventId: null,
        shipBy: null,
        lines: [{ itemId, listingId: null, quantity: 1, priceCents }],
      },
      { adapters: () => undefined },
    );
    if (sold.type !== 'recorded') throw new Error('the sale was not recorded');
    return sold.saleId;
  }

  describe('4. two sold items, one garment', () => {
    const MARKED_ON = new Date('2026-12-12T18:30:00Z');

    /** A coat her closet sold, and its Depop listing she marked as sold, under two codes. */
    async function coatTwice(codes: [string | null, string | null] = ['JR203', 'TW203']) {
      await finishes(await harness.imported('poshmark', []));
      await saleCheckFinds(poshmark('p-coat', 'Invented camel wool coat', codes[1]));
      const bought = await itemOf('p-coat');
      await photographed(bought, UPRIGHT);
      const marked = await markedOnDepop('coat', 'Camel wool coat invented', MARKED_ON, codes[0]);
      await photographed(marked, SQUARE);
      return { bought, marked };
    }

    it('with two codes are asked about in plain words, never joined by their looks; one after her answer, sold once; and both as they were when she undoes it', async () => {
      const { bought, marked } = await coatTwice();
      const before = await everything();
      await syncs('depop');
      // Asked, and nothing else: every row she has is the row it was.
      expect(await everything()).toEqual(before);
      expect(await words('coat')).toBe(
        'They look alike, but this item has TW203 and the Depop listing you marked as sold JR203. Tap it if they are one garment, and Listora counts the sale once. Nothing changes on your shops.',
      );
      await answers('coat', { answer: 'same_item', itemId: bought });
      const joined = await everything();
      const statuses = new Map(joined.inventory_item.map((row) => [row['id'], row['status']]));
      expect(statuses.get(bought)).toBe('shipped');
      expect(statuses.get(marked)).toBe('archived');
      expect(await marks('coat')).toMatchObject({ item_id: bought, open: false });
      expect(await counted()).toMatchObject([{ item_id: bought, sale_price_cents: 5200 }]);

      await undoes('coat');
      // Both sold items, the mark with its shop, its price, and its day, to the last column.
      expect(await everything()).toEqual(before);
      expect(await marks('coat')).toEqual({
        marketplace: 'depop',
        item_id: marked,
        status: 'sold',
        price_cents: 2800,
        marked_sold_at: MARKED_ON,
        open: true,
      });
      // And she is not asked about the two again.
      await syncs('depop');
      await syncs('poshmark');
      expect(await asked()).toEqual([]);
      expect(await everything()).toEqual(before);
    });

    it.each([[[null, null]], [['JR203', null]], [[null, 'TW203']]] as [
      [string | null, string | null],
    ][])('are asked about with the codes %j too', async (codes) => {
      await coatTwice(codes);
      await syncs('depop');
      expect(await words('coat')).toContain('You marked this Depop listing as sold.');
    });

    it('leave a sale she entered by hand exactly as she entered it: it counts, the shop’s report of it is set aside, and counts again when she undoes the answer', async () => {
      const { bought, marked } = await coatTwice([null, null]);
      const saleId = await entersSale(marked, 4800, new Date('2026-12-11T12:00:00Z'));
      const entered = async () => {
        const all = await everything();
        return {
          sale: all.sale.find((row) => row['id'] === saleId),
          line: all.sale_item.filter((row) => row['sale_id'] === saleId),
          fees: all.fee_line.filter((row) => row['sale_id'] === saleId),
          run: all.delist_run.filter((row) => row['sale_id'] === saleId),
        };
      };
      const hers = await entered();
      const before = await everything();
      expect(await counted()).toHaveLength(2);

      // Asked where the item without her sale has its listing, about the one she keeps.
      await syncs('poshmark');
      expect(await everything()).toEqual(before);
      expect(await words('p-coat')).toMatch(
        /^.*This Poshmark listing sold\. This item sold too\. Tap it if they are one garment, and Listora counts the sale once\. The sale you entered stays\.$/,
      );
      await answers('p-coat', { answer: 'same_item', itemId: marked });
      expect(await counted()).toMatchObject([
        { item_id: marked, detection_source: 'manual', sale_price_cents: 4800 },
      ]);
      expect(await entered()).toEqual(hers);
      // Her closet's order read again records nothing a second time.
      await saleCheckFinds(poshmark('p-coat-2', 'Something else entirely'));
      expect(await counted()).toHaveLength(2);

      await undoes('p-coat');
      const after = await everything();
      expect(ofThese(before, after)).toEqual(before);
      expect(await entered()).toEqual(hers);
      expect(await itemOf('p-coat')).toBe(bought);
    });

    it('are never asked about when each sale is a real one: two shops’ orders, or two she entered', async () => {
      const { bought, marked } = await coatTwice([null, null]);
      await entersSale(marked, 4800, new Date('2026-12-11T12:00:00Z'));
      await harness.db
        .updateTable('sale')
        .set({ detection_source: 'manual' })
        .where('account_id', '=', harness.accountId)
        .execute();
      await syncs('poshmark');
      await syncs('depop');
      expect(await asked()).toEqual([]);
      await harness.db
        .updateTable('sale')
        .set({ detection_source: 'poll' })
        .where('account_id', '=', harness.accountId)
        .execute();
      await syncs('poshmark');
      await syncs('depop');
      expect(await asked()).toEqual([]);
      expect(new Set((await counted()).map((sale) => sale.item_id))).toEqual(
        new Set([bought, marked]),
      );
    });

    it('that are nothing alike are left alone', async () => {
      await finishes(await harness.imported('poshmark', []));
      await saleCheckFinds(poshmark('p-boots', 'Green rain boots'));
      await photographed(await itemOf('p-boots'), 'ffffffff00000000');
      const marked = await markedOnDepop('coat', 'Camel wool coat invented', MARKED_ON);
      await photographed(marked, SQUARE);
      await syncs('depop');
      expect(
        await harness.db
          .selectFrom('import_double')
          .select('id')
          .where('account_id', '=', harness.accountId)
          .execute(),
      ).toEqual([]);
    });

    it('are asked about three at a time at most, and never while she has another question', async () => {
      await finishes(await harness.imported('poshmark', []));
      const names = ['velvet blazer', 'suede boots', 'silk blouse', 'denim overalls', 'knit vest'];
      const firsts = new Map<string, string>();
      for (const [index, name] of names.entries()) {
        await saleCheckFinds(poshmark(`p-${String(index)}`, `Invented ${name}`));
        firsts.set(`d-${String(index)}`, await itemOf(`p-${String(index)}`));
        await markedOnDepop(`d-${String(index)}`, `Invented ${name}`, MARKED_ON);
      }
      await syncs('depop');
      expect(await asked()).toHaveLength(MAX_LOOK_ALIKES);
      const first = await asked();
      // The same three at every later sync, on any shop, until she answers one.
      await syncs('poshmark');
      await syncs('depop');
      expect(await asked()).toEqual(first);
      const [one = ''] = first;
      await answers(one, { answer: 'same_item', itemId: firsts.get(one) ?? '' });
      expect(await asked()).toHaveLength(MAX_LOOK_ALIKES - 1);
      await syncs('depop');
      const next = await asked();
      expect(next).toHaveLength(MAX_LOOK_ALIKES);
      expect(next).not.toContain(one);

      // A question of an import comes up, on the other shop: it is the only one she has.
      await harness.held([{ marketplace: 'depop', description: 'Plaid wool skirt' }], undefined, {
        title: 'Plaid wool skirt',
      });
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt')]);
      expect(await asked()).toEqual(['p-skirt']);
      await syncs('depop');
      expect(await asked()).toEqual(['p-skirt']);
      const counts = await harness.db
        .selectFrom('listing_import')
        .select((eb) => eb.fn.sum<string>('needs_you').as('open'))
        .where('account_id', '=', harness.accountId)
        .executeTakeFirstOrThrow();
      expect(Number(counts.open)).toBe(1);

      // Answered, the look-alikes come back with a later import: the same ones.
      await answers('p-skirt', { answer: 'skip' });
      expect(await asked()).toEqual([]);
      await syncs('depop');
      expect(await asked()).toEqual(next);
    });
  });

  describe('5. a sold mark she had set by hand', () => {
    it.each([
      ['kept with the answer', false],
      ['for a pair she joined before it was kept', true],
    ] as const)('is restored with its shop, price, and day: %s', async (_when, old) => {
      const MARKED_ON = new Date('2026-12-13T09:15:00Z');
      await finishes(await harness.imported('poshmark', []));
      await saleCheckFinds(poshmark('p-coat', 'Invented camel wool coat'));
      const bought = await itemOf('p-coat');
      await photographed(bought, UPRIGHT);
      const marked = await markedOnDepop('coat', 'Camel wool coat invented', MARKED_ON);
      await photographed(marked, SQUARE);
      expect(await marks('coat')).toMatchObject({ open: true });
      await syncs('depop');
      await answers('coat', { answer: 'same_item', itemId: bought });
      expect(await marks('coat')).toMatchObject({ item_id: bought, open: false });
      if (old) await givenBefore();
      await undoes('coat');
      expect(await marks('coat')).toEqual({
        marketplace: 'depop',
        item_id: marked,
        status: 'sold',
        price_cents: 2800,
        marked_sold_at: MARKED_ON,
        open: true,
      });
      expect((await everything()).inventory_item.find((row) => row['id'] === marked)).toMatchObject(
        { status: 'sold', pre_archive_status: null },
      );
    });
  });
});
