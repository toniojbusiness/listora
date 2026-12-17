import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// The release gate (infra/README.md, Deploying from GitHub): the step of Deploy personal that
// decides whether a commit of main is released, and the names CI gives it to decide with. These
// tests run the workflows' own shell, read from the workflow files, against a fake GitHub.

interface Step {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}
interface Job {
  name?: string;
  needs?: string | string[];
  if?: string;
  outputs?: Record<string, string>;
  steps?: Step[];
}
const workflow = (file: string) =>
  parse(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')) as {
    jobs: Record<string, Job>;
  };
const ci = workflow('ci.yml');
const personal = workflow('deploy-personal.yml');
const personalConcurrency = (personal as unknown as { concurrency: unknown }).concurrency;
const gate = personal.jobs['commit']?.steps?.[0];
if (gate?.run === undefined) throw new Error('deploy-personal.yml has no gate step');
const SERVER_CHECKS = (gate.env?.['SERVER_CHECKS'] ?? '').split('\n').filter((name) => name !== '');

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'release-gate-'));
  dirs.push(dir);
  return dir;
};
/**
 * GitHub runs a step's `run` with `bash -e`. No input: bash reads `~/.bashrc`, which can put
 * another PATH before the fakes, when its input is a socket, as a pipe from Node is on macOS.
 */
const bash = (script: string, cwd: string, env: Record<string, string>) =>
  spawnSync('bash', ['-e', '-c', script], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env['PATH'] ?? '', ...env },
  });

const hex = (letter: string): string => letter.repeat(40);
/** The commit of main the gate decides about, its tree, and the commit before it on main. */
const SHA = hex('a');
const TREE = hex('1');
const BEFORE = hex('b');
/** The head of the pull request merged as SHA. */
const PULL_HEAD = hex('c');
/** The name of CI's job that sums the server checks up, and what its notice says. */
const PROOF_CHECK = 'Server checks (Linux)';
const notice = (tree: string, base: string): string => `tree ${tree} on ${base}`;

/** A check run as the fake GitHub holds it. `from` is the poll it first shows at (default 0). */
interface Check {
  commit: string;
  name: string;
  status?: string;
  conclusion?: string | null;
  app?: string;
  from?: number;
  /** The notices on the check, as its annotations. */
  notices?: string[];
}
interface Pull {
  merged_at: string | null;
  merge_commit_sha: string;
  head: { sha: string };
}
interface World {
  /** main's commits, oldest first: what `compare` answers from. */
  history?: string[];
  /** The deployments to the environment, oldest first, each with its newest state. */
  deployments?: { sha: string; state: string }[];
  /** The pull requests GitHub lists for a commit. */
  pulls?: Record<string, Pull[]>;
  checks?: Check[];
}
const passed = (commit: string, name: string, from = 0): Check => ({ commit, name, from });
/** CI's `server` job on a commit, passed, saying it ran on `tree` changed from `base`. */
const proof = (commit: string, tree: string, base: string, from = 0): Check => ({
  commit,
  name: PROOF_CHECK,
  from,
  notices: [notice(tree, base)],
});
const checksOf = (commit: string, conclusion = 'success', from = 0): Check[] =>
  SERVER_CHECKS.map((name) => ({ commit, name, conclusion, from }));
const mainsChecks = (conclusion = 'success', from = 0): Check[] => checksOf(SHA, conclusion, from);
const merged = (head = PULL_HEAD, mergeCommit = SHA): Pull => ({
  merged_at: '2026-12-17T07:09:31Z',
  merge_commit_sha: mergeCommit,
  head: { sha: head },
});
/** The tree and parent the fake GitHub gives a commit: SHA's are TREE and BEFORE. */
const treeOf = (commit: string): string =>
  commit === SHA ? TREE : `${commit.slice(0, 20)}${hex('7').slice(0, 20)}`;
const parentOf = (commit: string, history: readonly string[]): string =>
  commit === SHA ? BEFORE : (history[history.indexOf(commit) - 1] ?? hex('0'));

/**
 * Runs the gate step for the run of `sha`, started at poll `at`, against a fake `gh` that
 * answers the API reads the step makes from `world`, applying the step's own `--jq` with the
 * real jq, and a fake `sleep`. A poll is the gate's half minute between two looks at GitHub;
 * the fake sleep moves the world on to the next poll at which a check changes (the looks in
 * between would all see the same), or by one, and gives up 60 polls after the last change, so
 * no test can wait for ever.
 */
