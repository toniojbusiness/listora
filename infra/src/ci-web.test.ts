import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// CI's web job (README, CI section) is `npm run e2e:web` cut into one job per browser. Cut that
// way it must still run every browser's tests, and pass only when all of them did.

interface Step {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}
interface Job {
  name?: string;
  needs?: string | string[];
  if?: string;
  strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, (string | number)[]> };
  steps?: Step[];
}
const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const ci = parse(read('.github/workflows/ci.yml')) as { jobs: Record<string, Job> };
const job = (id: string): Job => {
  const found = ci.jobs[id];
  if (found === undefined) throw new Error(`ci.yml has no ${id} job`);
  return found;
};
const bash = (script: string, env: Record<string, string>) =>
  spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env['PATH'] ?? '', ...env },
  });

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("CI's web job", () => {
  const browsers = job('web-browsers');
  const runs = (browsers.steps ?? []).filter((step) => step.run !== undefined);

  it("runs the browser tests on every browser of the web app's Playwright configuration", () => {
    const projects = [...read('apps/web/playwright.config.ts').matchAll(/\{ name: '(\w+)', use:/g)];
    expect(projects.map((match) => match[1])).toEqual(['chromium', 'webkit', 'firefox']);
    expect(browsers.strategy?.matrix).toEqual({ browser: projects.map((match) => match[1]) });
    expect(runs.at(-1)?.run).toBe('npm run e2e:web -- --project ${{ matrix.browser }}');
    expect(runs.at(-1)?.if).toBeUndefined();
    // A failing browser does not stop the others, so each reports its own failures.
    expect(browsers.strategy?.['fail-fast']).toBe(false);
  });

  it('runs the unit tests and the guarded build once, beside one browser', () => {
    for (const script of ['npm run test:web', 'npm run web:build']) {
      const step = runs.find((candidate) => candidate.run === script);
      expect(step?.if).toBe("${{ matrix.browser == 'chromium' }}");
    }
  });

  const web = job('web');
  it('sums the browsers up into one result that passes only when all of them passed', () => {
    expect(web.name).toBe('Web app (Linux)');
    expect(web.needs).toEqual(['changes', 'web-browsers']);
    // It runs whenever the browsers' jobs were to run, also after one of them failed.
    expect(web.if).toBe(browsers.if?.replace('${{ ', '${{ !cancelled() && '));
    expect(web.steps?.[0]?.env).toEqual({ BROWSERS: '${{ needs.web-browsers.result }}' });
    const sumUp = (result: string) => bash(web.steps?.[0]?.run ?? '', { BROWSERS: result });
    expect(sumUp('success').status).toBe(0);
    for (const result of ['failure', 'cancelled', 'skipped', '']) {
      expect(sumUp(result).status).toBe(1);
    }
  });
});

describe('the cache of downloaded apt packages', () => {
  const action = parse(read('.github/actions/apt-archives/action.yml')) as {
    outputs: Record<string, { value: string }>;
    runs: { steps: Step[] };
  };
  const step = (id: string): Step => {
    const found = action.runs.steps.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error(`the apt-archives action has no ${id} step`);
    return found;
  };

  it('keys an entry by the jobs that share it and the week, and holds the package files alone', () => {
    const home = mkdtempSync(join(tmpdir(), 'ci-web-'));
    dirs.push(home);
    const output = join(home, 'output');
    writeFileSync(output, '');
    expect(step('key').env).toEqual({ FAMILY: '${{ inputs.family }}', OS: '${{ runner.os }}' });
    const result = bash(step('key').run ?? '', {
      HOME: home,
      GITHUB_OUTPUT: output,
      FAMILY: 'web',
      OS: 'Linux',
    });
    expect(result.status).toBe(0);
    const outputs = readFileSync(output, 'utf8');
    // The key without its last part is the family `Prune superseded caches` keeps one entry of.
    expect(outputs).toMatch(/^key=apt-web-Linux-\d{4}W\d{2}$/m);
    expect(outputs).toContain(`path=${home}/apt-archives/*.deb\n`);
    expect(step('restore').with).toEqual({
      path: '${{ steps.key.outputs.path }}',
      key: '${{ steps.key.outputs.key }}',
      'restore-keys': 'apt-${{ inputs.family }}-${{ runner.os }}-',
    });
  });

  it('is restored before the installs and saved after them, by pushes to main only', () => {
    for (const [id, family, one] of [
      ['web-browsers', 'web', "matrix.browser == 'chromium'"],
      ['backend-integration', 'integration', 'matrix.shard == 1'],
    ] as const) {
      const steps = job(id).steps ?? [];
      const restore = steps.findIndex(
        (candidate) => candidate.uses === './.github/actions/apt-archives',
      );
      const save = steps.findIndex(
        (candidate) => candidate.name === 'Save the downloaded apt packages',
      );
      const installs = steps.flatMap((candidate, index) =>
        /apt-get|--with-deps/.test(candidate.run ?? '') ? [index] : [],
      );
      expect(steps[restore]).toMatchObject({ id: 'apt', with: { family } });
      expect(installs.length).toBeGreaterThan(1);
      for (const install of installs) {
        expect(install).toBeGreaterThan(restore);
        expect(install).toBeLessThan(save);
      }
      // One job of the matrix saves it, and only when this week's entry was not there.
      expect(steps[save]?.if).toBe(
        `\${{ github.event_name == 'push' && ${one} && steps.apt.outputs.cache-hit != 'true' }}`,
      );
      expect(steps[save]?.with).toEqual({
        path: '${{ steps.apt.outputs.path }}',
        key: '${{ steps.apt.outputs.key }}',
      });
    }
  });
});
