/**
 * One garment stays one item, on real Postgres (docs/features/imports.md, "One garment, one
 * item"). A seller who has sorted her items, typed codes, and added clients by hand keeps every
 * item as it is, and gets no second item of a garment she has, through everything an import or
 * a sale check reads afterwards:
 *
 * 1. her code in the text of a listing she already has finds its item, without being written
 *    onto it, a code she typed wins over one in listing text, and a listing that looks like her
 *    item but carries another code than her item's own listing asks her;
 * 2. a listing she relisted by hand joins its item, by its code or by the same text and photo,
 *    once the old listing's own page was read as gone, and waits un-imported until then: a
 *    listing missing from the list is never ended on that alone;
 * 3. a listing for sale whose code is on an item that sold asks her, and joined, is taken down
 *    the way her own "sold elsewhere" would (never on a read-only connection);
 * 4. a second listing of one shop with a code an item's live listing there has asks her;
 * 5. a past sale whose listing carries the code of an item still for sale asks her, and joined,
 *    is recorded on that item and delists its other listing;
 * 6. a listing with no code that is alike to nothing becomes a new item, and the import's
 *    result says how many it joined, asked about, and made new.
 *
 * In each case a snapshot of the item before and after shows her client, code, price, title,
 * text, and photos unchanged. Every listing, code, and client is invented.
 */
import {
  orderEventPayload,
  recordSaleOrder,
  SALE_ORDER_TASK,
  type AutomatedMarketplace,
} from '@listora/automation';
import { jsonb, type JsonObject } from '@listora/db';
import type { ListedListing, RemoteOrder } from '@listora/marketplaces';
import { recordListingRead } from '@listora/operations';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { AnswerRefusedError, answerImportQuestion, type ImportAnswer } from './resolve.ts';
import { soldItemMaker } from './sold.ts';
import { startListingImport } from './start.ts';
import { importWords } from './summary.ts';
import { importHarness } from './test-support.ts';

const DAY = 86_400_000;

