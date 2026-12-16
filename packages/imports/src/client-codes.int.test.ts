/**
 * Client codes read from imported listings, on real Postgres (docs/features/imports.md, "Client
 * codes"): an item whose listing carries a code is that client's with that code, the import
 * makes a client it has no letters for, an item with no code is the seller's own, a code is
 * never given twice or changed, the same code on two marketplaces is one item, a later import
 * never changes what the seller set, and a sold item is sorted the same way.
 */
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import {
  allocateClientCode,
  allocateClientNumber,
  createInventoryItem,
  inTransaction,
  jsonb,
  nextClientCodes,
  type ItemOwnership,
} from '@listora/db';
import type { ListedListing } from '@listora/marketplaces';

import { answerImportQuestion } from './resolve.ts';
import { createSoldItem } from './sold.ts';
import { importHarness } from './test-support.ts';

describe('client codes on imported listings (real Postgres)', () => {
  const harness = importHarness('import_codes');

  /** A listing whose text ends with `code` on a line of its own. */
  function coded(id: string, code: string | null, overrides: Partial<ListedListing> = {}) {
    return harness.listing(id, {
      description:
        code === null
          ? 'Worn once. Fits like a small.'
          : `Worn once. Fits like a small.\n\n${code}`,
      ...overrides,
    });
  }

  async function items() {
    return harness.db
      .selectFrom('inventory_item')
      .select(['id', 'sku', 'ownership', 'client_id', 'client_code', 'status'])
      .where('account_id', '=', harness.accountId)
      .orderBy('sku')
      .execute();
  }

  async function clients() {
    return harness.db
      .selectFrom('client')
      .selectAll()
      .where('account_id', '=', harness.accountId)
      .orderBy('number')
      .execute();
  }

  /** The code each client's next item takes, by the client's letters. */
  async function nextCodes(): Promise<Record<string, string | undefined>> {
    const all = await clients();
    const next = await nextClientCodes(harness.db, harness.accountId, all);
    return Object.fromEntries(all.map((client) => [client.code_letters, next.get(client.id)]));
  }

  async function history(itemId: string) {
    return harness.db
      .selectFrom('audit_log')
      .select(['actor_kind', 'action', 'changes'])
      .where('item_id', '=', itemId)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
  }

  /** A client as the seller adds one in the app. */
  async function sellerAddsClient(letters: string, name: string, addedAt = '2026-06-01T15:00:00Z') {
    return inTransaction(harness.db, async (trx) => {
      const number = await allocateClientNumber(trx, harness.accountId);
      return trx
        .insertInto('client')
        .values({
          account_id: harness.accountId,
          number,
          name,
          code_letters: letters,
          color: 'teal',
          created_at: new Date(addedAt),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    });
  }

  /** The seller sorts an item by hand, as `setItemsOwner` and `setItemClientCode` record it. */
  async function sellerSorts(
    itemId: string,
    owner: { ownership: ItemOwnership; client_id: string | null; client_code: string | null },
  ) {
    await harness.db.updateTable('inventory_item').set(owner).where('id', '=', itemId).execute();
    await harness.db
      .insertInto('audit_log')
      .values({
        account_id: harness.accountId,
        item_id: itemId,
        actor_kind: 'user',
        actor_user_id: harness.userId,
        action: 'item.owner_changed',
        changes: jsonb({ owner: { to: { ownership: owner.ownership } } }),
      })
      .execute();
  }

  it("makes an item the client's whose code its listing carries, and the seller's own without one", async () => {
    const { row, entries } = await harness.run('depop', [
      coded('jacket', 'JR001', { title: null }),
      coded('scarf', 'tw014'),
      coded('boots', null),
    ]);
    expect(row).toMatchObject({ imported: 3, merged: 0, needs_you: 0 });
    expect(entries.map((entry) => entry.outcome)).toEqual(['imported', 'imported', 'imported']);

    const [jr, tw, ...more] = await clients();
    expect(more).toEqual([]);
    // Only what the code says of them: the letters, which stand in for the name.
    expect(jr).toMatchObject({
      number: 1,
      name: 'JR',
      code_letters: 'JR',
      color: 'coral',
      details_needed: true,
      phone: null,
      email: null,
      payout_label: null,
    });
    // The next free color.
    expect(tw).toMatchObject({
      number: 2,
      name: 'TW',
      code_letters: 'TW',
      color: 'tangerine',
      details_needed: true,
    });
    // Each client's next code is the one after the number its listing shows.
    expect(await nextCodes()).toEqual({ JR: 'JR002', TW: 'TW015' });

    const byListing = new Map(entries.map((entry) => [entry.external_listing_id, entry.item_id]));
    const found = await items();
    const item = (listing: string) => found.find((row) => row.id === byListing.get(listing));
    expect(item('jacket')).toMatchObject({
      ownership: 'client',
      client_id: jr?.id,
      client_code: 'JR001',
      status: 'listed',
    });
    // The code as stored, in capitals; otherwise exactly the one the listing shows.
    expect(item('scarf')).toMatchObject({
      ownership: 'client',
      client_id: tw?.id,
      client_code: 'TW014',
    });
    expect(item('boots')).toMatchObject({ ownership: 'own', client_id: null, client_code: null });
    // Nothing waits under "To sort".
    expect(found.some((row) => row.ownership === 'unsorted')).toBe(false);

    // The history names the client by number, never by name.
    expect(await history(item('jacket')?.id ?? '')).toMatchObject([
      {
        actor_kind: 'marketplace',
        action: 'item.imported',
        changes: { owner: { ownership: 'client', clientNumber: 1, clientCode: 'JR001' } },
      },
    ]);
    expect(await history(item('boots')?.id ?? '')).toMatchObject([
      { action: 'item.imported', changes: { owner: { ownership: 'own' } } },
    ]);
  });

  it('reads a code under the hashtags, and one after a label', async () => {
    await harness.run('depop', [
      harness.listing('tee', {
        title: null,
        description: 'Graphic tee\nSoft cotton.\n\n#tee #retro #y2k\n\njr070',
      }),
      harness.listing('cap', { title: null, description: 'Wool cap\n\nSKU: JR071\n\n#cap #wool' }),
    ]);
    expect((await items()).map((item) => item.client_code)).toEqual(['JR070', 'JR071']);
    expect(await clients()).toMatchObject([{ code_letters: 'JR' }]);
    expect(await nextCodes()).toEqual({ JR: 'JR072' });
  });

  it('never reads a style number or a size in ordinary listing text as a code', async () => {
    await harness.run('poshmark', [
      harness.listing('trainers', {
        title: 'Adidas Samba OG GZ5896',
        description: 'Article GZ5896, UK 8, size tag XL2.\nStyle: DD1391-100\n\n#adidas #nb550',
      }),
    ]);
    expect(await clients()).toEqual([]);
    expect(await items()).toMatchObject([{ ownership: 'own', client_code: null }]);
  });

  it('joins the client the seller already has, whose next code follows the highest number seen', async () => {
    const jane = await sellerAddsClient('JR', 'Jane Roe');
    await harness.run('depop', [coded('dress', 'JR010'), coded('skirt', 'JR007')]);
    expect((await items()).map((item) => [item.client_id, item.client_code])).toEqual([
      [jane.id, 'JR010'],
      [jane.id, 'JR007'],
    ]);
    // Still the client the seller added: no second one, and nothing of hers changed.
    const [client, ...more] = await clients();
    expect(more).toEqual([]);
    expect(client).toMatchObject({
      id: jane.id,
      name: 'Jane Roe',
      color: 'teal',
      details_needed: false,
      // Its sales count from the moment the seller added it, as they did.
      sales_count_from: null,
      sales_count_from_day: null,
    });
    expect(client?.created_at.toISOString()).toBe('2026-06-01T15:00:00.000Z');
    // The next code Listora gives out follows the highest one a listing shows.
    const next = await inTransaction(harness.db, (trx) =>
      allocateClientCode(trx, harness.accountId, jane.id),
    );
    expect(next).toBe('JR011');
  });

  /** The seller's answer to the import's question about `listing`. */
  async function answers(
    importId: string,
    listing: string,
    answer: Parameters<typeof answerImportQuestion>[2],
  ) {
    const entry = await harness.db
      .selectFrom('listing_import_entry')
      .select('id')
      .where('import_id', '=', importId)
      .where('external_listing_id', '=', listing)
      .executeTakeFirstOrThrow();
    await answerImportQuestion(
      harness.db,
      { accountId: harness.accountId, userId: harness.userId, importId, entryId: entry.id },
      answer,
    );
    return harness.settled(importId);
  }

  it('asks about a second listing of one marketplace that carries one code, and keeps it as an item without the code when the seller says it is another', async () => {
    const importId = await harness.imported('depop', [
      coded('first', 'JR005'),
      coded('second', 'JR005'),
    ]);
    const asked = await harness.settled(importId);
    // Two listings, one code: never a second item by itself.
    expect(asked.entries.map((entry) => entry.outcome)).toEqual(['imported', 'needs_you']);
    expect((await items()).map((item) => item.client_code)).toEqual(['JR005']);

    // "It's a different item": both are kept as two items, not merged and neither renumbered.
    const { entries } = await answers(importId, 'second', { answer: 'new_item' });
    expect(entries.map((entry) => entry.outcome)).toEqual(['imported', 'imported']);
    const [client] = await clients();
    const found = await items();
    // One has the code, the other waits for the seller.
    expect(found.map((item) => [item.ownership, item.client_id, item.client_code])).toEqual([
      ['client', client?.id, 'JR005'],
      ['client', client?.id, null],
    ]);
    // The item without the code moves nothing: the next code is the one after the code in use.
    expect(await nextCodes()).toEqual({ JR: 'JR006' });
    // Its history says which code its listing carries.
    expect(await history(found[1]?.id ?? '')).toMatchObject([
      {
        action: 'item.imported',
        changes: { owner: { ownership: 'client', clientNumber: 1, codeTaken: 'JR005' } },
      },
    ]);

    // The same when the second one comes with a later import that still shows the first.
    const later = await harness.imported('depop', [
      coded('first', 'JR005'),
      coded('third', 'JR005'),
    ]);
    expect((await harness.settled(later)).entries.map((entry) => entry.outcome)).toEqual([
      'already_listed',
      'needs_you',
    ]);
    await answers(later, 'third', { answer: 'new_item' });
    expect((await items()).map((item) => item.client_code)).toEqual(['JR005', null, null]);
    // A code Listora gives out now is a new one.
    const next = await inTransaction(harness.db, (trx) =>
      allocateClientCode(trx, harness.accountId, client?.id ?? ''),
    );
    expect(next).toBe('JR006');
  });

  it('makes one item of the same code on two marketplaces, whatever the listings look like', async () => {
    await harness.run('depop', [coded('d-jacket', 'JR020', { title: 'Blue denim jacket' })]);
    const { entries } = await harness.run('poshmark', [
      // Another title and other photos, but the seller wrote the same code: the same item.
      coded('p-jacket', 'JR020', { title: 'Completely different words here' }),
    ]);
    expect(entries).toMatchObject([{ outcome: 'merged', match: 'code' }]);
    const [item, ...more] = await items();
    expect(more).toEqual([]);
    expect(item).toMatchObject({ ownership: 'client', client_code: 'JR020' });
    const listings = await harness.db
      .selectFrom('marketplace_listing')
      .select(['marketplace', 'status'])
      .where('item_id', '=', item?.id ?? '')
      .orderBy('marketplace')
      .execute();
    expect(listings).toEqual([
      { marketplace: 'depop', status: 'active' },
      { marketplace: 'poshmark', status: 'active' },
    ]);
    expect(await history(item?.id ?? '')).toMatchObject([
      { action: 'item.imported' },
      { action: 'listing.imported', changes: { match: 'code', marketplace: 'poshmark' } },
    ]);
  });

  it('never joins a listing with a code to an item with another code, however alike they look', async () => {
    await harness.run('depop', [coded('d-tee', 'JR021', { title: 'White cotton tee' })]);
    const { entries } = await harness.run('poshmark', [
      // The same title and photos as the Depop listing, but another client's code.
      harness.listing(
        'p-tee',
        { title: 'White cotton tee', description: 'Worn once.\n\nTW003' },
        {},
        'd-tee',
      ),
    ]);
    expect(entries).toMatchObject([{ outcome: 'imported' }]);
    expect((await items()).map((item) => item.client_code)).toEqual(['JR021', 'TW003']);
  });

  it('still joins a listing without a code to the item it looks like, and leaves the item as it is', async () => {
    await harness.run('depop', [coded('d-coat', 'JR030', { title: 'Camel wool coat' })]);
    const { entries } = await harness.run('mercari', [
      harness.listing('m-coat', { title: 'Camel wool coat' }, {}, 'd-coat'),
    ]);
    expect(entries).toMatchObject([{ outcome: 'merged', match: 'title_photos' }]);
    expect(await items()).toMatchObject([{ ownership: 'client', client_code: 'JR030' }]);
  });

  it('leaves an item Listora already has as it is when a later listing of it carries a code', async () => {
    await harness.run('depop', [harness.listing('d-bag', { title: 'Tan leather bag' })]);
    const [before] = await items();
    expect(before).toMatchObject({ ownership: 'own', client_code: null });
    const { entries } = await harness.run('poshmark', [
      harness.listing(
        'p-bag',
        { title: 'Tan leather bag', description: 'Worn once.\n\nJR040' },
        {},
        'd-bag',
      ),
    ]);
    // The listing joins the item it is, and the item is not touched: an import decides whose
    // an item is only when it makes the item.
    expect(entries).toMatchObject([{ outcome: 'merged', match: 'title_photos' }]);
    expect(await items()).toEqual([{ ...before, status: 'listed' }]);
    expect(await clients()).toEqual([]);
    expect(await history(before?.id ?? '')).toMatchObject([
      { action: 'item.imported' },
      { action: 'listing.imported' },
    ]);
  });

  it('never gives a code to an item the seller sorted, or one the seller added', async () => {
    // Imported as the seller's own, then moved by the seller (here: confirmed as their own).
    await harness.run('depop', [harness.listing('d-hat', { title: 'Straw sun hat' })]);
    const [hat] = await items();
    await sellerSorts(hat?.id ?? '', { ownership: 'own', client_id: null, client_code: null });
    // Added in the app as the seller's own; its Poshmark listing ends with Listora's SKU line.
    const added = await createInventoryItem(harness.db, harness.accountId, {
      title: 'Silk blouse',
      ownership: 'own',
      status: 'ready',
    });

    const { entries } = await harness.run('poshmark', [
      harness.listing(
        'p-hat',
        { title: 'Straw sun hat', description: 'Worn once.\n\nJR041' },
        {},
        'd-hat',
      ),
      harness.listing(
        'p-blouse',
        { title: 'Silk blouse', description: 'Worn once.\n\nJR042' },
        { sku: added.sku },
      ),
    ]);
    expect(entries).toMatchObject([
      { outcome: 'merged', match: 'sku', item_id: added.id },
      { outcome: 'merged', match: 'title_photos', item_id: hat?.id },
    ]);
    expect(await items()).toMatchObject([
      { id: hat?.id, ownership: 'own', client_id: null, client_code: null },
      { id: added.id, ownership: 'own', client_id: null, client_code: null },
    ]);
    // No client was made for an item that stayed as it was.
    expect(await clients()).toEqual([]);
  });

  it('changes nothing when a listing is imported again: no second item, and what the seller set stays', async () => {
    await harness.run('depop', [
      coded('one', 'JR050'),
      coded('two', 'JR051'),
      coded('three', 'JR052'),
    ]);
    const [one, two, three] = await items();
    const [jr] = await clients();
    // The seller moved the first to their own, typed another code on the second, and named the
    // client; the third listing's text changed on Depop to another client's code.
    await sellerSorts(one?.id ?? '', { ownership: 'own', client_id: null, client_code: null });
    await sellerSorts(two?.id ?? '', {
      ownership: 'client',
      client_id: jr?.id ?? null,
      client_code: 'JR099',
    });
    await harness.db
      .updateTable('client')
      .set({ name: 'Jane Roe', details_needed: false })
      .where('id', '=', jr?.id ?? '')
      .execute();

    const { row, entries } = await harness.run('depop', [
      coded('one', 'JR050'),
      coded('two', 'JR051'),
      coded('three', 'TW001'),
    ]);
    expect(row).toMatchObject({ imported: 0, merged: 0, already_listed: 3 });
    expect(entries.map((entry) => entry.item_id)).toEqual([one?.id, three?.id, two?.id]);
    expect(await items()).toMatchObject([
      { id: one?.id, ownership: 'own', client_id: null, client_code: null },
      { id: two?.id, ownership: 'client', client_id: jr?.id, client_code: 'JR099' },
      { id: three?.id, ownership: 'client', client_id: jr?.id, client_code: 'JR052' },
    ]);
    // No client for the code a listing Listora already has now shows.
    expect(await clients()).toMatchObject([
      { id: jr?.id, name: 'Jane Roe', details_needed: false },
    ]);
  });

  it('asks about a listing whose code is on a sold item, and keeps it as an item of its own, without the code, when the seller says it is another', async () => {
    await harness.run('depop', [coded('d-sold', 'JR055', { title: 'Green rain coat' })]);
    const [sold] = await items();
    await harness.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', '=', sold?.id ?? '')
      .execute();
    // Still for sale on Poshmark with the same code: never added to the item that sold, and
    // never a new item, by itself.
    const importId = await harness.imported('poshmark', [
      harness.listing(
        'p-sold',
        { title: 'Green rain coat', description: 'Worn once.\n\nJR055' },
        {},
        'd-sold',
      ),
    ]);
    expect((await harness.settled(importId)).entries).toMatchObject([{ outcome: 'needs_you' }]);
    expect((await items()).map((item) => [item.status, item.client_code])).toEqual([
      ['sold', 'JR055'],
    ]);
    // "It's a different item".
    const { entries } = await answers(importId, 'p-sold', { answer: 'new_item' });
    expect(entries).toMatchObject([{ outcome: 'imported' }]);
    expect((await items()).map((item) => [item.status, item.ownership, item.client_code])).toEqual([
      ['sold', 'client', 'JR055'],
      ['listed', 'client', null],
    ]);
  });

  it('asks the seller as before: a new item is sorted by its code, an item Listora has is not', async () => {
    await harness.run('depop', [harness.listing('d-vase', { title: 'Tall ceramic vase' })]);
    const [vase] = await items();
    // The same photo with another title: Listora asks. Twice, for two answers.
    const asked = (id: string, code: string) =>
      harness.listing(
        id,
        { title: 'Handmade pottery piece', description: `Worn once.\n\n${code}` },
        {},
        'd-vase',
      );
    const importId = await harness.imported('poshmark', [
      asked('p-a', 'JR090'),
      asked('p-b', 'JR091'),
    ]);
    const { entries } = await harness.settled(importId);
    expect(entries).toMatchObject([{ outcome: 'needs_you' }, { outcome: 'needs_you' }]);
    expect(await clients()).toEqual([]);
    const ids = await harness.db
      .selectFrom('listing_import_entry')
      .select(['id', 'external_listing_id'])
      .where('import_id', '=', importId)
      .orderBy('external_listing_id')
      .execute();
    const question = (entryId: string) => ({
      accountId: harness.accountId,
      userId: harness.userId,
      importId,
      entryId,
    });

    // "A different item": imported as an item of its own, the client's with its code.
    await answerImportQuestion(harness.db, question(ids[1]?.id ?? ''), { answer: 'new_item' });
    await harness.settled(importId);
    // "The same item": the listing joins the item Listora has, which stays as it is.
    await answerImportQuestion(harness.db, question(ids[0]?.id ?? ''), {
      answer: 'same_item',
      itemId: vase?.id ?? '',
    });
    expect(
      (await items()).map((item) => [item.id === vase?.id, item.ownership, item.client_code]),
    ).toEqual([
      [true, 'own', null],
      [false, 'client', 'JR091'],
    ]);
  });

  it('makes one client when two imports settle the same new letters at once', async () => {
    const depop = await harness.imported('depop', [coded('d-1', 'JR080'), coded('d-2', 'JR081')]);
    const poshmark = await harness.imported('poshmark', [
      coded('p-1', 'JR082'),
      coded('p-2', 'JR083'),
    ]);
    await Promise.all([harness.settled(depop), harness.settled(poshmark)]);
    const [client, ...more] = await clients();
    expect(more).toEqual([]);
    expect(client).toMatchObject({ number: 1, code_letters: 'JR' });
    expect(await nextCodes()).toEqual({ JR: 'JR084' });
    expect((await items()).map((item) => item.client_code).sort()).toEqual([
      'JR080',
      'JR081',
      'JR082',
      'JR083',
    ]);
  });

  it("leaves an item the seller's own when the account can have no more clients", async () => {
    await sql`
      insert into client (account_id, number, name, code_letters, color)
      select ${harness.accountId}, n, 'Invented ' || n,
        chr(65 + (n / 26) % 26) || chr(65 + n % 26) || 'Q', 'sky'
      from generate_series(1, 200) as n
    `.execute(harness.db);
    await harness.run('depop', [coded('late', 'ZZ001')]);
    expect(await items()).toMatchObject([{ ownership: 'own', client_id: null, client_code: null }]);
    expect((await clients()).some((client) => client.code_letters === 'ZZ')).toBe(false);
  });

  describe('a sold item', () => {
    function soldListing(slug: string, code: string | null): ListedListing {
      return harness.listing(slug, {
        status: 'sold',
        title: null,
        description:
          code === null ? 'Denim jacket\nLight wash.' : `Denim jacket\nLight wash.\n\n${code}`,
      });
    }

    async function sold(slug: string, code: string | null) {
      const connectionId = await harness.link('depop');
      return inTransaction(harness.db, (trx) =>
        createSoldItem(harness.deps, trx, {
          source: {
            accountId: harness.accountId,
            connectionId,
            marketplace: 'depop',
            externalListingId: slug,
            title: 'Denim jacket',
            priceCents: 4500,
            listing: soldListing(slug, code),
          },
          listing: soldListing(slug, code),
          photos: [],
        }),
      );
    }

    it("is the client's whose code its sold listing carries, and never takes a code twice", async () => {
      const first = await sold('sold-1', 'JR060');
      const second = await sold('sold-2', 'JR060');
      const own = await sold('sold-3', null);
      const [client, ...more] = await clients();
      expect(more).toEqual([]);
      expect(client).toMatchObject({
        code_letters: 'JR',
        details_needed: true,
      });
      expect(await nextCodes()).toEqual({ JR: 'JR061' });
      const found = await items();
      const item = (id: string) => found.find((row) => row.id === id);
      expect(item(first.itemId)).toMatchObject({
        ownership: 'client',
        client_id: client?.id,
        client_code: 'JR060',
      });
      expect(item(second.itemId)).toMatchObject({
        ownership: 'client',
        client_id: client?.id,
        client_code: null,
      });
      expect(item(own.itemId)).toMatchObject({ ownership: 'own', client_id: null });
      expect(await history(second.itemId)).toMatchObject([
        { action: 'item.imported', changes: { sold: true, owner: { codeTaken: 'JR060' } } },
      ]);
    });
  });

  describe('from when a client the import makes counts sales', () => {
    async function sellerIsIn(timeZone: string) {
      await harness.db
        .insertInto('today_summary_setting')
        .values({ account_id: harness.accountId, time_zone: timeZone })
        .execute();
    }

    it('counts from the first of the month, in the seller time zone', async () => {
      await sellerIsIn('America/New_York');
      harness.clock = new Date('2026-12-15T22:00:00Z');
      await harness.run('depop', [coded('a', 'JR001')]);
      const [client] = await clients();
      expect(client).toMatchObject({ sales_count_from_day: '2026-12-01' });
      // Midnight on December 1 in New York.
      expect(client?.sales_count_from?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    });

    it('is the month the seller is in when the import runs, not the month UTC is in', async () => {
      await sellerIsIn('America/Los_Angeles');
      // 7 pm on December 31 in Los Angeles; January already in UTC.
      harness.clock = new Date('2027-01-01T03:00:00Z');
      await harness.run('depop', [coded('a', 'JR001')]);
      const [client] = await clients();
      expect(client).toMatchObject({ sales_count_from_day: '2026-12-01' });
      expect(client?.sales_count_from?.toISOString()).toBe('2026-12-01T08:00:00.000Z');
    });

    it('counts in UTC for a seller whose time zone Listora does not know', async () => {
      harness.clock = new Date('2026-12-15T22:00:00Z');
      await harness.run('depop', [coded('a', 'JR001')]);
      const [client] = await clients();
      expect(client).toMatchObject({ sales_count_from_day: '2026-12-01' });
      expect(client?.sales_count_from?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    });

    it('leaves the day the client was added as it is: only the day its sales count from is set', async () => {
      await sellerIsIn('America/New_York');
      harness.clock = new Date('2026-12-15T22:00:00Z');
      const before = Date.now();
      await harness.run('depop', [coded('a', 'JR001')]);
      const [client] = await clients();
      // Added now, by the database's own clock, like any client.
      expect(client?.created_at.getTime()).toBeGreaterThanOrEqual(before - 60_000);
      expect(client?.created_at.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
    });

    it('keeps the date of a client already there, in a later month too', async () => {
      await sellerIsIn('America/New_York');
      harness.clock = new Date('2026-12-15T22:00:00Z');
      await harness.run('depop', [coded('a', 'JR001')]);
      harness.clock = new Date('2027-02-10T22:00:00Z');
      await harness.run('depop', [coded('b', 'JR002')]);
      const [client, ...more] = await clients();
      expect(more).toEqual([]);
      expect(client).toMatchObject({ sales_count_from_day: '2026-12-01' });
      expect(client?.sales_count_from?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    });
  });
});
