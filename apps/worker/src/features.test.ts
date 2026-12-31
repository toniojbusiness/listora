import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ACCOUNT_IMPORT_TASK } from '@listora/account-import';
import { ACCOUNT_DELETION_TASK } from '@listora/accounts';
import { ITEM_ANALYSIS_TASK } from '@listora/analysis';
import { AUTO_DELIST_SLA_TASK } from '@listora/auto-delist';
import {
  LISTING_IMPORT_APPLY_TASK,
  LISTING_PHOTO_FILL_TASK,
  PHONE_WATCH_TASK,
  READ_ALERTS_TASK,
  SALE_CHECK_HEALTH_TASK,
  SALE_ORDER_TASK,
  SOLD_ITEM_PHOTOS_TASK,
} from '@listora/automation';
import { BATCH_ITEM_ANALYSIS_TASK } from '@listora/batches';
import { CONNECTION_DELETION_TASK } from '@listora/connections';
import { EMAIL_INGEST_TASK } from '@listora/email-sales';
import {
  IMPORT_DOUBLES_TASK,
  IMPORTED_ITEM_SORT_TASK,
  SEPARATED_PHOTOS_TASK,
} from '@listora/imports';
import { LISTING_REFRESH_TASK } from '@listora/listing-refresh';
import { TRUST_METRICS_CRONTAB, TRUST_METRICS_TASK } from '@listora/observability';
import { LISTING_RESYNC_TASK } from '@listora/operations';
import { PACK_PHOTOS_CRONTAB, PACK_PHOTOS_TASK } from '@listora/pack-check';
import { PHOTO_PROCESSING_TASK, THUMBNAIL_REFRESH_TASK } from '@listora/photos';
import { PRICE_DROPS_TASK } from '@listora/price-drops';
import { BACKGROUND_PUSH_TASK, PUSH_TASK } from '@listora/push';
import { DATA_RETENTION_TASK } from '@listora/retention';
import { SALE_FEES_TASK } from '@listora/sales';
import { createLogger } from '@listora/shared';
import { TODAY_SUMMARY_TASK } from '@listora/today';
import { afterEach, describe, expect, it } from 'vitest';

import {
  collectWorkerJobs,
  discoverWorkerFeatures,
  WORKER_FEATURES,
  type DiscoveredWorkerFeature,
  type WorkerContext,
} from './features.ts';
import { AI_SPEND_CHECK_TASK } from './features/ai-spend-check.ts';

const scratchDirs: string[] = [];

async function featuresDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'listora-worker-features-'));
  scratchDirs.push(dir);
  for (const [file, content] of Object.entries(files)) await writeFile(join(dir, file), content);
  return dir;
}

