/**
 * What the seller set up stays as it is, on real Postgres (docs/features/imports.md, "What an
 * import never changes"). A seller who added her clients, sorted her items, and typed codes by
 * hand keeps all of it through everything that reads her listings afterwards:
 *
 * 1. a code whose letters match a client she has uses that client, and never makes a second;
 * 2. an item she sorted to a client or to her own stock, or whose code she typed, is never
 *    moved, given another code, or cleared: by an import that reads its listing again, by an
 *    import of the item's listing on another marketplace, or by the one sort of earlier items;
 * 3. a listing Listora already has is never added again as a new item.
 *
 * Every client, listing, and code is invented.
 */
import { inTransaction } from '@listora/db';
import { createLogger } from '@listora/shared';
import { describe, expect, it } from 'vitest';

import { answerImportQuestion } from './resolve.ts';
import { createSoldItem } from './sold.ts';
import { sortImportedItems } from './sort-existing.ts';
import { importHarness } from './test-support.ts';

const silent = createLogger({ service: 'imports-test', level: 'silent' });

describe('what the seller set up stays as it is (real Postgres)', () => {
  const harness = importHarness('import_seller_setup');

  /** A client as the seller added one in the app, months before any of this. */
  async function sellerClient(
    number: number,
    letters: string,
    name: string,
    color: 'teal' | 'violet',
  ) {
    return harness.db
      .insertInto('client')
      .values({
        account_id: harness.accountId,
        number,
        name,
        code_letters: letters,
        color,
        phone: '555 0100',
        payout_label: 'Venmo',
        payout_handle: '@invented',
        next_code_number: 500,
        created_at: new Date('2026-06-01T15:00:00Z'),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }

  /** Everything of the seller's clients but the counter and the time of the last change. */
  async function clients() {
    return harness.db
      .selectFrom('client')
      .select([
        'id',
        'number',
        'name',
        'code_letters',
        'color',
        'phone',
        'email',
        'update_cadence',
        'payout_label',
        'payout_handle',
        'details_needed',
        'sales_count_from',
        'sales_count_from_day',
        'created_at',
      ])
      .where('account_id', '=', harness.accountId)
      .orderBy('number')
      .execute();
  }

  async function items() {
    return harness.db
      .selectFrom('inventory_item')
      .select(['id', 'ownership', 'client_id', 'client_code', 'pickup_id', 'returned_on'])
      .where('account_id', '=', harness.accountId)
      .orderBy('id')
      .execute();
  }

  const item = async (id: string) => (await items()).find((row) => row.id === id);

  async function listings() {
    return harness.db
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id', 'marketplace', 'external_listing_id'])
      .where('account_id', '=', harness.accountId)
      .orderBy('id')
      .execute();
  }

  /** The Depop listing `id` as an import reads it, with `text` under its first line. */
  const depop = (id: string, text: string) =>
    harness.listing(id, {
      title: null,
      description: `Invented ${id}\nWorn once.\n\n${text}`.trim(),
    });

  /** The same on Poshmark, looking like the Depop listing `like` (its title and photo). */
  const poshmark = (id: string, like: string, text: string) =>
    harness.listing(
      id,
      { title: `Invented ${like}`, description: `Worn once.\n\n${text}`.trim() },
      {},
      like,
    );

  /** What the Depop import held for `id`, so a later read finds the listing Listora has. */
  const held = (id: string, text: string) => ({
    marketplace: 'depop' as const,
    externalListingId: id,
    description: `Invented ${id}\nWorn once.\n\n${text}`.trim(),
  });

  /** The one sort of earlier items, for this account as the migration leaves it owed. */
  const sortEarlierItems = async () => {
    await harness.db
      .insertInto('imported_item_sort')
      .values({ account_id: harness.accountId })
      .onConflict((conflict) => conflict.column('account_id').doNothing())
      .execute();
    return sortImportedItems({ db: harness.db, logger: silent, now: () => harness.clock });
  };

  it('1. uses the client the seller has for a code with its letters, and never makes a second one', async () => {
    const jane = await sellerClient(1, 'JR', 'Jane Roe', 'teal');
    const tess = await sellerClient(2, 'TW', 'Tess Wren', 'violet');
    const before = await clients();

    // A new listing, in capitals and in small letters, and a code past the client's counter.
    const { entries } = await harness.run('depop', [
      depop('new-a', 'JR101'),
      depop('new-b', 'tw005'),
      depop('new-c', 'JR612'),
    ]);
    // A sold item made for the sales history.
    const connectionId = await harness.link('depop');
    const sold = await inTransaction(harness.db, (trx) =>
      createSoldItem(harness.deps, trx, {
        source: {
          accountId: harness.accountId,
          connectionId,
          marketplace: 'depop',
          externalListingId: 'sold-a',
          title: 'Invented sold-a',
          priceCents: 4500,
          listing: null,
        },
        listing: { ...depop('sold-a', 'JR102'), status: 'sold' },
        photos: [],
      }),
    );
    // An item an earlier import left under "To sort", sorted by the one sort.
    const earlier = await harness.held([held('earlier-a', 'TW006')]);
    await sortEarlierItems();

    const owner = async (id: string | null | undefined) => {
      const found = await item(id ?? '');
      return [found?.client_id, found?.client_code];
    };
    const byListing = new Map(entries.map((entry) => [entry.external_listing_id, entry.item_id]));
    expect(await owner(byListing.get('new-a'))).toEqual([jane.id, 'JR101']);
    expect(await owner(byListing.get('new-b'))).toEqual([tess.id, 'TW005']);
    expect(await owner(byListing.get('new-c'))).toEqual([jane.id, 'JR612']);
    expect(await owner(sold.itemId)).toEqual([jane.id, 'JR102']);
    expect(await owner(earlier)).toEqual([tess.id, 'TW006']);

    // Her two clients and no other, with everything she entered: the name, the color, how to
    // reach and pay them, the day they were added, and from when their sales count.
    expect(await clients()).toEqual(before);
    expect(before.map((client) => [client.id, client.name, client.details_needed])).toEqual([
      [jane.id, 'Jane Roe', false],
      [tess.id, 'Tess Wren', false],
    ]);
    // Only a counter moved, and only up: past a code a listing shows that it had not reached.
    const counters = await harness.db
      .selectFrom('client')
      .select(['code_letters', 'next_code_number'])
      .where('account_id', '=', harness.accountId)
      .orderBy('number')
      .execute();
    expect(counters).toEqual([
      { code_letters: 'JR', next_code_number: 613 },
      { code_letters: 'TW', next_code_number: 500 },
    ]);
  });

  describe('her items and codes', () => {
    /**
     * Her account as she left it: every item came in by a Depop import, with its photo, and she
     * sorted each one by hand afterwards.
     */
    async function setUp() {
      const jane = await sellerClient(1, 'JR', 'Jane Roe', 'teal');
      const tess = await sellerClient(2, 'TW', 'Tess Wren', 'violet');
      const { entries } = await harness.run('depop', [
        depop('own-coded', 'JR201'),
        depop('own-plain', ''),
        depop('typed', 'JR202'),
        depop('typed-plain', ''),
        depop('uncoded', 'JR203'),
      ]);
      const imported = new Map(entries.map((entry) => [entry.external_listing_id, entry.item_id]));
      const sorted = async (
        listing: string,
        owner: {
          ownership: 'own' | 'client';
          client_id: string | null;
          client_code: string | null;
        },
      ): Promise<string> => {
        const id = imported.get(listing) ?? '';
        await harness.db.updateTable('inventory_item').set(owner).where('id', '=', id).execute();
        return id;
      };
      const own = { ownership: 'own', client_id: null, client_code: null } as const;
      const mine = {
        jane,
        tess,
        // Her own, although its listing carries a client's code.
        ownCoded: await sorted('own-coded', own),
        // Her own, with nothing on its listing.
        ownPlain: await sorted('own-plain', own),
        // A client's, under a code she typed that is not the one on its listing.
        typed: await sorted('typed', {
          ownership: 'client',
          client_id: jane.id,
          client_code: 'JR300',
        }),
        // A client's, under the code she typed, with no code on its listing.
        typedPlain: await sorted('typed-plain', {
          ownership: 'client',
          client_id: tess.id,
          client_code: 'TW400',
        }),
        // A client's she has not given a code yet, though its listing carries one.
        uncoded: await sorted('uncoded', {
          ownership: 'client',
          client_id: jane.id,
          client_code: null,
        }),
      };
      expect(await items()).toHaveLength(5);
      return mine;
    }

    it('2. are not moved, re-coded, or cleared when an import reads her listings again', async () => {
      await setUp();
      const before = { items: await items(), clients: await clients(), listings: await listings() };

      // The same listings, as they were.
      const again = await harness.run('depop', [
        depop('own-coded', 'JR201'),
        depop('own-plain', ''),
        depop('typed', 'JR202'),
        depop('typed-plain', ''),
        depop('uncoded', 'JR203'),
      ]);
      expect(again.row).toMatchObject({ imported: 0, merged: 0, already_listed: 5, needs_you: 0 });
      expect({
        items: await items(),
        clients: await clients(),
        listings: await listings(),
      }).toEqual(before);

      // And after she changed their text on Depop: other codes, a code where there was none.
      const changed = await harness.run('depop', [
        depop('own-coded', 'TW999'),
        depop('own-plain', 'JR998'),
        depop('typed', 'TW997'),
        depop('typed-plain', 'JR996'),
        depop('uncoded', 'TW995'),
      ]);
      expect(changed.row).toMatchObject({ imported: 0, merged: 0, already_listed: 5 });
      expect({
        items: await items(),
        clients: await clients(),
        listings: await listings(),
      }).toEqual(before);
    });

    it('2. are not moved, re-coded, or cleared when the same items turn up on another marketplace', async () => {
      const mine = await setUp();
      const before = await items();
      const { entries } = await harness.run('poshmark', [
        // Looks like her own item and carries a client's code.
        poshmark('p-own-coded', 'own-coded', 'JR201'),
        // Looks like the client's item she has not coded, and carries another client's code.
        poshmark('p-uncoded', 'uncoded', 'TW203'),
        // Carries the code she typed: the same item.
        poshmark('p-typed-plain', 'something-else', 'TW400'),
        // Looks like her own item and carries nothing.
        poshmark('p-own-plain', 'own-plain', ''),
      ]);
      const joined = new Map(entries.map((entry) => [entry.external_listing_id, entry]));
      expect(joined.get('p-own-coded')).toMatchObject({
        outcome: 'merged',
        item_id: mine.ownCoded,
      });
      // It looks like her item, whose own Depop listing carries another code (JR203, not
      // TW203): two garments or a typing slip, so she is asked, and nothing joins on looks.
      expect(joined.get('p-uncoded')).toMatchObject({ outcome: 'needs_you', item_id: null });
      expect(joined.get('p-typed-plain')).toMatchObject({
        outcome: 'merged',
        match: 'code',
        item_id: mine.typedPlain,
      });
      expect(joined.get('p-own-plain')).toMatchObject({
        outcome: 'merged',
        item_id: mine.ownPlain,
      });
      // Each other listing joined her item, and not one of her items changed hands or codes.
      expect(await items()).toEqual(before);
      expect(await clients()).toHaveLength(2);
      // "It is that item": it joins, and her item still has no code and its client.
      const question = await harness.db
        .selectFrom('listing_import_entry')
        .select(['id', 'import_id'])
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', '=', 'p-uncoded')
        .executeTakeFirstOrThrow();
      await answerImportQuestion(
        harness.db,
        {
          accountId: harness.accountId,
          userId: harness.userId,
          importId: question.import_id,
          entryId: question.id,
        },
        { answer: 'same_item', itemId: mine.uncoded },
      );
      expect(await items()).toEqual(before);
      expect(await clients()).toHaveLength(2);
    });

    it('2. keep a code she typed when a new listing carries the same code', async () => {
      const mine = await setUp();
      const before = await items();
      // A second Depop listing with the code she typed on another item, whose own is still up.
      const importId = await harness.imported('depop', [
        depop('second', 'JR300'),
        depop('typed', 'JR202'),
      ]);
      const asked = await harness.settled(importId);
      // Never a new item by itself, and never joined by itself: she is asked.
      expect(asked.entries).toMatchObject([
        { external_listing_id: 'second', outcome: 'needs_you' },
        { external_listing_id: 'typed', outcome: 'already_listed' },
      ]);
      expect(await items()).toEqual(before);

      // "It's a different item".
      const question = await harness.db
        .selectFrom('listing_import_entry')
        .select('id')
        .where('import_id', '=', importId)
        .where('external_listing_id', '=', 'second')
        .executeTakeFirstOrThrow();
      await answerImportQuestion(
        harness.db,
        {
          accountId: harness.accountId,
          userId: harness.userId,
          importId,
          entryId: question.id,
        },
        { answer: 'new_item' },
      );
      const { entries } = await harness.settled(importId);
      expect(entries).toMatchObject([{ outcome: 'imported' }, { outcome: 'already_listed' }]);
      const made = entries[0]?.item_id ?? '';
      // Hers keeps the code; the new item is the same client's and waits without one.
      expect(await item(mine.typed)).toMatchObject({
        client_id: mine.jane.id,
        client_code: 'JR300',
      });
      expect(await item(made)).toMatchObject({
        ownership: 'client',
        client_id: mine.jane.id,
        client_code: null,
      });
      expect((await items()).filter((row) => row.id !== made)).toEqual(before);
    });

    it('2. are not touched by the one sort of earlier items, which sorts only what still waits', async () => {
      const mine = await setUp();
      const before = await items();
      const waiting = await harness.held([held('waiting', 'JR204')]);
      const counts = await sortEarlierItems();
      expect(counts).toMatchObject({ clientsMade: 0, toClients: 1, toOwn: 0, leftUnsorted: 0 });
      expect((await items()).filter((row) => row.id !== waiting)).toEqual(before);
      expect(await item(waiting)).toMatchObject({ client_id: mine.jane.id, client_code: 'JR204' });
      // Run again, it finds the account done and does nothing.
      const after = await items();
      expect(await sortEarlierItems()).toMatchObject({ accounts: 0, toClients: 0, toOwn: 0 });
      expect(await items()).toEqual(after);
    });

    it('3. are never added again: a listing Listora has is the listing it has, however often it is read', async () => {
      const mine = await setUp();
      // One of her items has sold since; its listing still shows on the marketplace's list.
      await harness.db
        .updateTable('inventory_item')
        .set({ status: 'sold' })
        .where('id', '=', mine.typedPlain)
        .execute();
      const before = { items: await items(), listings: await listings() };
      const all = () => [
        depop('own-coded', 'JR201'),
        depop('own-plain', ''),
        depop('typed', 'JR202'),
        depop('typed-plain', ''),
        depop('uncoded', 'JR203'),
      ];
      for (let read = 0; read < 3; read += 1) {
        const { row, entries } = await harness.run('depop', all());
        expect(row).toMatchObject({ imported: 0, merged: 0, already_listed: 5, needs_you: 0 });
        // Each read finds the item the listing already belongs to.
        expect(entries.map((entry) => [entry.external_listing_id, entry.item_id])).toEqual([
          ['own-coded', mine.ownCoded],
          ['own-plain', mine.ownPlain],
          ['typed', mine.typed],
          ['typed-plain', mine.typedPlain],
          ['uncoded', mine.uncoded],
        ]);
      }
      expect({ items: await items(), listings: await listings() }).toEqual(before);
      expect(before.items).toHaveLength(5);
      expect(before.listings).toHaveLength(5);
    });
  });
});
