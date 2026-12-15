/**
 * The one sort of the items imported before client codes were read from listings, on real
 * Postgres (docs/features/imports.md, "Items imported before"): which accounts the migration
 * leaves owed, an unsorted item going to the client its listing's code names or to the seller's
 * own, the items it leaves alone, its counts, and a second run that changes nothing.
 */
import type { AutomatedMarketplace } from '@listora/automation';
import {
  createInventoryItem,
  SchemaMigrator,
  type ItemOwnership,
  type ListingStatus,
} from '@listora/db';
import { createMigratedDatabase, insertAccount } from '@listora/db/testing';
import { createLogger, type Logger } from '@listora/shared';
import { describe, expect, it } from 'vitest';

import { sortImportedItems } from './sort-existing.ts';
import { importHarness } from './test-support.ts';

const MIGRATION = '20261215225000_imported_client_codes';
const silent = createLogger({ service: 'imports-test', level: 'silent' });

describe('sorting the items imported before client codes (real Postgres)', () => {
  const harness = importHarness('import_sort');

  interface Listed {
    marketplace: AutomatedMarketplace;
    /** The listing's text as the import stored it. */
    description: string;
    title?: string | null;
    sku?: string | null;
    status?: ListingStatus;
  }

  /** An item as an import left it before this change, with its listings. */
  async function imported(
    listings: Listed[],
    owner: { ownership: ItemOwnership; client_id?: string; client_code?: string } = {
      ownership: 'unsorted',
    },
    account = harness.accountId,
  ): Promise<string> {
    const item = await createInventoryItem(harness.db, account, {
      title: 'Invented item',
      status: 'listed',
      ...owner,
    });
    for (const [index, listing] of listings.entries()) {
      const status = listing.status ?? 'active';
      await harness.db
        .insertInto('marketplace_listing')
        .values({
          account_id: account,
          item_id: item.id,
          marketplace: listing.marketplace,
          connection_id: await harness.link(listing.marketplace, account),
          status,
          external_listing_id:
            status === 'draft' ? null : `${item.id}-${listing.marketplace}-${String(index)}`,
          external_sku: listing.sku ?? null,
          title: listing.title ?? null,
          description: listing.description,
          price_cents: 3400,
        })
        .execute();
    }
    return item.id;
  }

  const depop = (description: string): Listed => ({ marketplace: 'depop', description });

  /** What the migration does for an account with items under "To sort". */
  async function owed(account = harness.accountId) {
    await harness.db.insertInto('imported_item_sort').values({ account_id: account }).execute();
  }

  async function item(id: string) {
    return harness.db
      .selectFrom('inventory_item')
      .select(['ownership', 'client_id', 'client_code'])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
  }

  async function clients(account = harness.accountId) {
    return harness.db
      .selectFrom('client')
      .selectAll()
      .where('account_id', '=', account)
      .orderBy('number')
      .execute();
  }

  async function record(account = harness.accountId) {
    return harness.db
      .selectFrom('imported_item_sort')
      .selectAll()
      .where('account_id', '=', account)
      .executeTakeFirst();
  }

  const sort = (logger: Logger = silent) =>
    sortImportedItems({ db: harness.db, logger, now: () => harness.clock });

  it("sorts each item still under To sort: to the client its listing's code names, else to the seller's own", async () => {
    await owed();
    const jacket = await imported([depop('Denim jacket\nBarely worn.\n\nJR001')]);
    const scarf = await imported([depop('Wool scarf\n\n#wool #scarf\n\ntw014')]);
    // Listed on two marketplaces; only one listing carries the code.
    const boots = await imported([
      { marketplace: 'mercari', description: 'Leather boots, worn twice.', title: 'Leather boots' },
      depop('Leather boots\n\nJR002'),
    ]);
    const plain = await imported([depop('Linen shirt\nNever worn.')]);
    const unlisted = await imported([]);

    const counts = await sort();
    expect(counts).toEqual({
      accounts: 1,
      clientsMade: 2,
      toClients: 3,
      codesTaken: 0,
      toOwn: 2,
      leftUnsorted: 0,
    });
    const [jr, tw, ...more] = await clients();
    expect(more).toEqual([]);
    expect(jr).toMatchObject({
      number: 1,
      name: 'JR',
      code_letters: 'JR',
      details_needed: true,
      next_code_number: 3,
    });
    expect(tw).toMatchObject({ number: 2, name: 'TW', code_letters: 'TW', next_code_number: 15 });
    expect(await item(jacket)).toEqual({
      ownership: 'client',
      client_id: jr?.id,
      client_code: 'JR001',
    });
    expect(await item(scarf)).toEqual({
      ownership: 'client',
      client_id: tw?.id,
      client_code: 'TW014',
    });
    expect(await item(boots)).toEqual({
      ownership: 'client',
      client_id: jr?.id,
      client_code: 'JR002',
    });
    expect(await item(plain)).toEqual({ ownership: 'own', client_id: null, client_code: null });
    expect(await item(unlisted)).toEqual({ ownership: 'own', client_id: null, client_code: null });

    // What it did is on the account's row, in counts only.
    const row = await record();
    expect(row).toMatchObject({
      clients_made: 2,
      to_clients: 3,
      codes_taken: 0,
      to_own: 2,
      left_unsorted: 0,
    });
    expect(row?.finished_at).toBeInstanceOf(Date);
    // Each item's history says what moved it, naming the client by number only.
    const history = await harness.db
      .selectFrom('audit_log')
      .select(['actor_kind', 'action', 'changes'])
      .where('item_id', '=', jacket)
      .execute();
    expect(history).toEqual([
      {
        actor_kind: 'system',
        action: 'item.owner_changed',
        changes: {
          owner: {
            from: { ownership: 'unsorted' },
            to: { ownership: 'client', clientNumber: 1, clientCode: 'JR001' },
          },
          sort: 'imported_items',
        },
      },
    ]);
  });

  it('never moves an item the seller sorted, or changes a code the seller typed', async () => {
    await owed();
    const jane = await harness.db
      .insertInto('client')
      .values({
        account_id: harness.accountId,
        number: 1,
        name: 'Jane Roe',
        code_letters: 'JR',
        color: 'teal',
        next_code_number: 31,
        created_at: new Date('2026-06-01T15:00:00Z'),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    // Sorted by the seller: to their own although its listing carries a code, and to a client
    // under another code than its listing shows.
    const mine = await imported([depop('Denim jacket\n\nJR005')], { ownership: 'own' });
    const typed = await imported([depop('Wool scarf\n\nJR006')], {
      ownership: 'client',
      client_id: jane.id,
      client_code: 'JR030',
    });
    const waiting = await imported([depop('Leather boots\n\nJR007')]);

    expect(await sort()).toMatchObject({ clientsMade: 0, toClients: 1, toOwn: 0 });
    expect(await item(mine)).toEqual({ ownership: 'own', client_id: null, client_code: null });
    expect(await item(typed)).toEqual({
      ownership: 'client',
      client_id: jane.id,
      client_code: 'JR030',
    });
    expect(await item(waiting)).toEqual({
      ownership: 'client',
      client_id: jane.id,
      client_code: 'JR007',
    });
    // The seller's client is as it was: its name, its date, and a counter that only goes up.
    const [client, ...more] = await clients();
    expect(more).toEqual([]);
    expect(client).toMatchObject({
      name: 'Jane Roe',
      details_needed: false,
      sales_count_from: null,
      sales_count_from_day: null,
      next_code_number: 31,
    });
    expect(client?.created_at.toISOString()).toBe('2026-06-01T15:00:00.000Z');
  });

  it('gives a code to one item only, and leaves an item whose listings name two codes under To sort', async () => {
    await owed();
    const first = await imported([depop('Denim jacket\n\nJR010')]);
    const second = await imported([depop('Denim jacket, another one\n\nJR010')]);
    const two = await imported([
      depop('Wool scarf\n\nJR011'),
      { marketplace: 'poshmark', description: 'Wool scarf\n\nTW001', title: 'Wool scarf' },
    ]);

    expect(await sort()).toEqual({
      accounts: 1,
      clientsMade: 1,
      toClients: 2,
      codesTaken: 1,
      toOwn: 0,
      leftUnsorted: 1,
    });
    const [jr, ...more] = await clients();
    expect(more).toEqual([]);
    expect(await item(first)).toEqual({
      ownership: 'client',
      client_id: jr?.id,
      client_code: 'JR010',
    });
    // The client's, without a code: it leads the client's lists as one that needs the seller.
    expect(await item(second)).toEqual({
      ownership: 'client',
      client_id: jr?.id,
      client_code: null,
    });
    expect(await item(two)).toEqual({ ownership: 'unsorted', client_id: null, client_code: null });
    expect(await record()).toMatchObject({ codes_taken: 1, left_unsorted: 1 });
  });

  it('changes nothing when it runs again, and never touches an account that was not owed', async () => {
    await owed();
    const jacket = await imported([depop('Denim jacket\n\nJR001')]);
    const plain = await imported([depop('Linen shirt')]);
    // An account made after the migration: its unsorted items are not this job's.
    const later = await harness.otherAccount();
    const theirs = await imported(
      [depop('Silk blouse\n\nJR001')],
      { ownership: 'unsorted' },
      later,
    );

    await sort();
    const after = [await item(jacket), await item(plain), await record()];
    const histories = async () =>
      harness.db
        .selectFrom('audit_log')
        .select(['item_id', 'action'])
        .where('account_id', '=', harness.accountId)
        .orderBy('id')
        .execute();
    const written = await histories();

    // An item that lands under "To sort" afterwards is not sorted either: the account is done.
    const newer = await imported([depop('Tweed blazer\n\nJR002')]);
    expect(await sort()).toEqual({
      accounts: 0,
      clientsMade: 0,
      toClients: 0,
      codesTaken: 0,
      toOwn: 0,
      leftUnsorted: 0,
    });
    expect([await item(jacket), await item(plain), await record()]).toEqual(after);
    expect(await histories()).toEqual(written);
    expect(await item(newer)).toMatchObject({ ownership: 'unsorted' });
    expect(await item(theirs)).toMatchObject({ ownership: 'unsorted', client_code: null });
    expect(await clients(later)).toEqual([]);
    expect(await record(later)).toBeUndefined();
  });

  it('picks up where a run that stopped half way left off, counting each item once', async () => {
    await owed();
    const done = await imported([depop('Denim jacket\n\nJR001')]);
    const rest = await imported([depop('Wool scarf\n\nJR002')]);
    // The first run sorted one item and counted it, then stopped before finishing the account.
    await sort();
    await harness.db
      .updateTable('imported_item_sort')
      .set({ finished_at: null })
      .where('account_id', '=', harness.accountId)
      .execute();
    const [jr] = await clients();
    await harness.db
      .updateTable('inventory_item')
      .set({ ownership: 'unsorted', client_id: null, client_code: null })
      .where('id', '=', rest)
      .execute();
    await harness.db
      .updateTable('imported_item_sort')
      .set({ to_clients: 1 })
      .where('account_id', '=', harness.accountId)
      .execute();

    await sort();
    expect(await item(done)).toMatchObject({ client_code: 'JR001' });
    expect(await item(rest)).toMatchObject({
      ownership: 'client',
      client_id: jr?.id,
      client_code: 'JR002',
    });
    expect(await record()).toMatchObject({ clients_made: 1, to_clients: 2, to_own: 0 });
  });

  it('counts the sales of a client it makes from the first of the month in the seller time zone, like an import', async () => {
    await owed();
    await harness.db
      .insertInto('today_summary_setting')
      .values({ account_id: harness.accountId, time_zone: 'America/New_York' })
      .execute();
    harness.clock = new Date('2026-12-16T03:30:00Z');
    await imported([depop('Denim jacket\n\nJR001')]);
    await sort();
    const [client] = await clients();
    expect(client).toMatchObject({ sales_count_from_day: '2026-12-01', details_needed: true });
    expect(client?.sales_count_from?.toISOString()).toBe('2026-12-01T05:00:00.000Z');
  });

  it("brings a draft that was never posted in step with the item's new code, and leaves a posted listing's line", async () => {
    await owed();
    const sorted = await imported([depop('Denim jacket\n\nJR001')]);
    const sku = (
      await harness.db
        .selectFrom('inventory_item')
        .select('sku')
        .where('id', '=', sorted)
        .executeTakeFirstOrThrow()
    ).sku;
    await harness.db
      .insertInto('marketplace_listing')
      .values([
        // Made for Poshmark and not posted yet: its reference is still the system code.
        {
          account_id: harness.accountId,
          item_id: sorted,
          marketplace: 'poshmark',
          status: 'draft',
          external_sku: sku,
          description: 'Denim jacket',
        },
      ])
      .execute();
    await sort();
    const references = await harness.db
      .selectFrom('marketplace_listing')
      .select(['marketplace', 'external_sku'])
      .where('item_id', '=', sorted)
      .orderBy('marketplace')
      .execute();
    expect(references).toEqual([
      { marketplace: 'depop', external_sku: null },
      { marketplace: 'poshmark', external_sku: 'JR001' },
    ]);
  });

  it('logs counts and the account, and nothing of an item, a code, or a client', async () => {
    await owed();
    await imported([depop('Denim jacket by an invented maker\n\nJR001')]);
    const lines: string[] = [];
    const logger = createLogger({
      service: 'imports-test',
      level: 'info',
      destination: { write: (line: string) => void lines.push(line) },
    });
    await sort(logger);
    const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(logged).toMatchObject([
      {
        event: 'imported_items_sorted',
        accountId: harness.accountId,
        clientsMade: 1,
        toClients: 1,
        codesTaken: 0,
        toOwn: 0,
        leftUnsorted: 0,
      },
    ]);
    expect(lines.join('\n')).not.toMatch(/JR001|Denim|invented maker/);
  });
});

describe('the migration that leaves accounts owed the sort (real Postgres)', () => {
  it('writes a row for each account with items under To sort, and for no other', async () => {
    const database = await createMigratedDatabase('import_sort_migration');
    try {
      const migrator = new SchemaMigrator(database.db);
      // Back to just before this migration, whatever was applied after it.
      for (;;) {
        const reverted = await migrator.migrateDown();
        if (reverted.includes(MIGRATION)) break;
        if (reverted.length === 0) throw new Error(`${MIGRATION} was never applied`);
      }
      const waiting = await insertAccount(database.db);
      const sorted = await insertAccount(database.db);
      const empty = await insertAccount(database.db);
      await createInventoryItem(database.db, waiting, { title: 'Invented item' });
      await createInventoryItem(database.db, waiting, { title: 'Another invented item' });
      await createInventoryItem(database.db, sorted, { title: 'Invented item', ownership: 'own' });

      await migrator.migrateToLatest();
      const rows = await database.db
        .selectFrom('imported_item_sort')
        .selectAll()
        .orderBy('account_id')
        .execute();
      expect(rows).toMatchObject([
        { account_id: waiting, finished_at: null, to_clients: 0, to_own: 0, left_unsorted: 0 },
      ]);
      expect(rows.some((row) => row.account_id === sorted || row.account_id === empty)).toBe(false);
      // A client the seller adds is as before: no details asked for, and its sales count from the
      // moment it was added.
      const client = await database.db
        .insertInto('client')
        .values({
          account_id: waiting,
          number: 1,
          name: 'Jane Roe',
          code_letters: 'JR',
          color: 'teal',
        })
        .returning(['details_needed', 'sales_count_from', 'sales_count_from_day'])
        .executeTakeFirstOrThrow();
      expect(client).toEqual({
        details_needed: false,
        sales_count_from: null,
        sales_count_from_day: null,
      });
    } finally {
      await database.close();
    }
  });
});
