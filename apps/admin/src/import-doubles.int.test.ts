/**
 * `import-doubles` on real Postgres (docs/features/imports.md, "Measuring doubles"): an account
 * whose imports made new items next to items it already had on another shop. The command counts
 * them by how close each one's nearest item on another shop is, prints counts only, reads one
 * account only, and writes nothing. Every item, listing, code, and price here is invented.
 */
import {
  createInventoryItem,
  jsonb,
  type Db,
  type ItemStatus,
  type Marketplace,
} from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { CommandError, runCommand } from './commands.ts';
import type { ImportDoubles } from './import-doubles.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

const MISSING_ACCOUNT = '00000000-0000-7000-8000-00000000dead';
/** The imports to measure began here; anything an import made before is not counted. */
const SINCE = '2026-12-16T08:26:00Z';
const BEFORE = new Date('2026-12-15T12:00:00Z');
const AFTER = new Date('2026-12-16T16:57:00Z');

/** Words of the invented listings: none may ever be printed. */
const NEVER_PRINTED = [
  'plaid',
  'wool',
  'skirt',
  'denim',
  'jacket',
  'corduroy',
  'trousers',
  'linen',
  'boots',
  'oversized',
  'Invented',
  'Roe',
  'JR001',
  '$',
];

interface Seed {
  title: string;
  shop: Marketplace;
  /** One hash per photo; each photo is square unless `upright`. */
  photos: string[];
  upright?: boolean;
  status?: ItemStatus;
  description?: string;
  /** How an import made it, and when; an item the account had before has none. */
  made?: { at: Date; sold?: boolean; soldOutside?: boolean };
  /** A second listing, on another shop, that joined it after `SINCE`. */
  joined?: { shop: Marketplace; title: string | null; description: string; how: string };
}

