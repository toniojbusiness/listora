// Runs the design language's browser tests:
//
//   node apps/web/src/design/testing/run.ts [arguments for Playwright]
//
//   1. builds the gallery (gallery/) into `.local/web/design-gallery`;
//   2. runs Playwright on Chromium and WebKit against it (playwright.config.ts), which pictures
//      the gallery in light and dark at three widths into `.local/web/design-gallery-pictures`
//      and scans it for accessibility.
//
// The browsers are the ones the web app's own tests use: install them once, from `apps/web`,
// with `npm run e2e:browsers`.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { constants } from 'node:os';
import { fileURLToPath } from 'node:url';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const web = at('../../../');
const root = at('../../../../../');

// The checkout's own settings (its web port), as every workspace reads them.
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);

const env = {
  ...process.env,
  PLAYWRIGHT_BROWSERS_PATH: process.env['PLAYWRIGHT_BROWSERS_PATH'] ?? `${root}.local/playwright`,
};

function run(command: string, args: readonly string[]): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: web, env, stdio: 'inherit' });
    child.once('error', fail);
    child.once('exit', (code, signal) => {
      done(code ?? 128 + (signal === null ? 0 : constants.signals[signal]));
    });
  });
}

async function main(args: readonly string[]): Promise<number> {
  const built = await run('npx', ['vite', 'build', '--config', at('./vite.config.ts')]);
  if (built !== 0) return built;
  return run('npx', ['playwright', 'test', '--config', at('./playwright.config.ts'), ...args]);
}

process.exitCode = await main(process.argv.slice(2));