function runGate(world: World, { sha = SHA, at = 0 } = {}) {
  const dir = temp();
  const history = world.history ?? [BEFORE, SHA];
  writeFileSync(
    join(dir, 'world.json'),
    JSON.stringify({
      history,
      commits: Object.fromEntries(
        history.map((commit) => [
          commit,
          { tree: treeOf(commit), parent: parentOf(commit, history) },
        ]),
      ),
      deployments: (world.deployments ?? []).map((deployment, index) => ({
        id: index + 1,
        ...deployment,
      })),
      pulls: world.pulls ?? {},
      checks: (world.checks ?? []).map((check, index) => ({
        id: index + 1,
        status: 'completed',
        conclusion: 'success',
        app: 'github-actions',
        from: 0,
        notices: [],
        ...check,
      })),
    }),
  );
  writeFileSync(join(dir, 'poll'), String(at));
  writeFileSync(join(dir, 'calls'), '');
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub(
    'sleep',
    `[[ $1 == 30 ]] || { echo "fake sleep: a poll is 30 seconds, not $1" >&2; kill "$PPID"; }
poll=$(cat "${dir}/poll")
next=$(jq --argjson poll "$poll" '[.checks[].from | select(. > $poll)] | min // empty' "${dir}/world.json")
if [[ -z $next ]]; then
  next=$(( poll + 1 ))
  if (( next > ${String(at)} + 60 )); then echo "the gate is still waiting after 60 polls" >&2; kill "$PPID"; fi
fi
echo "$next" >"${dir}/poll"`,
  );
  stub(
    'gh',
    `echo "$*" >>"${dir}/calls"
[[ $1 == api ]] || { echo "fake gh: only api, not $*" >&2; exit 2; }
shift
path=""; jq=""; name=""; latest=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    -X) [[ $2 == GET ]] || { echo "fake gh: the gate only reads, not $2" >&2; exit 2; }; shift 2 ;;
    -f) case "$2" in check_name=*) name=\${2#check_name=} ;; filter=latest) latest=1 ;; *) exit 2 ;; esac; shift 2 ;;
    --jq) jq=$2; shift 2 ;;
    *) path=$1; shift ;;
  esac
done
poll=$(cat "${dir}/poll")
world() { jq --argjson poll "$poll" --arg name "$name" "$@" "${dir}/world.json"; }
case "$path" in
  "repos/o/r/deployments?environment=personal&per_page=30")
    # Newest first, as GitHub lists them.
    answer=$(world '[.deployments | reverse | .[] | {id, sha}]') ;;
  repos/o/r/deployments/*/statuses\\?per_page=1)
    id=\${path#repos/o/r/deployments/}
    answer=$(world --argjson id "\${id%/statuses*}" '[.deployments[] | select(.id == $id) | {state}]') ;;
  repos/o/r/compare/*...*)
    range=\${path#repos/o/r/compare/}
    answer=$(world --arg base "\${range%...*}" --arg head "\${range#*...}" '
      (.history | index($base)) as $b | (.history | index($head)) as $h
      | {status: (if $b == null or $h == null then "diverged" elif $h > $b then "ahead"
          elif $h == $b then "identical" else "behind" end)}') ;;
  repos/o/r/git/commits/*)
    answer=$(world --arg commit "\${path#repos/o/r/git/commits/}" '.commits[$commit]
      | {tree: {sha: .tree}, parents: [{sha: .parent}]}') ;;
  repos/o/r/commits/*/pulls)
    commit=\${path#repos/o/r/commits/}
    answer=$(world --arg commit "\${commit%/pulls}" '.pulls[$commit] // []') ;;
  repos/o/r/commits/*/check-runs)
    # As GitHub answers \`check_name\` with \`filter=latest\`: the newest run of that name.
    [[ -n $name && -n $latest ]] || { echo "fake gh: check-runs without a name or latest" >&2; exit 2; }
    commit=\${path#repos/o/r/commits/}; commit=\${commit%/check-runs}
    answer=$(world --arg commit "$commit" '{check_runs: ([.checks[]
      | select(.commit == $commit and .name == $name and .from <= $poll)] | sort_by(.from) | .[-1:]
      | map({id, name, status, conclusion, app: {slug: .app}}))}') ;;
  repos/o/r/check-runs/*/annotations)
    id=\${path#repos/o/r/check-runs/}
    answer=$(world --argjson id "\${id%/annotations}" '[.checks[] | select(.id == $id) | .notices[]
      | {annotation_level: "notice", title: "Server checks passed", message: .}]') ;;
  *) echo "fake gh: no answer for $path" >&2; exit 2 ;;
esac
jq --raw-output "$jq" <<<"$answer"`,
  );
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const result = bash(gate?.run ?? '', dir, {
    PATH: `${dir}:${process.env['PATH'] ?? ''}`,
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    GH_TOKEN: 'not-a-token',
    SHA: sha,
    SERVER_CHECKS: gate?.env?.['SERVER_CHECKS'] ?? '',
    PROOF_CHECK: gate?.env?.['PROOF_CHECK'] ?? '',
    ENVIRONMENT: gate?.env?.['ENVIRONMENT'] ?? '',
  });
  return {
    status: result.status,
    log: `${result.stdout}${result.stderr}`,
    /** The commit handed to the deploy job, or '' when nothing deploys. */
    released: /^sha=(.*)$/m.exec(readFileSync(output, 'utf8'))?.[1] ?? '',
    /** What the run's summary page says. */
    summary: readFileSync(summary, 'utf8'),
    /** The poll the step ended at. */
    poll: Number(readFileSync(join(dir, 'poll'), 'utf8')),
    calls: readFileSync(join(dir, 'calls'), 'utf8'),
  };
}
const pullsOfSha = { [SHA]: [merged()] };

