/**
 * `client-sales-from` on real Postgres (docs/features/consignment.md, "From when a client's
 * sales count"): the operator reads each client's day, moves one, and puts it back; a refusal
 * is a message and changes nothing; and what the command prints and logs names a client by
 * number only, with days and counts. Every client and sale is invented.
 */
import { Writable } from 'node:stream';

import { createInventoryItem, type Db } from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { CommandError, runCommand } from './commands.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

const MISSING_ACCOUNT = '00000000-0000-7000-8000-00000000dead';
const who = ['--actor', 'ops-alice', '--reason', 'the seller asked'];

describe('client-sales-from (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  let output: string;
  let logged: () => Record<string, unknown>[];
  let logger: ReturnType<typeof createLogger>;

  beforeAll(async () => {
    database = await migratedDatabase('admin_client_sales_from');
    db = database.db;
    account = await insertAccount(db, 'Invented Resale');
    // Two clients the seller added on December 15, and one client's item sold on December 3.
    const [jane] = await db
      .insertInto('client')
      .values([
        {
          account_id: account,
          number: 1,
          name: 'Jane Roe',
          code_letters: 'JR',
          color: 'coral',
          created_at: new Date('2026-12-15T19:18:00Z'),
        },
        {
          account_id: account,
          number: 2,
          name: 'Sam Poe',
          code_letters: 'SP',
          color: 'teal',
          created_at: new Date('2026-12-15T19:20:00Z'),
        },
      ])
      .returning('id')
      .execute();
    const item = await createInventoryItem(db, account, {
      title: 'Invented coat',
      ownership: 'client',
      client_id: jane?.id ?? '',
      client_code: 'JR001',
    });
    const sale = await db
      .insertInto('sale')
      .values({
        account_id: account,
        marketplace: 'depop',
        external_order_id: 'invented-order-1',
        sold_at: new Date('2026-12-03T15:00:00Z'),
        shipping_charged_cents: 0,
        detection_source: 'history',
        status: 'confirmed',
        confirmed_at: new Date('2026-12-03T15:00:00Z'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('sale_item')
      .values({
        account_id: account,
        sale_id: sale.id,
        marketplace: 'depop',
        item_id: item.id,
        sale_price_cents: 100_00,
      })
      .execute();
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(() => {
    output = '';
    const chunks: string[] = [];
    logger = createLogger({
      service: 'admin',
      level: 'info',
      destination: new Writable({
        write(chunk: Buffer, _encoding, callback) {
          chunks.push(chunk.toString());
          callback();
        },
      }),
    });
    logged = () =>
      chunks
        .join('')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
  });

  async function run(argv: string[]): Promise<string> {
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

  const list = () => run(['client-sales-from', 'list', '--account', account]);

  it('lists each client by number with the moment its sales count from', async () => {
    expect(await list()).toBe(
      [
        'Client  Sales count from         Moment (UTC)',
        '1       the moment it was added  2026-12-15T19:18:00.000Z',
        '2       the moment it was added  2026-12-15T19:20:00.000Z',
        '',
      ].join('\n'),
    );
    expect(await run(['client-sales-from', 'list', '--account', MISSING_ACCOUNT])).toContain(
      'This account has no clients.',
    );
  });

  it('moves one client to a day on the seller calendar, says what changed in counts, and records it', async () => {
    const moved = await run([
      'client-sales-from',
      'set',
      '--account',
      account,
      '--client',
      '1',
      '--day',
      '2026-12-01',
      '--time-zone',
      'America/New_York',
      ...who,
    ]);
    expect(moved).toBe(
      [
        'Client 1: sales count from 2026-12-01 (2026-12-01T05:00:00.000Z), ' +
          'was the moment it was added (2026-12-15T19:18:00.000Z).',
        'Sold items that count for the client: 1, was 0.',
        '',
      ].join('\n'),
    );
    expect(logged()).toMatchObject([
      {
        event: 'client_sales_from_changed',
        accountId: account,
        clientNumber: 1,
        from: null,
        to: '2026-12-01',
        salesCountedBefore: 0,
        salesCountedAfter: 1,
        actor: 'ops-alice',
        reason: 'the seller asked',
      },
    ]);
    const records = await db
      .selectFrom('audit_log')
      .select('changes')
      .where('account_id', '=', account)
      .where('action', '=', 'client.sales_count_from_changed')
      .execute();
    expect(records).toEqual([
      {
        changes: {
          clientNumber: 1,
          from: null,
          to: '2026-12-01',
          actor: 'ops-alice',
          reason: 'the seller asked',
        },
      },
    ]);
    // Only that client moved.
    output = '';
    expect(await list()).toBe(
      [
        'Client  Sales count from         Moment (UTC)',
        '1       2026-12-01               2026-12-01T05:00:00.000Z',
        '2       the moment it was added  2026-12-15T19:20:00.000Z',
        '',
      ].join('\n'),
    );
    // Nothing printed or logged names a client, an item, or a code.
    expect(`${moved}${output}${JSON.stringify(logged())}`).not.toMatch(/Jane|Sam|JR001|coat/);
  });

  it('puts it back to the moment the client was added', async () => {
    const back = await run([
      'client-sales-from',
      'set',
      '--account',
      account,
      '--client',
      '1',
      '--when-added',
      ...who,
    ]);
    expect(back).toContain(
      'Client 1: sales count from the moment it was added (2026-12-15T19:18:00.000Z), ' +
        'was 2026-12-01 (2026-12-01T05:00:00.000Z).',
    );
    expect(back).toContain('Sold items that count for the client: 0, was 1.');
  });

  it('refuses in words, and changes nothing', async () => {
    const set = (...more: string[]) =>
      run(['client-sales-from', 'set', '--account', account, ...more, ...who]);
    await expect(
      set('--client', '9', '--day', '2026-12-01', '--time-zone', 'America/New_York'),
    ).rejects.toThrow(new CommandError('This account has no client 9.'));
    await expect(
      set('--client', '2', '--day', '2026-02-30', '--time-zone', 'America/New_York'),
    ).rejects.toThrow(new CommandError('2026-02-30 is not a day written YYYY-MM-DD.'));
    await expect(
      set('--client', '2', '--day', '2026-12-01', '--time-zone', 'Mars/Olympus'),
    ).rejects.toThrow(new CommandError('Mars/Olympus is not a time zone Listora knows.'));
    output = '';
    expect(await list()).toContain('2       the moment it was added  2026-12-15T19:20:00.000Z');
    expect(logged()).toEqual([]);
  });
});