describe('import-doubles (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  let other: string;
  const logger = createLogger({ service: 'admin', level: 'silent' });

  async function seed(accountId: string, garment: Seed): Promise<string> {
    const sold = garment.status === 'sold';
    const item = await createInventoryItem(db, accountId, {
      title: garment.title,
      description: garment.description ?? null,
      status: garment.status ?? 'listed',
      list_price_cents: 3400,
    });
    const listings = [
      {
        shop: garment.shop,
        title: garment.shop === 'depop' ? null : garment.title,
        description: garment.description ?? garment.title,
      },
      ...(garment.joined === undefined ? [] : [garment.joined]),
    ];
    for (const [index, listing] of listings.entries()) {
      await db
        .insertInto('marketplace_listing')
        .values({
          account_id: accountId,
          item_id: item.id,
          marketplace: listing.shop,
          status: sold ? 'sold' : 'active',
          external_listing_id: `${item.id}-${String(index)}`,
          title: listing.title,
          description: listing.description,
          price_cents: 3400,
        })
        .execute();
    }
    for (const [position, phash] of garment.photos.entries()) {
      await db
        .insertInto('photo')
        .values({
          account_id: accountId,
          item_id: item.id,
          position,
          role: position === 0 ? 'front' : 'detail',
          storage_key: `invented/${item.id}/${String(position)}`,
          width: 1200,
          height: garment.upright === true ? 1600 : 1200,
          phash,
        })
        .execute();
    }
    const history: { action: string; at: Date; changes: Record<string, string | boolean> }[] = [];
    if (garment.made !== undefined) {
      history.push({
        action: 'item.imported',
        at: garment.made.at,
        changes: {
          marketplace: garment.shop,
          externalListingId: `${item.id}-0`,
          ...(garment.made.sold === true ? { sold: true } : {}),
        },
      });
      if (garment.made.soldOutside === true) {
        history.push({
          action: 'item.sold_elsewhere',
          at: garment.made.at,
          changes: { marketplace: garment.shop, externalListingId: `${item.id}-0` },
        });
      }
    }
    if (garment.joined !== undefined) {
      history.push({
        action: 'listing.imported',
        at: AFTER,
        changes: {
          marketplace: garment.joined.shop,
          externalListingId: `${item.id}-1`,
          match: garment.joined.how,
        },
      });
    }
    for (const entry of history) {
      await db
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          item_id: item.id,
          actor_kind: 'marketplace',
          action: entry.action,
          changes: jsonb(entry.changes),
          created_at: entry.at,
        })
        .execute();
    }
    return item.id;
  }

  beforeAll(async () => {
    database = await migratedDatabase('admin_import_doubles');
    db = database.db;
    account = await insertAccount(db, 'Invented Resale');
    other = await insertAccount(db, 'Another Invented Shop');
    await db
      .insertInto('client')
      .values({
        account_id: account,
        number: 1,
        name: 'Jane Roe',
        code_letters: 'JR',
        color: 'coral',
      })
      .execute();

    // What the account had on Depop before: two for sale, one sold, and one for sale whose
    // Poshmark listing she joined to it by her answer.
    await seed(account, {
      title: 'Invented plaid wool skirt',
      shop: 'depop',
      photos: ['0000000000000000'],
      upright: true,
    });
    await seed(account, {
      title: 'Invented denim jacket',
      shop: 'depop',
      photos: ['ffffffff00000000'],
      upright: true,
    });
    await seed(account, {
      title: 'Invented corduroy trousers',
      shop: 'depop',
      photos: ['00000000ffffffff'],
      status: 'sold',
    });
    await seed(account, {
      title: 'Invented linen shirt',
      shop: 'depop',
      photos: ['3333333333333333'],
      joined: {
        shop: 'poshmark',
        title: 'Linen shirt invented striped',
        description: 'A striped linen shirt.',
        how: 'seller',
      },
    });

    // The Poshmark import after SINCE made these new. The first is the plaid skirt again, by
    // title and photo; the second is the denim jacket again, just outside both bars; the third
    // is another garment, with her code under its text.
    await seed(account, {
      title: 'Plaid wool skirt invented midi',
      shop: 'poshmark',
      photos: ['00000000000003ff'],
      made: { at: AFTER },
    });
    await seed(account, {
      title: 'Denim jacket oversized',
      shop: 'poshmark',
      photos: ['ffffffff000fffff'],
      made: { at: AFTER },
    });
    await seed(account, {
      title: 'Green rain boots',
      shop: 'poshmark',
      description: 'Rain boots, worn twice.\nJR001',
      photos: [],
      made: { at: AFTER },
    });
    // One an import made before SINCE: not counted, and no candidate (it is on Poshmark).
    await seed(account, {
      title: 'Plaid wool skirt older',
      shop: 'poshmark',
      photos: ['0000000000000001'],
      made: { at: BEFORE },
    });
    // A past Poshmark sale: the corduroy trousers again, sold.
    await seed(account, {
      title: 'Corduroy trousers invented',
      shop: 'poshmark',
      photos: ['00000000fffffff8'],
      status: 'sold',
      made: { at: AFTER, sold: true },
    });
    // A Depop listing she marked as sold by hand: the Poshmark sale's garment once more.
    await seed(account, {
      title: 'Invented corduroy trousers wide',
      shop: 'depop',
      photos: ['00000000fffffff0'],
      status: 'sold',
      made: { at: AFTER, sold: true, soldOutside: true },
    });

    // Another account's import: never read.
    await seed(other, {
      title: 'Invented plaid wool skirt',
      shop: 'poshmark',
      photos: ['0000000000000000'],
      made: { at: AFTER },
    });
  });

  afterAll(async () => {
    await database.close();
  });

  async function run(argv: string[]): Promise<string> {
    let output = '';
    await runCommand(parseCommand(argv), {
      db,
      write: (text) => {
        output += text;
      },
      logger,
      env: {},
    });
    return output;
  }

  const report = async (...more: string[]) =>
    JSON.parse(
      await run(['import-doubles', '--account', account, '--since', SINCE, '--json', ...more]),
    ) as ImportDoubles;

  it('counts the new items of each shop by how close their nearest item on another shop is', async () => {
    const { shops } = await report();
    expect(shops.map((shop) => shop.marketplace)).toEqual(['depop', 'poshmark']);
    const [depop, poshmark] = shops;

    // The Depop-only items a Poshmark item may double: two for sale, two sold.
    expect(poshmark?.others).toEqual({ forSale: 2, sold: 2 });
    expect(poshmark?.groups.map((group) => group.kind)).toEqual(['for_sale', 'sold']);
    const forSale = poshmark?.groups[0];
    expect(forSale).toMatchObject({
      items: 3,
      withCode: 1,
      withoutPhotoHash: 1,
      saidDifferent: 0,
      photoShapes: { photos: 2, square: 2, portrait: 0, landscape: 0, unread: 0 },
    });
    const againstForSale = forSale?.against[0];
    expect(againstForSale).toMatchObject({ others: 'for_sale', candidates: 2 });
    // The skirt would join today; the jacket and the boots would be new items.
    expect(againstForSale?.nearest.matchToday).toEqual({ code: 0, looks: 1, ask: 0, neither: 2 });
    expect(againstForSale?.nearest.photos).toEqual({
      '0-6': 0,
      '7-12': 1,
      '13-18': 0,
      '19-24': 1,
      '25+': 0,
      none: 1,
    });
    expect(againstForSale?.nearest.title).toEqual({
      '80%+': 1,
      '50-79%': 1,
      '25-49%': 0,
      '1-24%': 0,
      '0%': 1,
    });
    // The jacket again: a photo 20 bits away and two words of three, outside both bars.
    expect(againstForSale?.nearest.photosByTitle['19-24']?.['50-79%']).toBe(1);
    expect(againstForSale?.nearest.photosByTitle['7-12']?.['80%+']).toBe(1);

    // The past sale against Depop's sold items: the same photo and title as one of them.
    const soldGroup = poshmark?.groups[1];
    expect(soldGroup).toMatchObject({ kind: 'sold', items: 1 });
    expect(soldGroup?.against[1]).toMatchObject({ others: 'sold', candidates: 2 });
    expect(soldGroup?.against[1]?.nearest.photos['0-6']).toBe(1);
    expect(soldGroup?.against[1]?.nearest.title['80%+']).toBe(1);

    // Depop's listing marked as sold by hand, against Poshmark's sold items.
    expect(depop?.groups.map((group) => group.kind)).toEqual(['sold_outside']);
    const outside = depop?.groups[0]?.against[1];
    expect(outside).toMatchObject({ others: 'sold', candidates: 1 });
    expect(outside?.nearest.photos['0-6']).toBe(1);
    expect(outside?.nearest.photosByTitle['0-6']?.['80%+']).toBe(1);
  });

  it('gives both measures to read the counts against: different garments, and the same garment', async () => {
    const { shops } = await report('--marketplace', 'poshmark');
    expect(shops).toHaveLength(1);
    const [poshmark] = shops;
    // The two Depop items for sale against each other: nowhere near.
    expect(poshmark?.comparison[0]).toMatchObject({
      others: 'for_sale',
      items: 2,
      photoShapes: { photos: 2, square: 0, portrait: 2 },
    });
    expect(poshmark?.comparison[0]?.nearest.photos['25+']).toBe(2);
    expect(poshmark?.comparison[0]?.nearest.matchToday.neither).toBe(2);
    // The listing she joined by her answer: every word of its item's title is in its own.
    expect(poshmark?.joined).toEqual([
      {
        how: 'seller',
        listings: 1,
        title: { '80%+': 1, '50-79%': 0, '25-49%': 0, '1-24%': 0, '0%': 0 },
        text: { '80%+': 1, '50-79%': 0, '25-49%': 0, '1-24%': 0, '0%': 0 },
      },
    ]);
  });

  it('prints counts only: no title, text, code, name, or price', async () => {
    const text = await run(['import-doubles', '--account', account, '--since', SINCE]);
    expect(text).toContain(`account ${account}. Counts only.`);
    expect(text).toContain(
      'New on Poshmark, for sale: 3 items. 1 carry a code, 1 have no photo to compare, 0 she said are a different item.',
    );
    expect(text).toContain("Each one's nearest among the 2 items for sale on other shops only:");
    expect(text).toContain(
      'the match today says: 0 the same by its code, 1 the same by title and photos, 0 a question, 2 a new item',
    );
    expect(text).toContain(
      'closest photos  0-6: 0   7-12: 1   13-18: 0   19-24: 1   25+: 0   none: 1',
    );
    expect(text).toContain('New on Depop, marked as sold by hand, with no sale: 1 item.');
    expect(text).toContain('1 listing by her answer:');
    const json = await run(['import-doubles', '--account', account, '--since', SINCE, '--json']);
    for (const word of NEVER_PRINTED) {
      expect(text).not.toContain(word);
      expect(json).not.toContain(word);
    }
  });

  it('says what the look for second copies found and how her answers stand, in counts', async () => {
    const none = { forSale: 0, sold: 0 };
    const before = await report();
    expect(before.secondCopies).toEqual({
      look: null,
      items: { open: none, joined: none, keptApart: none },
    });
    // What the account holds: ten items, one of them on both shops.
    expect(before.account).toEqual({
      itemsByStatus: { listed: 7, sold: 3 },
      listings: 11,
      itemsOnSeveralShops: 1,
    });
    const items = await db
      .selectFrom('inventory_item')
      .select('id')
      .where('account_id', '=', account)
      .orderBy('id')
      .limit(4)
      .execute();
    const [first, second, third, fourth] = items.map((item) => item.id);
    if (
      first === undefined ||
      second === undefined ||
      third === undefined ||
      fourth === undefined
    ) {
      throw new Error('the account has four items');
    }
    await db
      .insertInto('import_double_pass')
      .values({
        account_id: account,
        finished_at: new Date('2026-12-16T22:00:00Z'),
        items_checked: 5,
        items_asked: 3,
        pairs_asked: 4,
      })
      .execute();
    const pair = (item: string, candidate: string, answer: 'same' | 'different' | null) => ({
      account_id: account,
      item_id: item,
      candidate_item_id: candidate,
      reason: 'near' as const,
      position: 0,
      answer,
      answered_at: answer === null ? null : new Date('2026-12-16T23:00:00Z'),
    });
    await db
      .insertInto('import_double')
      .values([
        // One for sale still open, one sold joined to the first of its two, one kept apart.
        pair(second, first, null),
        pair(third, first, 'same'),
        { ...pair(third, second, 'different'), position: 1 },
        pair(fourth, first, 'different'),
      ])
      .execute();
    // The joined copy is archived, as her answer leaves it: it counts as the sold item it was.
    await db
      .updateTable('inventory_item')
      .set({ status: 'archived', pre_archive_status: 'sold' })
      .where('id', '=', third)
      .execute();
    const after = await report();
    expect(after.secondCopies).toEqual({
      look: {
        finishedAt: '2026-12-16T22:00:00.000Z',
        itemsChecked: 5,
        itemsAsked: 3,
        pairsAsked: 4,
      },
      items: {
        open: { forSale: 1, sold: 0 },
        joined: { forSale: 0, sold: 1 },
        keptApart: { forSale: 1, sold: 0 },
      },
    });
    expect(after.account.itemsByStatus).toEqual({ archived: 1, listed: 7, sold: 2 });
    const text = await run(['import-doubles', '--account', account, '--since', SINCE]);
    expect(text).toContain(
      'The look finished at 2026-12-16T22:00:00.000Z: 5 items an import made and she never touched, 3 that may be an item she had first, 4 pairs asked about.',
    );
    expect(text).toContain(
      'Her answers: 1 (1 for sale, 0 sold) still open, 1 (0 for sale, 1 sold) joined, 1 (1 for sale, 0 sold) kept apart.',
    );
    expect(text).toContain(
      'Items: 10 (1 archived, 7 listed, 2 sold). Listings: 11. Items on two or more shops: 1.',
    );
  });

  it('reads one account, and says so when it has nothing', async () => {
    const quiet = await run(['import-doubles', '--account', account, '--since', '2027-01-01']);
    expect(quiet).toContain('No import made or joined an item since then.');
    await expect(
      run(['import-doubles', '--account', MISSING_ACCOUNT, '--since', SINCE]),
    ).rejects.toThrow(CommandError);
  });

  it('writes nothing', async () => {
    const tables = [
      'inventory_item',
      'marketplace_listing',
      'photo',
      'audit_log',
      'listing_import_entry',
      'client',
      'import_double',
    ] as const;
    const snapshot = async () =>
      Promise.all(tables.map((table) => db.selectFrom(table).selectAll().orderBy('id').execute()));
    const before = await snapshot();
    await run(['import-doubles', '--account', account, '--since', SINCE]);
    await run(['import-doubles', '--account', account, '--since', SINCE, '--json']);
    expect(await snapshot()).toEqual(before);
  });
});
