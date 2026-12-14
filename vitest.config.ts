import { defineConfig } from 'vitest/config';

// Three projects so `npm run check` can report unit, integration, and web results separately.
// Unit tests (`*.test.ts`) need no external services. Integration tests (`*.int.test.ts`)
// run against the real Postgres from `scripts/dev-db.sh` (or TEST_DATABASE_URL when set).
const sources = ['apps/*/src/**', 'packages/*/src/**', 'packages/*/tools/**', 'infra/src/**'];
// Tests run every marketplace feature built, on the fakes; the gate's own tests switch to the
// verified ones (docs/features/verified-features.md).
const setupFiles = ['packages/marketplaces/src/vitest-setup.ts'];
// The web app's tests (`*.test.ts` and `*.test.tsx`) are the `web` project: they draw React
// components on a browser-like page (jsdom), and none of the server's setup applies to them.
const web = 'apps/web';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: sources.map((dir) => `${dir}/*.test.ts`),
          exclude: ['**/*.int.test.ts', '**/node_modules/**', `${web}/**`],
          setupFiles,
        },
      },
      {
        test: {
          name: 'integration',
          include: sources.map((dir) => `${dir}/*.int.test.ts`),
          exclude: ['**/node_modules/**', `${web}/**`],
          globalSetup: ['packages/testing/src/integration-setup.ts'],
          setupFiles,
          testTimeout: 20_000,
          hookTimeout: 20_000,
        },
      },
      {
        // The same JSX setting as the app's build (apps/web/tsconfig.app.json).
        oxc: { jsx: { runtime: 'automatic' } },
        test: {
          name: 'web',
          include: [`${web}/src/**/*.test.{ts,tsx}`, `${web}/tools/**/*.test.ts`],
          exclude: ['**/node_modules/**'],
          environment: 'jsdom',
          setupFiles: [`${web}/src/testing/setup.ts`],
        },
      },
    ],
  },
});
