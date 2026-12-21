import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CONTRACT_METHODS, loadContractDocument } from '@listora/api-contract';
import { createDatabase } from '@listora/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { buildApp, type AppDependencies } from './app.ts';
import { API_FEATURES, discoverApiFeatures } from './features.ts';
import { offlineDependencies } from './test-support.ts';

const scratchDirs: string[] = [];

async function srcDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'listora-api-features-'));
  scratchDirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  return dir;
}

afterEach(async () => {
  for (const dir of scratchDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('API feature discovery', () => {
  it('finds every feature folder of src/', () => {
    expect(API_FEATURES.map(({ name }) => name)).toEqual([
      'account',
      'activity',
      'analyses',
      // The consignment build's later pieces each add their folder on the line below their
      // slot, and edit no other line of this list (docs/features/clients.md).
      // Slot (backups, piece P6): 'backups' goes on the line below this one.
      'backups',
      'batches',
      // Slot (client updates, piece P7): 'client-updates' goes on the line below this one.
      'client-updates',
      'clients',
      'connections',
      // Slot (money, piece P5a): 'consignment' goes on the line below this one.
      'consignment',
      'description-style',
      'expenses',
      'failed-posts',
      'hauls',
      'imports',
      'invites',
      'items',
      'listing-refresh',
      'listings',
      'marketplace-features',
      'marketplace-sessions',
      'offers',
      'operations',
      'pack-check',
      'phone',
      'photos',
      // Slot (pickups, piece P2): 'pickups' goes on the line below this one.
      'pickups',
      'prefill',
      'price-drops',
      'pricing',
      'profile',
      'profit',
      'reports',
      'sale-emails',
      'sales',
      'scans',
      'sourcing',
      'sourcing-runs',
      'storage-locations',
      'sync',
      'tasks',
      'today',
      'uploads',
      'usage',
      'voice',
      'webhooks',
    ]);
  });

  it('imports feature.ts files in folder name order and skips folders without one', async () => {
    const feature = 'export const feature = { registerRoutes: () => {} };\n';
    const dir = await srcDir({
      'zebra/feature.ts': feature,
      'apple/feature.ts': feature,
      'helpers/util.ts': 'export const x = 1;\n',
    });
    expect((await discoverApiFeatures(dir)).map(({ name }) => name)).toEqual(['apple', 'zebra']);
  });

  it('refuses a feature.ts without an ApiFeature export', async () => {
    const dir = await srcDir({ 'broken/feature.ts': 'export const routes = () => {};\n' });
    await expect(discoverApiFeatures(dir)).rejects.toThrow(
      /broken\/feature\.ts must export `feature`, an ApiFeature with registerRoutes/,
    );
  });
});

describe('buildApp', () => {
  // Never connected: registering routes reads no data.
  const db = createDatabase({ connectionString: 'postgres://listora@127.0.0.1:1/unused' });
  const auth: AppDependencies['auth'] = {
    provider: 'dev',
    verifyAccessToken: () => Promise.resolve(undefined),
  };

  afterAll(async () => {
    await db.destroy();
  });

  it.each([
    ['account', 'deleteAccount'],
    ['analyses', 'startItemAnalysis'],
    ['connections', 'listConnections'],
    ['imports', 'startListingImport'],
    ['items', 'createItem'],
    ['listings', 'linkItemListing'],
    ['listings', 'publishListing'],
    ['marketplace-features', 'listMarketplaceFeatures'],
    ['offers', 'answerOffer'],
    ['operations', 'retryOperation'],
    ['pack-check', 'packOrder'],
    ['photos', 'addItemPhoto'],
    ['pricing', 'getItemPricing'],
    ['storage-locations', 'listStorageLocations'],
    ['sync', 'requestSync'],
    ['uploads', 'createUploadSession'],
    ['usage', 'getUsage'],
  ])('serves the %s feature (%s)', async (_feature, operationId) => {
    const app = buildApp({
      db,
      auth,
      ...offlineDependencies(),
      pingDatabase: () => Promise.reject(new Error('must not be called')),
    });
    try {
      const { paths } = loadContractDocument();
      const route = Object.entries(paths).flatMap(([path, item]) =>
        CONTRACT_METHODS.filter((method) => item[method]?.operationId === operationId).map(
          (method) => ({ method: method.toUpperCase(), url: path.replaceAll(/\{(\w+)\}/g, ':$1') }),
        ),
      );
      expect(route).toHaveLength(1);
      await app.ready();
      expect(app.hasRoute(route[0] as { method: 'GET'; url: string })).toBe(true);
    } finally {
      await app.close();
    }
  });
});
