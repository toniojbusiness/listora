import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// The workflow that starts again a job GitHub cancelled because no runner took it (README, CI
// section). It only takes effect from main, so these tests run its own shell, read from the
// workflow file, against a fake GitHub.

interface Step {
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}
interface Workflow {
  name: string;
  on: Record<string, { workflows?: string[]; types?: string[] } | null>;
  permissions: Record<string, string>;
  jobs: Record<string, { if?: string; permissions?: Record<string, string>; steps?: Step[] }>;
}
const directory = new URL('../../.github/workflows/', import.meta.url);
const read = (file: string): Workflow =>
  parse(readFileSync(new URL(file, directory), 'utf8')) as Workflow;
const workflow = read('retry-unclaimed-jobs.yml');
const retry = workflow.jobs['retry'];
const step = retry?.steps?.[0];
if (retry === undefined || step?.run === undefined) {
  throw new Error('retry-unclaimed-jobs.yml has no retry step');
}

const UNCLAIMED = 'The job was not acquired by Runner of type hosted even after multiple attempts';
/** A job of the run as GitHub lists it, and the messages on its check. */
interface RunJob {
  id: number;
  conclusion: string;
  runner_id?: number | null;
  steps?: number;
  messages?: string[];
}
/** Cancelled after 15 minutes in the queue: no runner, no step, and GitHub's reason. */
const unclaimed = (id: number): RunJob => ({ id, conclusion: 'cancelled', messages: [UNCLAIMED] });
const ran = (id: number, conclusion: string): RunJob => ({
  id,
  conclusion,
  runner_id: 7,
  steps: 9,
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Runs the step for attempt `attempt` of run 500 with `jobs`; answers what it asked GitHub to start. */
function runRetry(jobs: RunJob[], attempt = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'retry-workflow-'));
  dirs.push(dir);
  writeFileSync(
    join(dir, 'jobs.json'),
    JSON.stringify({
      jobs: jobs.map(({ id, conclusion, runner_id = 0, steps = 0 }) => ({
        id,
        conclusion,
        runner_id,
        steps: Array.from({ length: steps }, (_, index) => ({ number: index + 1 })),
      })),
    }),
  );
  for (const { id, messages = [] } of jobs) {
    writeFileSync(
      join(dir, `annotations-${String(id)}.json`),
      JSON.stringify(messages.map((message) => ({ annotation_level: 'failure', message }))),
    );
  }
  writeFileSync(join(dir, 'posts'), '');
  writeFileSync(
    join(dir, 'gh'),
    `#!/usr/bin/env bash
set -euo pipefail
[[ $1 == api ]] || { echo "fake gh: only api, not $*" >&2; exit 2; }
shift
method=GET; path=""; jq=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -X) method=$2; shift 2 ;;
    --jq) jq=$2; shift 2 ;;
    --paginate) shift ;;
    *) path=$1; shift ;;
  esac
done
if [[ $method == POST ]]; then echo "$path" >>"${dir}/posts"; exit 0; fi
case "$path" in
  "repos/o/r/actions/runs/500/attempts/${String(attempt)}/jobs?per_page=100") file="${dir}/jobs.json" ;;
  repos/o/r/check-runs/*/annotations) id=\${path#repos/o/r/check-runs/}; file="${dir}/annotations-\${id%/annotations}.json" ;;
  *) echo "fake gh: no answer for $path" >&2; exit 2 ;;
esac
jq --raw-output "$jq" "$file"
`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  // No input: with a socket for input, bash reads ~/.bashrc, whose PATH can come before the fake.
  const result = spawnSync('bash', ['-e', '-c', step?.run ?? ''], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: `${dir}:${process.env['PATH'] ?? ''}`,
      GITHUB_REPOSITORY: 'o/r',
      GH_TOKEN: 'not-a-token',
      RUN: '500',
      ATTEMPT: String(attempt),
      LAST_ATTEMPT: step?.env?.['LAST_ATTEMPT'] ?? '',
    },
  });
  const posts = readFileSync(join(dir, 'posts'), 'utf8').trim();
  return {
    status: result.status,
    log: `${result.stdout}${result.stderr}`,
    started: posts === '' ? [] : posts.split('\n'),
  };
}

