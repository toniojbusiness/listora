import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Which of CI's slow jobs a change starts (README, CI section): the `changes` job's own filters
// and its own planning step, read from ci.yml and run on the files of a change.

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
}
interface Job {
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  steps?: Step[];
}
const workflow = (file: string) =>
  parse(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')) as {
    on: Record<string, unknown>;
    jobs: Record<string, Job>;
  };
const ci = workflow('ci.yml');
const steps = ci.jobs['changes']?.steps ?? [];
const step = (id: string): Step => {
  const found = steps.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`ci.yml's changes job has no ${id} step`);
  return found;
};

/**
 * What dorny/paths-filter answers for a step's filters: a filter is true when one changed file
 * matches it. A file matches when one of the filter's patterns does, or, with
 * `predicate-quantifier: every`, when all of them do; `!pattern` is every file but the pattern's.
 */
function filtered(id: string, files: readonly string[]): Record<string, boolean> {
  const { filters = '', 'predicate-quantifier': quantifier } = step(id).with ?? {};
  const matches = (file: string, pattern: string): boolean =>
    pattern.startsWith('!') ? !matchesGlob(file, pattern.slice(1)) : matchesGlob(file, pattern);
  return Object.fromEntries(
    Object.entries(parse(filters) as Record<string, string[]>).map(([name, patterns]) => [
      name,
      files.some((file) =>
        quantifier === 'every'
          ? patterns.every((pattern) => matches(file, pattern))
          : patterns.some((pattern) => matches(file, pattern)),
      ),
    ]),
  );
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The slow jobs a pull request that changes `files` starts. */
function started(files: readonly string[]): { web: boolean; mac: boolean } {
  const filter = filtered('filter', files);
  const app = filtered('app', files);
  const dir = mkdtempSync(join(tmpdir(), 'ci-changes-'));
  dirs.push(dir);
  const output = join(dir, 'output');
  writeFileSync(output, '');
  // The planning step itself, as on a pull request (it asks GitHub nothing there).
  const plan = spawnSync('bash', ['-e', '-c', step('plan').run ?? ''], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env['PATH'] ?? '',
      GITHUB_OUTPUT: output,
      EVENT: 'pull_request',
      INPUTS: String(filter['ios_inputs']),
      APP: String(app['ios_app']),
      CONTRACT_PACKAGE: String(app['ios_contract_package']),
    },
  });
  expect(plan.status).toBe(0);
  const planned = readFileSync(output, 'utf8');
  // The unit and package tests run whenever the build does, on a pull request.
  expect(planned.includes('ios_unit=true')).toBe(planned.includes('ios=true'));
  return { web: filter['web'] === true, mac: planned.includes('ios=true') };
}

const RUNTIME =
  'apps/ios/Packages/Features/Sources/PhoneExecutionFeature/Resources/phone-runtime.js';
const SERVER = [
  'apps/api/src/sync/large-shop.ts',
  'apps/worker/src/main.ts',
  'packages/automation/src/phone/work.ts',
  'packages/automation/src/phone/work.int.test.ts',
  'packages/db/migrations/20261217022527_client_next_code_from.up.sql',
  'packages/db/src/schema.ts',
  'docs/features/phone-execution.md',
];
const CONTRACT = [
  'packages/api-contract/openapi.yaml',
  'packages/api-contract/paths/clients.yaml',
  'packages/api-contract/bundled/openapi.yaml',
  'packages/api-contract/src/generated/openapi.ts',
  'packages/api-contract/swift/Sources/ListoraAPI/Generated/Types.swift',
];

describe('the slow jobs a pull request starts', () => {
  it.each([
    ['server code', SERVER],
    ['server code that rebuilds the phone runtime', [...SERVER, RUNTIME]],
    ['the rebuilt phone runtime alone', [RUNTIME]],
    [
      'the local stack and its tests',
      [
        ...SERVER,
        'packages/e2e/src/marketplaces.ts',
        'packages/e2e/src/after-sale-room.int.test.ts',
      ],
    ],
    ['the API contract and what is generated from it', [...SERVER, ...CONTRACT]],
    ['documentation of the app', ['apps/ios/README.md', 'docs/features/web.md']],
  ])('starts neither the web job nor a macOS job for %s', (_, files) => {
    expect(started(files)).toEqual({ web: false, mac: false });
  });

  it.each([
    ['a page of the web app', ['apps/web/src/features/clients/ClientPage.tsx']],
    ['a browser test', ['apps/web/e2e/clients.spec.ts']],
    ['the locked dependencies', ['package-lock.json']],
    ['the root manifest', ['package.json']],
  ])('starts the web job, and no macOS job, for %s', (_, files) => {
    expect(started([...SERVER, ...files])).toEqual({ web: true, mac: false });
  });

  it.each([
    ['app source', ['apps/ios/Listora/ListoraApp.swift']],
    ['app source beside the rebuilt phone runtime', [RUNTIME, 'apps/ios/project.yml']],
    [
      "another file of the phone runtime's package",
      ['apps/ios/Packages/Features/Sources/PhoneExecutionFeature/WebPhoneRuntime.swift'],
    ],
    ["the Swift client's hand-written part", ['packages/api-contract/swift/Package.swift']],
    ['the fixtures the app is tested against', ['packages/shared/fixtures/listing-urls.json']],
    ['what builds the app', ['Makefile']],
    ['a script of the iOS jobs', ['scripts/ios-ci-simulator.sh']],
    ['the iOS jobs themselves', ['.github/workflows/ios-tests.yml']],
  ])('starts the macOS jobs, and no web job, for %s', (_, files) => {
    expect(started([...SERVER, ...files])).toEqual({ web: false, mac: true });
  });

  it('starts both for a change to CI itself', () => {
    expect(started(['.github/workflows/ci.yml'])).toEqual({ web: true, mac: true });
  });
});

describe('what still runs everything', () => {
  it('runs the web job on every push to main, whatever changed', () => {
    expect(Object.keys(ci.on)).toContain('push');
    // Skipped only on a pull request, and only when no web input changed.
    expect(ci.jobs['web-browsers']?.if).toBe(
      "${{ !github.event.pull_request.draft && (github.event_name != 'pull_request' || needs.changes.outputs.web == 'true') }}",
    );
  });

  it('runs every iOS test every night: the build, the unit and package tests, and the UI tests', () => {
    const nightly = workflow('ios-nightly.yml');
    expect(Object.keys(nightly.on)).toEqual(['workflow_dispatch', 'schedule']);
    expect(nightly.jobs['ios']).toMatchObject({
      uses: './.github/workflows/ios-tests.yml',
      with: { unit: true, ui: true },
    });
  });
});
