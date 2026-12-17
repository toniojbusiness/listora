/**
 * `client-codes history` and `client-codes take-listing-codes` on real Postgres
 * (docs/features/clients.md, "Items whose listings carry another code"): six garments whose
 * shop listings went up under 15 to 20 and whose items now have 9 to 14. The history read says
 * how each item came to its code, in numbers and times; the step gives each item the code its
 * own listings carry and touches nothing else, and without `--confirm` it writes nothing.
 * Every client, item, and listing is invented.
 */
import { createInventoryItem, jsonb, type Db, type ListingStatus } from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { CommandError, runCommand } from './commands.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

const TITLE = 'Invented corduroy overshirt';
const TEXT = 'Invented text of a listing, worn twice.';
const who = ['--actor', 'ops-alice', '--reason', 'the seller asked'];

describe('client-codes history and take-listing-codes (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  let vale: string;
  /** Item ids by the code they start with. */
  const items = new Map<string, string>();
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

  async function item(clientId: string, code: string): Promise<string> {
    const created = await createInventoryItem(db, account, {
      title: TITLE,
      description: TEXT,
      list_price_cents: 4321,
      status: 'listed',
      ownership: 'client',
      client_id: clientId,
      client_code: code,
    });
    items.set(code, created.id);
    return created.id;
  }

  async function listing(
    itemId: string,
    marketplace: 'depop' | 'poshmark' | 'mercari',
    reference: string,
    status: ListingStatus = 'active',
    posted = true,
  ): Promise<void> {
    await db
      .insertInto('marketplace_listing')
      .values({
        account_id: account,
        item_id: itemId,
        marketplace,
        status,
        external_listing_id: posted ? `invented-${marketplace}-${reference}-${itemId}` : null,
        external_sku: reference,
        title: TITLE,
        description: TEXT,
        price_cents: 4321,
      })
      .execute();
  }

  const code = (number: number) => `KV${String(number).padStart(3, '0')}`;

  beforeAll(async () => {
    database = await migratedDatabase('admin_client_codes_step');
    db = database.db;
    account = await insertAccount(db, 'Invented Resale');
    const clients = await db
      .insertInto('client')
      .values([
        { account_id: account, number: 1, name: 'Sam Poe', code_letters: 'SP', color: 'teal' },
        { account_id: account, number: 2, name: 'Kai Vale', code_letters: 'KV', color: 'coral' },
      ])
      .returning('id')
      .execute();
    vale = clients[1]?.id ?? '';
    const poe = clients[0]?.id ?? '';
    // Eight items in step with their listings, or with none.
    for (let number = 1; number <= 8; number += 1) {
      const id = await item(vale, code(number));
      if (number <= 3) await listing(id, 'poshmark', code(number));
    }
    // Six garments listed on both shops under 15 to 20, whose items now have 9 to 14.
    for (let number = 9; number <= 14; number += 1) {
      const id = await item(vale, code(number));
      await listing(id, 'poshmark', code(number + 6));
      await listing(id, 'depop', code(number + 6));
    }
    // One of them also has a draft that was never posted, which follows the item's code.
    await listing(items.get(code(9)) ?? '', 'mercari', code(9), 'draft', false);
    // How the item with 9 came to it: sorted to the client with the next code, 15, then 9 typed.
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 19, minute, 5));
    await db
      .insertInto('audit_log')
      .values([
        {
          account_id: account,
          item_id: items.get(code(9)) ?? null,
          actor_kind: 'marketplace',
          action: 'item.imported',
          changes: jsonb({ marketplace: 'depop', ownership: 'own', title: TITLE }),
          created_at: at(1),
        },
        {
          account_id: account,
          item_id: items.get(code(9)) ?? null,
          actor_kind: 'user',
          action: 'item.owner_changed',
          changes: jsonb({
            owner: {
              from: { ownership: 'own' },
              to: { ownership: 'client', clientNumber: 2, clientCode: code(15) },
            },
          }),
          created_at: at(2),
        },
        {
          account_id: account,
          item_id: items.get(code(9)) ?? null,
          actor_kind: 'user',
          action: 'item.updated',
          changes: jsonb({ title: { from: TITLE, to: `${TITLE}, large` } }),
          created_at: at(3),
        },
        {
          account_id: account,
          item_id: items.get(code(9)) ?? null,
          actor_kind: 'user',
          action: 'item.code_changed',
          changes: jsonb({ clientCode: { from: code(15), to: code(9) } }),
          created_at: at(4),
        },
      ])
      .execute();
    // An item whose listing carries a code another item has, which stays as it is.
    await listing(await item(vale, code(21)), 'depop', code(3));
    // Two items whose listings carry one code, which both stay as they are.
    await listing(await item(vale, code(22)), 'depop', code(30));
    await listing(await item(vale, code(23)), 'depop', code(30));
    // An item whose listings carry two codes names none, and one of another client is not read.
    const two = await item(vale, code(24));
    await listing(two, 'depop', code(40));
    await listing(two, 'poshmark', code(41));
    await listing(await item(poe, 'SP001'), 'depop', 'SP007');
  });

  afterAll(async () => {
    await database.close();
  });

  /** Every row of the tables the step could touch, whole. */
  async function snapshot() {
    const rows = (table: 'client' | 'inventory_item' | 'marketplace_listing' | 'audit_log') =>
      db.selectFrom(table).selectAll().orderBy('id').execute();
    return {
      clients: await rows('client'),
      items: await rows('inventory_item'),
      listings: await rows('marketplace_listing'),
      history: await rows('audit_log'),
    };
  }

  it('history says how an item came to its code: when, which change, by whom, from which number to which', async () => {
    const before = await snapshot();
    const output = await run('client-codes', 'history', '--account', account, '--client', '2');
    expect(output.split('\n').slice(0, 7)).toEqual([
      `Account ${account}, Client 2`,
      '',
      'The item with code number 9, whose listings carry 15:',
      '  2026-12-14T19:01:05.000Z  item.imported  by marketplace  ownership: own, marketplace: depop',
      '  2026-12-14T19:02:05.000Z  item.owner_changed  by user  to code 15, from ownership: own, to ownership: client, to client: 2',
      '  2026-12-14T19:04:05.000Z  item.code_changed  by user  from 15, to 9',
      '',
    ]);
    expect(output).toContain(
      'The item with code number 14, whose listings carry 20:\n  its history says nothing of its code',
    );
    // Numbers, kinds, and times only, as text and as JSON.
    const json = await run('client-codes', 'history', '--letters', 'kv', '--json');
    for (const printed of [output, json]) {
      for (const secret of [TITLE, TEXT, 'Invented', 'Vale', 'Kai', 'Poe', '4321', 'large']) {
        expect(printed).not.toContain(secret);
      }
      expect(printed).not.toMatch(/\b(KV|SP)\b|[A-Z]{2,4}[0-9]{3}/);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('without --confirm it says what it would do and writes nothing', async () => {
    const before = await snapshot();
    const output = await run(
      'client-codes',
      'take-listing-codes',
      '--account',
      account,
      '--client',
      '2',
      ...who,
    );
    expect(output).toBe(
      [
        `Account ${account}, Client 2`,
        '  code number 9 -> 15 (not changed yet)',
        '  code number 10 -> 16 (not changed yet)',
        '  code number 11 -> 17 (not changed yet)',
        '  code number 12 -> 18 (not changed yet)',
        '  code number 13 -> 19 (not changed yet)',
        '  code number 14 -> 20 (not changed yet)',
        '  code number 21, whose listings carry 3: left as it is: another item has that code',
        '  code number 22, whose listings carry 30: left as it is: the listings of two items carry that code',
        '  code number 23, whose listings carry 30: left as it is: the listings of two items carry that code',
        'Nothing was changed. With --confirm, 6 would change. Next code number now: 25.',
        '',
      ].join('\n'),
    );
    expect(await snapshot()).toEqual(before);
  });

  it('with --confirm each of the six items takes the code its listings carry, and nothing else changes', async () => {
    const before = await snapshot();
    const output = await run(
      'client-codes',
      'take-listing-codes',
      '--account',
      account,
      '--client',
      '2',
      ...who,
      '--confirm',
    );
    expect(output).toBe(
      [
        `Account ${account}, Client 2`,
        '  code number 9 -> 15',
        '  code number 10 -> 16',
        '  code number 11 -> 17',
        '  code number 12 -> 18',
        '  code number 13 -> 19',
        '  code number 14 -> 20',
        '  code number 21, whose listings carry 3: left as it is: another item has that code',
        '  code number 22, whose listings carry 30: left as it is: the listings of two items carry that code',
        '  code number 23, whose listings carry 30: left as it is: the listings of two items carry that code',
        'Changed: 6. Next code number: 25, was 25.',
        '',
      ].join('\n'),
    );
    const after = await snapshot();
    const six = new Set([9, 10, 11, 12, 13, 14].map((number) => items.get(code(number))));

    // No client changed, and no item but the six.
    expect(after.clients).toEqual(before.clients);
    expect(after.items.filter((row) => !six.has(row.id))).toEqual(
      before.items.filter((row) => !six.has(row.id)),
    );
    // Of the six, only the code (and the row's version and time, as after any change).
    for (let number = 9; number <= 14; number += 1) {
      const id = items.get(code(number));
      const was = before.items.find((row) => row.id === id);
      const is = after.items.find((row) => row.id === id);
      expect(is?.client_code).toBe(code(number + 6));
      expect({ ...is, client_code: null, version: 0, updated_at: null }).toEqual({
        ...was,
        client_code: null,
        version: 0,
        updated_at: null,
      });
    }
    // Every listing that was posted is the row it was; the draft never posted follows the code.
    const followed = after.listings.filter(
      (row, index) => JSON.stringify(row) !== JSON.stringify(before.listings[index]),
    );
    expect(followed).toHaveLength(1);
    expect(followed[0]).toMatchObject({
      item_id: items.get(code(9)),
      status: 'draft',
      external_listing_id: null,
      external_sku: code(15),
    });
    // Each change is in its item's history, with who asked and why; nothing else was added.
    const added = after.history.slice(before.history.length);
    expect(after.history.slice(0, before.history.length)).toEqual(before.history);
    expect(added.map((row) => [row.item_id, row.actor_kind, row.action, row.changes])).toEqual(
      [9, 10, 11, 12, 13, 14].map((number) => [
        items.get(code(number)),
        'system',
        'item.code_changed',
        {
          clientCode: { from: code(number), to: code(number + 6) },
          by: 'operator',
          actor: 'ops-alice',
          reason: 'the seller asked',
        },
      ]),
    );

    // Run again, there is nothing left to change, and nothing is written.
    const again = await run(
      'client-codes',
      'take-listing-codes',
      '--account',
      account,
      '--client',
      '2',
      ...who,
      '--confirm',
    );
    expect(again).toContain('Changed: 0.');
    expect(await snapshot()).toEqual(after);
  });

  it('needs an account, a client, and who asks and why', async () => {
    const step = ['client-codes', 'take-listing-codes'];
    expect(() => parseCommand([...step, '--client', '2', ...who])).toThrow('--account is required');
    expect(() => parseCommand([...step, '--account', account, ...who])).toThrow(
      '--client is required',
    );
    expect(() => parseCommand([...step, '--account', account, '--client', '2'])).toThrow(
      '--actor is required',
    );
    expect(() => parseCommand(['client-codes', 'rename', '--letters', 'KV'])).toThrow(
      'client-codes takes history or take-listing-codes, or neither',
    );
    await expect(
      run(...step, '--account', account, '--client', '9', ...who, '--confirm'),
    ).rejects.toThrow(CommandError);
  });
});