describe('the retry of jobs no runner took', () => {
  it('starts such a job again, and only that job', () => {
    // The macOS build never got a runner, so the job that sums the iOS jobs up failed.
    const result = runRetry([ran(1, 'success'), unclaimed(2), ran(3, 'failure')]);
    expect(result).toMatchObject({ status: 0, started: ['repos/o/r/actions/jobs/2/rerun'] });
  });

  it('starts every failed job of the run again when several were left without a runner', () => {
    const result = runRetry([unclaimed(2), unclaimed(4), ran(3, 'failure')]);
    expect(result).toMatchObject({
      status: 0,
      started: ['repos/o/r/actions/runs/500/rerun-failed-jobs'],
    });
  });

  it.each([
    ['a job that ran and failed', [ran(1, 'failure')]],
    ['a job that was cancelled while it ran', [ran(1, 'cancelled')]],
    [
      'a job cancelled before it started for another reason (the rest of a matrix that failed fast)',
      [
        ran(1, 'failure'),
        { id: 2, conclusion: 'cancelled', messages: ['The operation was canceled.'] },
      ],
    ],
    ['a job that was skipped', [ran(1, 'failure'), { id: 2, conclusion: 'skipped' }]],
  ])('starts nothing again for %s', (_, jobs) => {
    const result = runRetry(jobs);
    expect(result.log).toContain('nothing to retry');
    expect(result).toMatchObject({ status: 0, started: [] });
  });

  it("gives up after the run's third attempt, and says so", () => {
    expect(step.env?.['LAST_ATTEMPT']).toBe('3');
    expect(runRetry([unclaimed(2)], 2).started).toEqual(['repos/o/r/actions/jobs/2/rerun']);
    const last = runRetry([unclaimed(2)], 3);
    expect(last.log).toContain('::warning::No runner took 1 job(s) of run 500 in attempt 3 either');
    expect(last).toMatchObject({ status: 0, started: [] });
  });

  it('looks at failed runs of the workflows with macOS jobs, never at a run a newer push replaced', () => {
    expect(workflow.on).toEqual({
      workflow_run: { workflows: ['CI', 'iOS nightly', 'Full-stack E2E'], types: ['completed'] },
    });
    // A replaced or stopped run ends `cancelled`, with jobs cancelled in the queue on purpose.
    expect(retry.if).toBe("${{ github.event.workflow_run.conclusion == 'failure' }}");
    expect(step.env).toMatchObject({
      RUN: '${{ github.event.workflow_run.id }}',
      ATTEMPT: '${{ github.event.workflow_run.run_attempt }}',
    });
    // Every workflow with a macOS job is one of them, by its name or by the workflow that calls it.
    const names = new Map<string, string>();
    const onMac: string[] = [];
    const calls = new Map<string, string[]>();
    for (const file of readdirSync(directory).filter((name) => name.endsWith('.yml'))) {
      const source = readFileSync(new URL(file, directory), 'utf8');
      const parsed = parse(source) as Workflow;
      names.set(file, parsed.name);
      if (source.includes('runs-on: macos-')) onMac.push(file);
      calls.set(
        file,
        [...source.matchAll(/uses: \.\/\.github\/workflows\/(\S+\.yml)/g)].map((m) => m[1] ?? ''),
      );
    }
    const watched = new Set(workflow.on['workflow_run']?.workflows);
    for (const file of onMac) {
      const callers = [...calls]
        .filter(([, called]) => called.includes(file))
        .map(([name]) => name);
      // A workflow others call has no runs of its own; one started by hand only is watched by hand.
      const starts = Object.keys(read(file).on);
      if (starts.length === 1 && starts[0] === 'workflow_dispatch') continue;
      const runsAs = callers.length > 0 ? callers : [file];
      for (const runner of runsAs) expect(watched).toContain(names.get(runner));
    }
  });

  it('can start jobs again and read why one was cancelled, and runs nothing from the run it looks at', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(retry.permissions).toEqual({ actions: 'write', checks: 'read' });
    // No checkout, no action: one step of shell that reads ids and asks GitHub.
    expect(retry.steps).toHaveLength(1);
    expect(step.uses).toBeUndefined();
    const run = step.run ?? '';
    expect(run).not.toContain('${{');
    const asked = runRetry([unclaimed(2)]);
    expect(asked.started).toEqual(['repos/o/r/actions/jobs/2/rerun']);
  });
});
