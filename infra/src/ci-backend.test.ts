import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// CI's backend check (README, CI section) is `npm run check` cut into jobs that run side by
// side. Cut another way, it must still run every part, once, and pass only when all of it did.

interface Step {
  name?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Job {
  name?: string;
  needs?: string[];
  if?: string;
  strategy?: { 'fail-fast'?: boolean; matrix?: { shard?: number[] } };
  steps?: Step[];
}
const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const ci = parse(read('.github/workflows/ci.yml')) as { jobs: Record<string, Job> };
const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
const job = (id: string): Job => {
  const found = ci.jobs[id];
  if (found === undefined) throw new Error(`ci.yml has no ${id} job`);
  return found;
};
/** The `npm run <script>` steps of a job, in order. */
const npmRuns = (id: string): string[] =>
  (job(id).steps ?? []).flatMap((step) => {
    const script = /^npm run (\S+)$/.exec(step.run?.trim() ?? '')?.[1];
    return script === undefined ? [] : [script];
  });
/** The scripts an `a && b && c` npm script runs. */
const parts = (script: string): string[] =>
  (scripts[script] ?? '').split(' && ').map((part) => part.replace(/^npm run /, ''));

describe("CI's backend check", () => {
  it('runs every part of `npm run check:static`, once, over the lint job and the static job', () => {
    expect(parts('check:static')).toEqual([
      'format:check',
      'lint',
      'typecheck',
      'contract:check',
      'infra:synth',
    ]);
    // The same parts in the same order: the lint job takes the first two, the static job the rest.
    expect([...npmRuns('backend-lint'), ...npmRuns('backend-static')]).toEqual(
      parts('check:static'),
    );
    expect(npmRuns('backend-lint')).toEqual(['format:check', 'lint']);
  });

  it('runs the unit tests, and every integration test file in exactly one shard', () => {
    expect(npmRuns('backend-unit')).toEqual(['test:unit']);
    const integration = job('backend-integration');
    const shards = integration.strategy?.matrix?.shard ?? [];
    // 1 to N, each once: vitest's `--shard=<n>/<N>` then gives every file to one of them.
    expect(shards).toEqual(shards.map((_, index) => index + 1));
    expect(shards.length).toBeGreaterThan(1);
    const count = String(shards.length);
    expect((integration.steps ?? []).map((step) => step.run).filter(Boolean)).toContain(
      `npm run test:integration -- --shard=\${{ matrix.shard }}/${count}`,
    );
    expect(integration.name).toBe(
      `Backend integration tests (Linux, shard \${{ matrix.shard }} of ${count})`,
    );
    // A failing shard does not stop the others, so each reports its own failures.
    expect(integration.strategy?.['fail-fast']).toBe(false);
    expect(scripts['test:integration']).toBe('vitest run --project integration');
  });

  const backend = job('backend');
  const sumUp = (results: Record<string, string>) =>
    spawnSync('bash', ['-e', '-c', backend.steps?.[0]?.run ?? ''], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env['PATH'] ?? '', ...results },
    });

  it('passes only when every one of its jobs passed', () => {
    const jobs = Object.keys(ci.jobs).filter((id) => id.startsWith('backend-'));
    expect(jobs).toEqual(['backend-lint', 'backend-static', 'backend-unit', 'backend-integration']);
    expect(backend.needs).toEqual(jobs);
    expect(backend.if).toBe('${{ !cancelled() && !github.event.pull_request.draft }}');
    const env = backend.steps?.[0]?.env ?? {};
    expect(Object.values(env)).toEqual(jobs.map((id) => `\${{ needs.${id}.result }}`));
    const passed = Object.fromEntries(Object.keys(env).map((name) => [name, 'success']));
    expect(sumUp(passed).status).toBe(0);
    for (const name of Object.keys(env)) {
      for (const result of ['failure', 'cancelled', 'skipped', '']) {
        const summed = sumUp({ ...passed, [name]: result });
        expect(summed.status).toBe(1);
        expect(summed.stdout).toContain(`ended with '${result}'`);
      }
    }
  });
});
