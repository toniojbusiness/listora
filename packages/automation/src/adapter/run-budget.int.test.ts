/**
 * Who may use which part of a seller's runs (run-budget.ts), on real Postgres: how far each use
 * may fill the hour and the day, and which use each run is, from what Listora recorded of the
 * work it belongs to.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createInventoryItem,
  type AutomationRunPurpose,
  type Db,
  type OperationKind,
  type OperationOrigin,
  type SaleCheckReason,
  type SaleCheckRunKind,
} from '@listora/db';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';

import { DEFAULT_LIMITS } from '../profiles.ts';
import { rateLimitWait, runUseOf, type RunUse } from './run-budget.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const USES: readonly RunUse[] = ['after_sale', 'seller', 'background'];

describe('who may use which part of a seller’s runs (real Postgres)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let accountId: string;
  let connectionId: string;

  beforeAll(async () => {
    database = await createMigratedDatabase('run_budget');
    db = database.db;
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    accountId = await insertAccount(db);
    ({ id: connectionId } = await db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        mode: 'automation',
        status: 'connected',
        token_ciphertext: Buffer.from('sealed session'),
      })
      .returning('id')
      .executeTakeFirstOrThrow());
  });

  const key = () => ({ accountId, connectionId });

  /** `count` runs of the connection, the newest `newestMinutesAgo`, each a minute before the next. */
  async function ran(
    count: number,
    newestMinutesAgo: number,
    options: { continuesSession?: boolean } = {},
  ): Promise<void> {
    for (let run = 0; run < count; run += 1) {
      await db
        .insertInto('automation_run')
        .values({
          account_id: accountId,
          connection_id: connectionId,
          marketplace: 'depop',
          purpose: 'import',
          script: 'list listings',
          started_at: sql<Date>`now() - make_interval(mins => ${newestMinutesAgo + run})`,
          continues_session: options.continuesSession ?? false,
        })
        .execute();
    }
  }

  const waits = async () =>
    Object.fromEntries(
      await Promise.all(
        USES.map(async (use) => [use, await rateLimitWait(db, key(), DEFAULT_LIMITS, use)]),
      ),
    ) as Record<RunUse, number | null>;

  it('lets every use run while the hour has room under the reserve', async () => {
    await ran(26, 1);
    expect(await waits()).toEqual({ after_sale: null, seller: null, background: null });
  });

  it('holds background work back for the last 3 runs of the hour, until one of the 27 before ages out', async () => {
    // 27 runs, the newest a minute ago and the oldest 27 minutes ago.
    await ran(27, 1);
    const held = await waits();
    expect(held).toMatchObject({ after_sale: null, seller: null });
    // The oldest of them leaves the hour in 33 minutes.
    expect(held.background).toBeGreaterThan(32 * MINUTE);
    expect(held.background).toBeLessThanOrEqual(33 * MINUTE);

    // The delist after a sale and the seller's own runs use them: at 29 they still run.
    await ran(2, 0);
    expect(await waits()).toMatchObject({ after_sale: null, seller: null });
  });

  it('holds every use back at the limit itself, which is what it was', async () => {
    await ran(30, 1);
    const held = await waits();
    // The oldest of the 30 leaves the hour in 30 minutes; background work needs four to leave.
    for (const use of ['after_sale', 'seller'] as const) {
      expect(held[use]).toBeGreaterThan(29 * MINUTE);
      expect(held[use]).toBeLessThanOrEqual(30 * MINUTE);
    }
    expect(held.background).toBeGreaterThan(32 * MINUTE);
    expect(held.background).toBeLessThanOrEqual(33 * MINUTE);
  });

  it('does not count a call that continues a session, for any use', async () => {
    await ran(26, 1);
    await ran(10, 1, { continuesSession: true });
    expect(await waits()).toEqual({ after_sale: null, seller: null, background: null });
  });

  it('keeps the last 20 runs of the day from background work too', async () => {
    // 180 runs earlier today, none in the last hour: the newest two hours ago.
    await ran(180, 120);
    const held = await waits();
    expect(held).toMatchObject({ after_sale: null, seller: null });
    // The oldest of them leaves the day once it is 24 hours old: it is 2 h 59 min + 2 h old.
    expect(held.background).toBeGreaterThan(19 * HOUR);
    expect(held.background).toBeLessThanOrEqual(19 * HOUR + 2 * MINUTE);

    await ran(20, 61);
    const full = await waits();
    expect(full.after_sale).not.toBeNull();
    expect(full.seller).not.toBeNull();
    expect(full.background).not.toBeNull();
  });

  async function operationOf(origin: OperationOrigin, kind: OperationKind): Promise<string> {
    const item = await createInventoryItem(db, accountId, { title: 'Trucker jacket' });
    const listing = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: item.id,
        marketplace: 'depop',
        connection_id: connectionId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const operation = await db
      .insertInto('marketplace_operation')
      .values({
        account_id: accountId,
        listing_id: listing.id,
        kind,
        idempotency_key: crypto.randomUUID(),
        desired: sql`'{}'::jsonb`,
        // A publish carries the content it posts; no other kind here does.
        ...(kind === 'create' ? { content: sql`'{}'::jsonb` } : {}),
        origin,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return operation.id;
  }

  const useOf = (purpose: AutomationRunPurpose, operationId: string | null = null) =>
    runUseOf(db, key(), { purpose, operationId });

  it('knows a step of the delist after a sale, of a change of the seller’s, and of Listora’s own', async () => {
    expect(await useOf('operation', await operationOf('auto_delist', 'end'))).toBe('after_sale');
    expect(await useOf('operation', await operationOf('auto_delist', 'mark_sold'))).toBe(
      'after_sale',
    );
    expect(await useOf('operation', await operationOf('user', 'end'))).toBe('seller');
    expect(await useOf('operation', await operationOf('user', 'create'))).toBe('seller');
    expect(await useOf('operation', await operationOf('user', 'price'))).toBe('seller');
    expect(await useOf('operation', await operationOf('auto_refresh', 'refresh'))).toBe(
      'background',
    );
    expect(await useOf('operation', await operationOf('reprice_rule', 'price'))).toBe('background');
    // A run of an operation it cannot find is the seller's, as every run was before.
    expect(await useOf('operation', crypto.randomUUID())).toBe('seller');
    expect(await useOf('operation')).toBe('seller');
  });

  it('never takes another account’s operation for its own', async () => {
    const theirs = await operationOf('auto_delist', 'end');
    const other = await insertAccount(db);
    expect(
      await runUseOf(
        db,
        { accountId: other, connectionId },
        { purpose: 'operation', operationId: theirs },
      ),
    ).toBe('seller');
  });

  async function saleCheckUnderWay(
    kind: SaleCheckRunKind,
    reason: SaleCheckReason | null,
  ): Promise<void> {
    await db
      .updateTable('sale_check_run')
      .set({ finished_at: sql<Date>`now()`, outcome: 'failed', error_code: 'interrupted' })
      .where('account_id', '=', accountId)
      .where('finished_at', 'is', null)
      .execute();
    await db
      .insertInto('sale_check_run')
      .values({
        account_id: accountId,
        connection_id: connectionId,
        marketplace: 'depop',
        kind,
        reason,
        host: 'phone',
      })
      .execute();
  }

  it('knows a sale check on the timer from one the seller, a sale email, or an offer asked for', async () => {
    const uses: Record<string, RunUse> = {};
    for (const reason of ['scheduled', 'retry', 'sync', 'email', 'offer', 'linked'] as const) {
      await saleCheckUnderWay('scheduled', reason);
      uses[reason] = await useOf('sale_check');
    }
    expect(uses).toEqual({
      scheduled: 'background',
      retry: 'background',
      sync: 'seller',
      email: 'seller',
      offer: 'seller',
      linked: 'seller',
    });
    // A read of the sold history decides nothing.
    await saleCheckUnderWay('history', null);
    expect(await useOf('sale_check')).toBe('background');
  });

  it('takes a sale check with no record under way for the seller’s, as before', async () => {
    expect(await useOf('sale_check')).toBe('seller');
    await saleCheckUnderWay('scheduled', 'scheduled');
    await db
      .updateTable('sale_check_run')
      .set({ finished_at: sql<Date>`now()`, outcome: 'failed', error_code: 'interrupted' })
      .where('account_id', '=', accountId)
      .execute();
    expect(await useOf('sale_check')).toBe('seller');
  });

  it('counts the pages of a listing read as background work, and the reads the seller waits for as theirs', async () => {
    expect(await useOf('import')).toBe('background');
    for (const purpose of ['health', 'label_read', 'offer_check', 'offer_response'] as const) {
      expect(await useOf(purpose), purpose).toBe('seller');
    }
  });
});
