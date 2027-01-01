/**
 * The migration `listing_joins` on an account that joined listings before it
 * (docs/features/shop-removal.md): each listing an import joined to an item says how, a second
 * copy's listing says which copy it came from, and the pairs she answered "same item" are owed
 * one more look. Nothing else of a listing or an item changes. Against real Postgres: the joins
 * are made as the code before the migration made them, the migration is taken back, and run
 * again.
 */
import { SchemaMigrator } from '@listora/db';
import { describe, expect, it } from 'vitest';

import { findImportDoubles } from './doubles.ts';
import { answerImportQuestion } from './resolve.ts';
import { importHarness } from './test-support.ts';

const SQUARE = '0000000000000000';
const UPRIGHT = '000000000000ffff';
const OTHER = 'ffffffff00000000';

describe('the listing joins migration, on joins made before it (real Postgres)', () => {
  const harness = importHarness('listing_joins_migration');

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
  const poshmark = (id: string, title: string, code: string | null = null) =>
    harness.listing(
      id,
      { title, description: code === null ? 'Lined.' : `Lined.\n\n${code}`, priceCents: 3100 },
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
  const photographed = (itemId: string, phash: string) =>
    harness.db.updateTable('photo').set({ phash }).where('item_id', '=', itemId).execute();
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
  async function answersSame(listing: string, itemId: string) {
    const importId = await newestImport();
    const entry = await harness.db
      .selectFrom('listing_import_entry')
      .select('id')
      .where('import_id', '=', importId)
      .where('external_listing_id', '=', listing)
      .executeTakeFirstOrThrow();
    await answerImportQuestion(
      harness.db,
      { accountId: harness.accountId, userId: harness.userId, importId, entryId: entry.id },
      { answer: 'same_item', itemId },
      0,
    );
  }
  /** Everything of her items and listings that the migration must leave as it is. */
  const untouched = async () => ({
    items: await harness.db
      .selectFrom('inventory_item')
      .select(['id', 'status', 'pre_archive_status', 'client_id', 'client_code', 'title'])
      .select(['list_price_cents', 'description', 'ownership', 'version'])
      .where('account_id', '=', harness.accountId)
      .orderBy('id')
      .execute(),
    listings: await harness.db
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id', 'marketplace', 'status', 'external_listing_id', 'title'])
      .select(['price_cents', 'description'])
      .where('account_id', '=', harness.accountId)
      .orderBy('id')
      .execute(),
  });

  it('says how each joined listing joined, names the copy a second copy’s listing came from, owes one look at each pair, and changes nothing else', async () => {
    // A skirt on both shops by hand: imported twice, then joined on her "same item" answer.
    await harness.run('depop', [depop('skirt', 'Invented plaid wool skirt')]);
    await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
    const skirt = await itemOf('skirt');
    const copy = await itemOf('p-skirt');
    // One photograph, as each shop crops it.
    await photographed(skirt, SQUARE);
    await photographed(copy, UPRIGHT);
    await harness.db
      .insertInto('import_double_pass')
      .values({ account_id: harness.accountId })
      .execute();
    await findImportDoubles({ db: harness.db, logger: harness.deps.logger });
    await harness.run('poshmark', [poshmark('p-skirt', 'Plaid wool skirt lined')]);
    await answersSame('p-skirt', skirt);
    // A scarf whose Poshmark listing carries her code: joined by the code, with no question.
    await harness.run('depop', [depop('scarf', 'Invented wool scarf', 'JR021')]);
    await photographed(await itemOf('scarf'), OTHER);
    await harness.run('poshmark', [
      poshmark('p-skirt', 'Plaid wool skirt lined'),
      poshmark('p-scarf', 'Striped scarf', 'JR021'),
    ]);
    const scarf = await itemOf('scarf');
    expect(await itemOf('p-scarf')).toBe(scarf);

    // Back to the schema before the migrations of this change, and forward again.
    const before = await untouched();
    const migrator = new SchemaMigrator(harness.db);
    // Whatever was applied after them is taken back first, one migration at a time.
    const taken: string[] = [];
    while (taken.at(-1) !== 'listing_joins') {
      const reverted = await migrator.migrateDown();
      if (reverted.length === 0) throw new Error('listing_joins was never applied');
      taken.push(...reverted.map((name) => name.replace(/^\d+_/, '')));
    }
    expect(taken.slice(-2)).toEqual(['removal_confirmation', 'listing_joins']);
    await migrator.migrateToLatest();

    const joins = await harness.db
      .selectFrom('marketplace_listing')
      .select(['external_listing_id', 'item_id', 'joined_by', 'joined_from_item_id'])
      .select('join_confirmed_at')
      .where('account_id', '=', harness.accountId)
      .orderBy('external_listing_id')
      .execute();
    expect(joins).toEqual([
      // Her code joined it: certain.
      {
        external_listing_id: 'p-scarf',
        item_id: scarf,
        joined_by: 'code',
        joined_from_item_id: null,
        join_confirmed_at: null,
      },
      // Her answer joined it: not certain, and the copy it came from is named.
      {
        external_listing_id: 'p-skirt',
        item_id: skirt,
        joined_by: 'seller',
        joined_from_item_id: copy,
        join_confirmed_at: null,
      },
      // The listings her items were made from joined nothing.
      {
        external_listing_id: 'scarf',
        item_id: scarf,
        joined_by: null,
        joined_from_item_id: null,
        join_confirmed_at: null,
      },
      {
        external_listing_id: 'skirt',
        item_id: skirt,
        joined_by: null,
        joined_from_item_id: null,
        join_confirmed_at: null,
      },
    ]);
    // The pair she answered is owed one more look, and has not had it.
    const pairs = await harness.db
      .selectFrom('import_double')
      .select(['item_id', 'candidate_item_id', 'answer', 'review_owed_at', 'reviewed_at'])
      .where('account_id', '=', harness.accountId)
      .execute();
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({
      item_id: copy,
      candidate_item_id: skirt,
      answer: 'same',
      reviewed_at: null,
    });
    expect(pairs[0]?.review_owed_at).toBeInstanceOf(Date);
    // No item, code, client, price, title, or text moved, and no listing changed hands.
    expect(await untouched()).toEqual(before);
    // And nothing was queued for any shop.
    expect(
      await harness.db
        .selectFrom('marketplace_operation')
        .select('id')
        .where('account_id', '=', harness.accountId)
        .execute(),
    ).toEqual([]);
  });
});
