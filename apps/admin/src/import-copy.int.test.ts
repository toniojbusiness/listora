/**
 * `admin import-copy` on real Postgres (docs/features/account-import.md, Running it): the
 * command queues the job and reads its outcome; the job itself runs here as the worker runs it.
 * The copy is invented at test time, and no line the command prints holds a value of it.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { accountImportJobKey, runAccountImport } from '@listora/account-import';
import {
  createEmptyAccount,
  inventCopy,
  inventRunId,
  stageCopy,
} from '@listora/account-import/testing';
import { createInventoryItem, type Db } from '@listora/db';
import { createMigratedDatabase, type MigratedDatabase } from '@listora/db/testing';
import { createLogger } from '@listora/shared';
import { LocalDiskStorage } from '@listora/storage';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { CommandError, runCommand } from './commands.ts';

const logger = createLogger({ service: 'admin-test', level: 'silent' });

describe('admin import-copy (real Postgres and local storage)', () => {
  let database: MigratedDatabase;
  let db: Db;
  let rootDir: string;
  let storage: LocalDiskStorage;

  beforeAll(async () => {
    database = await createMigratedDatabase('admin_import', { jobQueue: true });
    db = database.db;
    rootDir = await mkdtemp(join(tmpdir(), 'listora-admin-import-'));
    storage = new LocalDiskStorage({
      rootDir,
      baseUrl: 'http://127.0.0.1:3000',
      signingSecret: 'admin-import-test-secret-0123456789abcd',
    });
  });

  afterAll(async () => {
    await database.close();
    if (rootDir) await rm(rootDir, { recursive: true, force: true });
  });

  async function admin(...argv: string[]): Promise<string> {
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

  /** The queued job of a run, run the way the worker runs it, then taken off the queue. */
  async function work(runId: string): Promise<void> {
    const job = await sql<{ payload: unknown }>`
      select payload from graphile_worker._private_jobs where key = ${accountImportJobKey(runId)}
    `.execute(db);
    const payload = job.rows[0]?.payload as Parameters<typeof runAccountImport>[1];
    const noJobs = { enqueue: () => Promise.resolve() };
    await runAccountImport({ db, storage, logger, photoJobs: noJobs }, payload);
    await sql`
      delete from graphile_worker._private_jobs where key = ${accountImportJobKey(runId)}
    `.execute(db);
  }

  it('queues a check, then a load, and shows each outcome in counts only', async () => {
    const invented = await inventCopy();
    const runId = inventRunId();
    await stageCopy(storage, runId, invented.files);
    const { accountId } = await createEmptyAccount(db);
    const run = ['--run', runId, '--account', accountId];

    const queued = await admin('import-copy', 'check', ...run);
    expect(queued).toContain(`Queued the check of run ${runId} for account ${accountId}.`);
    const waiting = await admin('import-copy', 'status', ...run);
    expect(waiting).toContain('Job: waiting, tries so far 0');
    expect(waiting).toContain('Nothing recorded for this run yet.');

    await work(runId);
    const checked = await admin('import-copy', 'status', ...run);
    expect(checked).toContain('Job: no job of this run waits');
    expect(checked).toContain('CHECKED: the copy can be loaded');
    expect(checked).toMatch(/items\s+8\s+8\s+ok/);
    expect(checked).toMatch(/sale items\s+5\s+5\s+ok/);
    expect(checked).toContain(
      'was on, arrives switched off: listing refresh, relisting to refresh, 1 price drop rules, the refresh cadence of 1 items',
    );
    expect(checked).toContain('not loaded: 3 marketplace actions');
    expect(checked).toMatch(/items\s+0\n/);

    await admin('import-copy', 'load', ...run, '--manifest', invented.manifestSha256);
    await work(runId);
    const loaded = await admin('import-copy', 'status', ...run);
    expect(loaded).toContain('LOADED: the account held the whole copy, to the cent');
    expect(loaded).toMatch(
      /Kind\s+Loaded\nitems\s+8\nphotos\s+6\nlistings\s+6\nsales\s+4\nitems sold\s+5\nfee lines\s+2\n/,
    );
    expect(loaded).toMatch(/items\s+8 \(3 listed, 1 ready, 3 shipped, 1 sold\)/);
    expect(loaded).toMatch(/items in To sort\s+8\n/);
    expect(loaded).toMatch(/clients\s+0\n/);
    expect(loaded).toMatch(/pickups\s+0\n/);
    expect(loaded).toMatch(/photos\s+6 \(6 processing\)/);
    expect(loaded).toMatch(/listings\s+6 \(5 with a marketplace id\)/);
    expect(loaded).toMatch(/sales\s+4 \(3 stand\)/);
    expect(loaded).toMatch(/items sold\s+5 \(4 in sales that stand\)/);
    expect(loaded).toMatch(/hauls\s+1 \(3 items in them\)/);
    expect(loaded).toMatch(/items with a cost\s+4\n/);

    // Nothing of the copy but counts: no title, name, code, order number, or amount of money.
    const json = await admin('import-copy', 'status', ...run, '--json');
    for (const text of [checked, loaded, json]) {
      expect(text).not.toMatch(/Invented|Northwind|IV-0|INV-ORDER|example\.com/);
      expect(text).not.toMatch(/Cents|\$\d|\d+\.\d\d\b/);
    }
    expect(JSON.parse(json)).toMatchObject({
      job: null,
      account: { counts: { items: 8, photos: 6 }, itemsToSort: 8, salesThatStand: 3, itemsSold: 4 },
    });
  });

  it('shows why a load was refused', async () => {
    const invented = await inventCopy();
    const runId = inventRunId();
    await stageCopy(storage, runId, invented.files);
    const { accountId } = await createEmptyAccount(db);
    await createInventoryItem(db, accountId);
    await admin('import-copy', 'load', '--run', runId, '--account', accountId);
    await work(runId);
    const status = await admin('import-copy', 'status', '--run', runId, '--account', accountId);
    expect(status).toContain('REFUSED (account_not_empty): nothing was loaded');
    expect(status).toContain('  - the account already has rows in inventory_item');
    expect(status).toMatch(/items\s+1 \(1 draft\)/);
  });

  it('refuses an account that does not exist before anything is queued', async () => {
    const nobody = '0190a000-0000-7000-8000-00000000dead';
    await expect(admin('import-copy', 'load', '--run', 'r1', '--account', nobody)).rejects.toThrow(
      CommandError,
    );
    const jobs = await sql<{ count: number }>`
      select count(*)::int as count from graphile_worker._private_jobs
      where key = ${accountImportJobKey('r1')}
    `.execute(db);
    expect(jobs.rows[0]?.count).toBe(0);
  });
});
