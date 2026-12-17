/**
 * Room for the delist after a sale (docs/features/sync.md, "Room for the delist after a sale"),
 * on the local stack as a seller's device meets it: the real API and worker processes, real
 * Postgres, the fake eBay, the fake Depop site, and the phone runtime in headless Chromium as
 * the installed app (it claims what waits for it, runs each call in its web view, and waits for
 * more, with no tap in between).
 *
 * A seller's hour on Depop fills up: the app opens, the timer reads the shop's sales and its
 * listings while it stays open until its half is used, and two Sync nows read them again. Then
 * the item she has on eBay and on Depop sells on eBay. Its Depop listing has to end now, not
 * when the hour turns: the last runs of the hour are kept for exactly that, and the delist goes
 * ahead of what else waits for the device.
 *
 * A read of her listings is one run of the hour however many pages it has
 * (docs/features/sync.md, "A read of the listings is one visit"): its first page is the run,
 * and its second follows after the pause between pages without one.
 *
 * The stack has no clock to move, so the test ages the rows the timer and the limits read
 * instead (`minutesPass`), and runs the worker's minute at once by adding its job.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';

import { AUTOMATION_DISPATCH_TASK, PHONE_RUNTIME_VERSION, reservedRuns } from '@listora/automation';
import { TestPhone } from '@listora/automation/testing';
import { addJob } from '@listora/db';

import { createListedItem, type SeededListedItem } from './seed.ts';
import { E2E_EMAIL, startLocalStack, type LocalStack } from './stack.ts';

/** Depop's runs an hour in this stack, instead of 60: an hour fills in a few reads. */
const RUNS_PER_HOUR = 14;
/** What the timer's reads may fill of it (`OPEN_APP_RUN_SHARE`). */
const TIMER_SHARE = RUNS_PER_HOUR / 2;
/** The fake Depop shows ten listings a page: a shop of two pages. */
const OTHER_LISTINGS = 12;
const WAIT_MS = 30_000;

interface CountedRun {
  purpose: string;
  operationId: string | null;
  outcome: string | null;
}

