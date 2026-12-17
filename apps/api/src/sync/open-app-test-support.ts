/**
 * The installed app with Depop linked on its device, for the tests of an app that stays open
 * (open-app.int.test.ts, large-shop.int.test.ts): real Postgres, the API's own routes, the fake
 * Depop site, the phone runtime in headless Chromium for the device's web view, the worker's
 * dispatcher on a clock the test moves, and the worker's jobs run as the worker runs them.
 *
 * The app here does what the installed build does (`PhoneRunner.follow`): it claims what waits
 * for it, then waits for work (`waitForPhoneWork`), and claims again only when a wait says work
 * is ready.
 */
import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { expect } from 'vitest';

import {
  AutomationDispatcher,
  createAutomationAdapters,
  FakeDepopSite,
  isListingImportJobPayload,
  isSaleOrderJobPayload,
  LISTING_IMPORT_APPLY_TASK,
  loadAutomationSettings,
  NoBrowserSessions,
  PHONE_RUNTIME_VERSION,
  recordSaleOrder,
  SALE_ORDER_TASK,
  type FakeDepopSiteOptions,
} from '@listora/automation';
import { silentLogger, stubPhotos, TestPhone } from '@listora/automation/testing';
import {
  applyListingImport,
  HttpImportPhotoFetcher,
  soldItemMaker,
  startListingImportIfIdle,
} from '@listora/imports';
import { createMarketplaceAdapters } from '@listora/marketplaces';

import { createTestApi, type TestApi } from '../test-support.ts';

/** A seller's device with Depop linked on it, the API it talks to, and the worker beside it. */
export interface Shop {
  api: TestApi;
  site: FakeDepopSite;
  phone: TestPhone;
  token: string;
  accountId: string;
  seller: string;
  /** The installed app's part: claims and runs what waits, and waits for more. */
  app: {
    /** Claims work until none waits, running each call in the web view; the purposes it ran. */
    runWaitingWork(): Promise<string[]>;
    /** One wait for work, as long as the app's own. */
    waitForWork(seconds?: number): Promise<boolean>;
    /** A wait under way: resolves once the API noted it, with the wait's own answer to come. */
    startWaiting(seconds?: number): Promise<{ answer: Promise<boolean> }>;
  };
  /** The worker's dispatcher, on the API's clock. */
  dispatch(): Promise<void>;
  /** Runs the worker's jobs that record sales and settle imports, as the worker does. */
  runWorkerJobs(): Promise<void>;
  /** The app and the worker until neither has anything left. */
  settle(): Promise<string[]>;
  work(): Promise<string[]>;
  close(): Promise<void>;
}

