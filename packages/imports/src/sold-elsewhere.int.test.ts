/**
 * Listings sold with no order, on real Postgres (docs/features/sales.md, "Sold outside the
 * marketplace"): a listing the seller marked as sold on the marketplace by hand, handed over by
 * a sale check (`handOverSoldElsewhere`) and settled by the worker's job (`recordSaleOrder`
 * with `soldItemMaker`).
 *
 * - It becomes a sold item with what the marketplace still shows of it. Its price is the price
 *   it was listed for: no sale, no sale price, no fee, and no sold day is made up.
 * - Handed over again, or its job run twice, nothing is made twice.
 * - A listing Listora has is left exactly as it is, and so is every item she has: a listing
 *   that joins one adds its own row and a history line, nothing else.
 * - One garment stays one item: it joins the item its code names that sold elsewhere, a later
 *   sale by the same code is recorded on it, and where its code names an item still for sale
 *   she is asked.
 *
 * Every listing, code, and client is invented.
 */
import {
  handOverSoldElsewhere,
  orderEventPayload,
  recordSaleOrder,
  SALE_ORDER_TASK,
} from '@listora/automation';
import { jsonb, type JsonObject } from '@listora/db';
import type { ListedListing, RemoteOrder, SoldElsewhereListing } from '@listora/marketplaces';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { questionFacts, questionWords, WHY_MAX_LENGTH } from './question-words.ts';
import { answerImportQuestion, type ImportAnswer } from './resolve.ts';
import { soldItemMaker } from './sold.ts';
import { startListingImport } from './start.ts';
import { importHarness } from './test-support.ts';

const DAY = 86_400_000;
/** When she marked the listings as sold on Depop: twelve days ago, to the second. */
const MARKED = new Date(Math.floor((Date.now() - 12 * DAY) / 1000) * 1000);