describe('room for the delist after a sale (the local stack: real API and worker, fake Depop, the phone runtime)', () => {
  let stack: LocalStack;
  let dir: string;
  let phone: TestPhone;
  let app: OpenApp;
  let accountId: string;
  let connectionId: string;
  const installationId = randomUUID();

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'listora-after-sale-'));
    stack = await startLocalStack({
      fakeAiFixturesDir: dir,
      logDir: join(dir, 'logs'),
      env: {
        AUTOMATION_DEPOP_RUNS_PER_HOUR: String(RUNS_PER_HOUR),
        // The shortest pause between two pages of a read of her listings.
        AUTOMATION_DEPOP_LIST_PAGE_GAP_MS: '2000-2000',
      },
    });
    const member = await stack.db
      .selectFrom('membership')
      .innerJoin('app_user', 'app_user.id', 'membership.user_id')
      .select('membership.account_id')
      .where('app_user.email', '=', E2E_EMAIL)
      .executeTakeFirstOrThrow();
    accountId = member.account_id;

    // Her device, signed in to Depop in the app's web view, and Depop linked on it.
    const seller = `seller_${accountId.replaceAll('-', '').slice(-12)}`;
    const cookie = stack.fakeDepop.issueSession(seller);
    for (let listing = 1; listing <= OTHER_LISTINGS; listing += 1) {
      stack.fakeDepop.seed({
        seller,
        description: `Plain tee number ${String(listing)}.`,
        priceCents: 1_000 + listing * 100,
      });
    }
    phone = await TestPhone.start([cookie]);
    await call('PUT', `/v1/devices/${installationId}`, {
      name: "Sam's iPad",
      platform: 'ios',
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    await call('POST', '/v1/marketplace-sessions/depop', {
      cookies: [{ ...cookie, sameSite: 'lax' }],
      installationId,
    });
    const connection = await stack.db
      .selectFrom('marketplace_connection')
      .select('id')
      .where('account_id', '=', accountId)
      .where('marketplace', '=', 'depop')
      .executeTakeFirstOrThrow();
    connectionId = connection.id;
    app = new OpenApp(call, phone, installationId);
    app.open();
  }, 180_000);

  afterAll(async () => {
    await app.close();
    await phone.close();
    await stack.stop();
    await rm(dir, { recursive: true, force: true });
  }, 60_000);

  /** One request to the stack's API as the signed-in seller's app. */
  async function call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${stack.apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${stack.accessToken}`,
        ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} answered ${String(response.status)}: ${text}`);
    }
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  async function waitFor<T>(
    read: () => Promise<T>,
    done: (value: T) => boolean,
    what: string,
    timeoutMs = WAIT_MS,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (done(value)) return value;
      if (app.failure !== undefined) throw app.failure;
      if (Date.now() > deadline) {
        throw new Error(`gave up waiting for ${what}; last saw ${JSON.stringify(value)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Depop's runs of the last hour that count against its limit, oldest first. */
  async function countedRuns(): Promise<CountedRun[]> {
    const runs = await stack.db
      .selectFrom('automation_run')
      .select(['purpose', 'operation_id', 'outcome'])
      .where('account_id', '=', accountId)
      .where('connection_id', '=', connectionId)
      .where('continues_session', '=', false)
      .where('started_at', '>', sql<Date>`now() - interval '1 hour'`)
      .orderBy('started_at')
      .orderBy('id')
      .execute();
    return runs.map((run) => ({
      purpose: run.purpose,
      operationId: run.operation_id,
      outcome: run.outcome,
    }));
  }

  /**
   * What waits for the device or holds a run on it, and the worker's jobs of the account due
   * now. The next page of a read of her listings counts while it waits out the pause between
   * pages (2 seconds in this stack); a page put off for a minute, because the hour has no room
   * for it, does not.
   */
  async function busy(): Promise<{ work: string[]; jobs: string[] }> {
    const work = await stack.db
      .selectFrom('phone_work')
      .select('purpose')
      .where('account_id', '=', accountId)
      .where((eb) =>
        eb.or([
          eb('due_at', '<=', sql<Date>`now()`),
          eb('lease_expires_at', '>', sql<Date>`now()`),
          eb.and([
            eb('purpose', '=', 'listing_import'),
            eb('due_at', '<=', sql<Date>`now() + interval '5 seconds'`),
          ]),
        ]),
      )
      .execute();
    const { rows } = await sql<{ identifier: string }>`
      select task.identifier
      from graphile_worker._private_jobs job
      join graphile_worker._private_tasks task on task.id = job.task_id
      where job.payload->>'accountId' = ${accountId} and job.run_at <= now()
    `.execute(stack.db);
    return {
      work: work.map((row) => row.purpose),
      jobs: rows.map((row) => row.identifier),
    };
  }

  /** Until the device and the worker have nothing left to do for the account, twice in a row. */
  async function settled(timeoutMs = WAIT_MS): Promise<void> {
    let quiet = 0;
    await waitFor(
      async () => {
        const now = await busy();
        quiet = now.work.length === 0 && now.jobs.length === 0 && app.idle ? quiet + 1 : 0;
        return now;
      },
      () => quiet >= 3,
      'the device and the worker to finish',
      timeoutMs,
    );
  }

  /**
   * Minutes go by for what decides the next read: when the shop's sales, offers, and listings
   * were last read. The runs keep their times, so they stay in the hour.
   */
  async function minutesPass(minutes: number): Promise<void> {
    const ago = sql`make_interval(mins => ${minutes})`;
    await sql`
      update sale_check_schedule set last_started_at = last_started_at - ${ago}
      where account_id = ${accountId}
    `.execute(stack.db);
    await sql`
      update offer_check set requested_at = requested_at - ${ago}
      where account_id = ${accountId}
    `.execute(stack.db);
    await sql`
      update listing_import set created_at = created_at - ${ago}
      where account_id = ${accountId}
    `.execute(stack.db);
  }

  /** The hour turns: every run so far is more than an hour old. */
  async function theHourTurns(): Promise<void> {
    await sql`
      update automation_run
      set started_at = started_at - interval '61 minutes',
          finished_at = finished_at - interval '61 minutes'
      where account_id = ${accountId}
    `.execute(stack.db);
  }

  /** The worker's minute, now: its dispatcher asks open apps for the reads that are due. */
  async function theWorkersMinute(): Promise<void> {
    const key = `test-dispatch:${randomUUID()}`;
    await addJob(stack.db, { task: AUTOMATION_DISPATCH_TASK, payload: {}, jobKey: key });
    await waitFor(
      async () => {
        const { rows } = await sql<{ id: string }>`
          select id from graphile_worker.jobs where key = ${key}
        `.execute(stack.db);
        return rows.length;
      },
      (waiting) => waiting === 0,
      "the worker's dispatch round",
    );
  }

  async function syncNow(): Promise<void> {
    await minutesPass(3);
    await call('POST', '/v1/sync');
    await settled();
  }

  const itemRows = () =>
    stack.db
      .selectFrom('inventory_item')
      .selectAll()
      .where('account_id', '=', accountId)
      .orderBy('id')
      .execute();
  const clientRows = () =>
    stack.db.selectFrom('client').selectAll().where('account_id', '=', accountId).execute();
  const listingRows = () =>
    stack.db
      .selectFrom('marketplace_listing')
      .select(['id', 'item_id', 'marketplace', 'external_listing_id', 'price_cents'])
      .where('account_id', '=', accountId)
      .orderBy('id')
      .execute();

  it('ends the Depop listing of an item that sold on eBay at once in a full hour, ahead of the read that waits for the device, and leaves every item, code and client as she set them', async () => {
    onTestFailed(() => {
      process.stderr.write(`the app ran: ${JSON.stringify(app.ran)}\n`);
    });
    // Her shop is read in (linking's check and first reads), and one item is live on eBay and
    // on Depop. She sorted it by hand: a client of hers, and the code she typed.
    await call('POST', '/v1/sync');
    await settled(120_000);
    const jacket: SeededListedItem = await createListedItem(
      { apiUrl: stack.apiUrl, accessToken: stack.accessToken },
      { title: 'Corduroy jacket', description: 'Corduroy jacket, worn twice.' },
      ['ebay', 'depop'],
    );
    const client = await call<{ id: string }>('POST', '/v1/clients', {
      name: 'Jo Roe',
      codeLetters: 'JR',
    });
    await call('POST', '/v1/item-owners', {
      itemIds: [jacket.id],
      owner: { ownership: 'client', clientId: client.id },
    });
    await call('PUT', `/v1/items/${jacket.id}/client-code`, { code: 'JR007' });
    await settled();
    const onDepop = await stack.db
      .selectFrom('marketplace_listing')
      .select(['id', 'external_listing_id'])
      .where('id', '=', jacket.listings.depop ?? '')
      .executeTakeFirstOrThrow();
    const onEbay = await stack.db
      .selectFrom('marketplace_listing')
      .select('external_listing_id')
      .where('id', '=', jacket.listings.ebay ?? '')
      .executeTakeFirstOrThrow();
    const depopSlug = onDepop.external_listing_id ?? '';
    expect(stack.fakeDepop.product(depopSlug)).toMatchObject({ status: 'ONSALE' });

    // All of that was earlier today. A new hour: she opens the app, which syncs once and reads
    // her sales, her offers, and her listings. Three runs: the two pages of her listings are
    // one visit, so one run.
    await theHourTurns();
    await syncNow();
    const opening = await countedRuns();
    expect(opening.map((run) => run.purpose).sort()).toEqual([
      'import',
      'offer_check',
      'sale_check',
    ]);
    const pagesOf = async () =>
      (
        await stack.db
          .selectFrom('automation_run')
          .select('continues_session')
          .where('account_id', '=', accountId)
          .where('connection_id', '=', connectionId)
          .where('script', '=', 'list listings')
          .where('started_at', '>', sql<Date>`now() - interval '1 hour'`)
          .orderBy('started_at')
          .orderBy('id')
          .execute()
      ).map((run) => run.continues_session);
    // Both pages were read: the first as the run, the second continuing it.
    expect(await pagesOf()).toEqual([false, true]);

    // The app stays open. Every quarter of an hour the timer reads her sales and her listings
    // again, a run each, until its half of the hour is used; then it asks for nothing more.
    for (let round = 0; round < 2; round += 1) {
      const used = (await countedRuns()).length;
      await minutesPass(16);
      await theWorkersMinute();
      await waitFor(countedRuns, (runs) => runs.length === used + 2, "the timer's reads");
      await settled();
    }
    await minutesPass(16);
    await theWorkersMinute();
    await settled();
    const timed = await countedRuns();
    expect(timed).toHaveLength(TIMER_SHARE);
    expect(timed.slice(opening.length).map((run) => run.purpose)).toEqual([
      'sale_check',
      'import',
      'sale_check',
      'import',
    ]);
    expect(await pagesOf()).toEqual([false, true, false, true, false, true]);

    // She taps Sync now twice in that hour. Each reads her sales and offers and starts a read
    // of her listings; the second one's read would take a run past what Listora's own reads
    // may fill.
    await syncNow();
    await syncNow();
    const before = {
      items: await itemRows(),
      clients: await clientRows(),
      listings: await listingRows(),
    };
    const full = await countedRuns();
    // The hour is used up to the runs kept for a delist after a sale, and no further: the
    // second Sync now's sales and offers were read, and its read of her listings waits.
    expect(full).toHaveLength(RUNS_PER_HOUR - reservedRuns(RUNS_PER_HOUR));
    expect(
      full
        .slice(-2)
        .map((run) => run.purpose)
        .sort(),
    ).toEqual(['offer_check', 'sale_check']);

    // That read of her listings has not started: its first page waits for the device.
    // While the app is busy elsewhere for a moment, the jacket sells on eBay: Listora learns of
    // it from eBay's orders, records the sale, and hands the device the delist on Depop.
    app.pause();
    stack.fakeEbay.sell(onEbay.external_listing_id ?? '');
    await addJob(stack.db, {
      task: 'ebay_order_poll',
      payload: {},
      jobKey: `test-order-poll:${randomUUID()}`,
    });
    const waiting = () =>
      stack.db
        .selectFrom('phone_work')
        .select(['purpose', 'operation_id', 'priority'])
        .where('account_id', '=', accountId)
        .orderBy('priority')
        .execute();
    await waitFor(
      waiting,
      (rows) => rows.some((row) => row.purpose === 'operation'),
      'the delist on Depop to reach the device',
    );
    await sql`update phone_work set due_at = now() where account_id = ${accountId}`.execute(
      stack.db,
    );
    expect((await waiting()).map((row) => row.purpose)).toEqual(['operation', 'listing_import']);
    const ranBefore = app.ran.length;
    app.resume();
    const delist = await waitFor(
      () =>
        stack.db
          .selectFrom('marketplace_operation')
          .select(['id', 'kind', 'status', 'error_code', 'next_attempt_at'])
          .where('account_id', '=', accountId)
          .where('listing_id', '=', onDepop.id)
          .where('origin', '=', 'auto_delist')
          .executeTakeFirst(),
      // Until it ended there, or was put off: a step under way or a read-back to come is neither.
      (op) => op !== undefined && !['queued', 'running', 'verifying'].includes(op.status),
      'the delist on Depop to run',
    );
    await settled();

    // The device took the delist first, ahead of the page that had waited longer. The page was
    // not handed to it at all: asked for again, it was put off again, without a run.
    expect(app.ran.slice(ranBefore)).toEqual([{ purpose: 'operation', operationId: delist?.id }]);
    const putOff = await stack.db
      .selectFrom('phone_work')
      .select(['purpose', sql<boolean>`due_at > now()`.as('later')])
      .where('account_id', '=', accountId)
      .execute();
    expect(putOff).toEqual([{ purpose: 'listing_import', later: true }]);

    // Its Depop listing is ended now, in this same hour: not put off until a run ages out.
    expect(delist).toMatchObject({ status: 'succeeded', error_code: null });
    expect(stack.fakeDepop.product(depopSlug)?.status).not.toBe('ONSALE');
    const after = await countedRuns();
    expect(after.filter((run) => run.operationId === delist?.id)).toEqual([
      { purpose: 'operation', operationId: delist?.id, outcome: 'succeeded' },
    ]);
    // The hour holds no more runs than it may, and nothing but the delist was added to it.
    expect(after).toHaveLength(full.length + 1);
    expect(after.length).toBeLessThanOrEqual(RUNS_PER_HOUR);

    // The page still waits (asked again, it was put off again): the read takes it once the
    // hour turns, and finishes.
    await theHourTurns();
    await sql`update phone_work set due_at = now() where account_id = ${accountId}`.execute(
      stack.db,
    );
    await settled(60_000);
    const reads = await stack.db
      .selectFrom('listing_import')
      .select(['status', 'error_code'])
      .where('account_id', '=', accountId)
      .execute();
    expect(reads.every((read) => read.status === 'finished' && read.error_code === null)).toBe(
      true,
    );

    // Everything she set up is as she left it: the same items (no second jacket, none re-coded
    // or moved), the same clients, the same listings. Only the sale changed the jacket: its
    // status, with the row's own version and time.
    const sold = before.items.find((item) => item.id === jacket.id);
    expect(sold).toMatchObject({ client_id: client.id, client_code: 'JR007' });
    expect(await itemRows()).toEqual(
      before.items.map((item) =>
        item.id === jacket.id
          ? {
              ...item,
              status: expect.stringMatching(/^sold(_pending_delist)?$/) as unknown,
              version: expect.any(Number) as unknown,
              updated_at: expect.any(Date) as unknown,
            }
          : item,
      ),
    );
    expect(await clientRows()).toEqual(before.clients);
    expect(await listingRows()).toEqual(before.listings);
  }, 420_000);
});

/**
 * The installed app while it stays open (`PhoneRunner.follow`): it claims what waits for its
 * device, runs each call of a run in the web view, and waits for more work, one wait after
 * another.
 */
class OpenApp {
  readonly #call: <T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => Promise<T>;
  readonly #phone: TestPhone;
  readonly #installationId: string;
  #closed = false;
  #paused = false;
  #loop: Promise<void> | undefined;
  /** The runs it took, in order. */
  readonly ran: { purpose: string; operationId: string | null }[] = [];
  /** Whether it is waiting for work rather than running some. */
  idle = false;
  failure: Error | undefined;

  constructor(
    call: <T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => Promise<T>,
    phone: TestPhone,
    installationId: string,
  ) {
    this.#call = call;
    this.#phone = phone;
    this.#installationId = installationId;
  }

  open(): void {
    this.#loop = this.#follow().catch((error: unknown) => {
      this.failure = error instanceof Error ? error : new Error(String(error));
    });
  }

  /** The app looks away: it claims nothing until `resume`. */
  pause(): void {
    this.#paused = true;
  }

  resume(): void {
    this.#paused = false;
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.#loop;
  }

  async #follow(): Promise<void> {
    interface Run {
      id: string;
      purpose: string;
      operationId?: string;
      call?: { index: number; input: unknown };
    }
    while (!this.#closed) {
      if (this.#paused) {
        this.idle = true;
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      const claimed = await this.#call<{ run?: Run }>('POST', '/v1/phone-runs', {
        installationId: this.#installationId,
        runtimeVersion: PHONE_RUNTIME_VERSION,
        appOpen: true,
      });
      const run = claimed.run;
      if (run === undefined) {
        this.idle = true;
        await this.#call(
          'GET',
          `/v1/phone-runs/wait?installationId=${this.#installationId}&waitSeconds=1`,
        );
        continue;
      }
      this.idle = false;
      this.ran.push({ purpose: run.purpose, operationId: run.operationId ?? null });
      let next = run.call;
      while (next !== undefined) {
        const answered: { run?: Run } = await this.#call(
          'PUT',
          `/v1/phone-runs/${run.id}/calls/${String(next.index)}`,
          { installationId: this.#installationId, answer: await this.#phone.run(next.input) },
        );
        next = answered.run?.call;
      }
    }
  }
}
