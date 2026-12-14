// Runs the web app's browser tests (`npm run e2e:web`; docs/features/web.md, "Browser tests"):
//
//   1. builds the production files (`dist`) and the test build with the dev sign-in
//      (`.local/web/e2e-dist`), each through the bundle guard;
//   2. starts the local stack (`packages/e2e`: the real API and worker on fakes, a scratch
//      database, a signed-in seller), told which origin the web app is served from;
//   3. runs Playwright inside it, on Chromium and WebKit.
//
// Arguments go to Playwright: `npm run e2e:web -- e2e/anonymous.spec.ts --project chromium`.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { constants } from 'node:os';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('..', import.meta.url));
const root = fileURLToPath(new URL('../../..', import.meta.url));
const at = (path: string): string => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

// The checkout's own settings (its Postgres port, its web port), as every workspace reads them.
if (existsSync(at('.env'))) process.loadEnvFile(at('.env'));

const env = {
  ...process.env,
  // The stack lets this origin's pages read the API's answers, and no other origin's. It is the
  // stack site's address (e2e/support/sites.ts).
  LISTORA_E2E_WEB_ORIGIN: `http://127.0.0.1:${process.env['LISTORA_WEB_PORT'] ?? '5173'}`,
  // The browsers `npm run e2e:browsers` installed, next to the browser runner's Chromium.
  PLAYWRIGHT_BROWSERS_PATH: process.env['PLAYWRIGHT_BROWSERS_PATH'] ?? at('.local/playwright'),
};

function run(command: string, args: readonly string[], cwd: string): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit' });
    child.once('error', fail);
    child.once('exit', (code, signal) => {
      done(code ?? 128 + (signal === null ? 0 : constants.signals[signal]));
    });
  });
}

async function main(args: readonly string[]): Promise<number> {
  for (const script of ['build', 'build:e2e']) {
    const built = await run('npm', ['run', '--silent', script], web);
    if (built !== 0) return built;
  }
  return run(
    process.execPath,
    [
      at('packages/e2e/src/cli.ts'),
      // The web's tests run no item analysis; the stack only needs a fixtures folder to exist.
      '--fake-ai-fixtures',
      at('packages/ai/fixtures'),
      '--log-dir',
      at('.local/web/e2e-logs'),
      '--',
      'npx',
      'playwright',
      'test',
      '--config',
      at('apps/web/playwright.config.ts'),
      ...args,
    ],
    root,
  );
}

process.exitCode = await main(process.argv.slice(2));