export async function openShop(
  prefix: string,
  automationEnv: Record<string, string>,
  siteOptions: FakeDepopSiteOptions = {},
): Promise<Shop> {
  const site = await FakeDepopSite.start(0, siteOptions);
  const env = { FAKE_DEPOP_SITE_URL: site.url, ...automationEnv };
  const api = await createTestApi(prefix, { automationEnv: env });
  const email = `${prefix}@example.com`;
  const token = await api.signIn(email);
  const { accountId } = await api.tenantOf(email);
  const seller = `seller_${accountId.replaceAll('-', '').slice(-12)}`;
  const cookie = site.issueSession(seller);
  const phone = await TestPhone.start([cookie]);
  const installationId = randomUUID();

  const registered = await api.call('registerDevice', {
    token,
    params: { installationId },
    body: { name: "Sam's iPad", platform: 'ios', runtimeVersion: PHONE_RUNTIME_VERSION },
  });
  expect(registered.status).toBe(200);
  const linked = await api.call('linkMarketplaceSession', {
    token,
    params: { marketplace: 'depop' },
    // As the app sends its web view's cookies (`lax`, where the browser runner says `Lax`).
    body: { cookies: [{ ...cookie, sameSite: 'lax' }], installationId },
  });
  expect(linked.status).toBe(201);

  // The worker's side, built as apps/worker/src/main.ts builds it.
  const settings = loadAutomationSettings(env);
  const adapters = createMarketplaceAdapters({
    fakeMarketplaceUrl: undefined,
    ebay: undefined,
    depop: undefined,
    automation: createAutomationAdapters({
      settings,
      sessions: NoBrowserSessions,
      photos: stubPhotos,
      logger: silentLogger,
    }),
  }).lookup;
  const dispatcher = new AutomationDispatcher({
    db: api.db,
    launcher: { kind: 'none', ensureRunning: () => Promise.resolve() },
    storage: api.storage,
    logger: silentLogger,
    adapters,
    deferUnsupportedMs: settings.saleChecks.maxIntervalMs,
    profiles: settings.profiles,
    startListingRead: (target) => startListingImportIfIdle(api.db, target),
    now: () => api.clock.now,
  });
  const photos = new HttpImportPhotoFetcher({ allowLocalHttp: true });

  const answer = async (runId: string, call: { index: number; input: unknown }) =>
    api.call('answerPhoneCall', {
      token,
      params: { runId, index: String(call.index) },
      body: { installationId, answer: await phone.run(call.input) },
    });
  const runWaitingWork = async (): Promise<string[]> => {
    const ran: string[] = [];
    for (;;) {
      const claimed = await api.call('claimPhoneRun', {
        token,
        body: { installationId, runtimeVersion: PHONE_RUNTIME_VERSION, appOpen: true },
      });
      expect(claimed.status).toBe(200);
      const first = claimed.body.run;
      if (first === undefined) return ran;
      ran.push(first.purpose);
      // The run's calls, one at a time, until the server says it is over.
      let call = first.call;
      while (call !== undefined) {
        const answered: Awaited<ReturnType<typeof answer>> = await answer(first.id, call);
        expect(answered.status).toBe(200);
        call = answered.body.run?.call;
      }
    }
  };
  const waitForWork = async (seconds = 1): Promise<boolean> => {
    const waited = await api.call('waitForPhoneWork', {
      token,
      query: { installationId, waitSeconds: String(seconds) },
    });
    expect(waited.status).toBe(200);
    return waited.body.ready;
  };
  const startWaiting = async (seconds = 15): Promise<{ answer: Promise<boolean> }> => {
    await sql`update app_device set waiting_at = null where account_id = ${accountId}`.execute(
      api.db,
    );
    const answer = waitForWork(seconds);
    for (;;) {
      const device = await api.db
        .selectFrom('app_device')
        .select('waiting_at')
        .where('account_id', '=', accountId)
        .executeTakeFirstOrThrow();
      if (device.waiting_at !== null) return { answer };
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  const runWorkerJobs = async (): Promise<void> => {
    for (;;) {
      const { rows } = await sql<{ id: string; task_identifier: string; payload: unknown }>`
        select job.id, task.identifier as task_identifier, job.payload
        from graphile_worker._private_jobs job
        join graphile_worker._private_tasks task on task.id = job.task_id
        where task.identifier in (${SALE_ORDER_TASK}, ${LISTING_IMPORT_APPLY_TASK})
          and job.payload->>'accountId' = ${accountId}
        order by job.id
      `.execute(api.db);
      if (rows.length === 0) return;
      for (const job of rows) {
        if (job.task_identifier === SALE_ORDER_TASK && isSaleOrderJobPayload(job.payload)) {
          const soldItems = soldItemMaker({ storage: api.storage, photos, logger: silentLogger });
          await recordSaleOrder(
            { db: api.db, adapters, logger: silentLogger, soldItems },
            job.payload,
          );
        }
        if (
          job.task_identifier === LISTING_IMPORT_APPLY_TASK &&
          isListingImportJobPayload(job.payload)
        ) {
          await applyListingImport(
            { db: api.db, storage: api.storage, photos, logger: silentLogger },
            job.payload,
          );
        }
        await sql`delete from graphile_worker._private_jobs where id = ${job.id}`.execute(api.db);
      }
    }
  };
  const work = async (): Promise<string[]> =>
    (
      await api.db
        .selectFrom('phone_work')
        .select('purpose')
        .where('account_id', '=', accountId)
        .orderBy('purpose')
        .execute()
    ).map((row) => row.purpose);
  const settle = async (): Promise<string[]> => {
    const ran: string[] = [];
    for (;;) {
      const round = await runWaitingWork();
      await runWorkerJobs();
      if (round.length === 0 && (await work()).length === 0) return ran;
      ran.push(...round);
    }
  };

  return {
    api,
    site,
    phone,
    token,
    accountId,
    seller,
    app: { runWaitingWork, waitForWork, startWaiting },
    dispatch: () => dispatcher.dispatch(),
    runWorkerJobs,
    settle,
    work,
    close: async () => {
      await phone.close();
      await api.close();
      await site.close();
    },
  };
}

/** The connection's runs that count against its limits, by purpose, oldest first. */
export async function countedRuns(shop: Shop): Promise<string[]> {
  const runs = await shop.api.db
    .selectFrom('automation_run')
    .select(['purpose', 'outcome', 'error_code'])
    .where('account_id', '=', shop.accountId)
    .where('continues_session', '=', false)
    .orderBy('started_at')
    .orderBy('id')
    .execute();
  for (const run of runs) expect(run).toMatchObject({ outcome: 'succeeded', error_code: null });
  return runs.map((run) => run.purpose);
}

/** Why each of the connection's sale checks ran, oldest first. */
export async function saleCheckReasons(shop: Shop): Promise<(string | null)[]> {
  const checks = await shop.api.db
    .selectFrom('sale_check_run')
    .select(['reason', 'outcome'])
    .where('account_id', '=', shop.accountId)
    .orderBy('started_at')
    .execute();
  for (const check of checks) expect(check.outcome).toBe('succeeded');
  return checks.map((check) => check.reason);
}