describe('one garment stays one item (real Postgres)', () => {
  const harness = importHarness('import_one_garment');

  /** A client as the seller added one in the app. */
  async function sellerClient(number: number, letters: string, name: string) {
    return harness.db
      .insertInto('client')
      .values({
        account_id: harness.accountId,
        number,
        name,
        code_letters: letters,
        color: 'teal',
        created_at: new Date('2026-06-01T15:00:00Z'),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /**
   * A Depop listing as an import reads it: no title, its text (which starts with `name`) with
   * `code` under it, and the photos `name` names.
   */
  const depop = (id: string, code: string | null, name = id) =>
    harness.listing(
      id,
      {
        title: null,
        description: `Invented ${name}\nWorn once.${code === null ? '' : `\n\n${code}`}`,
        priceCents: 2800,
      },
      {},
      name,
    );

  /** A Poshmark listing with its own title, text, and photos (`photos` names them). */
  const poshmark = (
    id: string,
    code: string | null,
    more: { title?: string; photos?: string } = {},
  ) =>
    harness.listing(
      id,
      {
        title: more.title ?? `Another name for ${id}`,
        description: `Barely used.${code === null ? '' : `\n\n${code}`}`,
        priceCents: 3100,
      },
      {},
      more.photos ?? id,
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

  /**
   * She moved the item to a client by hand and typed `code` on it (or none: `null`), as
   * `setItemsOwner` and `setItemClientCode` record it.
   */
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

  const itemCount = async () =>
    Number(
      (
        await harness.db
          .selectFrom('inventory_item')
          .select((eb) => eb.fn.countAll<string>().as('count'))
          .where('account_id', '=', harness.accountId)
          .executeTakeFirstOrThrow()
      ).count,
    );

  const status = async (itemId: string) =>
    (
      await harness.db
        .selectFrom('inventory_item')
        .select('status')
        .where('id', '=', itemId)
        .executeTakeFirstOrThrow()
    ).status;

  const listingsOf = (itemId: string) =>
    harness.db
      .selectFrom('marketplace_listing')
      .select(['marketplace', 'external_listing_id', 'status'])
      .where('account_id', '=', harness.accountId)
      .where('item_id', '=', itemId)
      .orderBy('marketplace')
      .orderBy('external_listing_id')
      .execute();

  const history = (itemId: string) =>
    harness.db
      .selectFrom('audit_log')
      .select(['actor_kind', 'action', 'changes'])
      .where('item_id', '=', itemId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();

  const operations = () =>
    harness.db
      .selectFrom('marketplace_operation as operation')
      .innerJoin('marketplace_listing as listing', 'listing.id', 'operation.listing_id')
      .select([
        'operation.kind',
        'operation.origin',
        'operation.status',
        'listing.marketplace',
        'listing.external_listing_id',
      ])
      .where('operation.account_id', '=', harness.accountId)
      .orderBy('operation.created_at')
      .execute();

  /** The tasks that ask her whether to end a listing still for sale, oldest first. */
  const endTasks = () =>
    harness.db
      .selectFrom('user_task as task')
      .innerJoin('marketplace_listing as listing', 'listing.id', 'task.listing_id')
      .select([
        'task.kind',
        'task.status',
        'task.operation_id',
        'listing.marketplace',
        'listing.external_listing_id',
        sql<string | null>`task.payload->>'ask'`.as('ask'),
        sql<string | null>`task.payload->>'soldOn'`.as('sold_on'),
      ])
      .where('task.account_id', '=', harness.accountId)
      .orderBy('task.id')
      .execute();

  /** The import's entry of `listing`, as it stands. */
  const entryOf = (importId: string, listing: string) =>
    harness.db
      .selectFrom('listing_import_entry')
      .selectAll()
      .where('import_id', '=', importId)
      .where('external_listing_id', '=', listing)
      .executeTakeFirstOrThrow();

  /** The seller's answer to the import's question about `listing`. */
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

  const readOnly = (marketplace: AutomatedMarketplace) =>
    harness.db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('account_id', '=', harness.accountId)
      .where('marketplace', '=', marketplace)
      .execute();

  describe('1. her code in the listing she already has', () => {
    it('finds the item by the code its own Depop listing carries, and never writes that code onto it', async () => {
      const jane = await sellerClient(1, 'JR', 'Jane Roe');
      // Her Depop listings, imported; she moved both to Jane by hand and typed no code.
      await harness.run('depop', [depop('jacket', 'JR101'), depop('scarf', 'JR102')]);
      const jacket = await itemOf('depop', 'jacket');
      const scarf = await itemOf('depop', 'scarf');
      await sellerSorts(jacket, jane.id, null);
      await sellerSorts(scarf, jane.id, null);
      const before = { jacket: await snapshot(jacket), scarf: await snapshot(scarf) };
      expect(before.jacket.item).toMatchObject({ ownership: 'client', client_code: null });
      expect(before.jacket.photos).toHaveLength(1);

      // The same garment on Poshmark: another title, other photos, the same code in its text.
      const first = await harness.run('poshmark', [poshmark('p-jacket', 'JR101')]);
      expect(first.entries).toMatchObject([
        { external_listing_id: 'p-jacket', outcome: 'merged', match: 'code', item_id: jacket },
      ]);
      // One item, two listings, and nothing she set on it changed: the code is a key only.
      expect(await itemCount()).toBe(2);
      expect(await listingsOf(jacket)).toEqual([
        { marketplace: 'depop', external_listing_id: 'jacket', status: 'active' },
        { marketplace: 'poshmark', external_listing_id: 'p-jacket', status: 'active' },
      ]);
      expect({ jacket: await snapshot(jacket), scarf: await snapshot(scarf) }).toEqual(before);
      // The join added the listing's row and one history line.
      expect((await history(jacket)).at(-1)).toMatchObject({
        actor_kind: 'marketplace',
        action: 'listing.imported',
        changes: { match: 'code', marketplace: 'poshmark', externalListingId: 'p-jacket' },
      });

      // A second import, and a re-read of both shops, change nothing.
      const again = await harness.run('poshmark', [poshmark('p-jacket', 'JR101')]);
      expect(again.row).toMatchObject({ imported: 0, merged: 0, already_listed: 1, needs_you: 0 });
      const depopAgain = await harness.run('depop', [
        depop('jacket', 'JR101'),
        depop('scarf', 'JR102'),
      ]);
      expect(depopAgain.row).toMatchObject({ imported: 0, merged: 0, already_listed: 2 });
      expect(await itemCount()).toBe(2);
      expect({ jacket: await snapshot(jacket), scarf: await snapshot(scarf) }).toEqual(before);
    });

    it('asks, and never joins on looks, when a listing that looks like her item carries another code than her item own listing', async () => {
      const jane = await sellerClient(1, 'JR', 'Jane Roe');
      await sellerClient(2, 'TW', 'Tess Wren');
      await harness.run('depop', [depop('dress', 'JR121')]);
      const dress = await itemOf('depop', 'dress');
      // Moved to Jane by hand, no code typed: its Depop listing says JR121.
      await sellerSorts(dress, jane.id, null);
      const before = await snapshot(dress);

      // The same title and photo on Poshmark, with another client's code: two garments, or a
      // typing slip. Only she knows.
      const lookalike = () =>
        harness.listing(
          'p-dress',
          { title: 'Invented dress', description: 'Barely used.\n\nTW121' },
          {},
          'dress',
        );
      const importId = await harness.imported('poshmark', [lookalike()]);
      const asked = await harness.settled(importId);
      expect(asked.row).toMatchObject({ imported: 0, merged: 0, needs_you: 1 });
      expect((await entryOf(importId, 'p-dress')).candidates).toEqual([
        { itemId: dress, reason: 'photo_and_title' },
      ]);
      // Not joined, and no second item, until she answers.
      expect(await itemCount()).toBe(1);
      expect(await listingsOf(dress)).toEqual([
        { marketplace: 'depop', external_listing_id: 'dress', status: 'active' },
      ]);
      expect(await snapshot(dress)).toEqual(before);

      // "It's a different item": a new item of the client the listing's code names, with that
      // code, and hers as it was.
      await answers(importId, 'p-dress', { answer: 'new_item' });
      const made = (await harness.settled(importId)).entries[0]?.item_id ?? '';
      expect(await snapshot(made)).toMatchObject({
        item: { ownership: 'client', client_code: 'TW121' },
      });
      expect(made).not.toBe(dress);
      expect(await snapshot(dress)).toEqual(before);
    });

    it('lets a code she typed on an item win over the same code in the text of another item', async () => {
      const jane = await sellerClient(1, 'JR', 'Jane Roe');
      await harness.run('depop', [depop('tee', 'JR111'), depop('cap', 'JR110')]);
      const tee = await itemOf('depop', 'tee');
      const cap = await itemOf('depop', 'cap');
      // She typed JR110 on the tee, whose listing says JR111; the cap's listing says JR110 and
      // the cap has no code.
      await sellerSorts(cap, jane.id, null);
      await sellerSorts(tee, jane.id, 'JR110');
      const before = { tee: await snapshot(tee), cap: await snapshot(cap) };

      const { entries } = await harness.run('poshmark', [poshmark('p-110', 'JR110')]);
      expect(entries).toMatchObject([{ outcome: 'merged', match: 'code', item_id: tee }]);
      expect({ tee: await snapshot(tee), cap: await snapshot(cap) }).toEqual(before);
      expect(await itemCount()).toBe(2);
    });
  });

  describe('2. a listing relisted by hand', () => {
    /** Her shop: a client's tee with its code, and boots of her own with none. */
    async function shop() {
      const jane = await sellerClient(1, 'JR', 'Jane Roe');
      await harness.run('depop', [depop('tee', 'JR201'), depop('boots', null)]);
      const tee = await itemOf('depop', 'tee');
      const boots = await itemOf('depop', 'boots');
      expect(await snapshot(tee)).toMatchObject({
        item: { ownership: 'client', client_id: jane.id, client_code: 'JR201' },
      });
      return { tee, boots };
    }

    /** The tee with new words and photos and its code, and the boots exactly as they were. */
    const relisted = () => [
      harness.listing(
        'tee-again',
        { title: null, description: 'Fresh words for it\nRelisted.\n\nJR201', priceCents: 2600 },
        {},
        'tee-other-photo',
      ),
      depop('boots-again', null, 'boots'),
    ];

    /**
     * The listing check (reconcile.ts in @listora/automation) read the listing's own page, and
     * Depop said it is gone: recorded the way that check records it.
     */
    async function pageReadAsGone(externalListingId: string) {
      const row = await harness.db
        .selectFrom('marketplace_listing')
        .selectAll()
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', '=', externalListingId)
        .executeTakeFirstOrThrow();
      expect(await recordListingRead(harness.db, row, { found: false, authoritative: true })).toBe(
        'updated',
      );
    }

    const CHECKING =
      'This may be a listing you relisted. Listora is checking whether the old Depop listing is gone, and brings this one in with the next import.';

    it('waits while the old listing is only missing from the list, and joins once its own page was read as gone; importing again changes nothing', async () => {
      const { tee, boots } = await shop();
      const before = { tee: await snapshot(tee), boots: await snapshot(boots) };

      // She deleted both listings on Depop and listed the garments again by hand. The whole
      // list was read and shows neither old listing: an absence, which decides nothing.
      for (let round = 0; round < 2; round += 1) {
        const importId = await harness.imported('depop', relisted());
        const waiting = await harness.settled(importId);
        expect(waiting.entries.map((entry) => entry.outcome)).toEqual(['failed', 'failed']);
        expect((await entryOf(importId, 'tee-again')).error_message).toBe(CHECKING);
        expect((await entryOf(importId, 'boots-again')).error_message).toBe(CHECKING);
        // Not a second item, not a question, and no listing of hers ended on an absence.
        expect(waiting.row).toMatchObject({ imported: 0, merged: 0, needs_you: 0 });
        expect(await itemCount()).toBe(2);
        expect(await listingsOf(tee)).toEqual([
          { marketplace: 'depop', external_listing_id: 'tee', status: 'active' },
        ]);
        expect(await listingsOf(boots)).toEqual([
          { marketplace: 'depop', external_listing_id: 'boots', status: 'active' },
        ]);
        expect({ tee: await snapshot(tee), boots: await snapshot(boots) }).toEqual(before);
      }

      // The listing check read each old listing's own page: gone.
      await pageReadAsGone('tee');
      await pageReadAsGone('boots');
      expect(await status(tee)).toBe('ready');

      // The next import joins each new listing to its item: by its code, and by the same text
      // and photo.
      const joined = await harness.run('depop', relisted());
      expect(joined.entries).toMatchObject([
        {
          external_listing_id: 'boots-again',
          outcome: 'merged',
          match: 'title_photos',
          item_id: boots,
        },
        { external_listing_id: 'tee-again', outcome: 'merged', match: 'code', item_id: tee },
      ]);
      // Still two items, each with its client and code, and nothing she set changed.
      expect(await itemCount()).toBe(2);
      expect({ tee: await snapshot(tee), boots: await snapshot(boots) }).toEqual(before);
      expect(await listingsOf(tee)).toEqual([
        { marketplace: 'depop', external_listing_id: 'tee', status: 'ended' },
        { marketplace: 'depop', external_listing_id: 'tee-again', status: 'active' },
      ]);
      expect(await listingsOf(boots)).toEqual([
        { marketplace: 'depop', external_listing_id: 'boots', status: 'ended' },
        { marketplace: 'depop', external_listing_id: 'boots-again', status: 'active' },
      ]);
      expect(await status(tee)).toBe('listed');
      expect((await history(tee)).at(-1)).toMatchObject({
        action: 'listing.imported',
        changes: { match: 'code', externalListingId: 'tee-again' },
      });

      // A second import of the shop as it is now, and a third, change nothing.
      for (let round = 0; round < 2; round += 1) {
        const again = await harness.run('depop', relisted());
        expect(again.row).toMatchObject({ imported: 0, merged: 0, already_listed: 2 });
      }
      expect(await itemCount()).toBe(2);
      expect({ tee: await snapshot(tee), boots: await snapshot(boots) }).toEqual(before);
      // Nothing was queued to change her shop.
      expect(await operations()).toEqual([]);
    });

    it('never ends the old listing when its page shows it still for sale: the second listing asks', async () => {
      const { tee } = await shop();
      const before = await snapshot(tee);
      const first = await harness.imported('depop', relisted());
      expect((await harness.settled(first)).entries.map((entry) => entry.outcome)).toEqual([
        'failed',
        'failed',
      ]);
      // The listing check read the tee's own page: still for sale (the list had missed it).
      await harness.db
        .updateTable('marketplace_listing')
        .set({ last_verified_at: new Date(), absent_checked_at: new Date() })
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', '=', 'tee')
        .execute();
      // The next read shows both: two listings of her shop with one code.
      const both = await harness.run('depop', [depop('tee', 'JR201'), ...relisted()]);
      const byListing = new Map(
        both.entries.map((entry) => [entry.external_listing_id, entry.outcome]),
      );
      expect(byListing.get('tee')).toBe('already_listed');
      expect(byListing.get('tee-again')).toBe('needs_you');
      expect(await listingsOf(tee)).toEqual([
        { marketplace: 'depop', external_listing_id: 'tee', status: 'active' },
      ]);
      expect(await snapshot(tee)).toEqual(before);
      expect(await itemCount()).toBe(2);
    });

    it('keeps waiting when the old listing page decided nothing, although that page is not read again for a day', async () => {
      const { tee, boots } = await shop();
      const before = { tee: await snapshot(tee), boots: await snapshot(boots) };
      const first = await harness.imported('depop', relisted());
      await harness.settled(first);
      // The listing check opened both old pages and learned nothing (not found, without Depop
      // saying they are gone): the rows stay as they were, and the check looks again a day
      // later at the soonest.
      await harness.db
        .updateTable('marketplace_listing')
        .set({ absent_checked_at: new Date() })
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', 'in', ['tee', 'boots'])
        .execute();

      // Nothing is known to be for sale or gone, so the next import still adds nothing: not a
      // second item for the look-alike, and not a question that says the old one is still up.
      const next = await harness.imported('depop', relisted());
      const waiting = await harness.settled(next);
      expect(waiting.entries.map((entry) => entry.outcome)).toEqual(['failed', 'failed']);
      expect((await entryOf(next, 'boots-again')).error_message).toBe(CHECKING);
      expect(waiting.row).toMatchObject({ imported: 0, merged: 0, needs_you: 0 });
      expect(await itemCount()).toBe(2);
      expect({ tee: await snapshot(tee), boots: await snapshot(boots) }).toEqual(before);
    });

    it('waits for the rest of the read while pages are still read, and adds nothing when the read stopped early', async () => {
      const { tee, boots } = await shop();
      const before = { tee: await snapshot(tee), boots: await snapshot(boots) };
      // The first page of a new read shows the relisted listings; the pages after it are not
      // read yet, so the old ones may still be on one of them.
      const importId = await harness.imported('depop', relisted());
      await harness.db
        .updateTable('listing_import')
        .set({ status: 'reading', read_at: null })
        .where('id', '=', importId)
        .execute();
      const reading = await harness.settled(importId);
      expect(reading.entries.map((entry) => entry.outcome)).toEqual(['pending', 'pending']);
      expect(await itemCount()).toBe(2);

      // A page could not be read: the list is not whole.
      await harness.db
        .updateTable('listing_import')
        .set({
          status: 'importing',
          read_at: new Date(),
          error_code: 'timeout',
          error_message: 'Depop took too long.',
        })
        .where('id', '=', importId)
        .execute();
      const stopped = await harness.settled(importId);
      expect(stopped.entries.map((entry) => entry.outcome)).toEqual(['failed', 'failed']);
      expect((await entryOf(importId, 'tee-again')).error_message).toBe(
        "Listora couldn't read all of your Depop listings this time, so it can't tell yet whether this is a listing you relisted. Import again to bring it in.",
      );
      // No second item, no question, and both items and their listings as they were.
      expect(await itemCount()).toBe(2);
      expect({ tee: await snapshot(tee), boots: await snapshot(boots) }).toEqual(before);
      expect(await listingsOf(tee)).toEqual([
        { marketplace: 'depop', external_listing_id: 'tee', status: 'active' },
      ]);
    });
  });

  describe('3. a listing for sale whose code is on an item that sold', () => {
    /** A client's coat that sold on Depop, its listing there sold. */
    async function soldCoat() {
      await harness.run('depop', [depop('coat', 'JR301')]);
      const coat = await itemOf('depop', 'coat');
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', coat)
        .execute();
      await harness.db
        .updateTable('marketplace_listing')
        .set({ status: 'sold', ended_at: new Date() })
        .where('item_id', '=', coat)
        .execute();
      return coat;
    }

    it('asks her, and when she says it is that garment, joins the sold item and ends nothing: a task asks whether to end the listing', async () => {
      const coat = await soldCoat();
      const before = await snapshot(coat);
      // Still up on Poshmark with the same code.
      const importId = await harness.imported('poshmark', [poshmark('p-coat', 'JR301')]);
      const asked = await harness.settled(importId);
      // Not a new item, and nothing ended by itself.
      expect(asked.row).toMatchObject({ imported: 0, merged: 0, needs_you: 1 });
      expect((await entryOf(importId, 'p-coat')).candidates).toEqual([
        { itemId: coat, reason: 'sku' },
      ]);
      expect(await itemCount()).toBe(1);
      expect(await operations()).toEqual([]);

      await answers(importId, 'p-coat', { answer: 'same_item', itemId: coat });
      expect(await entryOf(importId, 'p-coat')).toMatchObject({
        outcome: 'merged',
        match: 'seller',
        item_id: coat,
      });
      // One item, still sold, with the Poshmark listing on it, and what she set unchanged.
      expect(await itemCount()).toBe(1);
      expect(await status(coat)).toBe('sold');
      expect(await snapshot(coat)).toEqual(before);
      expect(await listingsOf(coat)).toEqual([
        { marketplace: 'depop', external_listing_id: 'coat', status: 'sold' },
        { marketplace: 'poshmark', external_listing_id: 'p-coat', status: 'active' },
      ]);
      // Her answer ends nothing on Poshmark: no change is queued for any shop.
      expect(await operations()).toEqual([]);
      // One task asks her whether to end it, and says where the garment sold.
      expect(await endTasks()).toEqual([
        {
          kind: 'delist_manually',
          status: 'open',
          operation_id: null,
          marketplace: 'poshmark',
          external_listing_id: 'p-coat',
          ask: 'end_still_for_sale',
          sold_on: 'depop',
        },
      ]);
      expect((await history(coat)).at(-1)).toMatchObject({
        actor_kind: 'user',
        action: 'listing.imported',
        changes: { match: 'seller' },
      });
      // Asked again, by a second import that reads the listing: still one task.
      await harness.settled(await harness.imported('poshmark', [poshmark('p-coat', 'JR301')]));
      expect(await endTasks()).toHaveLength(1);
      expect(await operations()).toEqual([]);
    });

    it('never queues a change on a read-only connection: the listing joins and stays as it is', async () => {
      const coat = await soldCoat();
      const before = await snapshot(coat);
      const importId = await harness.imported('poshmark', [poshmark('p-coat', 'JR301')]);
      await readOnly('poshmark');
      await harness.settled(importId);
      await answers(importId, 'p-coat', { answer: 'same_item', itemId: coat });
      expect(await listingsOf(coat)).toEqual([
        { marketplace: 'depop', external_listing_id: 'coat', status: 'sold' },
        { marketplace: 'poshmark', external_listing_id: 'p-coat', status: 'active' },
      ]);
      // Read and never written, and nothing for Listora to offer: no task either.
      expect(await operations()).toEqual([]);
      expect(await endTasks()).toEqual([]);
      expect(await snapshot(coat)).toEqual(before);
      expect(await itemCount()).toBe(1);
    });
  });

  describe('4. a second listing of one shop with a code an item listed there has', () => {
    it('asks her, refuses to put two live listings of one shop on one item, and adds nothing by itself', async () => {
      await harness.run('depop', [depop('bag', 'JR401')]);
      const bag = await itemOf('depop', 'bag');
      const before = await snapshot(bag);
      // The read shows both: the bag's own listing, and another with the same code.
      const importId = await harness.imported('depop', [
        depop('bag', 'JR401'),
        depop('bag-twice', 'JR401', 'other words'),
      ]);
      const asked = await harness.settled(importId);
      expect(asked.entries).toMatchObject([
        { external_listing_id: 'bag', outcome: 'already_listed' },
        { external_listing_id: 'bag-twice', outcome: 'needs_you' },
      ]);
      expect((await entryOf(importId, 'bag-twice')).candidates).toEqual([
        { itemId: bag, reason: 'sku' },
      ]);
      expect(await itemCount()).toBe(1);

      // "It is that item": an item has one listing per shop, and its own is still up.
      const refused = await answers(importId, 'bag-twice', {
        answer: 'same_item',
        itemId: bag,
      }).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(AnswerRefusedError);
      expect(refused).toMatchObject({
        code: 'listed_there',
        message:
          "That item already has a Depop listing that is still for sale, and an item can have only one Depop listing. If this is a second listing of the same garment, tap Don't import. If it is another garment, tap It's a different item.",
      });
      // The question still stands, and nothing changed.
      expect(await entryOf(importId, 'bag-twice')).toMatchObject({ outcome: 'needs_you' });
      expect(await itemCount()).toBe(1);
      expect(await snapshot(bag)).toEqual(before);
      expect(await listingsOf(bag)).toEqual([
        { marketplace: 'depop', external_listing_id: 'bag', status: 'active' },
      ]);

      // "Don't import": the second listing is left out.
      await answers(importId, 'bag-twice', { answer: 'skip' });
      expect(await itemCount()).toBe(1);
      expect(await snapshot(bag)).toEqual(before);
    });
  });

  describe('5. a past sale whose listing carries the code of an item still for sale', () => {
    /** A sold Poshmark listing as a sale check's sold pages read it. */
    function soldListing(id: string, code: string | null): ListedListing {
      return {
        ...poshmark(id, code, { title: `Sold ${id}` }),
        status: 'sold',
        priceCents: 5200,
      };
    }

    /** The order of `listing`, sold a month ago and shipped. */
    const pastOrder = (externalOrderId: string, listing: ListedListing): RemoteOrder => ({
      externalOrderId,
      soldAt: new Date(Date.now() - 30 * DAY),
      shipped: true,
      fees: [
        { kind: 'marketplace', description: "Poshmark's fee", amountCents: 1040, currency: 'USD' },
      ],
      items: [
        {
          externalListingId: listing.externalListingId,
          title: listing.title,
          priceCents: 5200,
          currency: 'USD',
          listing,
        },
      ],
    });

    const saleJob = () => ({
      db: harness.db,
      adapters: () => undefined,
      logger: harness.deps.logger,
      soldItems: soldItemMaker(harness.deps),
    });

    /** Stores the order as a sale check does, and runs the worker's job for it (twice). */
    async function saleCheckFinds(found: RemoteOrder): Promise<string> {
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
      for (let run = 0; run < 2; run += 1) {
        await recordSaleOrder(saleJob(), {
          accountId: harness.accountId,
          inboundEventId: event.id,
        });
      }
      return event.id;
    }

    /** Runs the sale jobs her answer asked for, as the worker would. */
    async function runSaleJobs(): Promise<number> {
      const { rows } = await sql<{ id: string; payload: { inboundEventId: string } }>`
        select id, payload from graphile_worker._private_jobs where task_id =
          (select id from graphile_worker._private_tasks where identifier = ${SALE_ORDER_TASK})
          and payload->>'accountId' = ${harness.accountId}
      `.execute(harness.db);
      for (const job of rows) {
        await recordSaleOrder(saleJob(), {
          accountId: harness.accountId,
          inboundEventId: job.payload.inboundEventId,
        });
        await sql`delete from graphile_worker._private_jobs where id = ${job.id}`.execute(
          harness.db,
        );
      }
      return rows.length;
    }

    const event = (id: string) =>
      harness.db
        .selectFrom('inbound_event')
        .select(['processed_at', 'result'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow();

    const sales = () =>
      harness.db
        .selectFrom('sale')
        .innerJoin('sale_item', 'sale_item.sale_id', 'sale.id')
        .leftJoin('marketplace_listing as listing', 'listing.id', 'sale_item.listing_id')
        .select([
          'sale.id',
          'sale.marketplace',
          'sale.external_order_id',
          'sale.detection_source',
          'sale.status',
          'sale.sold_at',
          'sale_item.item_id',
          'sale_item.sale_price_cents',
          'listing.external_listing_id',
          'listing.status as listing_status',
        ])
        .where('sale.account_id', '=', harness.accountId)
        .orderBy('sale.created_at')
        .execute();

    /** Her vase: a client's item with its code, for sale on Depop; Poshmark linked and read. */
    async function vaseOnDepop() {
      await harness.run('depop', [depop('vase', 'JR501')]);
      const vase = await itemOf('depop', 'vase');
      // Her closet has nothing for sale: its import is read to the end and finished.
      const importId = await harness.imported('poshmark', []);
      await harness.settled(importId);
      return { vase, importId };
    }

    it('asks her instead of making a second, sold item; said to be that item, the sale is recorded on it and its Depop listing stays for sale until she says', async () => {
      const { vase, importId } = await vaseOnDepop();
      const before = await snapshot(vase);
      const order = pastOrder('P-9001', soldListing('p-vase-sold', 'JR501'));
      const eventId = await saleCheckFinds(order);

      // No second item, no sale yet, nothing ended: one question, with the newest import.
      expect(await itemCount()).toBe(1);
      expect(await sales()).toEqual([]);
      expect(await status(vase)).toBe('listed');
      expect(await operations()).toEqual([]);
      expect(await event(eventId)).toEqual({ processed_at: null, result: null });
      expect(await entryOf(importId, 'p-vase-sold')).toMatchObject({
        outcome: 'needs_you',
        marketplace: 'poshmark',
        sale_event_id: eventId,
        candidates: [{ itemId: vase, reason: 'sku' }],
      });
      const asked = await harness.db
        .selectFrom('listing_import')
        .selectAll()
        .where('id', '=', importId)
        .executeTakeFirstOrThrow();
      expect(importWords(asked).summary).toBe('From Poshmark: 1 needs your answer');

      // The next import of her closet: the question is shown with it, since the app shows the
      // newest import's questions.
      const next = await startListingImport(harness.db, {
        accountId: harness.accountId,
        marketplace: 'poshmark',
      });
      expect(await entryOf(next.id, 'p-vase-sold')).toMatchObject({ outcome: 'needs_you' });
      const counts = await harness.db
        .selectFrom('listing_import')
        .select(['id', 'needs_you'])
        .where('id', 'in', [importId, next.id])
        .execute();
      expect(new Map(counts.map((row) => [row.id, row.needs_you]))).toEqual(
        new Map([
          [importId, 0],
          [next.id, 1],
        ]),
      );

      // "It is that item."
      await answers(next.id, 'p-vase-sold', { answer: 'same_item', itemId: vase });
      expect(await runSaleJobs()).toBe(1);

      // Still one item: hers, sold with that sale, its price, fees, and day the sale's.
      expect(await itemCount()).toBe(1);
      const [sale, ...more] = await sales();
      expect(more).toEqual([]);
      expect(sale).toMatchObject({
        marketplace: 'poshmark',
        external_order_id: 'P-9001',
        detection_source: 'history',
        status: 'shipped',
        item_id: vase,
        sale_price_cents: 5200,
        external_listing_id: 'p-vase-sold',
        listing_status: 'sold',
      });
      expect(sale?.sold_at.toISOString()).toBe(order.soldAt.toISOString());
      // The fee Poshmark showed, in place of the estimate.
      const fees = await harness.db
        .selectFrom('fee_line')
        .select(['kind', 'amount_cents', 'source'])
        .where('sale_id', '=', sale?.id ?? '')
        .execute();
      expect(fees).toEqual([{ kind: 'marketplace', amount_cents: 1040, source: 'actual' }]);
      expect(await event(eventId)).toMatchObject({ result: 'processed' });
      expect(['sold_pending_delist', 'shipped']).toContain(await status(vase));
      // A sale from her history ends nothing by itself: its other listing stays for sale, and
      // a task asks her whether to end it.
      expect(await operations()).toEqual([]);
      expect(await listingsOf(vase)).toContainEqual({
        marketplace: 'depop',
        external_listing_id: 'vase',
        status: 'active',
      });
      expect(await endTasks()).toEqual([
        {
          kind: 'delist_manually',
          status: 'open',
          operation_id: null,
          marketplace: 'depop',
          external_listing_id: 'vase',
          ask: 'end_still_for_sale',
          sold_on: 'poshmark',
        },
      ]);
      // What she set on the item is as it was.
      expect(await snapshot(vase)).toEqual(before);
      expect(await entryOf(next.id, 'p-vase-sold')).toMatchObject({
        outcome: 'merged',
        match: 'seller',
        item_id: vase,
      });
      // Running the job again records nothing twice.
      await recordSaleOrder(saleJob(), { accountId: harness.accountId, inboundEventId: eventId });
      expect(await sales()).toHaveLength(1);
      expect(await operations()).toEqual([]);
      expect(await endTasks()).toHaveLength(1);
    });

    it('waits without a second item when no import of that shop exists yet, and asks with the first one', async () => {
      await harness.run('depop', [depop('vase', 'JR501')]);
      const vase = await itemOf('depop', 'vase');
      // Her closet was just linked: its first sale check is recorded before any import of it.
      const eventId = await saleCheckFinds(pastOrder('P-9006', soldListing('p-early', 'JR501')));
      expect(await itemCount()).toBe(1);
      expect(await sales()).toEqual([]);
      expect(await event(eventId)).toEqual({ processed_at: null, result: null });
      // Another event of that check that is not an order to record (a sold item's photos).
      await harness.db
        .insertInto('inbound_event')
        .values({
          account_id: harness.accountId,
          source: 'poll',
          marketplace: 'poshmark',
          provider_event_id: 'photos:order:P-8000:run',
          signature_ok: null,
          payload: jsonb({
            connectionId: await harness.link('poshmark'),
            externalOrderId: 'P-8000',
            purpose: 'photos',
          }),
          external_user_id: null,
        })
        .execute();

      // The first import of her closet asks for the sale again (and for nothing else), and the
      // question is with it.
      const started = await startListingImport(harness.db, {
        accountId: harness.accountId,
        marketplace: 'poshmark',
      });
      expect(await runSaleJobs()).toBe(1);
      expect(await entryOf(started.id, 'p-early')).toMatchObject({
        outcome: 'needs_you',
        sale_event_id: eventId,
        candidates: [{ itemId: vase, reason: 'sku' }],
      });
      expect(await itemCount()).toBe(1);
      expect(await sales()).toEqual([]);
    });

    it('makes a separate sold item, as before, when she says it is a different item, and leaves hers for sale', async () => {
      const { vase, importId } = await vaseOnDepop();
      const before = await snapshot(vase);
      const eventId = await saleCheckFinds(pastOrder('P-9002', soldListing('p-other', 'JR501')));
      await answers(importId, 'p-other', { answer: 'new_item' });
      expect(await runSaleJobs()).toBe(1);

      expect(await itemCount()).toBe(2);
      const [sale] = await sales();
      expect(sale).toMatchObject({ detection_source: 'history', external_listing_id: 'p-other' });
      expect(sale?.item_id).not.toBe(vase);
      // The sold item is the same client's, without the code her item has.
      expect(await snapshot(sale?.item_id ?? '')).toMatchObject({
        item: { ownership: 'client', client_id: before.item.client_id, client_code: null },
      });
      // Hers is still for sale, untouched, and nothing is delisted.
      expect(await status(vase)).toBe('listed');
      expect(await snapshot(vase)).toEqual(before);
      expect(await operations()).toEqual([]);
      expect(await event(eventId)).toMatchObject({ result: 'processed' });
      expect(await entryOf(importId, 'p-other')).toMatchObject({
        outcome: 'imported',
        item_id: sale?.item_id,
      });
    });

    it('leaves the sale out when she says not to import it', async () => {
      const { vase, importId } = await vaseOnDepop();
      const eventId = await saleCheckFinds(pastOrder('P-9003', soldListing('p-skip', 'JR501')));
      await answers(importId, 'p-skip', { answer: 'skip' });
      expect(await runSaleJobs()).toBe(1);
      expect(await itemCount()).toBe(1);
      expect(await sales()).toEqual([]);
      expect(await status(vase)).toBe('listed');
      expect(await event(eventId)).toMatchObject({ result: 'ignored' });
    });

    it('records the sale and queues nothing anywhere when Poshmark is read only', async () => {
      const { vase, importId } = await vaseOnDepop();
      const before = await snapshot(vase);
      await readOnly('poshmark');
      await saleCheckFinds(pastOrder('P-9004', soldListing('p-read-only', 'JR501')));
      await answers(importId, 'p-read-only', { answer: 'same_item', itemId: vase });
      await runSaleJobs();
      expect(await sales()).toMatchObject([{ item_id: vase, external_order_id: 'P-9004' }]);
      // A sale on a read-only account changes nothing on her other shops.
      expect(await operations()).toEqual([]);
      expect(await listingsOf(vase)).toEqual([
        { marketplace: 'depop', external_listing_id: 'vase', status: 'active' },
        { marketplace: 'poshmark', external_listing_id: 'p-read-only', status: 'sold' },
      ]);
      expect(await snapshot(vase)).toEqual(before);
      expect(await itemCount()).toBe(1);
    });

    describe('with no code', () => {
      /** A sold Poshmark listing with no code: `title`, and the photo `photo` names. */
      const uncoded = (id: string, title: string, photo: string): ListedListing => ({
        ...harness.listing(id, { title }, {}, photo),
        status: 'sold',
        priceCents: 5200,
      });

      it('asks her about one that looks like an item she has, instead of making a second, sold item, and ends nothing whatever she answers', async () => {
        const { vase, importId } = await vaseOnDepop();
        const before = await snapshot(vase);
        // The same title and photo as her vase, and no code.
        const order = pastOrder('P-9005', uncoded('p-lookalike', 'Invented vase', 'vase'));
        const eventId = await saleCheckFinds(order);

        // No second item, no sale yet, nothing ended: one question, about her vase.
        expect(await itemCount()).toBe(1);
        expect(await sales()).toEqual([]);
        expect(await status(vase)).toBe('listed');
        expect(await operations()).toEqual([]);
        expect(await event(eventId)).toEqual({ processed_at: null, result: null });
        expect(await entryOf(importId, 'p-lookalike')).toMatchObject({
          outcome: 'needs_you',
          marketplace: 'poshmark',
          sale_event_id: eventId,
          candidates: [{ itemId: vase, reason: 'photo_and_title' }],
        });
        expect(await snapshot(vase)).toEqual(before);

        // "It is that item": the sale is recorded on her vase, and no item is added.
        await answers(importId, 'p-lookalike', { answer: 'same_item', itemId: vase });
        expect(await runSaleJobs()).toBe(1);
        expect(await itemCount()).toBe(1);
        expect(await sales()).toMatchObject([
          {
            marketplace: 'poshmark',
            external_order_id: 'P-9005',
            detection_source: 'history',
            item_id: vase,
            sale_price_cents: 5200,
            external_listing_id: 'p-lookalike',
            listing_status: 'sold',
          },
        ]);
        expect(await event(eventId)).toMatchObject({ result: 'processed' });
        // Her answer ends nothing on a shop: the vase's Depop listing is still for sale, and a
        // task asks her whether to end it.
        expect(await operations()).toEqual([]);
        expect(await listingsOf(vase)).toContainEqual({
          marketplace: 'depop',
          external_listing_id: 'vase',
          status: 'active',
        });
        expect(await endTasks()).toMatchObject([
          { kind: 'delist_manually', status: 'open', operation_id: null, marketplace: 'depop' },
        ]);
        // What she set on the item is as it was.
        expect(await snapshot(vase)).toEqual(before);
        expect(await entryOf(importId, 'p-lookalike')).toMatchObject({
          outcome: 'merged',
          match: 'seller',
          item_id: vase,
        });
      });

      it('asks when only the title is the same, and makes the sold item of its own when she says it is a different item', async () => {
        const { vase, importId } = await vaseOnDepop();
        const before = await snapshot(vase);
        const eventId = await saleCheckFinds(
          pastOrder('P-9010', uncoded('p-same-name', 'Invented vase', 'another-photo')),
        );
        expect(await itemCount()).toBe(1);
        expect(await entryOf(importId, 'p-same-name')).toMatchObject({
          outcome: 'needs_you',
          candidates: [{ itemId: vase, reason: 'title' }],
        });

        await answers(importId, 'p-same-name', { answer: 'new_item' });
        expect(await runSaleJobs()).toBe(1);
        expect(await itemCount()).toBe(2);
        const [sale] = await sales();
        expect(sale).toMatchObject({
          detection_source: 'history',
          external_listing_id: 'p-same-name',
        });
        expect(sale?.item_id).not.toBe(vase);
        // Hers is still for sale, untouched, and nothing is delisted or asked of her.
        expect(await status(vase)).toBe('listed');
        expect(await snapshot(vase)).toEqual(before);
        expect(await operations()).toEqual([]);
        expect(await endTasks()).toEqual([]);
        expect(await event(eventId)).toMatchObject({ result: 'processed' });
      });

      it('leaves the sale out when she says not to import it', async () => {
        const { vase, importId } = await vaseOnDepop();
        const before = await snapshot(vase);
        const eventId = await saleCheckFinds(
          pastOrder('P-9011', uncoded('p-not-mine', 'Invented vase', 'vase')),
        );
        await answers(importId, 'p-not-mine', { answer: 'skip' });
        expect(await runSaleJobs()).toBe(1);
        expect(await itemCount()).toBe(1);
        expect(await sales()).toEqual([]);
        expect(await snapshot(vase)).toEqual(before);
        expect(await event(eventId)).toMatchObject({ result: 'ignored' });
      });

      it('makes a sold item of its own at once of one that is like nothing she has', async () => {
        const { vase, importId } = await vaseOnDepop();
        const before = await snapshot(vase);
        const eventId = await saleCheckFinds(
          pastOrder('P-9012', uncoded('p-teapot', 'Enamel teapot', 'teapot')),
        );
        expect(await itemCount()).toBe(2);
        const [sale] = await sales();
        expect(sale).toMatchObject({
          external_listing_id: 'p-teapot',
          detection_source: 'history',
        });
        expect(sale?.item_id).not.toBe(vase);
        expect(await event(eventId)).toMatchObject({ result: 'processed' });
        // No question about it, and hers untouched.
        const asked = await harness.db
          .selectFrom('listing_import_entry')
          .select('id')
          .where('import_id', '=', importId)
          .where('outcome', '=', 'needs_you')
          .execute();
        expect(asked).toEqual([]);
        expect(await snapshot(vase)).toEqual(before);
        expect(await operations()).toEqual([]);
      });

      it('asks about a sold item that has no sale yet, and records the sale on it', async () => {
        const { vase, importId } = await vaseOnDepop();
        // She marked the vase as sold on Depop by hand: it sold somewhere, and Listora has no
        // sale of it.
        await harness.db
          .updateTable('inventory_item')
          .set({ status: 'sold' })
          .where('id', '=', vase)
          .execute();
        await harness.db
          .updateTable('marketplace_listing')
          .set({ status: 'sold' })
          .where('item_id', '=', vase)
          .execute();
        const before = await snapshot(vase);
        await saleCheckFinds(pastOrder('P-9013', uncoded('p-sold-vase', 'Invented vase', 'vase')));
        expect(await itemCount()).toBe(1);
        expect(await entryOf(importId, 'p-sold-vase')).toMatchObject({
          outcome: 'needs_you',
          candidates: [{ itemId: vase, reason: 'photo_and_title' }],
        });
        await answers(importId, 'p-sold-vase', { answer: 'same_item', itemId: vase });
        expect(await runSaleJobs()).toBe(1);
        expect(await itemCount()).toBe(1);
        expect(await sales()).toMatchObject([{ item_id: vase, external_order_id: 'P-9013' }]);
        expect(await snapshot(vase)).toEqual(before);
        expect(await operations()).toEqual([]);
      });

      it('never asks about an item that cannot be the one that sold: one with a listing on that shop, or one that holds a sale', async () => {
        // Her vase is on Depop and on Poshmark: a garment has one listing per shop, so a sold
        // Poshmark listing that looks like it is another garment.
        await harness.run('depop', [depop('vase', 'JR501')]);
        const vase = await itemOf('depop', 'vase');
        const importId = await harness
          .run('poshmark', [poshmark('p-vase', 'JR501')])
          .then(
            async () =>
              (
                await harness.db
                  .selectFrom('listing_import')
                  .select('id')
                  .where('account_id', '=', harness.accountId)
                  .where('marketplace', '=', 'poshmark')
                  .executeTakeFirstOrThrow()
              ).id,
          );
        expect(await itemOf('poshmark', 'p-vase')).toBe(vase);
        const before = await snapshot(vase);
        await saleCheckFinds(pastOrder('P-9014', uncoded('p-twin', 'Invented vase', 'vase')));
        expect(await itemCount()).toBe(2);
        expect((await sales()).map((sale) => sale.external_listing_id)).toEqual(['p-twin']);

        // The twin now holds a sale: a third sold listing that looks the same is not asked
        // about either. One garment sells once.
        await saleCheckFinds(pastOrder('P-9015', uncoded('p-triplet', 'Invented vase', 'vase')));
        expect(await itemCount()).toBe(3);
        const asked = await harness.db
          .selectFrom('listing_import_entry')
          .select('id')
          .where('import_id', '=', importId)
          .where('outcome', '=', 'needs_you')
          .execute();
        expect(asked).toEqual([]);
        expect(await snapshot(vase)).toEqual(before);
        expect(await operations()).toEqual([]);
      });

      it('lets her codes decide before its looks: a sold listing with another code is another item', async () => {
        const { vase, importId } = await vaseOnDepop();
        const before = await snapshot(vase);
        // The same title and photo as her vase (JR501), under a code no item of hers has.
        const other: ListedListing = {
          ...harness.listing(
            'p-other-code',
            { title: 'Invented vase', description: 'Barely used.\n\nJR777' },
            {},
            'vase',
          ),
          status: 'sold',
          priceCents: 5200,
        };
        await saleCheckFinds(pastOrder('P-9016', other));
        expect(await itemCount()).toBe(2);
        const [sale] = await sales();
        expect(sale?.item_id).not.toBe(vase);
        // The same client's, with the code its own listing carries.
        expect(await snapshot(sale?.item_id ?? '')).toMatchObject({
          item: { ownership: 'client', client_id: before.item.client_id, client_code: 'JR777' },
        });
        const asked = await harness.db
          .selectFrom('listing_import_entry')
          .select('id')
          .where('import_id', '=', importId)
          .where('outcome', '=', 'needs_you')
          .execute();
        expect(asked).toEqual([]);
        expect(await snapshot(vase)).toEqual(before);
      });
    });
  });

  describe('6. what an import brought is said, none of it unseen', () => {
    it('says how many listings it joined, asked about, and made new items of', async () => {
      await harness.run('depop', [depop('lamp', 'JR601'), depop('rug', 'JR602')]);
      const rug = await itemOf('depop', 'rug');
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'shipped' })
        .where('id', '=', rug)
        .execute();

      const importId = await harness.imported('poshmark', [
        // Her lamp, by its code.
        poshmark('p-lamp', 'JR601'),
        // The code of the rug, which sold and shipped.
        poshmark('p-rug', 'JR602'),
        // No code, and alike to nothing she has: most likely only on Poshmark.
        poshmark('p-only-here', null),
      ]);
      const { entries, row } = await harness.settled(importId);
      expect(entries.map((entry) => [entry.external_listing_id, entry.outcome])).toEqual([
        ['p-lamp', 'merged'],
        ['p-only-here', 'imported'],
        ['p-rug', 'needs_you'],
      ]);
      expect(row).toMatchObject({ imported: 1, merged: 1, needs_you: 1, already_listed: 0 });
      const finished = await harness.db
        .selectFrom('listing_import')
        .selectAll()
        .where('id', '=', importId)
        .executeTakeFirstOrThrow();
      expect(importWords(finished)).toEqual({
        progress: 'Done',
        summary:
          'From Poshmark: 1 new item, 1 matched to items you already have, 1 needs your answer',
      });
      // The new one is her own, with no code.
      const made = entries.find((entry) => entry.external_listing_id === 'p-only-here');
      expect(await snapshot(made?.item_id ?? '')).toMatchObject({
        item: { ownership: 'own', client_id: null, client_code: null },
      });
    });
  });
});
