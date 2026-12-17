/**
 * Client numbers and codes against a real Postgres (docs/features/clients.md): numbers kept for
 * good, codes JR001 to JR1000 and on, unique and gapless under concurrent creates, a rollback
 * that returns its number, codes typed by hand, and the constraints that keep a client's
 * records with that client and that account.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  allocateClientCode,
  allocateClientNumber,
  ClientCodeAllocationError,
  formatClientCode,
  nextClientCodes,
} from './client-codes.ts';
import type { Db } from './database.ts';
import { createInventoryItem } from './items.ts';
import {
  createMigratedDatabase,
  expectPgError,
  insertAccount,
  PG_ERROR,
  type MigratedDatabase,
} from './test-support.ts';

async function insertClient(
  db: Db,
  accountId: string,
  letters: string,
  name = 'Jane Roe',
): Promise<string> {
  return db.transaction().execute(async (trx) => {
    const number = await allocateClientNumber(trx, accountId);
    const { id } = await trx
      .insertInto('client')
      .values({ account_id: accountId, number, name, code_letters: letters, color: 'coral' })
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  });
}

/** A client's item with the client's next code, as the API creates one. */
async function insertClientItem(db: Db, accountId: string, clientId: string): Promise<string> {
  return db.transaction().execute(async (trx) => {
    const code = await allocateClientCode(trx, accountId, clientId);
    await createInventoryItem(trx, accountId, {
      ownership: 'client',
      client_id: clientId,
      client_code: code,
    });
    return code;
  });
}

async function codesOf(db: Db, clientId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('inventory_item')
    .select('client_code')
    .where('client_id', '=', clientId)
    .orderBy('id')
    .execute();
  return rows.flatMap((row) => row.client_code ?? []);
}

