import { fileURLToPath } from 'node:url';

import { defineConfig, devices } from '@playwright/test';

import { galleryPort } from './vite.config.ts';

// The design language's browser tests: the gallery page (gallery/), built and served by the
// preview server under the deployed site's headers, on Chromium and WebKit. Run them with
// `node apps/web/src/design/testing/run.ts`, which builds the gallery first. They need no API
// and no local stack: the gallery talks to nothing.
const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export const GALLERY_ORIGIN = `http://127.0.0.1:${String(galleryPort(process.env))}`;

/** Where the pictures go: test output, never committed. */
export const PICTURES_DIR = at('../../../../../.local/web/design-gallery-pictures/');

export default defineConfig({
  testDir: at('./'),
  testMatch: 'gallery.spec.ts',
  outputDir: at('../../../../../.local/web/design-gallery-results/'),
  forbidOnly: process.env['CI'] !== undefined,
  reporter: [['list']],
  use: { baseURL: GALLERY_ORIGIN, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: `npx vite preview --config ${at('./vite.config.ts')}`,
    url: GALLERY_ORIGIN,
    reuseExistingServer: false,
  },
});