afterEach(async () => {
  for (const dir of scratchDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** Features' `jobs` only build closures, so they never touch the context's services. */
const context = {
  config: {
    aiAlerts: {},
    analysis: { autoEscalate: false },
    marketplaces: { ebay: undefined },
    push: { driver: 'fake' },
    emailIngest: { driver: 'folder', inboundDomain: 'in.listora.test', inboxDir: '/nonexistent' },
    ownerAlerts: { environment: 'test', delivery: { driver: 'log' } },
    buyerDataRetention: 'off',
  },
  connections: {
    tokens: undefined,
    ebaySeller: undefined,
    scheduledTasks: [],
    tasks: {},
    revoker: undefined,
  },
  logger: createLogger({ service: 'worker-test', level: 'silent' }),
} as unknown as WorkerContext;

const feature = (
  name: string,
  jobs: ReturnType<DiscoveredWorkerFeature['feature']['jobs']>,
): DiscoveredWorkerFeature => ({ name, feature: { jobs: () => jobs } });

describe('worker feature discovery', () => {
  it('finds every feature in features/', () => {
    expect(WORKER_FEATURES.map(({ name }) => name)).toEqual([
      'account-deletion',
      'account-import',
      'ai-spend-check',
      'analysis',
      'auto-delist',
      'automation-sales',
      'batches',
      'connection-deletion',
      'connection-health',
      'data-retention',
      'ebay-sync',
      'email-sales',
      'listing-imports',
      'listing-refresh',
      'pack-photos',
      'phone-work',
      'photos',
      'price-drops',
      'push',
      'read-alerts',
      'sale-check-health',
      'sale-fees',
      'today-summary',
      'trust-metrics',
    ]);
  });

  it('registers every feature job under its task name', () => {
    const { tasks, urgentTasks, scheduledTasks, crontab } = collectWorkerJobs(
      WORKER_FEATURES,
      context,
    );
    expect(Object.keys(tasks).sort()).toEqual(
      [
        ACCOUNT_DELETION_TASK,
        ACCOUNT_IMPORT_TASK,
        BATCH_ITEM_ANALYSIS_TASK,
        CONNECTION_DELETION_TASK,
        IMPORT_DOUBLES_TASK,
        IMPORTED_ITEM_SORT_TASK,
        ITEM_ANALYSIS_TASK,
        LISTING_IMPORT_APPLY_TASK,
        LISTING_PHOTO_FILL_TASK,
        LISTING_RESYNC_TASK,
        PACK_PHOTOS_TASK,
        PHOTO_PROCESSING_TASK,
        THUMBNAIL_REFRESH_TASK,
        PUSH_TASK,
        BACKGROUND_PUSH_TASK,
        SOLD_ITEM_PHOTOS_TASK,
        SALE_FEES_TASK,
        SEPARATED_PHOTOS_TASK,
        TRUST_METRICS_TASK,
      ].sort(),
    );
    // A found sale is recorded in a pool of its own: its delists start only then, so it never
    // waits behind photos, analyses, or an import's settling.
    expect(Object.keys(urgentTasks)).toEqual([SALE_ORDER_TASK]);
    expect(scheduledTasks.map(({ name }) => name)).toEqual([
      AI_SPEND_CHECK_TASK,
      AUTO_DELIST_SLA_TASK,
      DATA_RETENTION_TASK,
      EMAIL_INGEST_TASK,
      LISTING_REFRESH_TASK,
      PHONE_WATCH_TASK,
      PRICE_DROPS_TASK,
      READ_ALERTS_TASK,
      SALE_CHECK_HEALTH_TASK,
      TODAY_SUMMARY_TASK,
    ]);
    expect(crontab).toEqual([PACK_PHOTOS_CRONTAB, TRUST_METRICS_CRONTAB]);
  });

  it('imports modules in file name order and skips tests', async () => {
    const module = 'export const feature = { jobs: () => ({}) };\n';
    const dir = await featuresDir({
      'zebra.ts': module,
      'apple.ts': module,
      'apple.test.ts': 'throw new Error("never imported");\n',
      'notes.md': '# not a module\n',
    });
    expect((await discoverWorkerFeatures(dir)).map(({ name }) => name)).toEqual(['apple', 'zebra']);
  });

  it('refuses a module without a WorkerFeature export', async () => {
    const dir = await featuresDir({ 'broken.ts': 'export const tasks = {};\n' });
    await expect(discoverWorkerFeatures(dir)).rejects.toThrow(
      /broken\.ts must export `feature`, a WorkerFeature with jobs/,
    );
  });

  it('refuses two features with one task name', () => {
    const run = () => Promise.resolve();
    expect(() =>
      collectWorkerJobs(
        [feature('a', { tasks: { shared: run } }), feature('b', { tasks: { shared: run } })],
        context,
      ),
    ).toThrow('Worker features a and b both define the task shared');
    expect(() =>
      collectWorkerJobs(
        [
          feature('a', { tasks: { shared: run } }),
          feature('b', { scheduledTasks: [{ name: 'shared', schedule: '* * * * *', run }] }),
        ],
        context,
      ),
    ).toThrow('Worker features a and b both define the task shared');
    expect(() =>
      collectWorkerJobs(
        [feature('a', { tasks: { shared: run } }), feature('b', { urgentTasks: { shared: run } })],
        context,
      ),
    ).toThrow('Worker features a and b both define the task shared');
  });
});
