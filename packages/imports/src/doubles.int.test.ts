/**
 * Second copies, on real Postgres (docs/features/imports.md, "Second copies"). A seller listed
 * the same garments on two shops by hand, and before the match asked about near listings an
 * import made a second item of some of them. The one look finds the pairs that may be one
 * garment and joins nothing by itself:
 *
 * 1. only an item an import made that nothing of hers has touched can be a second copy, only
 *    of an item she had before it on another shop, and never against her codes;
 * 2. each import of the second copy's shop asks her, with its own question and the server's
 *    words, until she answers;
 * 3. "It is that item" moves the second copy's listing to the item she had first, which keeps
 *    its client, code, price, title, text, and photos; the second copy is archived, and nothing
 *    is ended on a shop unless the first item sold and the listing is still up;
 * 4. "It's a different item" leaves both, and the pair is never asked about again;
 * 5. a listing she marked as sold by hand is asked about when an import of its shop starts,
 *    and joins the garment's sale without a second sold item;
 * 6. a refusal changes nothing.
 *
 * Every listing, code, and client is invented.
 */
import type { AutomatedMarketplace } from '@listora/automation';
import { inTransaction, jsonb, type DbTransaction } from '@listora/db';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { askSoldDoubles, findImportDoubles } from './doubles.ts';
import { questionFacts, questionWords, WHY_MAX_LENGTH } from './question-words.ts';
import { AnswerRefusedError, answerImportQuestion, type ImportAnswer } from './resolve.ts';
import { startListingImport } from './start.ts';
import { importHarness } from './test-support.ts';

/** A photograph, and the same one as another shop crops it: sixteen bits apart. */
const SQUARE = '0000000000000000';
const UPRIGHT = '000000000000ffff';
/** Other photographs, far from those and from each other. */
const OTHER = 'ffffffff00000000';
const ANOTHER = 'f0f0f0f0f0f0f0f0';