describe('the release gate', { timeout: 30_000 }, () => {
  it('reads GitHub with the names CI gives its server checks', () => {
    expect(SERVER_CHECKS).toEqual(['changes', 'backend', 'image'].map((job) => ci.jobs[job]?.name));
    // The proof is the `server` job of CI, by its name, and its notice, word for word.
    expect(gate.env?.['PROOF_CHECK']).toBe(ci.jobs['server']?.name);
    expect(gate.env?.['PROOF_CHECK']).toBe(PROOF_CHECK);
    expect(gate.run).toContain(`proof="${notice('$tree', '$base')}"`);
    expect(ci.jobs['server']?.steps?.[0]?.run).toContain(
      `echo "::notice title=Server checks passed::${notice('$TREE', '$BASE')}"`,
    );
  });

  it("releases at once on the pull request's proof for the same tree on the same commit", () => {
    const result = runGate({
      pulls: pullsOfSha,
      // main's own run has only started.
      checks: [
        ...SERVER_CHECKS.map((name) => ({
          commit: SHA,
          name,
          status: 'in_progress',
          conclusion: null,
        })),
        proof(PULL_HEAD, TREE, BEFORE),
      ],
    });
    expect(result.summary).toContain("so main's run is not waited for");
    expect(result).toMatchObject({ status: 0, released: SHA, poll: 0 });
  });

  it('matches the tree, not a commit: the branch head and the merged commit have other names', () => {
    // The pull request's head is another commit than the one on main (a squash merge), and the
    // proof names neither: only the tree and the commit it changes.
    expect(PULL_HEAD).not.toBe(SHA);
    expect(notice(TREE, BEFORE)).not.toContain(SHA);
    expect(notice(TREE, BEFORE)).not.toContain(PULL_HEAD);
    const result = runGate({ pulls: pullsOfSha, checks: [proof(PULL_HEAD, TREE, BEFORE)] });
    expect(result).toMatchObject({ status: 0, released: SHA, poll: 0 });
  });

  it("waits for main's run when main had moved: the pull request tested another tree", () => {
    const result = runGate({
      pulls: pullsOfSha,
      checks: [
        // Tested before another merge: other files, on the commit main was at then.
        proof(PULL_HEAD, hex('2'), hex('d')),
        ...mainsChecks('success', 1),
      ],
    });
    expect(result.summary).toContain(`passed for it in main's own run`);
    expect(result).toMatchObject({ status: 0, released: SHA, poll: 1 });
  });

  it.each([
    ['the same tree on another commit', [notice(TREE, hex('d'))]],
    ['another tree on the same commit', [notice(hex('2'), BEFORE)]],
    ['a passed check that says nothing of what it ran on', []],
    ['a notice that only holds the tree and the commit', [`x ${notice(TREE, BEFORE)} y`]],
  ])("does not take %s for this commit's proof", (_, notices) => {
    const result = runGate({
      pulls: pullsOfSha,
      checks: [{ commit: PULL_HEAD, name: PROOF_CHECK, notices }, ...mainsChecks('failure', 1)],
    });
    expect(result).toMatchObject({ status: 1, released: '', poll: 1 });
  });

  it('does not take the notice from another check of the pull request', () => {
    const result = runGate({
      pulls: pullsOfSha,
      checks: [
        { commit: PULL_HEAD, name: 'Backend unit tests (Linux)', notices: [notice(TREE, BEFORE)] },
        ...mainsChecks('failure', 1),
      ],
    });
    expect(result).toMatchObject({ status: 1, released: '', poll: 1 });
  });

  it.each([
    ['failed', { conclusion: 'failure' }],
    ['was cancelled', { conclusion: 'cancelled' }],
    ['is still running', { status: 'in_progress', conclusion: null }],
    ['comes from another app', { app: 'someone-elses-app' }],
  ])('never releases on a proof that %s', (_, check) => {
    const unproven = { ...proof(PULL_HEAD, TREE, BEFORE), ...check };
    // main's own run then fails: nothing is released.
    const failed = runGate({ pulls: pullsOfSha, checks: [unproven, ...mainsChecks('failure', 1)] });
    expect(failed).toMatchObject({ status: 1, released: '', poll: 1 });
    // And it is main's own run that releases it when that passes.
    const ok = runGate({ pulls: pullsOfSha, checks: [unproven, ...mainsChecks('success', 1)] });
    expect(ok.summary).toContain("in main's own run");
    expect(ok).toMatchObject({ status: 0, released: SHA, poll: 1 });
  });

  it('releases a change that failed and then passed on a re-run only by the newest result', () => {
    const failed = { ...proof(PULL_HEAD, TREE, BEFORE), conclusion: 'failure', notices: [] };
    const rerunPassed = runGate({
      pulls: pullsOfSha,
      checks: [failed, proof(PULL_HEAD, TREE, BEFORE, 1)],
    });
    expect(rerunPassed).toMatchObject({ status: 0, released: SHA, poll: 1 });
    const rerunFailed = runGate({
      pulls: pullsOfSha,
      checks: [proof(PULL_HEAD, TREE, BEFORE, -1), failed, ...mainsChecks('failure', 1)],
    });
    expect(rerunFailed).toMatchObject({ status: 1, released: '' });
  });

  it('never releases from a red main, whatever the pull request proved, and says why', () => {
    const [first = '', ...rest] = SERVER_CHECKS;
    const result = runGate({
      pulls: pullsOfSha,
      checks: [
        proof(PULL_HEAD, TREE, BEFORE),
        { commit: SHA, name: first, conclusion: 'failure' },
        ...rest.map((name) => passed(SHA, name)),
      ],
    });
    expect(result.log).toContain(`::error::${first} ended with 'failure' for ${SHA}`);
    expect(result.summary).toBe(`Nothing released: ${first} ended with 'failure' for ${SHA}.\n`);
    expect(result).toMatchObject({ status: 1, released: '', poll: 0 });
  });

  it('takes a proof only from the pull request merged as this very commit', () => {
    for (const pulls of [
      // No pull request: a direct push.
      [],
      // A pull request that only contains the commit, merged as another one.
      [merged(PULL_HEAD, hex('e'))],
      // One that was closed without a merge.
      [{ ...merged(), merged_at: null }],
    ]) {
      const result = runGate({
        pulls: { [SHA]: pulls },
        checks: [proof(PULL_HEAD, TREE, BEFORE), ...mainsChecks('failure', 1)],
      });
      expect(result).toMatchObject({ status: 1, released: '', poll: 1 });
      expect(result.calls).not.toContain(`commits/${PULL_HEAD}/check-runs`);
    }
  });

  it('only reads GitHub', () => {
    const result = runGate({ pulls: pullsOfSha, checks: mainsChecks('success', 1) });
    expect(result.status).toBe(0);
    for (const call of result.calls.trim().split('\n')) {
      expect(call).toMatch(/^api (-X GET )?repos\/o\/r\//);
    }
  });
});

// Each run of the simulation starts a shell and a dozen fakes: seconds, on a busy machine.
describe('releases under frequent merges', { timeout: 60_000 }, () => {
  /** Half a minute, the gate's wait between two looks at GitHub. */
  const MINUTE = 2;
  /** Main's own server checks, from the push: about ten minutes. */
  const CHECKS = 10 * MINUTE;
  /** The deploy job, from the gate's go: six and a half minutes. */
  const DEPLOY = 13;
  const [A, B, C] = [hex('a'), hex('3'), hex('4')];

  it('releases its commit although main has moved past it', () => {
    // The next merge came while this run waited for its checks.
    const result = runGate({ history: [BEFORE, SHA, B], checks: mainsChecks('success', 3) });
    expect(result).toMatchObject({ status: 0, released: SHA, poll: 3 });
    // It never asks where main is: nothing that happens to main can make it give up.
    expect(result.calls).not.toContain('commits/main');
    expect(gate.run).not.toContain('commits/main');
  });

  /**
   * GitHub's side of the workflow's concurrency group, as the workflow sets it: one run at a
   * time, in the order of the pushes; a run that has started is never cancelled; one run waits,
   * and a newer one takes its place. Each run that starts runs the gate step for its commit
   * and, when the step picks it, deploys it for DEPLOY polls.
   */
  function releaseRuns(
    pushes: { sha: string; at: number }[],
    world: (history: string[]) => World,
  ): { released: { sha: string; at: number; live: number }[]; outcome: Record<string, string> } {
    expect(personalConcurrency).toEqual({ group: 'deploy-personal', 'cancel-in-progress': false });
    const history = [BEFORE, ...pushes.map((push) => push.sha)];
    const released: { sha: string; at: number; live: number }[] = [];
    const outcome: Record<string, string> = {};
    let free = 0;
    let waiting: { sha: string; at: number } | undefined;
    const start = (push: { sha: string; at: number }, at: number): void => {
      const result = runGate(
        {
          ...world(history),
          history,
          deployments: released.map(({ sha }) => ({ sha, state: 'success' })),
        },
        { sha: push.sha, at },
      );
      // Green only when it released its commit.
      expect(result.status === 0).toBe(result.released === push.sha);
      outcome[push.sha] = result.status === 0 ? 'released' : result.summary.trim();
      free = result.poll;
      if (result.status === 0) {
        free += DEPLOY;
        released.push({ sha: push.sha, at: result.poll, live: free });
      }
    };
    const startWaiting = (): void => {
      const next = waiting;
      waiting = undefined;
      if (next !== undefined) start(next, free);
    };
    for (const push of pushes) {
      // Whatever ended before this push let the waiting run start.
      while (waiting !== undefined && free <= push.at) startWaiting();
      if (free <= push.at) {
        start(push, push.at);
      } else {
        if (waiting !== undefined) outcome[waiting.sha] = 'replaced while waiting (cancelled)';
        waiting = push;
      }
    }
    while (waiting !== undefined) startWaiting();
    return { released, outcome };
  }

  it('releases the first of three merges two minutes apart when its checks pass, then the newest', () => {
    const pushes = [A, B, C].map((sha, index) => ({ sha, at: index * 2 * MINUTE }));
    // No pull request's proof: every commit waits for main's own checks, which are not
    // cancelled by the next merge (ci.yml's concurrency) and pass ten minutes after its push.
    const { released, outcome } = releaseRuns(pushes, () => ({
      checks: pushes.flatMap((push) => checksOf(push.sha, 'success', push.at + CHECKS)),
    }));
    expect(outcome).toEqual({
      [A]: 'released',
      // B's run waited behind A's and was replaced by C's: B is part of C.
      [B]: 'replaced while waiting (cancelled)',
      [C]: 'released',
    });
    expect(released).toEqual([
      // A: as soon as its own checks passed, ten minutes after its merge, not after main went quiet.
      { sha: A, at: CHECKS, live: CHECKS + DEPLOY },
      // C: its checks had passed while A deployed, so its run released it the moment it started.
      { sha: C, at: CHECKS + DEPLOY, live: CHECKS + 2 * DEPLOY },
    ]);
  });

  it('keeps releasing while merges keep coming every two minutes for an hour', () => {
    const pushes = Array.from({ length: 30 }, (_, index) => ({
      sha: index.toString(16).padStart(2, '0').repeat(20),
      at: index * 2 * MINUTE,
    }));
    const { released, outcome } = releaseRuns(pushes, () => ({
      checks: pushes.flatMap((push) => checksOf(push.sha, 'success', push.at + CHECKS)),
    }));
    // Before, each run gave up when the next merge came, and nothing was live until they stopped.
    const first = released[0];
    expect(first).toEqual({ sha: pushes[0]?.sha, at: CHECKS, live: CHECKS + DEPLOY });
    // A release lands at least every (checks + deploy), each newer than the one before...
    for (const [index, release] of released.entries()) {
      const before = released[index - 1];
      if (before === undefined) continue;
      expect(release.live - before.live).toBeLessThanOrEqual(CHECKS + DEPLOY);
      expect(release.sha > before.sha).toBe(true);
    }
    expect(released.length).toBeGreaterThanOrEqual(5);
    // ...the last merge is released, and no run ended green without releasing.
    expect(released.at(-1)?.sha).toBe(pushes.at(-1)?.sha);
    expect(Object.values(outcome).every((o) => o === 'released' || o.startsWith('replaced'))).toBe(
      true,
    );
  });

  it("releases each of three merges at once when each carries its pull request's proof", () => {
    const pushes = [A, B, C].map((sha, index) => ({ sha, at: index * 2 * MINUTE }));
    const head = (sha: string): string => `${sha.slice(0, 20)}${hex('5').slice(0, 20)}`;
    const { released } = releaseRuns(pushes, (history) => ({
      pulls: Object.fromEntries(
        pushes.map((push) => [push.sha, [merged(head(push.sha), push.sha)]]),
      ),
      checks: pushes.map((push) =>
        proof(head(push.sha), treeOf(push.sha), parentOf(push.sha, history)),
      ),
    }));
    // A at once; C (B was replaced while it waited) the moment A's deploy ended.
    expect(released).toEqual([
      { sha: A, at: 0, live: DEPLOY },
      { sha: C, at: DEPLOY, live: 2 * DEPLOY },
    ]);
  });

  it('fails, and says so, when a server check failed for its commit: the next run goes on', () => {
    const pushes = [A, B].map((sha, index) => ({ sha, at: index * 2 * MINUTE }));
    const { released, outcome } = releaseRuns(pushes, () => ({
      checks: [...checksOf(A, 'failure', CHECKS), ...checksOf(B, 'success', 2 * MINUTE + CHECKS)],
    }));
    expect(outcome[A]).toBe(
      `Nothing released: ${SERVER_CHECKS[0] ?? ''} ended with 'failure' for ${A}.`,
    );
    expect(released.map((release) => release.sha)).toEqual([B]);
  });

  it('refuses, in words, to put an older commit over the one that is live', () => {
    // A run of an old push, started again after a newer commit was released.
    const result = runGate({
      history: [BEFORE, SHA, B],
      deployments: [{ sha: B, state: 'success' }],
      checks: mainsChecks(),
    });
    const words = `Nothing released: ${B} is live, and ${SHA} is not newer than it (behind).`;
    expect(result.summary).toBe(`${words}\n`);
    expect(result.log).toContain(`::error::${words}`);
    expect(result).toMatchObject({ status: 1, released: '' });
  });

  it.each([
    ['a newer commit than the live one', [{ sha: BEFORE, state: 'success' }]],
    ['the live commit again', [{ sha: SHA, state: 'success' }]],
    [
      'a commit after a deploy that failed',
      [
        { sha: BEFORE, state: 'success' },
        { sha: B, state: 'failure' },
      ],
    ],
    ['the first commit ever', []],
  ])('releases %s', (_, deployments) => {
    const result = runGate({ history: [BEFORE, SHA, B], deployments, checks: mainsChecks() });
    expect(result).toMatchObject({ status: 0, released: SHA });
  });
});

describe("CI's name for what it tested", () => {
  const changes = ci.jobs['changes'];
  const server = ci.jobs['server'];
  const content = changes?.steps?.find((step) => step.id === 'content');
  if (content?.run === undefined || server === undefined) {
    throw new Error('ci.yml needs the content step and the server job');
  }
  const git = (cwd: string, ...args: string[]): string => {
    const result = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: cwd,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  /** A checkout of one commit of `origin`, as actions/checkout makes it. */
  const checkoutOf = (origin: string, commit: string): string => {
    const checkout = temp();
    git(checkout, 'init', '--quiet');
    git(checkout, 'remote', 'add', 'origin', origin);
    git(checkout, 'fetch', '--quiet', '--depth=1', 'origin', commit);
    git(checkout, 'checkout', '--quiet', 'FETCH_HEAD');
    return checkout;
  };
  /** The naming step's outputs in a checkout of `commit`. */
  const named = (origin: string, commit: string): Record<string, string> => {
    const checkout = checkoutOf(origin, commit);
    const output = join(checkout, 'github-output');
    writeFileSync(output, '');
    const result = bash(content.run ?? '', checkout, { GITHUB_OUTPUT: output });
    expect(result.status).toBe(0);
    return Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('=') as [string, string]),
    );
  };
  /** A repository with a `main` branch that serves any commit, as GitHub does. */
  const repository = () => {
    const origin = temp();
    git(origin, 'init', '--quiet', '--initial-branch=main');
    git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    const commit = (file: string, text: string, message: string): string => {
      mkdirSync(dirname(join(origin, file)), { recursive: true });
      writeFileSync(join(origin, file), text);
      git(origin, 'add', file);
      git(origin, 'commit', '--quiet', '-m', message);
      return git(origin, 'rev-parse', 'HEAD');
    };
    /** GitHub's merge of `branch` into main, which a pull request's run checks out. */
    const testMerge = (branch: string): string => {
      git(origin, 'checkout', '--quiet', '--detach', 'main');
      git(origin, 'merge', '--quiet', '--no-ff', '-m', `Merge ${branch} into main`, branch);
      return git(origin, 'rev-parse', 'HEAD');
    };
    /** What lands on main when the pull request is merged: one squashed commit. */
    const squash = (branch: string, message: string): string => {
      git(origin, 'checkout', '--quiet', 'main');
      git(origin, 'merge', '--quiet', '--squash', branch);
      git(origin, 'commit', '--quiet', '-m', message);
      return git(origin, 'rev-parse', 'HEAD');
    };
    return { origin, commit, testMerge, squash };
  };

  it('names the tree and the changed commit, the same for a pull request and for its merge', () => {
    const { origin, commit, testMerge, squash } = repository();
    commit('server.ts', 'one\n', 'first');
    const main = commit('server.ts', 'two\n', 'main moves on');
    git(origin, 'checkout', '--quiet', '-b', 'branch', 'HEAD~1');
    // A message line that looks like a header must not be taken for the parent.
    commit('feature.ts', 'new\n', `a change\n\nparent ${hex('9')}\n`);
    const tested = testMerge('branch');
    const merged = squash('branch', `a change (#1)\n\nparent ${hex('9')}\n`);

    const onPullRequest = named(origin, tested);
    expect(onPullRequest).toEqual({
      tree: git(origin, 'rev-parse', `${tested}^{tree}`),
      base: main,
    });
    // Another commit, the same files on the same commit before: the same name.
    expect(merged).not.toBe(tested);
    expect(named(origin, merged)).toEqual(onPullRequest);
    // The branch alone was not what the run tested: it lacks main's newer change.
    expect(git(origin, 'rev-parse', 'branch^{tree}')).not.toBe(onPullRequest['tree']);
  });

  it('checks the migration order against the commit in the name, also in a re-run after the merge', () => {
    const order = ci.jobs['backend-static']?.steps?.find((step) => step.id === 'migrations');
    // The same reading of the first parent as the naming step.
    const parent = /\$\(git cat-file commit HEAD \| awk .*\)/.exec(content.run ?? '')?.[0];
    expect(parent).toBeDefined();
    expect(order?.run).toContain(`parent=${parent ?? ''}`);
    expect(order?.env).toEqual({
      BASE_REF: "${{ github.event_name == 'pull_request' && github.base_ref || '' }}",
      BEFORE: "${{ github.event_name == 'push' && github.event.before || '' }}",
    });

    const { origin, commit, testMerge, squash } = repository();
    const migration = (name: string) => commit(`packages/db/migrations/${name}.up.sql`, '', name);
    commit(
      'scripts/check-migration-order.sh',
      readFileSync(new URL('../../scripts/check-migration-order.sh', import.meta.url), 'utf8'),
      'the script',
    );
    chmodSync(join(origin, 'scripts/check-migration-order.sh'), 0o755);
    git(origin, 'commit', '--quiet', '-am', 'executable');
    migration('20260101000000_first');
    git(origin, 'branch', 'older');
    git(origin, 'branch', 'newer');
    migration('20260301000000_merged_meanwhile');
    git(origin, 'checkout', '--quiet', 'older');
    migration('20260201000000_sorts_before_mains_newest');
    git(origin, 'checkout', '--quiet', 'newer');
    migration('20260401000000_sorts_after');
    const run = (commitToCheck: string) =>
      bash(order?.run ?? '', checkoutOf(origin, commitToCheck), { BASE_REF: 'main', BEFORE: '' });

    // On the pull request, before the merge: refused, as it always was.
    const older = testMerge('older');
    const before = run(older);
    expect(before.status).not.toBe(0);
    expect(before.stderr).toContain('20260201000000_sorts_before_mains_newest sorts before');
    // Merged all the same, then its failed job run again: main now holds the migration, so
    // nothing is new against main. Against the commit in the run's name it still is.
    squash('older', 'merged while red (#1)');
    const rerun = run(older);
    expect(rerun.stdout).toContain('migration order: 0 new migration(s)');
    expect(rerun.status).not.toBe(0);
    expect(rerun.stderr).toContain('20260201000000_sorts_before_mains_newest sorts before');

    // A migration that sorts after main's newest passes both comparisons.
    git(origin, 'checkout', '--quiet', 'main');
    git(origin, 'reset', '--quiet', '--hard', 'HEAD~1');
    const ok = run(testMerge('newer'));
    expect(
      ok.stdout.match(/1 new migration\(s\), all after 20260301000000_merged_meanwhile/g),
    ).toHaveLength(2);
    expect(ok.status).toBe(0);
  });

  it('hands both to the one job that sums up the server checks, whose name never changes', () => {
    expect(changes?.outputs).toMatchObject({
      tree: '${{ steps.content.outputs.tree }}',
      base: '${{ steps.content.outputs.base }}',
    });
    expect(server.needs).toEqual(['changes', 'backend', 'image']);
    expect(server.if).toBe('${{ !cancelled() && !github.event.pull_request.draft }}');
    // A fixed name: a run cancelled before it is named leaves no check that nothing replaces.
    expect(server.name).toBe(PROOF_CHECK);
    expect(server.name).not.toContain('${{');
  });

  it('tests that one commit in every job: no checkout names another', () => {
    const checkouts = Object.values(ci.jobs).flatMap((job) =>
      (job.steps ?? []).filter((step) => step.uses?.startsWith('actions/checkout@')),
    );
    expect(checkouts.length).toBeGreaterThan(5);
    for (const step of checkouts) expect(step.with?.['ref']).toBeUndefined();
  });

  /** Runs the `server` job's step with the results of the jobs it needs. */
  const sumUp = (env: Record<string, string>) =>
    bash(server.steps?.[0]?.run ?? '', temp(), {
      CHANGES: 'success',
      BACKEND: 'success',
      IMAGE: 'success',
      TREE: TREE,
      BASE: BEFORE,
      ...env,
    });

  it('passes only when change detection, the backend check, and the image check all passed', () => {
    expect(server.steps?.[0]?.env).toEqual({
      CHANGES: '${{ needs.changes.result }}',
      BACKEND: '${{ needs.backend.result }}',
      IMAGE: '${{ needs.image.result }}',
      TREE: '${{ needs.changes.outputs.tree }}',
      BASE: '${{ needs.changes.outputs.base }}',
    });
    // The notice is the proof's other half: written when all passed, and only then.
    const said = `::notice title=Server checks passed::${notice(TREE, BEFORE)}`;
    const ok = sumUp({});
    expect(ok.status).toBe(0);
    expect(ok.stdout.split('\n')).toContain(said);
    const unproven = (env: Record<string, string>) => {
      const result = sumUp(env);
      expect(result.status).toBe(1);
      expect(result.stdout).not.toContain('::notice');
    };
    for (const job of ['CHANGES', 'BACKEND', 'IMAGE']) {
      for (const result of ['failure', 'cancelled', 'skipped', '']) unproven({ [job]: result });
    }
    // A run that could not say what it tested proves nothing.
    unproven({ TREE: '' });
    unproven({ BASE: '' });
  });
});
