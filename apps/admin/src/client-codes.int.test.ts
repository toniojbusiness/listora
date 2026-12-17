/**
 * `client-codes` on real Postgres (docs/features/clients.md, "Where a next code comes from"):
 * the operator reads where one client's code numbers are held, and the read changes nothing.
 * What it prints is kinds and numbers: no title, text, name, price, or letters. Every client,
 * item, and listing is invented.
 */
import {
  createInventoryItem,
  jsonb,
  type Db,
  type ItemStatus,
  type ListingStatus,
} from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { clientCodes, numberRanges } from './client-codes.ts';
import { CommandError, runCommand } from './commands.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

const TITLE = 'Invented corduroy overshirt';
const TEXT = 'Invented text of a listing, worn twice.';

describe('client-codes (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  let other: string;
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

  async function client(accountId: string, number: number, name: string, letters: string) {
    const row = await db
      .insertInto('client')
      .values({ account_id: accountId, number, name, code_letters: letters, color: 'coral' })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function item(
    accountId: string,
    owner: { clientId: string; code: string | null } | 'own',
    status: ItemStatus = 'listed',
    more: { returnedOn?: string } = {},
  ): Promise<string> {
    const created = await createInventoryItem(db, accountId, {
      title: TITLE,
      description: TEXT,
      list_price_cents: 4321,
      status,
      ...(status === 'archived' ? { pre_archive_status: 'listed' as const } : {}),
      ...(owner === 'own'
        ? { ownership: 'own' as const }
        : {
            ownership: 'client' as const,
            client_id: owner.clientId,
            client_code: owner.code,
            ...(more.returnedOn === undefined ? {} : { returned_on: more.returnedOn }),
          }),
    });
    return created.id;
  }

  async function listing(
    accountId: string,
    itemId: string,
    reference: string,
    status: ListingStatus,
    posted = true,
  ): Promise<void> {
    await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: itemId,
        marketplace: 'depop',
        status,
        external_listing_id: posted ? `invented-${reference}-${itemId}` : null,
        external_sku: reference,
        title: TITLE,
        description: TEXT,
        price_cents: 4321,
      })
      .execute();
  }

  beforeAll(async () => {
    database = await migratedDatabase('admin_client_codes');
    db = database.db;
    account = await insertAccount(db, 'Invented Resale');
    other = await insertAccount(db, 'Another Invented Shop');
    const vale = await client(account, 1, 'Kai Vale', 'KV');
    const poe = await client(account, 2, 'Sam Poe', 'SP');
    // What the seller sees for sale: 1 to 14, one of them (12) under letters the client had before.
    const forSale: string[] = [];
    for (let number = 1; number <= 14; number += 1) {
      const letters = number === 12 ? 'KO' : 'KV';
      forSale.push(
        await item(account, {
          clientId: vale,
          code: `${letters}${String(number).padStart(3, '0')}`,
        }),
      );
    }
    // What she is not looking at: sold, archived, and given back items of the client.
    await item(account, { clientId: vale, code: 'KV015' }, 'sold');
    await item(account, { clientId: vale, code: 'KV016' }, 'archived');
    await item(account, { clientId: vale, code: 'KV017' }, 'ready', { returnedOn: '2026-12-10' });
    // An item of another client still has a code in these letters.
    await item(account, { clientId: poe, code: 'KV018' }, 'shipped');
    // Codes no item has, which a listing still carries: on an item of the client that now has
    // another code, on the seller's own item, and on a listing that was never posted.
    await listing(account, forSale[8] ?? '', 'KV019', 'active');
    await listing(account, await item(account, 'own'), 'KV020', 'ended');
    await listing(
      account,
      await item(account, { clientId: vale, code: null }),
      'KV021',
      'error',
      false,
    );
    // Poshmark listings: one whose text showed the code when it was last read, one whose text
    // did not (the code is in Poshmark's own SKU field), and one never read.
    const onPoshmark = (itemId: string, reference: string, text: string | null) =>
      db
        .insertInto('marketplace_listing')
        .values({
          account_id: account,
          item_id: itemId,
          marketplace: 'poshmark',
          status: 'active',
          external_listing_id: `invented-poshmark-${reference}`,
          external_sku: reference,
          title: TITLE,
          description: TEXT,
          price_cents: 4321,
          remote_snapshot: text === null ? null : jsonb({ title: TITLE, description: text }),
        })
        .execute();
    await onPoshmark(forSale[1] ?? '', 'KV022', `${TEXT}\n\nSKU: KV022`);
    await onPoshmark(forSale[2] ?? '', 'KV023', TEXT);
    await onPoshmark(forSale[3] ?? '', 'KV024', null);
    // A listing whose code an item has is the item's, not a listing's alone.
    await listing(account, forSale[0] ?? '', 'KV001', 'active');
    // Another account has a client with the same letters.
    const theirs = await client(other, 1, 'Kit Voss', 'KV');
    await item(other, { clientId: theirs, code: 'KV001' });
  });

  afterAll(async () => {
    await database.close();
  });

  it('says where each code number of the client is held, and the next one', async () => {
    const output = await run('client-codes', '--account', account, '--client', '1');
    expect(output).toBe(
      [
        `Account ${account}, Client 1`,
        'Highest code number on its items: 17',
        'Next code number: 25',
        '',
        "On the client's own items, by status:",
        '  listed: 1-11, 13-14 (13)',
        '  listed, under letters the client had before: 12 (1)',
        '  sold: 15 (1)',
        '  archived (was listed): 16 (1)',
        '  ready, given back to the client: 17 (1)',
        '',
        "In the client's letters, on items that are not the client's:",
        '  shipped, an item of Client 2: 18 (1)',
        '',
        'Listing text only: a listing carries the code and no item has it:',
        "  Depop listing, active, with its id on the shop; of this client's item (listed), whose code number is 9: 19 (1)",
        "  Depop listing, ended, with its id on the shop; of the seller's own item (listed), which has no code: 20 (1)",
        "  Depop listing, error, with no id on the shop; of this client's item (listed), which has no code: 21 (1)",
        "  Poshmark listing, active, with its id on the shop, its text showed the code at the last read; of this client's item (listed), whose code number is 2: 22 (1)",
        "  Poshmark listing, active, with its id on the shop, its text did not show the code at the last read; of this client's item (listed), whose code number is 3: 23 (1)",
        "  Poshmark listing, active, with its id on the shop, no read of it kept; of this client's item (listed), whose code number is 4: 24 (1)",
        '',
      ].join('\n'),
    );
  });

  it('prints numbers and kinds only: no title, text, name, price, or letters', async () => {
    const text = await run('client-codes', '--account', account, '--client', '1');
    const json = await run('client-codes', '--account', account, '--client', '1', '--json');
    for (const output of [text, json]) {
      for (const secret of [
        TITLE,
        TEXT,
        'Invented',
        'Vale',
        'Kai',
        'Voss',
        'Poe',
        '4321',
        '43.21',
      ]) {
        expect(output).not.toContain(secret);
      }
      // No code is printed whole, and the letters are printed nowhere.
      expect(output).not.toMatch(/\b(KV|KO|SP)\b|[A-Z]{2,4}[0-9]{3}/);
    }
    expect(JSON.parse(json)).toMatchObject([
      { accountId: account, clientNumber: 1, highestOnItems: 17, nextNumber: 25 },
    ]);
  });

  it('finds the client by its letters, in one account or in every account', async () => {
    const one = await run('client-codes', '--account', account, '--letters', 'kv');
    expect(one).toBe(await run('client-codes', '--account', account, '--client', '1'));
    const all = await clientCodes(db, { letters: 'KV' });
    expect(all.map((read) => [read.accountId, read.clientNumber, read.nextNumber])).toEqual(
      [
        [account, 1, 25],
        [other, 1, 2],
      ].sort(([a], [b]) => String(a).localeCompare(String(b))),
    );
    const everywhere = await run('client-codes', '--letters', 'KV');
    expect(everywhere).toContain(`Account ${account}, Client 1`);
    expect(everywhere).toContain(`Account ${other}, Client 1`);
  });

  it('says so when there is no such client, and changes nothing', async () => {
    const before = await snapshot();
    await expect(run('client-codes', '--account', account, '--client', '9')).rejects.toThrow(
      CommandError,
    );
    await expect(run('client-codes', '--letters', 'ZZ')).rejects.toThrow(
      'No client has these letters.',
    );
    await run('client-codes', '--letters', 'KV');
    expect(await snapshot()).toEqual(before);
  });

  it('needs one way to name the client', () => {
    expect(() => parseCommand(['client-codes', '--account', account])).toThrow(
      'client-codes needs --client N or --letters XX, one of them',
    );
    expect(() => parseCommand(['client-codes', '--client', '1'])).toThrow(
      '--client needs --account',
    );
    expect(() => parseCommand(['client-codes', '--letters', 'J1'])).toThrow('--letters must be');
  });

  it('writes runs of numbers as ranges', () => {
    expect(numberRanges([1, 2, 3, 5, 7, 8])).toBe('1-3, 5, 7-8');
    expect(numberRanges([4])).toBe('4');
    expect(numberRanges([])).toBe('');
  });

  /** Every client, item, and listing row, whole. */
  async function snapshot() {
    return {
      clients: await db.selectFrom('client').selectAll().orderBy('id').execute(),
      items: await db.selectFrom('inventory_item').selectAll().orderBy('id').execute(),
      listings: await db.selectFrom('marketplace_listing').selectAll().orderBy('id').execute(),
    };
  }
});