describe('second copies (real Postgres)', () => {
  const harness = importHarness('import_doubles');
  const deps = () => ({ db: harness.db, logger: harness.deps.logger });

  /** A Depop listing as an import reads it: no title, its text starting with `name`. */
  const depop = (id: string, name: string, code: string | null = null) =>
    harness.listing(
      id,
      {
        title: null,
        description: `${name}\nWorn once.${code === null ? '' : `\n\n${code}`}`,
        priceCents: 2800,
      },
      {},
      id,
    );

  /** A Poshmark listing with its own title. */
  const poshmark = (id: string, title: string, code: string | null = null) =>
    harness.listing(
      id,
      {
        title,
        description: `Barely used.${code === null ? '' : `\n\n${code}`}`,
        priceCents: 3100,
      },
      {},
      id,
    );

  const itemOf = async (marketplace: AutomatedMarketplace, externalListingId: string) =>
    (
      await harness.db
        .selectFrom('marketplace_listing')
        .select('item_id')
        .where('account_id', '=', harness.accountId)
        .where('marketplace', '=', marketplace)
        .where('external_listing_id', '=', externalListingId)
        .executeTakeFirstOrThrow()
    ).item_id;

  /** The item's one photo is this photograph, as the hash of its whole frame reads it. */
  const photographed = (itemId: string, phash: string) =>
    harness.db.updateTable('photo').set({ phash }).where('item_id', '=', itemId).execute();

  /**
   * An import of one listing that came in as a new item, as it did before the match asked
   * about near listings; the item, with `phash` for its photo.
   */
  async function imported(
    marketplace: AutomatedMarketplace,
    listing: ReturnType<typeof depop>,
    phash: string,
  ): Promise<string> {
    const { entries } = await harness.run(marketplace, [listing]);
    expect(entries).toMatchObject([{ outcome: 'imported' }]);
    const itemId = await itemOf(marketplace, listing.externalListingId);
    await photographed(itemId, phash);
    return itemId;
  }

  /** The look of this account, which the migration owes every account with imported items. */
  async function looked() {
    await harness.db
      .insertInto('import_double_pass')
      .values({ account_id: harness.accountId })
      .execute();
    return findImportDoubles(deps());
  }

  const pairs = () =>
    harness.db
      .selectFrom('import_double')
      .select(['item_id', 'candidate_item_id', 'reason', 'position', 'answer'])
      .where('account_id', '=', harness.accountId)
      .orderBy('item_id')
      .orderBy('position')
      .execute();

  /** A client as the seller added one in the app. */
  async function sellerClient(letters: string, name: string) {
    return harness.db
      .insertInto('client')
      .values({
        account_id: harness.accountId,
        number: 1,
        name,
        code_letters: letters,
        color: 'teal',
        created_at: new Date('2026-06-01T15:00:00Z'),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** She moved the item to a client by hand and typed `code` on it. */
  async function sellerSorts(itemId: string, clientId: string, code: string | null) {
    await harness.db
      .updateTable('inventory_item')
      .set({ ownership: 'client', client_id: clientId, client_code: code })
      .where('id', '=', itemId)
      .execute();
    await harness.db
      .insertInto('audit_log')
      .values({
        account_id: harness.accountId,
        item_id: itemId,
        actor_kind: 'user',
        actor_user_id: harness.userId,
        action: 'item.owner_changed',
        changes: jsonb({ owner: { to: { ownership: 'client' } } }),
      })
      .execute();
  }

  /** What she set on an item, and its photos: none of it may change. */
  async function snapshot(itemId: string) {
    const item = await harness.db
      .selectFrom('inventory_item')
      .select([
        'id',
        'sku',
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
      ])
      .where('account_id', '=', harness.accountId)
      .where('id', '=', itemId)
      .executeTakeFirstOrThrow();
    const photos = await harness.db
      .selectFrom('photo')
      .select(['id', 'position', 'role', 'storage_key', 'sha256', 'phash'])
      .where('account_id', '=', harness.accountId)
      .where('item_id', '=', itemId)
      .orderBy('position')
      .execute();
    return { item, photos };
  }

  const item = (itemId: string) =>
    harness.db
      .selectFrom('inventory_item')
      .select(['status', 'pre_archive_status', 'client_code'])
      .where('id', '=', itemId)
      .executeTakeFirstOrThrow();

  const listingsOf = (itemId: string) =>
    harness.db
      .selectFrom('marketplace_listing')
      .select(['marketplace', 'external_listing_id', 'status'])
      .where('account_id', '=', harness.accountId)
      .where('item_id', '=', itemId)
      .orderBy('marketplace')
      .orderBy('external_listing_id')
      .execute();

  const operations = () =>
    harness.db
      .selectFrom('marketplace_operation as operation')
      .innerJoin('marketplace_listing as listing', 'listing.id', 'operation.listing_id')
      .select(['operation.kind', 'operation.origin', 'listing.external_listing_id'])
      .where('operation.account_id', '=', harness.accountId)
      .execute();

  const entryOf = (importId: string, listing: string) =>
    harness.db
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('import_id', '=', importId)
      .where('external_listing_id', '=', listing)
      .executeTakeFirstOrThrow();

  const needsYou = async (importId: string) =>
    (
      await harness.db
        .selectFrom('listing_import')
        .select('needs_you')
        .where('id', '=', importId)
        .executeTakeFirstOrThrow()
    ).needs_you;

  async function answers(importId: string, listing: string, answer: ImportAnswer) {
    const entry = await entryOf(importId, listing);
    await answerImportQuestion(
      harness.db,
      { accountId: harness.accountId, userId: harness.userId, importId, entryId: entry.id },
      answer,
      // These tests answer in a row; the pace of answers has its own test.
      0,
    );
  }

  /** The words the app shows under the first item of the import's question about `listing`. */
  async function words(importId: string, listing: string): Promise<string> {
    const entry = await entryOf(importId, listing);
    const [candidate] = entry.candidates as { itemId: string; reason: 'near' }[];
    if (candidate === undefined) throw new Error('the question names no item');
    const facts = await questionFacts(harness.db, { accountId: harness.accountId, importId }, [
      candidate.itemId,
    ]);
    const why = questionWords(entry, candidate, facts);
    expect(why.length).toBeLessThanOrEqual(WHY_MAX_LENGTH);
    return why;
  }

  /** A skirt she had on Depop, sorted to a client with a code she typed, and its second copy. */
  async function skirtTwice() {
    const jane = await sellerClient('JR', 'Jane Roe');
    const skirt = await imported('depop', depop('skirt', 'Invented plaid wool skirt'), SQUARE);
    await sellerSorts(skirt, jane.id, 'JR007');
    // The same garment on Poshmark: three of its title's four telling words, the same
    // photograph kept upright. Past both of the match's bars, so it came in as a new item.
    const copy = await imported('poshmark', poshmark('p-skirt', 'Plaid wool skirt lined'), UPRIGHT);
    return { skirt, copy };
  }

  describe('1. the one look', () => {
    it('pairs an untouched imported item with the item she had first on another shop, and nothing else', async () => {
      const { skirt, copy } = await skirtTwice();
      // Another garment: nothing alike.
      await imported('poshmark', poshmark('p-boots', 'Green rain boots'), OTHER);
      const before = await snapshot(skirt);

      expect(await looked()).toEqual({
        accounts: 1,
        itemsChecked: 2,
        itemsAsked: 1,
        pairsAsked: 1,
      });
      expect(await pairs()).toEqual([
        { item_id: copy, candidate_item_id: skirt, reason: 'near', position: 0, answer: null },
      ]);
      // Nothing is joined, moved, or changed by the look.
      expect(await snapshot(skirt)).toEqual(before);
      expect(await listingsOf(copy)).toHaveLength(1);
      expect(await item(copy)).toMatchObject({ status: 'listed' });
      expect(await operations()).toEqual([]);

      // Once: a second run looks through nothing.
      expect(await findImportDoubles(deps())).toMatchObject({ accounts: 0, pairsAsked: 0 });
      expect(await pairs()).toHaveLength(1);
    });

    it('never takes for a second copy an item she touched, called its own, or sold', async () => {
      const jane = await sellerClient('JR', 'Jane Roe');
      await imported('depop', depop('skirt', 'Invented plaid wool skirt'), SQUARE);
      // She sorted this one: it is hers as she set it.
      const sorted = await imported(
        'poshmark',
        poshmark('p-sorted', 'Plaid wool skirt pleated'),
        UPRIGHT,
      );
      await sellerSorts(sorted, jane.id, null);
      // She said this one is an item of its own when the import asked.
      const own = await imported('poshmark', poshmark('p-own', 'Wool plaid skirt long'), UPRIGHT);
      await harness.db
        .updateTable('listing_import_entry')
        .set({ new_item: true })
        .where('item_id', '=', own)
        .execute();
      // This one sold: its sale stays where it is.
      const sold = await imported(
        'poshmark',
        poshmark('p-sold', 'Skirt plaid wool short'),
        UPRIGHT,
      );
      const sale = await harness.db
        .insertInto('sale')
        .values({
          account_id: harness.accountId,
          marketplace: 'poshmark',
          external_order_id: 'invented-order',
          sold_at: new Date('2026-12-10T15:00:00Z'),
          shipping_charged_cents: 0,
          detection_source: 'history',
          status: 'confirmed',
          confirmed_at: new Date('2026-12-10T15:00:00Z'),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await harness.db
        .insertInto('sale_item')
        .values({
          account_id: harness.accountId,
          sale_id: sale.id,
          marketplace: 'poshmark',
          item_id: sold,
          sale_price_cents: 3100,
        })
        .execute();

      expect(await looked()).toMatchObject({ itemsChecked: 1, itemsAsked: 0, pairsAsked: 0 });
      expect(await pairs()).toEqual([]);
    });

    it('never pairs two items whose codes differ, nor an item with one made after it', async () => {
      const jane = await sellerClient('JR', 'Jane Roe');
      const skirt = await imported('depop', depop('skirt', 'Invented plaid wool skirt'), SQUARE);
      await sellerSorts(skirt, jane.id, 'JR007');
      // The second listing carries another of her codes: her codes say two garments.
      await imported('poshmark', poshmark('p-skirt', 'Plaid wool skirt lined', 'JR008'), UPRIGHT);
      // Made after the Poshmark item, on Depop: the earlier one is never its second copy.
      await imported('depop', depop('late', 'Invented plaid wool kilt lined'), SQUARE);

      await looked();
      // Only the later Depop item against the earlier Poshmark one: both without a code set
      // by her, near each other.
      expect(await pairs()).toMatchObject([
        {
          item_id: await itemOf('depop', 'late'),
          candidate_item_id: await itemOf('poshmark', 'p-skirt'),
        },
      ]);
    });

    it('looks through no account the migration did not owe it', async () => {
      await skirtTwice();
      expect(await findImportDoubles(deps())).toMatchObject({ accounts: 0 });
      expect(await pairs()).toEqual([]);
    });
  });

  describe('2. the question', () => {
    it("is the import's own, asked by every import of the shop until she answers", async () => {
      const { skirt, copy } = await skirtTwice();
      await looked();

      const first = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(first.row).toMatchObject({ needs_you: 1, already_listed: 0, imported: 0 });
      const importId = await newestImport();
      expect(await entryOf(importId, 'p-skirt')).toMatchObject({
        outcome: 'needs_you',
        item_id: copy,
        double_item_id: copy,
        candidates: [{ itemId: skirt, reason: 'near' }],
      });
      expect(await words(importId, 'p-skirt')).toBe(
        'The title and a photo are close. Listora has this Poshmark listing as a separate item. Tap this one if they are one garment, and Listora makes them one item. Nothing changes on Poshmark.',
      );

      // The next sync asks again; the earlier question stays answerable.
      const second = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(second.row).toMatchObject({ needs_you: 1 });
      expect(await needsYou(importId)).toBe(1);
      // Nothing changed meanwhile.
      expect(await listingsOf(copy)).toEqual([
        { marketplace: 'poshmark', external_listing_id: 'p-skirt', status: 'active' },
      ]);
    });
  });

  const newestImport = async () =>
    (
      await harness.db
        .selectFrom('listing_import')
        .select('id')
        .where('account_id', '=', harness.accountId)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .executeTakeFirstOrThrow()
    ).id;

  describe('3. "It is that item"', () => {
    it('makes the two one item: her item as she set it, the second copy archived, nothing ended', async () => {
      const { skirt, copy } = await skirtTwice();
      await looked();
      const before = await snapshot(skirt);
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const older = await newestImport();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const newer = await newestImport();

      // She answers the question the app still shows, of the older import.
      await answers(older, 'p-skirt', { answer: 'same_item', itemId: skirt });

      // Her item: its client, code, price, title, text, and photos as they were.
      expect(await snapshot(skirt)).toEqual(before);
      expect(await item(skirt)).toMatchObject({ status: 'listed', client_code: 'JR007' });
      expect(await listingsOf(skirt)).toEqual([
        { marketplace: 'depop', external_listing_id: 'skirt', status: 'active' },
        { marketplace: 'poshmark', external_listing_id: 'p-skirt', status: 'active' },
      ]);
      // The second copy: nothing left that counts, and it never comes back into her stock.
      expect(await listingsOf(copy)).toEqual([]);
      expect(await item(copy)).toEqual({
        status: 'archived',
        pre_archive_status: 'listed',
        client_code: null,
      });
      // Nothing was ended or changed on either shop.
      expect(await operations()).toEqual([]);
      // Both imports' questions are answered, and the pair is closed.
      for (const importId of [older, newer]) {
        expect(await entryOf(importId, 'p-skirt')).toMatchObject({
          outcome: 'merged',
          match: 'seller',
          item_id: skirt,
          double_item_id: null,
        });
        expect(await needsYou(importId)).toBe(0);
      }
      expect(await pairs()).toMatchObject([{ item_id: copy, answer: 'same' }]);

      // The next import knows the listing as her item's, and asks nothing.
      const next = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(next.row).toMatchObject({ needs_you: 0, already_listed: 1, imported: 0 });
      expect(next.entries).toMatchObject([{ outcome: 'already_listed', item_id: skirt }]);
    });

    it('ends nothing on a shop even when the item she had first sold: the listing stays for sale, and a task asks her', async () => {
      const { skirt } = await skirtTwice();
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', skirt)
        .execute();
      await harness.db
        .updateTable('marketplace_listing')
        .set({ status: 'sold' })
        .where('item_id', '=', skirt)
        .execute();
      await looked();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const importId = await newestImport();
      expect(await words(importId, 'p-skirt')).toBe(
        'The title and a photo are close. This item already sold. Tap it if this Poshmark listing is the same garment. The listing stays for sale: a task asks whether to end it.',
      );

      await answers(importId, 'p-skirt', { answer: 'same_item', itemId: skirt });
      expect(await item(skirt)).toMatchObject({ status: 'sold' });
      // Nothing is queued for any shop: her answer changed Listora only.
      expect(await operations()).toEqual([]);
      const [moved] = (await listingsOf(skirt)).filter((row) => row.marketplace === 'poshmark');
      expect(moved).toMatchObject({ status: 'active', external_listing_id: 'p-skirt' });
      // One task asks whether to end it, about that listing, and nothing waits on an operation.
      const tasks = await harness.db
        .selectFrom('user_task as task')
        .innerJoin('marketplace_listing as listing', 'listing.id', 'task.listing_id')
        .select([
          'task.kind',
          'task.status',
          'task.item_id',
          'task.operation_id',
          'task.payload',
          'listing.external_listing_id',
        ])
        .where('task.account_id', '=', harness.accountId)
        .execute();
      expect(tasks).toEqual([
        {
          kind: 'delist_manually',
          status: 'open',
          external_listing_id: 'p-skirt',
          item_id: skirt,
          operation_id: null,
          payload: expect.objectContaining({ ask: 'end_still_for_sale' }) as unknown,
        },
      ]);
    });

    it('never queues a change on a read-only shop', async () => {
      const { skirt } = await skirtTwice();
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', skirt)
        .execute();
      await harness.db
        .updateTable('marketplace_listing')
        .set({ status: 'sold' })
        .where('item_id', '=', skirt)
        .execute();
      await looked();
      await harness.db
        .updateTable('marketplace_connection')
        .set({ read_only: true })
        .where('account_id', '=', harness.accountId)
        .where('marketplace', '=', 'poshmark')
        .execute();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const importId = await newestImport();
      expect(await words(importId, 'p-skirt')).toBe(
        'The title and a photo are close. This item already sold. Tap it if this Poshmark listing is the same garment, then end the listing yourself: Poshmark is set to Read only.',
      );
      await answers(importId, 'p-skirt', { answer: 'same_item', itemId: skirt });
      expect(await listingsOf(skirt)).toHaveLength(2);
      expect(await operations()).toEqual([]);
      // Nor a task: Listora never changes that shop, so there is nothing for it to offer.
      expect(
        await harness.db
          .selectFrom('user_task')
          .select('id')
          .where('account_id', '=', harness.accountId)
          .execute(),
      ).toEqual([]);
    });
  });

  describe('4. "It\'s a different item"', () => {
    it.each(['new_item', 'skip'] as const)(
      'leaves both as they are and never asks again (%s)',
      async (answer) => {
        const { skirt, copy } = await skirtTwice();
        await looked();
        const before = { skirt: await snapshot(skirt), copy: await snapshot(copy) };
        await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
        const importId = await newestImport();

        await answers(importId, 'p-skirt', { answer });

        expect(await snapshot(skirt)).toEqual(before.skirt);
        expect(await snapshot(copy)).toEqual(before.copy);
        expect(await item(copy)).toMatchObject({ status: 'listed' });
        expect(await listingsOf(copy)).toEqual([
          { marketplace: 'poshmark', external_listing_id: 'p-skirt', status: 'active' },
        ]);
        expect(await entryOf(importId, 'p-skirt')).toMatchObject({
          outcome: 'already_listed',
          item_id: copy,
          double_item_id: null,
        });
        expect(await pairs()).toMatchObject([{ item_id: copy, answer: 'different' }]);
        expect(await operations()).toEqual([]);

        // Never again: not by the next import, and not by another run of the look.
        const next = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
        expect(next.row).toMatchObject({ needs_you: 0, already_listed: 1 });
        await harness.db
          .updateTable('import_double_pass')
          .set({ finished_at: null })
          .where('account_id', '=', harness.accountId)
          .execute();
        await findImportDoubles(deps());
        expect(await pairs()).toMatchObject([{ item_id: copy, answer: 'different' }]);
        const again = await harness.run('poshmark', [
          poshmark('p-skirt', 'Plaid wool skirt lined'),
        ]);
        expect(again.row).toMatchObject({ needs_you: 0, already_listed: 1 });
      },
    );
  });

  describe('5. a listing she marked as sold by hand', () => {
    /** A coat that sold on Poshmark, and its Depop listing she then marked as sold. */
    async function coatSoldTwice() {
      const coat = await imported(
        'poshmark',
        poshmark('p-coat', 'Invented camel wool coat'),
        SQUARE,
      );
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', coat)
        .execute();
      const listing = await harness.db
        .updateTable('marketplace_listing')
        .set({ status: 'sold' })
        .where('item_id', '=', coat)
        .returning('id')
        .executeTakeFirstOrThrow();
      const sale = await harness.db
        .insertInto('sale')
        .values({
          account_id: harness.accountId,
          marketplace: 'poshmark',
          external_order_id: 'invented-coat-order',
          sold_at: new Date('2026-12-10T15:00:00Z'),
          shipping_charged_cents: 0,
          detection_source: 'history',
          status: 'confirmed',
          confirmed_at: new Date('2026-12-10T15:00:00Z'),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await harness.db
        .insertInto('sale_item')
        .values({
          account_id: harness.accountId,
          sale_id: sale.id,
          marketplace: 'poshmark',
          item_id: coat,
          listing_id: listing.id,
          sale_price_cents: 6400,
        })
        .execute();
      // The Depop listing, read as sold with no order: a sold item with no sale.
      const marked = await imported('depop', depop('coat', 'Camel wool coat invented'), UPRIGHT);
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold', title: 'Camel wool coat belted' })
        .where('id', '=', marked)
        .execute();
      await harness.db
        .updateTable('marketplace_listing')
        .set({
          status: 'sold',
          ended_at: sql<Date>`now()`,
          marked_sold_at: sql<Date>`now()`,
          sold_unrecorded_at: sql<Date>`now()`,
        })
        .where('item_id', '=', marked)
        .execute();
      return { coat, marked };
    }

    it('is asked about when an import of its shop starts, and joins the sale without a second sold item', async () => {
      const { coat, marked } = await coatSoldTwice();
      await looked();
      expect(await pairs()).toMatchObject([
        { item_id: marked, candidate_item_id: coat, reason: 'near', answer: null },
      ]);
      const before = await snapshot(coat);

      // No page of an import shows a sold listing: its question comes with the import.
      const started = await startListingImport(harness.db, {
        accountId: harness.accountId,
        marketplace: 'depop',
      });
      expect(await entryOf(started.id, 'coat')).toMatchObject({
        outcome: 'needs_you',
        double_item_id: marked,
        candidates: [{ itemId: coat, reason: 'near' }],
        listing: { status: 'sold', title: 'Camel wool coat belted', priceCents: 2800 },
      });
      expect(await needsYou(started.id)).toBe(1);
      expect(await words(started.id, 'coat')).toBe(
        'The title and a photo are close. You marked this Depop listing as sold. This item sold too. Tap it if they are one garment, and Listora counts the sale once. Nothing changes on your shops.',
      );

      await answers(started.id, 'coat', { answer: 'same_item', itemId: coat });

      // One sold garment, with its sale and both shops' listings; the sale explains the mark.
      expect(await snapshot(coat)).toEqual(before);
      expect(await item(coat)).toMatchObject({ status: 'sold' });
      expect(await listingsOf(coat)).toEqual([
        { marketplace: 'depop', external_listing_id: 'coat', status: 'sold' },
        { marketplace: 'poshmark', external_listing_id: 'p-coat', status: 'sold' },
      ]);
      const unexplained = await harness.db
        .selectFrom('marketplace_listing')
        .select('id')
        .where('item_id', '=', coat)
        .where('sold_unrecorded_at', 'is not', null)
        .execute();
      expect(unexplained).toEqual([]);
      expect(await item(marked)).toEqual({
        status: 'archived',
        pre_archive_status: 'sold',
        client_code: null,
      });
      expect(await operations()).toEqual([]);
      // Sold once: one item that is not archived holds the sale.
      const soldItems = await harness.db
        .selectFrom('inventory_item')
        .select('id')
        .where('account_id', '=', harness.accountId)
        .where('status', '=', 'sold')
        .execute();
      expect(soldItems).toEqual([{ id: coat }]);
    });

    it('is asked once per import, and not once she has answered', async () => {
      const { marked } = await coatSoldTwice();
      await looked();
      const importId = await harness.imported('depop', []);
      const start = { accountId: harness.accountId, importId, marketplace: 'depop' as const };
      await inImportTransaction((trx) => askSoldDoubles(trx, start));
      await inImportTransaction((trx) => askSoldDoubles(trx, start));
      expect(await needsYou(importId)).toBe(1);

      await answers(importId, 'coat', { answer: 'new_item' });
      expect(await item(marked)).toMatchObject({ status: 'sold' });
      await harness.settled(importId);
      const later = await harness.imported('depop', []);
      await inImportTransaction((trx) => askSoldDoubles(trx, { ...start, importId: later }));
      expect(await needsYou(later)).toBe(0);
    });
  });

  const inImportTransaction = <T>(work: (trx: DbTransaction) => Promise<T>) =>
    inTransaction(harness.db, work);

  /** The refusal an answer ends in. */
  async function refusal(answered: Promise<void>): Promise<AnswerRefusedError> {
    try {
      await answered;
    } catch (error) {
      if (error instanceof AnswerRefusedError) return error;
      throw error;
    }
    throw new Error('the answer was not refused');
  }

  describe('6. a refusal', () => {
    it('changes nothing when the item she names has a listing on that shop already', async () => {
      const { skirt, copy } = await skirtTwice();
      await looked();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const importId = await newestImport();
      // Since she was asked, her item got a Poshmark listing of its own.
      await harness.db
        .insertInto('marketplace_listing')
        .values({
          account_id: harness.accountId,
          item_id: skirt,
          marketplace: 'poshmark',
          connection_id: await harness.link('poshmark'),
          status: 'active',
          external_listing_id: 'p-skirt-own',
          price_cents: 3100,
        })
        .execute();
      expect(await words(importId, 'p-skirt')).toBe(
        "The title and a photo are close. But this item has a Poshmark listing of its own, so tap It's a different item.",
      );

      const refused = await refusal(
        answers(importId, 'p-skirt', { answer: 'same_item', itemId: skirt }),
      );
      expect(refused.code).toBe('listed_there');
      expect(refused.message).toContain(
        "That item already has a Poshmark listing that is still for sale, and an item can have only one Poshmark listing. If this is another garment, tap It's a different item.",
      );
      expect(await listingsOf(copy)).toHaveLength(1);
      expect(await item(copy)).toMatchObject({ status: 'listed' });
      expect(await pairs()).toMatchObject([{ answer: null }]);
      expect(await entryOf(importId, 'p-skirt')).toMatchObject({ outcome: 'needs_you' });
    });

    it('changes nothing when she names another item, or when both have a sale; a sale on the second copy alone goes with it to the item she had', async () => {
      const { skirt, copy } = await skirtTwice();
      const other = await imported('depop', depop('scarf', 'Invented silk scarf'), ANOTHER);
      await looked();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const importId = await newestImport();

      await expect(
        answers(importId, 'p-skirt', { answer: 'same_item', itemId: other }),
      ).rejects.toBeInstanceOf(AnswerRefusedError);

      const sold = async (itemId: string, marketplace: 'poshmark' | 'depop', order: string) => {
        const sale = await harness.db
          .insertInto('sale')
          .values({
            account_id: harness.accountId,
            marketplace,
            external_order_id: order,
            sold_at: new Date('2026-12-16T15:00:00Z'),
            shipping_charged_cents: 0,
            detection_source: 'poll',
            status: 'confirmed',
            confirmed_at: new Date('2026-12-16T15:00:00Z'),
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        const line = await harness.db
          .insertInto('sale_item')
          .values({
            account_id: harness.accountId,
            sale_id: sale.id,
            marketplace,
            item_id: itemId,
            sale_price_cents: 3100,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        return { saleId: sale.id, lineId: line.id };
      };
      // Both have a sale that stands: each sale stays on its own item, and nothing changes.
      const onCopy = await sold(copy, 'poshmark', 'invented-skirt-order');
      const onSkirt = await sold(skirt, 'depop', 'invented-skirt-order-2');
      const refused = await refusal(
        answers(importId, 'p-skirt', { answer: 'same_item', itemId: skirt }),
      );
      expect(refused.code).toBe('listed_there');
      expect(refused.message).toBe(
        "Both of these have a sale in Listora, so each sale stays on its own item. Tap It's a different item.",
      );
      expect(await listingsOf(copy)).toHaveLength(1);
      expect(await listingsOf(skirt)).toHaveLength(1);
      expect(await pairs()).toMatchObject([{ answer: null }]);

      // The first item's sale was canceled: the sale recorded on the second copy is the
      // garment's, and goes with it to the item she had.
      await harness.db
        .updateTable('sale')
        .set({ status: 'canceled', canceled_at: new Date('2026-12-16T16:00:00Z') })
        .where('id', '=', onSkirt.saleId)
        .execute();
      await answers(importId, 'p-skirt', { answer: 'same_item', itemId: skirt });
      expect(
        await harness.db
          .selectFrom('sale_item')
          .select('item_id')
          .where('id', '=', onCopy.lineId)
          .executeTakeFirstOrThrow(),
      ).toEqual({ item_id: skirt });
      expect(await listingsOf(skirt)).toHaveLength(2);
      expect(await item(copy)).toMatchObject({ status: 'archived' });
      expect(await pairs()).toMatchObject([{ answer: 'same' }]);
    });
  });

  describe('7. looking again at a pair she joined before', () => {
    /** The pairs joined before answers were asked for one at a time are owed one more look. */
    const owed = () =>
      harness.db
        .updateTable('import_double')
        .set({ review_owed_at: sql<Date>`now()` })
        .where('account_id', '=', harness.accountId)
        .where('answer', '=', 'same')
        .execute();
    const joinOf = (listing: string) =>
      harness.db
        .selectFrom('marketplace_listing')
        .select(['item_id', 'joined_by', 'join_confirmed_at', 'joined_from_item_id'])
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', '=', listing)
        .executeTakeFirstOrThrow();
    const reviews = () =>
      harness.db
        .selectFrom('import_double')
        .select(['answer', 'reviewed_at'])
        .where('account_id', '=', harness.accountId)
        .execute();

    /** The skirt's two items joined on her answer, as before this change; the pair is owed. */
    async function joinedSkirt() {
      const { skirt, copy } = await skirtTwice();
      await looked();
      const before = { skirt: await snapshot(skirt), copy: await snapshot(copy) };
      const copyWas = await item(copy);
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      await answers(await newestImport(), 'p-skirt', { answer: 'same_item', itemId: skirt });
      // The join says which copy the listing came from, and is not certain yet.
      expect(await joinOf('p-skirt')).toEqual({
        item_id: skirt,
        joined_by: 'seller',
        join_confirmed_at: null,
        joined_from_item_id: copy,
      });
      await owed();
      return { skirt, copy, before, copyWas };
    }

    it('asks once more where the joined listing is read, in words that say what yes and no do; yes keeps them one item and makes the pair certain', async () => {
      const { skirt, copy, before } = await joinedSkirt();
      const asked = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(asked.row).toMatchObject({ needs_you: 1, imported: 0, merged: 0 });
      const importId = await newestImport();
      expect(await entryOf(importId, 'p-skirt')).toMatchObject({
        outcome: 'needs_you',
        item_id: skirt,
        double_item_id: copy,
        candidates: [{ itemId: skirt, reason: 'near' }],
      });
      expect(await words(importId, 'p-skirt')).toBe(
        "You said this Poshmark listing is this item. Tap it to keep them as one item. Tap It's a different item, and the listing gets its own item back. Nothing changes on Poshmark.",
      );

      await answers(importId, 'p-skirt', { answer: 'same_item', itemId: skirt });
      const kept = await joinOf('p-skirt');
      expect(kept).toMatchObject({
        item_id: skirt,
        joined_by: 'seller',
        joined_from_item_id: copy,
      });
      expect(kept.join_confirmed_at).toBeInstanceOf(Date);
      expect(await reviews()).toMatchObject([{ answer: 'same' }]);
      expect((await reviews())[0]?.reviewed_at).toBeInstanceOf(Date);
      // Nothing of hers changed, nothing was queued for a shop, and she is not asked again.
      expect(await snapshot(skirt)).toEqual(before.skirt);
      expect(await item(copy)).toMatchObject({ status: 'archived' });
      expect(await operations()).toEqual([]);
      const next = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(next.row).toMatchObject({ needs_you: 0, already_listed: 1 });
    });

    it('separates them on "It\'s a different item": the copy comes back as its own item with its listing, its status and its code, and her first item is as it was', async () => {
      const { skirt, copy, before, copyWas } = await joinedSkirt();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      const importId = await newestImport();

      await answers(importId, 'p-skirt', { answer: 'new_item' });

      // The copy: an item of its own again, exactly as before the join.
      expect(await item(copy)).toEqual(copyWas);
      expect(await snapshot(copy)).toEqual(before.copy);
      expect(await listingsOf(copy)).toEqual([
        { marketplace: 'poshmark', external_listing_id: 'p-skirt', status: 'active' },
      ]);
      expect(await joinOf('p-skirt')).toEqual({
        item_id: copy,
        joined_by: null,
        join_confirmed_at: null,
        joined_from_item_id: null,
      });
      // Her first item: as she set it, with its own listing only.
      expect(await snapshot(skirt)).toEqual(before.skirt);
      expect(await item(skirt)).toMatchObject({ status: 'listed', client_code: 'JR007' });
      expect(await listingsOf(skirt)).toEqual([
        { marketplace: 'depop', external_listing_id: 'skirt', status: 'active' },
      ]);
      // Nothing was ended, hidden, or changed on either shop.
      expect(await operations()).toEqual([]);
      // The pair is closed as two garments, and no import asks about it again.
      expect(await reviews()).toMatchObject([{ answer: 'different' }]);
      expect(await entryOf(importId, 'p-skirt')).toMatchObject({ outcome: 'already_listed' });
      const next = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(next.row).toMatchObject({ needs_you: 0, already_listed: 1, imported: 0 });
    });

    it('leaves them as they are on "Don\'t import", still not certain, and asks no more', async () => {
      const { skirt, copy } = await joinedSkirt();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      await answers(await newestImport(), 'p-skirt', { answer: 'skip' });
      expect(await joinOf('p-skirt')).toMatchObject({
        item_id: skirt,
        join_confirmed_at: null,
        joined_from_item_id: copy,
      });
      expect(await item(copy)).toMatchObject({ status: 'archived' });
      expect(await operations()).toEqual([]);
      const next = await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      expect(next.row).toMatchObject({ needs_you: 0, already_listed: 1 });
    });

    it('takes the task with it when the first item had sold: separated, nothing asks to end the listing any more', async () => {
      const { skirt, copy } = await skirtTwice();
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', skirt)
        .execute();
      await harness.db
        .updateTable('marketplace_listing')
        .set({ status: 'sold' })
        .where('item_id', '=', skirt)
        .execute();
      await looked();
      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      await answers(await newestImport(), 'p-skirt', { answer: 'same_item', itemId: skirt });
      const tasks = () =>
        harness.db
          .selectFrom('user_task')
          .select(['status', 'item_id'])
          .where('account_id', '=', harness.accountId)
          .execute();
      expect(await tasks()).toEqual([{ status: 'open', item_id: skirt }]);
      await owed();

      await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
      await answers(await newestImport(), 'p-skirt', { answer: 'new_item' });
      expect(await tasks()).toEqual([{ status: 'dismissed', item_id: copy }]);
      expect(await listingsOf(copy)).toEqual([
        { marketplace: 'poshmark', external_listing_id: 'p-skirt', status: 'active' },
      ]);
      expect(await item(skirt)).toMatchObject({ status: 'sold' });
      expect(await operations()).toEqual([]);
    });
  });

  describe('8. one at a time', () => {
    it('does not take a "same item" answer that comes right after her last one, and changes nothing', async () => {
      const { skirt, copy } = await skirtTwice();
      // A second garment twice, so two questions wait.
      const boots = await imported('depop', depop('boots', 'Invented green rain boots'), OTHER);
      const bootsCopy = await imported(
        'poshmark',
        poshmark('p-boots', 'Green rain boots tall'),
        // The same photograph as another shop crops it: sixteen bits from `OTHER`.
        'ffffffff0000ffff',
      );
      await looked();
      await harness.run('poshmark', [
        poshmark('p-skirt', 'Plaid wool skirt lined'),
        poshmark('p-boots', 'Green rain boots tall'),
      ]);
      const importId = await newestImport();
      const entry = async (listing: string) => (await entryOf(importId, listing)).id;
      const paced = (entryId: string, itemId: string) =>
        answerImportQuestion(
          harness.db,
          { accountId: harness.accountId, userId: harness.userId, importId, entryId },
          { answer: 'same_item', itemId },
        );

      await paced(await entry('p-skirt'), skirt);
      const refused = await paced(await entry('p-boots'), boots).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(AnswerRefusedError);
      expect((refused as AnswerRefusedError).code).toBe('too_fast');
      expect((refused as AnswerRefusedError).message).toBe(
        'One at a time. Listora kept your last answer and did not take this one. Read what choosing an item does, then answer again.',
      );
      // The first answer stands; the second changed nothing.
      expect(await item(copy)).toMatchObject({ status: 'archived' });
      expect(await item(bootsCopy)).toMatchObject({ status: 'listed' });
      expect(await entryOf(importId, 'p-boots')).toMatchObject({ outcome: 'needs_you' });

      // "It's a different item" and "Don't import" join nothing, so they are taken at once.
      await answerImportQuestion(
        harness.db,
        {
          accountId: harness.accountId,
          userId: harness.userId,
          importId,
          entryId: await entry('p-boots'),
        },
        { answer: 'new_item' },
      );
      expect(await entryOf(importId, 'p-boots')).toMatchObject({ outcome: 'already_listed' });
    });
  });
});