describe('client numbers and codes (real Postgres)', () => {
  let database: MigratedDatabase;
  let db: Db;

  beforeAll(async () => {
    // A pool of 20 connections, so creates genuinely run concurrently and contend.
    database = await createMigratedDatabase('client_codes', { max: 20 });
    db = database.db;
  });

  afterAll(async () => {
    await database.close();
  });

  describe('client numbers', () => {
    it('numbers each account 1, 2, 3 and never gives a deleted number out again', async () => {
      const first = await insertAccount(db, 'AJ');
      const second = await insertAccount(db, 'BK');
      const jane = await insertClient(db, first, 'JR');
      const sam = await insertClient(db, first, 'SP');
      await insertClient(db, second, 'JR');

      await db.deleteFrom('client').where('id', '=', sam).execute();
      await insertClient(db, first, 'AM');

      const numbers = await db
        .selectFrom('client')
        .select(['account_id', 'code_letters', 'number'])
        .where('account_id', 'in', [first, second])
        .orderBy('account_id')
        .orderBy('number')
        .execute();
      expect(numbers).toEqual([
        { account_id: first, code_letters: 'JR', number: 1 },
        { account_id: first, code_letters: 'AM', number: 3 },
        { account_id: second, code_letters: 'JR', number: 1 },
      ]);
      expect(jane).toBeDefined();
    });

    it('returns the number when the creating transaction rolls back', async () => {
      const account = await insertAccount(db, 'RB');
      await insertClient(db, account, 'AA');
      await expect(
        db.transaction().execute(async (trx) => {
          await allocateClientNumber(trx, account);
          throw new Error('rolled back');
        }),
      ).rejects.toThrow('rolled back');
      await insertClient(db, account, 'BB');
      const numbers = await db
        .selectFrom('client')
        .select('number')
        .where('account_id', '=', account)
        .orderBy('number')
        .execute();
      expect(numbers.map((row) => row.number)).toEqual([1, 2]);
    });

    it('refuses two clients of one account with the same letters, and lets accounts share them', async () => {
      const account = await insertAccount(db, 'LT');
      const other = await insertAccount(db, 'LU');
      await insertClient(db, account, 'JR');
      await expectPgError(
        insertClient(db, account, 'JR', 'Jo Ray'),
        PG_ERROR.uniqueViolation,
        'client_account_id_code_letters_key',
      );
      await expect(insertClient(db, other, 'JR')).resolves.toBeDefined();
    });
  });

  describe('client codes', () => {
    it('counts JR001 to JR1000 and on without a gap', async () => {
      const account = await insertAccount(db, 'TH');
      const client = await insertClient(db, account, 'JR');
      const codes = await db.transaction().execute(async (trx) => {
        const given: string[] = [];
        for (let index = 0; index < 1001; index += 1) {
          const code = await allocateClientCode(trx, account, client);
          await createInventoryItem(trx, account, {
            ownership: 'client',
            client_id: client,
            client_code: code,
          });
          given.push(code);
        }
        return given;
      });
      expect(codes.slice(0, 2)).toEqual(['JR001', 'JR002']);
      expect(codes.slice(998)).toEqual(['JR999', 'JR1000', 'JR1001']);
      expect(codes).toEqual(
        Array.from({ length: 1001 }, (_, index) => formatClientCode('JR', index + 1)),
      );
    });

    it('gives 60 concurrent creates per client unique, gapless codes', async () => {
      const account = await insertAccount(db, 'CC');
      const jane = await insertClient(db, account, 'JR');
      const sam = await insertClient(db, account, 'SP');
      const codes = await Promise.all(
        Array.from({ length: 60 }, () => [
          insertClientItem(db, account, jane),
          insertClientItem(db, account, sam),
        ]).flat(),
      );
      expect(new Set(codes).size).toBe(120);
      expect([...(await codesOf(db, jane))].sort()).toEqual(
        Array.from({ length: 60 }, (_, index) => formatClientCode('JR', index + 1)),
      );
      expect([...(await codesOf(db, sam))].sort()).toEqual(
        Array.from({ length: 60 }, (_, index) => formatClientCode('SP', index + 1)),
      );
    });

    it('returns the number when the creating transaction rolls back', async () => {
      const account = await insertAccount(db, 'RC');
      const client = await insertClient(db, account, 'JR');
      await insertClientItem(db, account, client);
      await expect(
        db.transaction().execute(async (trx) => {
          await allocateClientCode(trx, account, client);
          throw new Error('rolled back');
        }),
      ).rejects.toThrow('rolled back');
      expect(await insertClientItem(db, account, client)).toBe('JR002');
    });

    it('continues after the highest code typed by hand, and leaves a lower one alone', async () => {
      const account = await insertAccount(db, 'TY');
      const client = await insertClient(db, account, 'JR');
      const typed = await createInventoryItem(db, account, {
        ownership: 'client',
        client_id: client,
        client_code: 'JR044',
      });
      expect(await insertClientItem(db, account, client)).toBe('JR045');
      await createInventoryItem(db, account, {
        ownership: 'client',
        client_id: client,
        client_code: 'JR007',
      });
      expect(await insertClientItem(db, account, client)).toBe('JR046');
      // The highest code leaves its item: the next code is that one again, and the code typed
      // far below it stays where it is.
      await db
        .updateTable('inventory_item')
        .set({ client_code: null })
        .where('client_code', '=', 'JR046')
        .execute();
      expect(await insertClientItem(db, account, client)).toBe('JR046');
      await db
        .deleteFrom('inventory_item')
        .where('client_code', 'in', ['JR045', 'JR046'])
        .execute();
      expect(typed.client_code).toBe('JR044');
      expect(await insertClientItem(db, account, client)).toBe('JR045');
    });

    it('never offers a code a listing still carries as its reference, and passes over a long run of codes in use', async () => {
      const account = await insertAccount(db, 'LR');
      const former = await insertClient(db, account, 'JR');
      // 150 codes under letters the first client then gives up: more than one run of them.
      await db.transaction().execute(async (trx) => {
        for (let index = 0; index < 150; index += 1) {
          await createInventoryItem(trx, account, {
            ownership: 'client',
            client_id: former,
            client_code: await allocateClientCode(trx, account, former),
          });
        }
      });
      await db
        .updateTable('client')
        .set({ code_letters: 'JRO' })
        .where('id', '=', former)
        .execute();
      const next = await insertClient(db, account, 'JR', 'Jo Ray');
      const clients = [
        { id: former, code_letters: 'JRO' },
        { id: next, code_letters: 'JR' },
      ];
      expect([...(await nextClientCodes(db, account, clients))]).toEqual([
        [former, 'JRO151'],
        [next, 'JR151'],
      ]);
      // A listing that was posted as JR151 and whose item has no code now: its line stays on
      // the marketplace, so the code is not given to another item.
      const own = await createInventoryItem(db, account, { ownership: 'own' });
      await db
        .insertInto('marketplace_listing')
        .values({
          account_id: account,
          item_id: own.id,
          marketplace: 'poshmark',
          status: 'active',
          external_listing_id: 'posted-1',
          external_sku: 'JR151',
        })
        .execute();
      expect((await nextClientCodes(db, account, clients)).get(next)).toBe('JR152');
      expect(await insertClientItem(db, account, next)).toBe('JR152');
      // Another account's items and listings are no one's business here.
      const other = await insertAccount(db, 'LS');
      const theirs = await insertClient(db, other, 'JR');
      expect(
        (await nextClientCodes(db, other, [{ id: theirs, code_letters: 'JR' }])).get(theirs),
      ).toBe('JR001');
    });

    it('offers no code once the last number is on an item', async () => {
      const account = await insertAccount(db, 'MX');
      const client = await insertClient(db, account, 'JR');
      await createInventoryItem(db, account, {
        ownership: 'client',
        client_id: client,
        client_code: 'JR999998',
      });
      expect(await insertClientItem(db, account, client)).toBe('JR999999');
      expect(
        (await nextClientCodes(db, account, [{ id: client, code_letters: 'JR' }])).has(client),
      ).toBe(false);
      await expect(
        db.transaction().execute((trx) => allocateClientCode(trx, account, client)),
      ).rejects.toBeInstanceOf(ClientCodeAllocationError);
    });

    it('passes over a code an item already has under letters from before', async () => {
      const account = await insertAccount(db, 'PO');
      const former = await insertClient(db, account, 'JR');
      await insertClientItem(db, account, former);
      await insertClientItem(db, account, former);
      // The first client takes other letters; a new client takes JR, whose 001 and 002 exist.
      await db
        .updateTable('client')
        .set({ code_letters: 'JRO' })
        .where('id', '=', former)
        .execute();
      const next = await insertClient(db, account, 'JR', 'Jo Ray');
      expect(await insertClientItem(db, account, next)).toBe('JR003');
      expect(await insertClientItem(db, account, former)).toBe('JRO003');
    });

    it('fails for a client the account does not have', async () => {
      const account = await insertAccount(db, 'NC');
      const other = await insertAccount(db, 'ND');
      const client = await insertClient(db, other, 'JR');
      await expect(
        db.transaction().execute((trx) => allocateClientCode(trx, account, client)),
      ).rejects.toBeInstanceOf(ClientCodeAllocationError);
    });
  });

  describe('constraints', () => {
    it('keeps a code unique in its account, and lets accounts share one', async () => {
      const account = await insertAccount(db, 'UQ');
      const other = await insertAccount(db, 'UR');
      const client = await insertClient(db, account, 'JR');
      const theirs = await insertClient(db, other, 'JR');
      const item = { ownership: 'client', client_code: 'JR001' } as const;
      await createInventoryItem(db, account, { ...item, client_id: client });
      await expectPgError(
        createInventoryItem(db, account, { ...item, client_id: client }),
        PG_ERROR.uniqueViolation,
        'inventory_item_client_code_key',
      );
      await expect(
        createInventoryItem(db, other, { ...item, client_id: theirs }),
      ).resolves.toBeDefined();
    });

    it.each(['JR44', 'JR0044', 'jr044', 'J044', 'JR-044', 'ABCDE001'])(
      'rejects the code %j',
      async (code) => {
        const account = await insertAccount(db, 'FM');
        const client = await insertClient(db, account, 'JR');
        await expectPgError(
          createInventoryItem(db, account, {
            ownership: 'client',
            client_id: client,
            client_code: code,
          }),
          PG_ERROR.checkViolation,
          'inventory_item_client_code_check',
        );
      },
    );

    it("gives a client, a code, a pickup, or a returned date only to a client's item", async () => {
      const account = await insertAccount(db, 'WH');
      const client = await insertClient(db, account, 'JR');
      await expectPgError(
        createInventoryItem(db, account, { ownership: 'client' }),
        PG_ERROR.checkViolation,
        'inventory_item_client_whole',
      );
      await expectPgError(
        createInventoryItem(db, account, { ownership: 'own', client_id: client }),
        PG_ERROR.checkViolation,
        'inventory_item_client_whole',
      );
      await expectPgError(
        createInventoryItem(db, account, { ownership: 'own', client_code: 'JR001' }),
        PG_ERROR.checkViolation,
        'inventory_item_client_code_needs_client',
      );
      await expectPgError(
        createInventoryItem(db, account, { returned_on: '2026-03-01' }),
        PG_ERROR.checkViolation,
        'inventory_item_returned_needs_client',
      );
      const plain = await createInventoryItem(db, account);
      expect(plain).toMatchObject({ ownership: 'unsorted', client_id: null, client_code: null });
    });

    it("rejects another account's client, and a pickup of another client", async () => {
      const account = await insertAccount(db, 'TN');
      const other = await insertAccount(db, 'TO');
      const jane = await insertClient(db, account, 'JR');
      const sam = await insertClient(db, account, 'SP');
      const theirs = await insertClient(db, other, 'JR');
      await expectPgError(
        createInventoryItem(db, account, { ownership: 'client', client_id: theirs }),
        PG_ERROR.foreignKeyViolation,
        'inventory_item_account_id_client_id_fkey',
      );
      const pickup = await db
        .insertInto('client_pickup')
        .values({ account_id: account, client_id: sam, picked_up_on: '2026-03-01' })
        .returning('id')
        .executeTakeFirstOrThrow();
      await expectPgError(
        createInventoryItem(db, account, {
          ownership: 'client',
          client_id: jane,
          pickup_id: pickup.id,
        }),
        PG_ERROR.foreignKeyViolation,
        'inventory_item_account_id_pickup_id_client_id_fkey',
      );
      const item = await createInventoryItem(db, account, {
        ownership: 'client',
        client_id: sam,
        pickup_id: pickup.id,
      });
      expect(item.pickup_id).toBe(pickup.id);
      // A client with items stays; so does a pickup an item came in.
      await expectPgError(
        db.deleteFrom('client').where('id', '=', sam).execute(),
        PG_ERROR.foreignKeyViolation,
      );
      await expectPgError(
        db.deleteFrom('client_pickup').where('id', '=', pickup.id).execute(),
        PG_ERROR.foreignKeyViolation,
      );
    });

    it("deletes an account's clients, pickups, and counter with the account", async () => {
      const account = await insertAccount(db, 'DL');
      const client = await insertClient(db, account, 'JR');
      await db
        .insertInto('client_pickup')
        .values({ account_id: account, client_id: client, picked_up_on: '2026-03-01' })
        .execute();
      await insertClientItem(db, account, client);
      await db.deleteFrom('account').where('id', '=', account).execute();
      for (const table of ['client', 'client_pickup', 'client_sequence'] as const) {
        const rows = await db
          .selectFrom(table)
          .select('account_id')
          .where('account_id', '=', account)
          .execute();
        expect(rows, table).toEqual([]);
      }
    });
  });
});
