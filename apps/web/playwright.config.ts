import { defineConfig, devices } from '@playwright/test';

import { POOL, POOL_ORIGIN, STACK_API_URL, STACK_ORIGIN, WEB_PORT } from './e2e/support/sites.ts';

// The web app's browser tests (docs/features/web.md, "Browser tests"). Run them with
// `npm run e2e:web`, which builds the app and starts the local stack around this.
//
// Two copies of the built app are served, each by the preview server with the deployed site's
// headers:
//
// - the stack site: the test build (with the dev sign-in) against the local stack's real API;
// - the pool site: the production build, exactly the files a deploy uploads, set up for a user
//   pool. No pool exists on this computer, so each test answers for the sign-in service and the
//   API (e2e/support/pool.ts).
const preview = (port: number, dist: string): string =>
  `npx vite preview --port ${String(port)} --outDir ${dist}`;

export default defineConfig({
  testDir: 'e2e',
  outputDir: '../../.local/web/test-results',
  // The stack has one seller, and a new sign-in code replaces the one before it.
  workers: 1,
  forbidOnly: process.env['CI'] !== undefined,
  reporter: [['list']],
  use: { baseURL: STACK_ORIGIN, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: [
    {
      command: preview(WEB_PORT, '../../.local/web/e2e-dist'),
      url: `${STACK_ORIGIN}/config.json`,
      reuseExistingServer: false,
      env: { LISTORA_WEB_DEV_SIGN_IN: '1', LISTORA_WEB_API_URL: STACK_API_URL },
    },
    {
      command: preview(WEB_PORT + 1, 'dist'),
      url: `${POOL_ORIGIN}/config.json`,
      reuseExistingServer: false,
      env: {
        LISTORA_WEB_DEV_SIGN_IN: '',
        LISTORA_WEB_API_URL: POOL.apiBaseUrl,
        LISTORA_WEB_PHOTO_URL: POOL.photoBaseUrl,
        LISTORA_WEB_COGNITO_REGION: POOL.region,
        LISTORA_WEB_COGNITO_CLIENT_ID: POOL.clientId,
      },
    },
  ],
});
