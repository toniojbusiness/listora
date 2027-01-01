/**
 * `import-ties` on real Postgres (docs/features/imports.md, "Measuring ties"): an account that
 * holds listings with no id on the shop, and items an import made of the shop's own listings.
 * The command counts, for each tie, how many of those items find exactly one held listing,
 * none, and more than one; it prints counts only, reads one account only, and writes nothing.
 * Every item, listing, code, and price here is invented.
 */
import { createInventoryItem, jsonb, type Db } from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { runCommand } from './commands.ts';
import type { ImportTies, TieCounts } from './import-ties.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

/** The imports to measure began here; anything an import made before is not counted. */
const SINCE = '2026-12-16T08:00:00Z';

const SKIRT = 'Plaid wool skirt with pleats, lined, side zip, made in Scotland';
const JACKET = 'Oversized denim jacket, copper buttons, two chest pockets, faded blue';
const BOOTS = 'Brown leather ankle boots, stacked heel, round toe, barely worn';

/** Words of the invented listings: none may ever be printed. */
const NEVER_PRINTED = ['plaid', 'wool', 'denim', 'jacket', 'boots', 'Kai', 'KV0', '4200', '$'];

describe('import-ties (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  const logger = createLogger({ service: 'admin', level: 'silent' });

  async function run(...argv: string[]): Promise<string> {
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

  /** An item with one Depop listing: held with no shop id, or made by an import of the shop's. */
  async function garment(
    accountId: string,
    seed: {
      text: string;
      /** What the listing stores as its own text; the item's text when left out. */
      own?: string | null;
      price: number;
      size: string;
      photos?: string[];
      code?: string;
      stored?: string;
      /** Held with no shop id, confirmed by her then (or never). */
      held?: { confirmedAt: Date | null };
      /** Made by an import then, or by her (`created`). */
      made?: { at: Date } | 'created';
      /** What the shop showed at the last read. */
      shown?: string;
    },
  ): Promise<string> {
    const client =
      seed.code === undefined
        ? undefined
        : await db
            .selectFrom('client')
            .select('id')
            .where('account_id', '=', accountId)
            .executeTakeFirstOrThrow();
    const item = await createInventoryItem(db, accountId, {
      title: seed.text.split(',')[0] ?? seed.text,
      description: seed.text,
      status: 'listed',
      list_price_cents: seed.price,
      size_label: seed.size,
      ...(client === undefined
        ? {}
        : { ownership: 'client', client_id: client.id, client_code: seed.code ?? null }),
    });
    const at = seed.made === undefined || seed.made === 'created' ? undefined : seed.made.at;
    await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: item.id,
        marketplace: 'depop',
        status: 'active',
        external_listing_id: seed.held === undefined ? `invented-${item.id}` : null,
        external_sku: seed.stored ?? null,
        description: seed.own === undefined ? seed.text : seed.own,
        price_cents: seed.price,
        user_confirmed_at: seed.held?.confirmedAt ?? null,
        ...(at === undefined ? {} : { listed_at: at, last_verified_at: at }),
        ...(seed.shown === undefined
          ? {}
          : { remote_snapshot: jsonb({ description: seed.shown, priceCents: seed.price }) }),
      })
      .execute();
    for (const [position, phash] of (seed.photos ?? []).entries()) {
      await db
        .insertInto('photo')
        .values({
          account_id: accountId,
          item_id: item.id,
          position,
          role: position === 0 ? 'front' : 'detail',
          storage_key: `invented/${item.id}/${String(position)}`,
          phash,
        })
        .execute();
    }
    if (seed.made !== undefined) {
      await db
        .insertInto('audit_log')
        .values({
          account_id: accountId,
          item_id: item.id,
          actor_kind: seed.made === 'created' ? 'user' : 'marketplace',
          action: seed.made === 'created' ? 'item.created' : 'item.imported',
          changes: jsonb({}),
          ...(at === undefined ? {} : { created_at: at }),
        })
        .execute();
    }
    return item.id;
  }

  beforeAll(async () => {
    database = await migratedDatabase('admin_import_ties');
    db = database.db;
    account = await insertAccount(db, 'Invented Resale');
    const other = await insertAccount(db, 'Another Invented Shop');
    await db
      .insertInto('client')
      .values({
        account_id: account,
        number: 1,
        name: 'Kai Vale',
        code_letters: 'KV',
        color: 'coral',
      })
      .execute();

    // Three listings she posted by hand, held with no shop id. The skirt's still stores the
    // code it went up under; the boots' holds no text of its own and was never confirmed.
    await garment(account, {
      text: SKIRT,
      price: 4200,
      size: 'M',
      photos: ['ffff0000ffff0000'],
      code: 'KV001',
      stored: 'KV009',
      held: { confirmedAt: new Date('2026-12-16T10:00:00Z') },
      made: 'created',
    });
    await garment(account, {
      text: JACKET,
      price: 4200,
      size: 'S',
      photos: ['0f0f0f0f0f0f0f0f'],
      code: 'KV002',
      stored: 'KV002',
      held: { confirmedAt: new Date('2026-12-10T10:00:00Z') },
      made: 'created',
    });
    await garment(account, {
      text: BOOTS,
      own: null,
      price: 1800,
      size: 'L',
      held: { confirmedAt: null },
      made: 'created',
    });

    // The shop's own listing of the skirt, read half an hour after she confirmed: her words
    // with the old code under them, the jacket's price too, and the skirt's photo.
    await garment(account, {
      text: SKIRT,
      shown: `${SKIRT}\n\nKV009`,
      price: 4200,
      size: 'm',
      photos: ['ffff0000ffff0001'],
      made: { at: new Date('2026-12-16T10:30:00Z') },
    });
    // The shop's own listing of the boots, in other words, a day later, with no photo read.
    await garment(account, {
      text: 'Chelsea style shoes in chestnut, low block sole, hardly used',
      price: 1800,
      size: 'L',
      made: { at: new Date('2026-12-17T12:00:00Z') },
    });
    // Not measured: one an import made before, one she made herself, one of another account.
    await garment(account, {
      text: JACKET,
      price: 4200,
      size: 'S',
      made: { at: new Date('2026-12-01T09:00:00Z') },
    });
    await garment(account, { text: JACKET, price: 4200, size: 'S', made: 'created' });
    await garment(other, {
      text: SKIRT,
      price: 4200,
      size: 'M',
      made: { at: new Date('2026-12-16T11:00:00Z') },
    });
  });

  afterAll(async () => {
    await database.close();
  });

  it('counts, for each tie and for two together, how many find one held listing, none, and several', async () => {
    const json = await run('import-ties', '--account', account, '--since', SINCE, '--json');
    const report = JSON.parse(json) as ImportTies;
    expect(report.shops.map((shop) => shop.marketplace)).toEqual(['depop']);
    const [depop] = report.shops;
    expect(depop?.held).toEqual({
      listings: 3,
      withOwnText: 2,
      withItemText: 3,
      withPrice: 3,
      withSize: 3,
      withPhotoFingerprints: 2,
      confirmedByHer: 2,
    });
    expect(depop?.made).toEqual({
      listings: 2,
      withText: 2,
      withPrice: 2,
      withSize: 2,
      withPhotoFingerprints: 1,
      withCode: 1,
      sold: 0,
      lastReadFrom: '2026-12-16T10:30:00.000Z',
      lastReadTo: '2026-12-17T12:00:00.000Z',
    });
    // The skirt's is 30 minutes from her confirming; the boots' nearest is a day and two hours.
    expect(depop?.minutes).toEqual({ least: 30, middle: 1560, most: 1560 });
    const counts = (rows: TieCounts[] | undefined, name: string) => {
      const row = rows?.find((entry) => entry.name === name);
      return row === undefined ? undefined : [row.one, row.none, row.more, row.heldNamed];
    };
    const tie = (name: string) => counts(depop?.ties, name);
    expect(tie('the very text, code line and all')).toEqual([0, 2, 0, 0]);
    expect(tie("same words, code lines left out: the held listing's own text")).toEqual([
      1, 1, 0, 1,
    ]);
    expect(tie('nearly the same words: any of the three')).toEqual([1, 1, 0, 1]);
    expect(tie("its code is the held listing's item's code")).toEqual([0, 2, 0, 0]);
    expect(tie('its code is the code the held listing stores')).toEqual([1, 1, 0, 1]);
    // The skirt's price is the jacket's too; the boots' is theirs alone.
    expect(tie('same price')).toEqual([1, 0, 1, 1]);
    expect(tie('same size')).toEqual([2, 0, 0, 2]);
    expect(tie('a photo within 6 bits')).toEqual([1, 1, 0, 1]);
    expect(tie('in an import within 1 hour of her confirming')).toEqual([1, 1, 0, 1]);
    expect(counts(depop?.pairs, 'same price + same size')).toEqual([2, 0, 0, 2]);
    expect(
      counts(depop?.pairs, 'same price + in an import within 24 hours of her confirming'),
    ).toEqual([1, 1, 0, 1]);
    // The question asks about the skirt by its words. Left over: the boots' listing, in other
    // words, against the two held listings no made listing names (the jacket's, the boots').
    expect([depop?.left.made, depop?.left.held]).toEqual([1, 2]);
    expect(counts(depop?.left.ties, 'same price')).toEqual([1, 0, 0, 1]);
    expect(counts(depop?.left.ties, 'same size')).toEqual([1, 0, 0, 1]);
    expect(counts(depop?.left.ties, 'half the words: any of the three')).toEqual([0, 1, 0, 0]);
    expect(counts(depop?.left.pairs, 'same price + same size')).toEqual([1, 0, 0, 1]);
  });

  it('prints kinds, counts, and times only, and no word, code, or price of a listing', async () => {
    const text = await run('import-ties', '--account', account, '--since', SINCE);
    const json = await run('import-ties', '--account', account, '--since', SINCE, '--json');
    expect(text).toContain('== Depop ==');
    expect(text).toContain('Listings Listora holds with no id on the shop: 3');
    expect(text).toContain('Listings of items imports made since then: 2');
    expect(text).toMatch(/same price \+ same size\s+2\s+0\s+0\s+2/);
    expect(text).toContain('1 of them, and 2 held listings none of them names.');
    expect(text).toMatch(/same price \+ same size\s+1\s+0\s+0\s+1/);
    for (const word of NEVER_PRINTED) {
      expect(text).not.toContain(word);
      expect(json).not.toContain(word);
    }
  });

  it('needs an account and the moment the imports began', () => {
    expect(() => parseCommand(['import-ties', '--since', SINCE])).toThrow('--account is required');
    expect(() => parseCommand(['import-ties', '--account', account])).toThrow(
      '--since is required',
    );
  });
});
