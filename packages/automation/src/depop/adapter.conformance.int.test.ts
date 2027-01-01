/**
 * The Depop automation adapter against the shared adapter conformance suite, in a real headless
 * Chromium, on the fake Depop site: create, edit, price, end (delete), relist (a new listing),
 * read-back without revisions (a change is confirmed by reading it twice), a deleted product's
 * 410 Gone as the one authoritative absence, error mapping, and health, with a session Depop
 * rejected falling back to the user's task. No traffic goes to Depop.
 */
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { beforeEach, onTestFailed } from 'vitest';

import { describeAdapterConformance } from '@listora/marketplaces/conformance';
import { createLogger } from '@listora/shared';

import { automationProfile, standInProfile } from '../profiles.ts';
import { PlaywrightBrowserRunner } from '../runner/browser-runner.ts';
import { MemoryScreenshotStore } from '../runner/screenshots.ts';
import { FakeSiteSessions, QUICK_PACING, silentLogger, stubPhotos } from '../test-support.ts';
import { createDepopAutomationAdapter } from './adapter.ts';
import { DEPOP_STEP_TIMEOUT_MS, fakeDepopSiteConformance } from './fake/conformance-driver.ts';
import { FakeDepopSite } from './fake/fake-depop-site.ts';

const site = await FakeDepopSite.start();
const closed = await FakeDepopSite.start();
const unreachableUrl = closed.url;
await closed.close();

/**
 * Where each run of a test stopped (its step, and why), kept to show when the test fails: the
 * suite's own message only says the outcome was not the one expected. On 2026-12-21 its refresh
 * answered `unknown` once on GitHub and passed 24 times of 24 on a Mac, and nothing said which
 * step had stopped.
 */
const stopped: string[] = [];
const runnerLogger = createLogger({
  service: 'automation-test',
  level: 'warn',
  destination: new Writable({
    write(chunk: Buffer, _encoding, done) {
      for (const line of chunk.toString('utf8').split('\n')) {
        if (!line.includes('automation script stopped')) continue;
        const { script, step, failure, code, challenge, reason, mutated } = JSON.parse(
          line,
        ) as Record<string, unknown>;
        stopped.push(JSON.stringify({ script, step, failure, code, challenge, reason, mutated }));
      }
      done();
    },
  }),
});
beforeEach(() => {
  stopped.length = 0;
  onTestFailed(() => {
    process.stderr.write(`runs that stopped in this test: ${stopped.join(' ') || 'none'}\n`);
  });
});

const runner = new PlaywrightBrowserRunner({
  logger: runnerLogger,
  screenshots: new MemoryScreenshotStore(),
  stepTimeoutMs: DEPOP_STEP_TIMEOUT_MS,
});
const profile = { ...automationProfile('depop'), pacing: QUICK_PACING };

function adapter(siteUrl: string) {
  return createDepopAutomationAdapter({
    siteUrl,
    profile,
    sessions: new FakeSiteSessions(site, runner, standInProfile(profile, siteUrl)),
    photos: stubPhotos,
    logger: silentLogger,
  });
}

describeAdapterConformance({
  name: 'Depop automation adapter',
  adapter: adapter(site.url),
  connection: { id: 'connection-depop', mode: 'automation', status: 'connected' },
  goldenDir: fileURLToPath(new URL('__golden__/', import.meta.url)),
  marketplace: fakeDepopSiteConformance(site),
  unreachable: adapter(unreachableUrl),
  teardown: async () => {
    await runner.close();
    await site.close();
  },
});
