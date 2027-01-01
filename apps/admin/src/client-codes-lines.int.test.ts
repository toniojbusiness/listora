/**
 * `client-codes listings` and `client-codes set-listing-codes` on real Postgres
 * (docs/features/clients.md, "Listings whose stored code is not their item's"): six garments
 * whose items have 9 to 14 while the listings Listora holds for them, on two shops, still store
 * 15 to 20. The read says how each listing came to be, in kinds, numbers, and times; the step
 * sets each listing's stored code to its own item's code and touches nothing else, and without
 * `--confirm` it writes nothing. Every client, item, and listing is invented.
 */
import {
  clientCodeHolders,
  createInventoryItem,
  jsonb,
  type Db,
  type ListingStatus,
} from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { CommandError, runCommand } from './commands.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

const TITLE = 'Invented corduroy overshirt';
const TEXT = 'Invented text of a listing, worn twice.';
const who = ['--actor', 'ops-alice', '--reason', 'the seller asked'];

describe('client-codes listings and set-listing-codes (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  let vale: string;
  /** Item ids by the code they have. */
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
    stored: string,
    more: { status?: ListingStatus; shopId?: boolean; read?: string | null } = {},
  ): Promise<string> {
    const row = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: account,
        item_id: itemId,
        marketplace,
        status: more.status ?? 'active',
        external_listing_id:
          more.shopId === false ? null : `invented-${marketplace}-${stored}-${itemId}`,
        external_sku: stored,
        title: TITLE,
        description: TEXT,
        price_cents: 4321,
        created_at: new Date('2026-12-10T08:00:00Z'),
        ...(more.read === undefined || more.read === null
          ? {}
          : {
              remote_snapshot: jsonb({ title: TITLE, description: more.read }),
              last_verified_at: new Date('2026-12-16T20:00:00Z'),
            }),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const code = (number: number) => `KV${String(number).padStart(3, '0')}`;

  beforeAll(async () => {
    database = await migratedDatabase('admin_client_code_lines');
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
    const poe = clients[0]?.id ?? '';
    vale = clients[1]?.id ?? '';
    // Eight items whose listings store their own code, or that have none.
    for (let number = 1; number <= 8; number += 1) {
      const id = await item(vale, code(number));
      if (number <= 3) await listing(id, 'poshmark', code(number), { read: TEXT });
    }
    // Six garments with 9 to 14 whose listings on both shops still store 15 to 20.
    for (let number = 9; number <= 14; number += 1) await item(vale, code(number));
    const of = (number: number) => items.get(code(number)) ?? '';
    const named = (number: number) => `${TEXT}\n\n${code(number)}`;
    // Depop: the shop's text names the item's code for 9 and 10; another code for 11; no code
    // for 12; and 13 and 14 were never read (they have no id on the shop).
    const posted = await listing(of(9), 'depop', code(15), { read: named(9) });
    await listing(of(10), 'depop', code(16), { read: named(10) });
    await listing(of(11), 'depop', code(17), { read: named(99) });
    await listing(of(12), 'depop', code(18), { read: TEXT });
    await listing(of(13), 'depop', code(19), { shopId: false });
    await listing(of(14), 'depop', code(20), { shopId: false });
    // Poshmark: the shop's text names the code for 9; Listora posted 10's from the item; the
    // history of 11's item shows it had 17; nothing ties 12's; 13's and 14's history has it.
    await listing(of(9), 'poshmark', code(15), { read: named(9) });
    const fromItem = await listing(of(10), 'poshmark', code(16), { read: TEXT });
    for (const number of [11, 12, 13, 14]) {
      await listing(of(number), 'poshmark', code(number + 6), { read: TEXT });
    }
    for (const number of [11, 13, 14]) {
      await db
        .insertInto('audit_log')
        .values({
          account_id: account,
          item_id: of(number),
          actor_kind: 'user',
          action: 'item.code_changed',
          changes: jsonb({ clientCode: { from: code(number + 6), to: code(number) } }),
          created_at: new Date('2026-12-12T09:00:00Z'),
        })
        .execute();
    }
    for (const [listingId, key] of [
      [posted, 'invented-create-1'],
      [fromItem, 'invented-create-2'],
    ] as const) {
      await db
        .insertInto('marketplace_operation')
        .values({
          account_id: account,
          listing_id: listingId,
          kind: 'create',
          status: 'succeeded',
          success_evidence: 'read_back',
          origin: 'user',
          idempotency_key: key,
          desired: jsonb({}),
          content: jsonb({}),
          created_at: new Date('2026-12-10T08:00:05Z'),
        })
        .execute();
    }
    // A draft that was never posted follows its item's code by itself: not one of these.
    await listing(items.get(code(10)) ?? '', 'mercari', code(30), {
      status: 'draft',
      shopId: false,
    });
    // A listing that stores a code another item has may be that item's: left as it is.
    await listing(await item(vale, code(21)), 'depop', code(3));
    // A listing with a change under way is left as it is.
    const busy = await listing(await item(vale, code(22)), 'depop', code(31));
    await db
      .insertInto('marketplace_operation')
      .values({
        account_id: account,
        listing_id: busy,
        kind: 'revise',
        status: 'queued',
        origin: 'user',
        idempotency_key: 'invented-revise-1',
        desired: jsonb({}),
        content: jsonb({}),
      })
      .execute();
    // Another client's listing is not read.
    await listing(await item(poe, 'SP001'), 'depop', 'SP007');
  });

  afterAll(async () => {
    await database.close();
  });

  /** Every row of the tables the step could touch, whole. */
  async function snapshot() {
    const rows = (
      table:
        'client' | 'inventory_item' | 'marketplace_listing' | 'marketplace_operation' | 'audit_log',
    ) => db.selectFrom(table).selectAll().orderBy('id').execute();
    return {
      clients: await rows('client'),
      items: await rows('inventory_item'),
      listings: await rows('marketplace_listing'),
      operations: await rows('marketplace_operation'),
      history: await rows('audit_log'),
    };
  }

  const heldByListingsOnly = async () =>
    (await clientCodeHolders(db, account, { id: vale, code_letters: 'KV' }))
      .filter((holder) => holder.held === 'listing')
      .map((holder) => holder.number);

  const shopText = "the shop's text at the last read names the item's code";
  const hadCode =
    "the item's history shows it had the code the listing stores, so the listing went up as this item";
  const row = (number: number, shop: 'Depop' | 'Poshmark', id: boolean, stored = number + 6) =>
    `code ${String(number)}  ${shop} listing (active, ${id ? 'with its id on the shop' : 'with no id on the shop'}), stored code ${String(stored)}`;
  /** Each listing in the plan's order: whether it passes, and why. */
  const table: [line: string, pass: boolean, why: string][] = [
    [row(9, 'Depop', true), true, shopText],
    [row(9, 'Poshmark', true), true, shopText],
    [row(10, 'Depop', true), true, shopText],
    [row(10, 'Poshmark', true), true, 'Listora posted this listing from this item'],
    [
      row(11, 'Depop', true),
      false,
      "the shop's text at the last read names another code, number 99",
    ],
    [row(11, 'Poshmark', true), true, hadCode],
    [row(12, 'Depop', true), false, "the shop's text at the last read names no code"],
    [
      row(12, 'Poshmark', true),
      false,
      "the shop's text at the last read names no code, Listora did not post it on this server, and the item's history never shows the stored code",
    ],
    [row(13, 'Depop', false), false, 'no read of the listing on the shop is kept'],
    [row(13, 'Poshmark', true), true, hadCode],
    [row(14, 'Depop', false), false, 'no read of the listing on the shop is kept'],
    [row(14, 'Poshmark', true), true, hadCode],
    [row(21, 'Depop', true, 3), false, "an item has that code, so the listing may be that item's"],
    [row(22, 'Depop', true, 31), false, 'a change of the listing is under way'],
  ];
  const lines = (confirmed: boolean) =>
    table.map(([line, pass, why], index) => {
      const number = [9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 21, 22][index] ?? 0;
      return pass
        ? `  PASS  ${line} -> ${String(number)}${confirmed ? '' : ' (not changed yet)'}: ${why}`
        : `  FAIL  ${line}, left as it is: ${why}`;
    });

  it('listings says how each listing came to be and what was read of it, in kinds, numbers, and times', async () => {
    const before = await snapshot();
    const output = await run('client-codes', 'listings', '--account', account, '--client', '2');
    const blocks = output.trimEnd().split('\n\n');
    expect(blocks).toHaveLength(15);
    expect(blocks[0]).toBe(`Account ${account}, Client 2`);
    // The Depop listing Listora posted, and its Poshmark twin, which was read.
    expect(blocks[1]?.split('\n')).toEqual([
      'Depop listing of the item with code number 9, stored code 15:',
      '  active, with its id on the shop, on no linked shop',
      expect.stringMatching(
        /^ {2}row made 2026-12-10T08:00:00\.000Z, with \d+ other listings in the same second; listed not recorded; row last changed /,
      ) as string,
      '  last read 2026-12-16T20:00:00.000Z; a read is kept: yes; the stored text is what that read showed: no',
      '  the stored code is in the stored text: no; in the text of the kept read: no',
      '  changes Listora made on the shop for it:',
      '    2026-12-10T08:00:05.000Z  create  succeeded  by user  proof: read_back',
      '  imports that named it: none',
      "  its item's history of codes and listings: nothing",
    ]);
    expect(blocks[2]?.split('\n').slice(0, 6)).toEqual([
      'Poshmark listing of the item with code number 9, stored code 15:',
      '  active, with its id on the shop, on no linked shop',
      expect.stringMatching(
        /^ {2}row made 2026-12-10T08:00:00\.000Z, with \d+ other listings/,
      ) as string,
      '  last read 2026-12-16T20:00:00.000Z; a read is kept: yes; the stored text is what that read showed: no',
      '  the stored code is in the stored text: no; in the text of the kept read: no',
      '  changes Listora made on the shop for it: none on this server',
    ]);
    // No title, text, name, price, or letters, as text and as JSON.
    const json = await run('client-codes', 'listings', '--letters', 'kv', '--json');
    for (const printed of [output, json]) {
      for (const secret of [TITLE, TEXT, 'Invented', 'Vale', 'Kai', 'Poe', '4321']) {
        expect(printed).not.toContain(secret);
      }
      expect(printed).not.toMatch(/\b(KV|SP)\b|[A-Z]{2,4}[0-9]{3}/);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('items says how each item from a code number on came to be, in kinds, numbers, and times', async () => {
    const before = await snapshot();
    const output = await run(
      'client-codes',
      'items',
      '--account',
      account,
      '--client',
      '2',
      '--from',
      '10',
    );
    const blocks = output.trimEnd().split('\n\n');
    // The items with 10 to 14, 21, and 22.
    expect(blocks).toHaveLength(8);
    expect(blocks[1]?.split('\n')).toEqual([
      expect.stringMatching(/^The item with code number 10 \(listed\), made \d{4}-/) as string,
      '  Depop listing, active, with its id on the shop, stored code 16, row made 2026-12-10T08:00:00.000Z',
      '  Poshmark listing, active, with its id on the shop, stored code 16, row made 2026-12-10T08:00:00.000Z',
      '    2026-12-10T08:00:05.000Z  create  succeeded  proof: read_back',
      '  Mercari listing, draft, with no id on the shop, stored code 30, row made 2026-12-10T08:00:00.000Z',
    ]);
    expect(blocks[2]?.split('\n').slice(0, 2)).toEqual([
      expect.stringMatching(/^The item with code number 11 \(listed\), made /) as string,
      '  2026-12-12T09:00:00.000Z  item.code_changed  by user  from 17, to 11',
    ]);
    const json = await run(
      'client-codes',
      'items',
      '--account',
      account,
      '--client',
      '2',
      '--json',
    );
    for (const printed of [output, json]) {
      for (const secret of [TITLE, TEXT, 'Invented', 'Vale', 'Kai', 'Poe', '4321']) {
        expect(printed).not.toContain(secret);
      }
      expect(printed).not.toMatch(/\b(KV|SP)\b|[A-Z]{2,4}[0-9]{3}/);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('without --confirm it says for each listing whether it is proven and what it would do, and writes nothing', async () => {
    const before = await snapshot();
    const output = await run(
      'client-codes',
      'set-listing-codes',
      '--account',
      account,
      '--client',
      '2',
      ...who,
    );
    expect(output).toBe(
      [
        `Account ${account}, Client 2`,
        ...lines(false),
        'Nothing was changed. With --confirm, 7 would change and 7 would be left as they are. Next code number now: 23.',
        '',
      ].join('\n'),
    );
    expect(await heldByListingsOnly()).toEqual([
      15, 15, 16, 16, 17, 17, 18, 18, 19, 19, 20, 20, 30, 31,
    ]);
    expect(await snapshot()).toEqual(before);
  });

  it("with --confirm each listing proven to be its item's garment stores its item's code; what is not proven and everything else stays", async () => {
    const before = await snapshot();
    const output = await run(
      'client-codes',
      'set-listing-codes',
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
        ...lines(true),
        'Changed: 7. Left as they are: 7. Next code number: 23, was 23.',
        '',
      ].join('\n'),
    );
    const after = await snapshot();
    // No client, no item, and no change on a shop.
    expect(after.clients).toEqual(before.clients);
    expect(after.items).toEqual(before.items);
    expect(after.operations).toEqual(before.operations);
    // The seven proven listings changed, and of each only the stored code (and the row's time).
    const changed = after.listings.filter(
      (row, index) => JSON.stringify(row) !== JSON.stringify(before.listings[index]),
    );
    expect(changed).toHaveLength(7);
    for (const row of changed) {
      const was = before.listings.find((listing) => listing.id === row.id);
      const own = after.items.find((entry) => entry.id === row.item_id);
      expect(row.external_sku).toBe(own?.client_code);
      expect(['depop', 'poshmark']).toContain(row.marketplace);
      expect({ ...row, external_sku: null, updated_at: null }).toEqual({
        ...was,
        external_sku: null,
        updated_at: null,
      });
    }
    // 15 and 16 are no listing's any more. What was not proven still stores its code, and the
    // draft never posted and the listing with a change under way are as they were.
    expect(await heldByListingsOnly()).toEqual([17, 18, 18, 19, 20, 30, 31]);
    // Each change is in its item's history, with who asked and why; nothing else was added.
    const added = after.history.slice(before.history.length);
    expect(after.history.slice(0, before.history.length)).toEqual(before.history);
    expect(added).toHaveLength(7);
    expect(added[0]).toMatchObject({
      item_id: items.get(code(9)),
      actor_kind: 'system',
      action: 'listing.code_line_set',
      changes: {
        marketplace: 'depop',
        codeLine: { from: code(15), to: code(9) },
        by: 'operator',
        actor: 'ops-alice',
        reason: 'the seller asked',
      },
    });

    // Run again, there is nothing left to change, and nothing is written.
    const again = await run(
      'client-codes',
      'set-listing-codes',
      '--account',
      account,
      '--client',
      '2',
      ...who,
      '--confirm',
    );
    expect(again).toBe(
      [
        `Account ${account}, Client 2`,
        ...lines(true).filter((line) => line.startsWith('  FAIL')),
        'Changed: 0. Left as they are: 7. Next code number: 23, was 23.',
        '',
      ].join('\n'),
    );
    expect(await snapshot()).toEqual(after);
  });

  it('needs an account, a client, and who asks and why', async () => {
    const step = ['client-codes', 'set-listing-codes'];
    expect(() => parseCommand([...step, '--client', '2', ...who])).toThrow('--account is required');
    expect(() => parseCommand([...step, '--account', account, ...who])).toThrow(
      '--client is required',
    );
    expect(() => parseCommand([...step, '--account', account, '--client', '2'])).toThrow(
      '--actor is required',
    );
    expect(() => parseCommand(['client-codes', 'rename', '--letters', 'KV'])).toThrow(
      'client-codes takes listings, items, or set-listing-codes, or neither',
    );
    await expect(
      run(...step, '--account', account, '--client', '9', ...who, '--confirm'),
    ).rejects.toThrow(CommandError);
  });
});
