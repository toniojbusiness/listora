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
const gate = workflow('deploy-personal.yml').jobs['commit']?.steps?.[0];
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
interface World {
  /** main's head, per poll: the last entry whose `from` has come. */
  main?: { sha: string; from?: number }[];
  commit?: { tree: string; parents: string[] };
  pulls?: { merged_at: string | null; merge_commit_sha: string; head: { sha: string } }[];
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
const mainsChecks = (conclusion = 'success', from = 0): Check[] =>
  SERVER_CHECKS.map((name) => ({ commit: SHA, name, conclusion, from }));
const merged = (head = PULL_HEAD, mergeCommit = SHA) => ({
  merged_at: '2026-12-17T07:09:31Z',
  merge_commit_sha: mergeCommit,
  head: { sha: head },
});

/**
 * Runs the gate step against a fake `gh` that answers the five API reads the step makes from
 * `world`, applying the step's own `--jq` with the real jq, and a fake `sleep` that moves the
 * world on by one poll (and gives up after 20, so no test can wait for ever).
 */
function runGate(world: World) {
  const dir = temp();
  writeFileSync(
    join(dir, 'world.json'),
    JSON.stringify({
      main: world.main ?? [{ sha: SHA }],
      commit: world.commit ?? { tree: TREE, parents: [BEFORE] },
      pulls: world.pulls ?? [],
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
  writeFileSync(join(dir, 'poll'), '0');
  writeFileSync(join(dir, 'calls'), '');
  const stub = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\nset -euo pipefail\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  stub(
    'sleep',
    `poll=$(( $(cat "${dir}/poll") + 1 ))
echo "$poll" >"${dir}/poll"
if (( poll > 20 )); then echo "the gate is still waiting after 20 polls" >&2; kill "$PPID"; fi`,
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
  repos/o/r/commits/main) answer=$(world '[.main[] | select((.from // 0) <= $poll)] | last | {sha}') ;;
  repos/o/r/git/commits/${SHA})
    answer=$(world '{tree: {sha: .commit.tree}, parents: [.commit.parents[] | {sha: .}]}') ;;
  repos/o/r/commits/${SHA}/pulls) answer=$(world '.pulls') ;;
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
  writeFileSync(output, '');
  const result = bash(gate?.run ?? '', dir, {
    PATH: `${dir}:${process.env['PATH'] ?? ''}`,
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_OUTPUT: output,
    GH_TOKEN: 'not-a-token',
    SHA,
    SERVER_CHECKS: gate?.env?.['SERVER_CHECKS'] ?? '',
    PROOF_CHECK: gate?.env?.['PROOF_CHECK'] ?? '',
  });
  return {
    status: result.status,
    log: `${result.stdout}${result.stderr}`,
    /** The commit handed to the deploy job, or '' when nothing deploys. */
    released: /^sha=(.*)$/m.exec(readFileSync(output, 'utf8'))?.[1] ?? '',
    polls: Number(readFileSync(join(dir, 'poll'), 'utf8')),
    calls: readFileSync(join(dir, 'calls'), 'utf8'),
  };
}

describe('the release gate', () => {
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
      pulls: [merged()],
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
    expect(result.log).toContain("so main's run is not waited for");
    expect(result).toMatchObject({ status: 0, released: SHA, polls: 0 });
  });

  it('matches the tree, not a commit: the branch head and the merged commit have other names', () => {
    // The pull request's head is another commit than the one on main (a squash merge), and the
    // proof names neither: only the tree and the commit it changes.
    expect(PULL_HEAD).not.toBe(SHA);
    expect(notice(TREE, BEFORE)).not.toContain(SHA);
    expect(notice(TREE, BEFORE)).not.toContain(PULL_HEAD);
    const result = runGate({ pulls: [merged()], checks: [proof(PULL_HEAD, TREE, BEFORE)] });
    expect(result).toMatchObject({ status: 0, released: SHA, polls: 0 });
  });

  it("waits for main's run when main had moved: the pull request tested another tree", () => {
    const result = runGate({
      pulls: [merged()],
      checks: [
        // Tested before another merge: other files, on the commit main was at then.
        proof(PULL_HEAD, hex('2'), hex('d')),
        ...mainsChecks('success', 1),
      ],
    });
    expect(result.log).toContain('passed for ' + SHA + " in main's own run");
    expect(result).toMatchObject({ status: 0, released: SHA, polls: 1 });
  });

  it.each([
    ['the same tree on another commit', [notice(TREE, hex('d'))]],
    ['another tree on the same commit', [notice(hex('2'), BEFORE)]],
    ['a passed check that says nothing of what it ran on', []],
    ['a notice that only holds the tree and the commit', [`x ${notice(TREE, BEFORE)} y`]],
  ])("does not take %s for this commit's proof", (_, notices) => {
    const result = runGate({
      pulls: [merged()],
      checks: [{ commit: PULL_HEAD, name: PROOF_CHECK, notices }, ...mainsChecks('failure', 1)],
    });
    expect(result).toMatchObject({ status: 1, released: '', polls: 1 });
  });

  it('does not take the notice from another check of the pull request', () => {
    const result = runGate({
      pulls: [merged()],
      checks: [
        { commit: PULL_HEAD, name: 'Backend unit tests (Linux)', notices: [notice(TREE, BEFORE)] },
        ...mainsChecks('failure', 1),
      ],
    });
    expect(result).toMatchObject({ status: 1, released: '', polls: 1 });
  });

  it.each([
    ['failed', { conclusion: 'failure' }],
    ['was cancelled', { conclusion: 'cancelled' }],
    ['is still running', { status: 'in_progress', conclusion: null }],
    ['comes from another app', { app: 'someone-elses-app' }],
  ])('never releases on a proof that %s', (_, check) => {
    const unproven = { ...proof(PULL_HEAD, TREE, BEFORE), ...check };
    // main's own run then fails: nothing is released.
    const failed = runGate({ pulls: [merged()], checks: [unproven, ...mainsChecks('failure', 1)] });
    expect(failed).toMatchObject({ status: 1, released: '', polls: 1 });
    // And it is main's own run that releases it when that passes.
    const ok = runGate({ pulls: [merged()], checks: [unproven, ...mainsChecks('success', 1)] });
    expect(ok.log).toContain("in main's own run");
    expect(ok).toMatchObject({ status: 0, released: SHA, polls: 1 });
  });

  it('releases a change that failed and then passed on a re-run only by the newest result', () => {
    const failed = { ...proof(PULL_HEAD, TREE, BEFORE), conclusion: 'failure', notices: [] };
    const rerunPassed = runGate({
      pulls: [merged()],
      checks: [failed, proof(PULL_HEAD, TREE, BEFORE, 1)],
    });
    expect(rerunPassed).toMatchObject({ status: 0, released: SHA, polls: 1 });
    const rerunFailed = runGate({
      pulls: [merged()],
      checks: [proof(PULL_HEAD, TREE, BEFORE, -1), failed, ...mainsChecks('failure', 1)],
    });
    expect(rerunFailed).toMatchObject({ status: 1, released: '' });
  });

  it('never releases from a red main, whatever the pull request proved', () => {
    const [first = '', ...rest] = SERVER_CHECKS;
    const result = runGate({
      pulls: [merged()],
      checks: [
        proof(PULL_HEAD, TREE, BEFORE),
        { commit: SHA, name: first, conclusion: 'failure' },
        ...rest.map((name) => passed(SHA, name)),
      ],
    });
    expect(result.log).toContain(`::error::${first} ended with 'failure' for ${SHA}`);
    expect(result).toMatchObject({ status: 1, released: '', polls: 0 });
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
        pulls,
        checks: [proof(PULL_HEAD, TREE, BEFORE), ...mainsChecks('failure', 1)],
      });
      expect(result).toMatchObject({ status: 1, released: '', polls: 1 });
      expect(result.calls).not.toContain(`commits/${PULL_HEAD}/check-runs`);
    }
  });

  it('releases nothing once main has moved past the commit, proof or not', () => {
    const moved = runGate({
      main: [{ sha: hex('f') }],
      pulls: [merged()],
      checks: [proof(PULL_HEAD, TREE, BEFORE)],
    });
    expect(moved.log).toContain(`main is at ${hex('f')}, past ${SHA}`);
    expect(moved).toMatchObject({ status: 0, released: '' });
    const movedWhileWaiting = runGate({ main: [{ sha: SHA }, { sha: hex('f'), from: 1 }] });
    expect(movedWhileWaiting).toMatchObject({ status: 0, released: '', polls: 1 });
  });

  it('only reads GitHub', () => {
    const result = runGate({ pulls: [merged()], checks: mainsChecks('success', 1) });
    expect(result.status).toBe(0);
    for (const call of result.calls.trim().split('\n')) {
      expect(call).toMatch(/^api (-X GET )?repos\/o\/r\//);
    }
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
