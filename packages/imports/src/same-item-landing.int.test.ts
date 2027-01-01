/**
 * Nothing the seller has changes, and no question comes of an answer she gave before, when
 * undoing an answer lands (docs/features/shop-removal.md, "Undoing an answer"). On real Postgres: her account as it was
 * before the migration, with answers of every kind, two sold items that look alike, and items
 * and a sale of her own; then the migration, the worker's passes at its start, and an import of
 * each shop. She is asked about the look-alikes alone, and every row she had is the row it was: no item, listing, code,
 * client, price, title, sale, or mark is joined, separated, or marked by itself.
 *
 * Every listing, code, client, and price is invented.
 */
import type { AutomatedMarketplace } from '@listora/automation';
import { createInventoryItem, jsonb, SchemaMigrator } from '@listora/db';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';

import { findImportDoubles } from './doubles.ts';
import { answerImportQuestion } from './resolve.ts';
import { sortImportedItems } from './sort-existing.ts';
import { startListingImport } from './start.ts';
import { importHarness } from './test-support.ts';

const DAY = 24 * 3_600_000;

describe('undoing her answers, when it lands (real Postgres)', () => {
  const harness = importHarness('same_item_landing');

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
  const poshmark = (id: string, title: string) =>
    harness.listing(id, { title, description: 'Lined.', priceCents: 3100 }, {}, id);
  const itemOf = async (listing: string) =>
    (
      await harness.db
        .selectFrom('marketplace_listing')
        .select('item_id')
        .where('account_id', '=', harness.accountId)
        .where('external_listing_id', '=', listing)
        .executeTakeFirstOrThrow()
    ).item_id;

  /** Everything she has, whole: every row and column that existed before the migration. */
  async function everything() {
    const tables = [
      'inventory_item',
      'marketplace_listing',
      'marketplace_operation',
      'user_task',
      'photo',
      'client',
      'sale',
      'sale_item',
      'fee_line',
      'audit_log',
    ];
    const read = await Promise.all(
      tables.map(async (table) => {
        const { rows } = await sql<{ row: unknown }>`
          select to_jsonb(each) - 'same_as_sale_id' - 'set_aside_status' as row
          from ${sql.table(table)} as each
          where account_id = ${harness.accountId} order by id
        `.execute(harness.db);
        return [table, rows.map(({ row }) => row)];
      }),
    );
    return Object.fromEntries(read) as Record<string, unknown[]>;
  }

  async function answersSame(marketplace: AutomatedMarketplace, listing: string, itemId: string) {
    const entry = await harness.db
      .selectFrom('listing_import_entry')
      .select(['id', 'import_id'])
      .where('account_id', '=', harness.accountId)
      .where('marketplace', '=', marketplace)
      .where('external_listing_id', '=', listing)
      .where('outcome', '=', 'needs_you')
      .executeTakeFirstOrThrow();
    await answerImportQuestion(
      harness.db,
      {
        accountId: harness.accountId,
        userId: harness.userId,
        importId: entry.import_id,
        entryId: entry.id,
      },
      { answer: 'same_item', itemId },
      0,
    );
  }

  async function sold(listing: string, how: 'marked' | 'order') {
    const itemId = await itemOf(listing);
    const at = new Date('2026-12-10T12:00:00Z');
    const row = await harness.db
      .updateTable('marketplace_listing')
      .set({
        status: 'sold',
        ended_at: at,
        ...(how === 'marked' ? { marked_sold_at: at, sold_unrecorded_at: sql<Date>`now()` } : {}),
      })
      .where('item_id', '=', itemId)
      .returning(['id', 'marketplace'])
      .executeTakeFirstOrThrow();
    await harness.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', '=', itemId)
      .execute();
    if (how === 'marked') return;
    const sale = await harness.db
      .insertInto('sale')
      .values({
        account_id: harness.accountId,
        marketplace: row.marketplace,
        external_order_id: `order-${listing}`,
        sold_at: at,
        detection_source: 'history',
        status: 'shipped',
        shipped_at: at,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await harness.db
      .insertInto('sale_item')
      .values({
        account_id: harness.accountId,
        sale_id: sale.id,
        marketplace: row.marketplace,
        item_id: itemId,
        listing_id: row.id,
        sale_price_cents: 5200,
      })
      .execute();
  }

  it('changes nothing she has: no answer of hers is asked about again, and look-alikes are only asked about', async () => {
    // A plain "same item" answer: a Poshmark listing joined her Depop skirt.
    await harness.run('depop', [depop('skirt', 'Plaid wool skirt', 'JR021')]);
    await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt')]);
    await answersSame('poshmark', 'p-skirt', await itemOf('skirt'));
    // An answer that gave a listing she had posted by hand its id on the shop.
    const text = 'Linen shirt in white with a wide collar and pearl buttons, worn twice.';
    const shirt = await createInventoryItem(harness.db, harness.accountId, {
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
        item_id: shirt.id,
        marketplace: 'depop',
        status: 'active',
        description: text,
        price_cents: 3900,
        user_confirmed_at: new Date(Date.now() - DAY),
      })
      .execute();
    const shown = [
      depop('skirt', 'Plaid wool skirt', 'JR021'),
      depop('d-shirt', `${text} Message me first!`),
    ];
    await harness.run('depop', shown);
    await answersSame('depop', 'd-shirt', shirt.id);
    // A garment sold on one shop and marked as sold by hand on the other: two sold items.
    await harness.run('depop', [depop('coat', 'Camel wool coat invented', 'JR203')]);
    await harness.run('poshmark', [poshmark('p-coat', 'Green rain boots')]);
    await sold('coat', 'marked');
    await sold('p-coat', 'order');
    await harness.db
      .updateTable('inventory_item')
      .set({ title: 'Invented camel wool coat' })
      .where('id', '=', await itemOf('p-coat'))
      .execute();
    // What she set herself.
    await harness.db
      .updateTable('inventory_item')
      .set({ title: 'My skirt', list_price_cents: 7700 })
      .where('id', '=', await itemOf('skirt'))
      .execute();

    // Back to the schema before this change, and forward again.
    const before = await everything();
    const migrator = new SchemaMigrator(harness.db);
    const taken: string[] = [];
    while (taken.at(-1) !== 'same_item_answers') {
      const reverted = await migrator.migrateDown();
      if (reverted.length === 0) throw new Error('same_item_answers was never applied');
      taken.push(...reverted.map((name) => name.replace(/^\d+_/, '')));
    }
    expect(await everything()).toEqual(before);
    await migrator.migrateToLatest();
    expect(await everything()).toEqual(before);
    const owed = await harness.db
      .selectFrom('same_item_answer')
      .select(['kind', 'item_id', 'before', 'undone_at'])
      .where('account_id', '=', harness.accountId)
      .orderBy('kind')
      .execute();
    expect(owed).toEqual([
      { kind: 'held', item_id: shirt.id, before: null, undone_at: null },
      { kind: 'listing', item_id: await itemOf('skirt'), before: null, undone_at: null },
    ]);

    // The worker starts, and each shop is read again.
    const deps = { db: harness.db, logger: harness.deps.logger };
    await findImportDoubles(deps);
    await sortImportedItems(deps);
    for (const marketplace of ['depop', 'poshmark'] as const) {
      const started = await startListingImport(harness.db, {
        accountId: harness.accountId,
        marketplace,
      });
      for (const listing of marketplace === 'depop'
        ? shown
        : [poshmark('p-skirt', 'Plaid wool skirt')]) {
        await harness.db
          .insertInto('listing_import_entry')
          .values({
            account_id: harness.accountId,
            import_id: started.id,
            marketplace,
            external_listing_id: listing.externalListingId,
            listing: jsonb(JSON.parse(JSON.stringify(listing)) as Record<string, never>),
          })
          .execute();
      }
      await harness.db
        .updateTable('listing_import')
        .set({ status: 'importing', read_at: sql<Date>`now()` })
        .where('id', '=', started.id)
        .execute();
      await harness.settled(started.id);
    }
    const asked = await harness.db
      .selectFrom('listing_import_entry')
      .select('external_listing_id')
      .where('account_id', '=', harness.accountId)
      .where('outcome', '=', 'needs_you')
      .orderBy('external_listing_id')
      .execute();
    expect(asked.map((entry) => entry.external_listing_id)).toEqual(['coat']);
    // Every row she had is the row it was, but for when each listing was last read.
    const readAgain = (rows: Record<string, unknown[]>) => ({
      ...rows,
      marketplace_listing: (rows['marketplace_listing'] ?? []).map((row) => ({
        ...(row as Record<string, unknown>),
        last_verified_at: null,
        updated_at: null,
      })),
    });
    expect(readAgain(await everything())).toEqual(readAgain(before));
  });
});