describe('listings sold with no order (real Postgres)', () => {
  const harness = importHarness('sold_elsewhere');

  /** A client as the seller added one in the app, months ago. */
  async function sellerClient(number: number, letters: string, name: string) {
    return harness.db
      .insertInto('client')
      .values({
        account_id: harness.accountId,
        number,
        name,
        code_letters: letters,
        color: 'teal',
        next_code_number: 900,
        created_at: new Date('2026-06-01T15:00:00Z'),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** A Depop listing she marked as sold, as the check's read of her sold listings shows it. */
  const marked = (id: string, code: string | null, name = id): SoldElsewhereListing => ({
    listing: harness.listing(
      id,
      {
        status: 'sold',
        title: null,
        description: `Invented ${name}\nWorn once.${code === null ? '' : `\n\n${code}`}`,
        priceCents: 2800,
      },
      {},
      name,
    ),
    markedSoldAt: MARKED,
  });

  const saleJob = () => ({
    db: harness.db,
    adapters: () => undefined,
    logger: harness.deps.logger,
    soldItems: soldItemMaker(harness.deps),
  });

  /** Runs the jobs that wait, as the worker would; how many. */
  async function runJobs(): Promise<number> {
    const { rows } = await sql<{ id: string; payload: { inboundEventId: string } }>`
      select id, payload from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = ${SALE_ORDER_TASK})
        and payload->>'accountId' = ${harness.accountId}
    `.execute(harness.db);
    for (const job of rows) {
      // Twice, as a job that is run again: the second run finds its event finished.
      for (let run = 0; run < 2; run += 1) {
        await recordSaleOrder(saleJob(), {
          accountId: harness.accountId,
          inboundEventId: job.payload.inboundEventId,
        });
      }
      await sql`delete from graphile_worker._private_jobs where id = ${job.id}`.execute(harness.db);
    }
    return rows.length;
  }

  /** A sale check's read hands the listings over, and the worker settles them; how many were new. */
  async function checkReads(listings: SoldElsewhereListing[]): Promise<number> {
    const connectionId = await harness.link('depop');
    const added = await handOverSoldElsewhere(
      harness.db,
      {
        key: { accountId: harness.accountId, connectionId },
        marketplace: 'depop',
        runId: crypto.randomUUID(),
      },
      listings,
    );
    await runJobs();
    return added;
  }

  /** A Poshmark listing that sold there, with `code` in its text. */
  const soldOnPoshmark = (id: string, code: string): ListedListing =>
    harness.listing(id, {
      status: 'sold',
      title: `Another name for ${id}`,
      description: `Barely used.\n\n${code}`,
      priceCents: 5200,
    });

  /** The order of `listing` on Poshmark, sold a month ago and shipped, for $48. */
  const pastOrder = (externalOrderId: string, listing: ListedListing): RemoteOrder => ({
    externalOrderId,
    soldAt: new Date(Math.floor((Date.now() - 30 * DAY) / 1000) * 1000),
    shipped: true,
    fees: [
      { kind: 'marketplace', description: "Poshmark's fee", amountCents: 960, currency: 'USD' },
    ],
    items: [
      {
        externalListingId: listing.externalListingId,
        title: listing.title,
        priceCents: 4800,
        currency: 'USD',
        listing,
      },
    ],
  });

  /** A Poshmark sale check finds the order, and the worker records it. */
  async function poshmarkCheckFinds(found: RemoteOrder): Promise<void> {
    const connectionId = await harness.link('poshmark');
    const event = await harness.db
      .insertInto('inbound_event')
      .values({
        account_id: harness.accountId,
        source: 'poll',
        marketplace: 'poshmark',
        provider_event_id: `history:order:${found.externalOrderId}`,
        signature_ok: null,
        payload: jsonb(orderEventPayload(connectionId, found) as JsonObject),
        external_user_id: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await recordSaleOrder(saleJob(), { accountId: harness.accountId, inboundEventId: event.id });
  }

  const items = () =>
    harness.db
      .selectFrom('inventory_item')
      .select([
        'id',
        'title',
        'status',
        'ownership',
        'client_id',
        'client_code',
        'list_price_cents',
      ])
      .where('account_id', '=', harness.accountId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();

  /** Everything she set on an item, its photos, and its listings as they are: none may change. */
  async function snapshot(itemId: string) {
    const item = await harness.db
      .selectFrom('inventory_item')
      .select([
        'id',
        'sku',
        'status',
        'ownership',
        'client_id',
        'client_code',
        'list_price_cents',
        'title',
        'description',
        'brand',
        'size_label',
        'condition',
        'category',
        'pickup_id',
        'returned_on',
      ])
      .where('account_id', '=', harness.accountId)
      .where('id', '=', itemId)
      .executeTakeFirstOrThrow();
    const photos = await harness.db
      .selectFrom('photo')
      .select(['id', 'position', 'role', 'storage_key', 'sha256'])
      .where('account_id', '=', harness.accountId)
      .where('item_id', '=', itemId)
      .orderBy('position')
      .execute();
    return { item, photos };
  }

  const listingsOf = (itemId: string) =>
    harness.db
      .selectFrom('marketplace_listing')
      .select([
        'marketplace',
        'external_listing_id',
        'status',
        'price_cents',
        'marked_sold_at',
        'ended_at',
        'sold_unrecorded_at',
      ])
      .where('account_id', '=', harness.accountId)
      .where('item_id', '=', itemId)
      .orderBy('marketplace')
      .orderBy('external_listing_id')
      .execute();

  const sales = () =>
    harness.db
      .selectFrom('sale')
      .innerJoin('sale_item', 'sale_item.sale_id', 'sale.id')
      .select([
        'sale.id',
        'sale.marketplace',
        'sale.status',
        'sale.sold_at',
        'sale.detection_source',
        'sale_item.item_id',
        'sale_item.sale_price_cents',
      ])
      .where('sale.account_id', '=', harness.accountId)
      .orderBy('sale.created_at')
      .execute();

  const feeLines = () =>
    harness.db
      .selectFrom('fee_line')
      .select(['sale_id', 'kind', 'source', 'amount_cents'])
      .where('account_id', '=', harness.accountId)
      .orderBy('amount_cents')
      .execute();

  const events = () =>
    harness.db
      .selectFrom('inbound_event')
      .select(['provider_event_id', 'result', 'error_message'])
      .where('account_id', '=', harness.accountId)
      .orderBy('provider_event_id')
      .execute();

  const history = (itemId: string) =>
    harness.db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('item_id', '=', itemId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();

  const itemOf = async (marketplace: 'depop' | 'poshmark', externalListingId: string) =>
    (
      await harness.db
        .selectFrom('marketplace_listing')
        .select('item_id')
        .where('account_id', '=', harness.accountId)
        .where('marketplace', '=', marketplace)
        .where('external_listing_id', '=', externalListingId)
        .executeTakeFirstOrThrow()
    ).item_id;

  const openQuestions = (marketplace: 'depop' | 'poshmark') =>
    harness.db
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('account_id', '=', harness.accountId)
      .where('marketplace', '=', marketplace)
      .where('outcome', '=', 'needs_you')
      .execute();

  async function answers(entry: { id: string; import_id: string }, answer: ImportAnswer) {
    await answerImportQuestion(
      harness.db,
      {
        accountId: harness.accountId,
        userId: harness.userId,
        importId: entry.import_id,
        entryId: entry.id,
      },
      answer,
    );
  }

  /** Her Depop shop has been read: an import to its end, with nothing new in it. */
  async function depopRead(): Promise<string> {
    const importId = await harness.imported('depop', []);
    await harness.settled(importId);
    return importId;
  }

  it('makes a sold item of each, its client by its code, with the listed price and no sale, sale price, fee, or sold day', async () => {
    const tilda = await sellerClient(1, 'TW', 'Invented Tilda');
    expect(await checkReads([marked('skirt', 'TW201'), marked('lamp', null)])).toBe(2);

    const [skirt, lamp] = await items();
    // Sold from the start, the client's whose code its text carries, with that code; the one
    // with no code is her own. The price its listing shows is the price it was listed for.
    expect(skirt).toMatchObject({
      title: 'Invented skirt',
      status: 'sold',
      ownership: 'client',
      client_id: tilda.id,
      client_code: 'TW201',
      list_price_cents: 2800,
    });
    expect(lamp).toMatchObject({
      title: 'Invented lamp',
      status: 'sold',
      ownership: 'own',
      client_id: null,
      client_code: null,
      list_price_cents: 2800,
    });
    // What Depop still shows of it: its text and its photo.
    const made = await snapshot(skirt?.id ?? '');
    expect(made.item.description).toBe('Invented skirt\nWorn once.\n\nTW201');
    expect(made.photos).toHaveLength(1);
    // Its Depop listing: sold since she marked it, at the price it showed, with no sale to
    // explain it.
    expect(await listingsOf(skirt?.id ?? '')).toEqual([
      {
        marketplace: 'depop',
        external_listing_id: 'skirt',
        status: 'sold',
        price_cents: 2800,
        marked_sold_at: MARKED,
        ended_at: MARKED,
        sold_unrecorded_at: expect.any(Date) as unknown,
      },
    ]);
    // Nothing of a sale was made up.
    expect(await sales()).toEqual([]);
    expect(await feeLines()).toEqual([]);
    expect((await history(skirt?.id ?? '')).map((line) => line.action)).toEqual([
      'item.imported',
      'item.sold_elsewhere',
    ]);
    expect(await events()).toEqual([
      { provider_event_id: 'sold-elsewhere:lamp', result: 'processed', error_message: null },
      { provider_event_id: 'sold-elsewhere:skirt', result: 'processed', error_message: null },
    ]);
    // Her client is who she said it is; only its counter moved, past the code's number.
    expect(
      await harness.db
        .selectFrom('client')
        .select(['id', 'name', 'code_letters', 'details_needed', 'created_at', 'sales_count_from'])
        .where('account_id', '=', harness.accountId)
        .execute(),
    ).toEqual([
      {
        id: tilda.id,
        name: 'Invented Tilda',
        code_letters: 'TW',
        details_needed: false,
        created_at: tilda.created_at,
        sales_count_from: null,
      },
    ]);

    // Read again, by a second check or the catch-up run twice: nothing is handed over, and
    // nothing changes.
    const before = [await snapshot(skirt?.id ?? ''), await snapshot(lamp?.id ?? '')];
    expect(await checkReads([marked('skirt', 'TW201'), marked('lamp', null)])).toBe(0);
    expect(await items()).toHaveLength(2);
    expect([await snapshot(skirt?.id ?? ''), await snapshot(lamp?.id ?? '')]).toEqual(before);
    expect(await sales()).toEqual([]);
  });

  it('leaves a listing Listora has, and its item, exactly as they are', async () => {
    const june = await sellerClient(1, 'JR', 'Invented June');
    // She has the skirt in Listora, sorted to its client with a code she typed, a price and a
    // text of her own; its Depop listing still says for sale there.
    const skirt = await harness.held(
      [{ marketplace: 'depop', description: 'Her own words.', externalListingId: 'skirt' }],
      { ownership: 'client', client_id: june.id, client_code: 'JR040' },
      { title: 'Her own title' },
    );
    const before = { item: await snapshot(skirt), listings: await listingsOf(skirt) };

    // Depop says she marked that listing as sold, under another code in its text.
    expect(await checkReads([marked('skirt', 'JR003')])).toBe(1);

    expect(await items()).toHaveLength(1);
    expect({ item: await snapshot(skirt), listings: await listingsOf(skirt) }).toEqual(before);
    expect(await events()).toEqual([
      {
        provider_event_id: 'sold-elsewhere:skirt',
        result: 'ignored',
        error_message: 'Listora already has this listing.',
      },
    ]);
  });

  it('joins the item its code names that sold on another marketplace, whose sale stays the price, fees, and day', async () => {
    await poshmarkCheckFinds(pastOrder('P-1', soldOnPoshmark('p-blouse', 'JR301')));
    const blouse = await itemOf('poshmark', 'p-blouse');
    const before = await snapshot(blouse);
    const [sale] = await sales();
    const fees = await feeLines();
    expect(sale).toMatchObject({ marketplace: 'poshmark', sale_price_cents: 4800 });

    expect(await checkReads([marked('d-blouse', 'JR301')])).toBe(1);

    // One blouse, as it was, now with its Depop listing too; and one sale, as it was.
    expect(await items()).toHaveLength(1);
    expect(await snapshot(blouse)).toEqual(before);
    expect(await listingsOf(blouse)).toEqual([
      {
        marketplace: 'depop',
        external_listing_id: 'd-blouse',
        status: 'sold',
        price_cents: 2800,
        marked_sold_at: MARKED,
        ended_at: MARKED,
        // The Poshmark sale explains it: nothing asks where it sold.
        sold_unrecorded_at: null,
      },
      {
        marketplace: 'poshmark',
        external_listing_id: 'p-blouse',
        status: 'sold',
        price_cents: 5200,
        marked_sold_at: null,
        ended_at: null,
        sold_unrecorded_at: null,
      },
    ]);
    expect(await sales()).toEqual([sale]);
    expect(await feeLines()).toEqual(fees);
    expect((await history(blouse)).at(-1)).toMatchObject({
      action: 'listing.imported',
      changes: { marketplace: 'depop', sold: true, match: 'code', soldElsewhere: true },
    });
  });

  it('records a later sale by the same code on the sold item, as its price, fees, and day, and makes no second item', async () => {
    expect(await checkReads([marked('d-coat', 'JR302')])).toBe(1);
    const coat = await itemOf('depop', 'd-coat');
    const before = await snapshot(coat);
    expect(before.item).toMatchObject({ status: 'sold', client_code: 'JR302' });

    const order = pastOrder('P-2', soldOnPoshmark('p-coat', 'JR302'));
    await poshmarkCheckFinds(order);

    expect(await items()).toHaveLength(1);
    // The sale is the Poshmark order's: what the buyer paid, Poshmark's fee, and its day.
    expect(await sales()).toEqual([
      {
        id: expect.any(String) as unknown,
        marketplace: 'poshmark',
        status: 'shipped',
        sold_at: order.soldAt,
        detection_source: 'history',
        item_id: coat,
        sale_price_cents: 4800,
      },
    ]);
    expect((await feeLines()).map((fee) => [fee.kind, fee.source, fee.amount_cents])).toEqual([
      ['marketplace', 'actual', 960],
    ]);
    // The item is as it came in, shipped now; its listed price is still the Depop listing's.
    const after = await snapshot(coat);
    expect({ ...after, item: { ...after.item, status: 'sold' } }).toEqual(before);
    expect(after.item).toMatchObject({ status: 'shipped', list_price_cents: 2800 });
    expect(
      (await listingsOf(coat)).map((listing) => [listing.marketplace, listing.status]),
    ).toEqual([
      ['depop', 'sold'],
      ['poshmark', 'sold'],
    ]);
  });

  describe('its code names an item she still has for sale', () => {
    /** Her vase: a client's item with its code, for sale on Poshmark; her Depop shop read. */
    async function vaseOnPoshmark() {
      await harness.run('poshmark', [
        harness.listing('p-vase', { description: 'Glazed.\n\nJR501', priceCents: 3100 }),
      ]);
      const vase = await itemOf('poshmark', 'p-vase');
      const importId = await depopRead();
      return { vase, importId };
    }

    it('asks her, and "it is that item" adds the listing and leaves the item as she set it, for Today to ask where it sold', async () => {
      const { vase, importId } = await vaseOnPoshmark();
      const before = await snapshot(vase);

      expect(await checkReads([marked('d-vase', 'JR501')])).toBe(1);

      // Nothing was made, and the listing waits for her answer.
      expect(await items()).toHaveLength(1);
      const [question, ...others] = await openQuestions('depop');
      expect(others).toEqual([]);
      expect(question).toMatchObject({
        import_id: importId,
        external_listing_id: 'd-vase',
        candidates: [{ itemId: vase, reason: 'sku' }],
      });
      expect(await events()).toEqual([
        expect.objectContaining({ provider_event_id: 'sold-elsewhere:d-vase', result: null }),
      ]);
      // The words under the item say what the listing is and what choosing it does.
      const facts = await questionFacts(harness.db, { accountId: harness.accountId, importId }, [
        vase,
      ]);
      const why =
        question === undefined
          ? ''
          : questionWords(question, { itemId: vase, reason: 'sku' }, facts);
      expect(why).toBe(
        'Its code line names this item. You marked this Depop listing as sold. Choose it if this is the same garment, and Listora asks you where it sold.',
      );
      expect(why.length).toBeLessThanOrEqual(WHY_MAX_LENGTH);

      if (question !== undefined) await answers(question, { answer: 'same_item', itemId: vase });
      expect(await runJobs()).toBe(1);

      // Still one item, exactly as she set it, still listed: only a sale makes it sold.
      expect(await items()).toHaveLength(1);
      expect(await snapshot(vase)).toEqual(before);
      expect(await listingsOf(vase)).toEqual([
        {
          marketplace: 'depop',
          external_listing_id: 'd-vase',
          status: 'sold',
          price_cents: 2800,
          marked_sold_at: MARKED,
          ended_at: MARKED,
          // No sale explains it: Today asks where it sold.
          sold_unrecorded_at: expect.any(Date) as unknown,
        },
        expect.objectContaining({ marketplace: 'poshmark', status: 'active' }),
      ]);
      expect(await sales()).toEqual([]);
      expect(await events()).toEqual([
        expect.objectContaining({
          provider_event_id: 'sold-elsewhere:d-vase',
          result: 'processed',
        }),
      ]);
    });

    it('makes a sold item of its own when she says it is a different item, and nothing when she says not to import it', async () => {
      const { vase } = await vaseOnPoshmark();
      const before = await snapshot(vase);
      await checkReads([marked('d-vase', 'JR501'), marked('d-urn', 'JR501', 'urn')]);
      const asked = await openQuestions('depop');
      expect(asked.map((entry) => entry.external_listing_id).sort()).toEqual(['d-urn', 'd-vase']);

      for (const entry of asked) {
        await answers(
          entry,
          entry.external_listing_id === 'd-vase' ? { answer: 'new_item' } : { answer: 'skip' },
        );
      }
      expect(await runJobs()).toBe(2);

      // The vase is as it was. The other one is the same client's, with no code: a code names
      // one item, and hers keeps it.
      expect(await snapshot(vase)).toEqual(before);
      const all = await items();
      expect(all).toHaveLength(2);
      const other = all.find((item) => item.id !== vase);
      expect(other).toMatchObject({
        title: 'Invented d-vase',
        status: 'sold',
        ownership: 'client',
        client_id: before.item.client_id,
        client_code: null,
      });
      expect(await events()).toEqual([
        {
          provider_event_id: 'sold-elsewhere:d-urn',
          result: 'ignored',
          error_message: 'You chose not to import this listing.',
        },
        { provider_event_id: 'sold-elsewhere:d-vase', result: 'processed', error_message: null },
      ]);
      expect(await sales()).toEqual([]);
    });

    it('waits without a question while no import of that shop can carry one, and asks with the first', async () => {
      await harness.run('poshmark', [
        harness.listing('p-vase', { description: 'Glazed.\n\nJR501', priceCents: 3100 }),
      ]);
      const vase = await itemOf('poshmark', 'p-vase');
      await checkReads([marked('d-vase', 'JR501')]);
      expect(await openQuestions('depop')).toEqual([]);
      expect(await items()).toHaveLength(1);
      expect(await events()).toEqual([
        expect.objectContaining({ provider_event_id: 'sold-elsewhere:d-vase', result: null }),
      ]);

      const started = await startListingImport(harness.db, {
        accountId: harness.accountId,
        marketplace: 'depop',
      });
      expect(await runJobs()).toBe(1);
      expect(await openQuestions('depop')).toEqual([
        expect.objectContaining({
          import_id: started.id,
          external_listing_id: 'd-vase',
          candidates: [{ itemId: vase, reason: 'sku' }],
        }),
      ]);
    });
  });

  it('makes nothing of a second listing of a garment Listora has with a listing there', async () => {
    const june = await sellerClient(1, 'JR', 'Invented June');
    // The jacket is in Listora with its Depop listing still up: she listed it again, and marked
    // the earlier listing as sold.
    const jacket = await harness.held(
      [{ marketplace: 'depop', description: 'Invented jacket\n\nJR601', externalListingId: 'new' }],
      { ownership: 'client', client_id: june.id, client_code: 'JR601' },
    );
    const before = { item: await snapshot(jacket), listings: await listingsOf(jacket) };
    await depopRead();

    expect(await checkReads([marked('old', 'JR601', 'jacket')])).toBe(1);

    expect(await items()).toHaveLength(1);
    expect({ item: await snapshot(jacket), listings: await listingsOf(jacket) }).toEqual(before);
    expect(await openQuestions('depop')).toEqual([]);
    expect(await events()).toEqual([
      {
        provider_event_id: 'sold-elsewhere:old',
        result: 'ignored',
        error_message: 'Listora already has this garment, with a listing there.',
      },
    ]);
  });
});
