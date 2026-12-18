# Listora

Mobile-first reseller operating system: take photos once, create the item once, and manage it
everywhere (Depop, Poshmark, Mercari, eBay, Vinted).

Read [docs/architecture.md](docs/architecture.md) before contributing. It covers the stack,
the conventions, and the product invariants, and links to each feature's own doc in
[docs/features/](docs/features/); [docs/README.md](docs/README.md) says where new docs go.
[docs/roadmap.md](docs/roadmap.md) is the phase overview.

## Prerequisites

- **Node 26** with npm 11 or newer (the version is pinned in `.nvmrc`, and installs fail on
  other majors). With nvm, run `nvm use`.
- **PostgreSQL 18 from Homebrew** (`postgresql@18`). `scripts/dev-db.sh` installs it if it is
  missing. On a machine without Homebrew, set `PG_BIN_DIR` to a PostgreSQL 18 `bin` directory.
- **shellcheck**, used by `npm run lint`. Install it with `brew install shellcheck`.
- **Swift 6 toolchain**, used by `npm run contract:check` to regenerate and test the Swift API
  client. It comes with Xcode on macOS (on Linux, install Swift 6 from swift.org).
- **Headless Chromium** for the browser runner and its tests: `scripts/dev-browser.sh`
  installs the build Playwright pins (about 200 MB) into `.local/playwright`.
- For the web app's browser tests only: **Chromium, WebKit, and Firefox**, installed by
  `npm run e2e:browsers --workspace @listora/web` into `.local/playwright` (about 800 MB; see
  [docs/features/web.md](docs/features/web.md)).
- Docker is not needed.
- For the iOS app only: **Xcode 26.3 or 27.1** (CI uses 26.3; the app builds without warnings on
  both) with the iPhone 17 simulator, plus XcodeGen, SwiftLint, and SwiftFormat
  (`brew install xcodegen swiftlint swiftformat`). See
  [apps/ios/README.md](apps/ios/README.md). `make ios-test` also runs the backend (the setup
  below).

## Setup

```sh
npm ci                 # install the exact locked dependencies
scripts/dev-db.sh      # start this checkout's Postgres 18 cluster (.local/pg)
scripts/dev-browser.sh # install the browser runner's headless Chromium (.local/playwright)
npm run db:migrate     # apply the schema migrations to the dev database
npm run check          # format, lint, type check, unit + integration tests
```

`.env` is optional for local development because the defaults match `scripts/dev-db.sh`. To
run the API or the worker, or to change a port, copy `.env.example` to `.env` and edit it.
Every configuration key is documented there. Never commit `.env`. The worker processes
photos and runs item analyses for the API, so run `npm run dev:worker` next to
`npm run dev:api`; both use the same `STORAGE_LOCAL_DIR`. With `EBAY_ENV=fake` (the
`.env.example` setting) the worker lists on the fake eBay, so also start `npm run dev:fake-ebay`.
Depop runs assisted until Listora's Depop partner access is granted. To watch the worker run
Depop API operations locally (listings on a connection whose mode is `api`), set
`DEPOP_ENV=fake` and `DEPOP_USER_CONNECTION_ID` and start `npm run dev:fake-depop`.
To watch browser automation (decision D1,
[docs/features/automation.md](docs/features/automation.md)), set `FAKE_AUTOMATION_SITE_URL` and
start `npm run dev:fake-site`: Poshmark, Mercari, Depop, and eBay connections that hold a linked
session are then automated against that local site, and the worker starts the browser runner
as a child process whenever automated work waits. To watch the Poshmark adapter itself, also
set `FAKE_POSHMARK_URL` and start `npm run dev:fake-poshmark`
([docs/features/poshmark.md](docs/features/poshmark.md)).

### Signing in locally

With `AUTH_DRIVER=dev` (the `.env.example` setting), the API signs people in with a one-time
code that it prints to its log; [Signing in locally](docs/features/auth.md#signing-in-locally)
has the two requests. Staging and production use `AUTH_DRIVER=cognito`;
[docs/features/auth.md](docs/features/auth.md) covers both drivers, the user pool settings,
and in-app account deletion (`DELETE /v1/account`).

### Connecting eBay locally

Connecting an eBay account locally needs no eBay credential: the fake eBay stands in for
eBay's consent page and tokens. [Connecting locally](docs/features/ebay.md#connecting-locally)
has the steps.

## Commands

| Command                        | What it does                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run check`                | Format check, lint, type check, API contract check, infra synth, unit, web, and integration tests, the web build                                 |
| `npm run check:static`         | The first half of `npm run check`: everything but the tests                                                                                      |
| `npm run format`               | Rewrite files with Prettier                                                                                                                      |
| `npm run lint`                 | ESLint (type-aware, zero warnings) and shellcheck                                                                                                |
| `npm run typecheck`            | `tsc --build` over every workspace, then `scripts/app-config` (type check only; no JS output)                                                    |
| `npm run contract:generate`    | Bundle the API contract (`packages/api-contract/openapi.yaml` and the files it references) and regenerate the TypeScript types and Swift client  |
| `npm run contract:check`       | Lint the API spec, fail if the bundle or generated code is stale, and test the Swift client package                                              |
| `npm run infra:synth`          | `cdk synth` of the AWS stacks for every environment, offline with placeholder settings (see `infra/README.md`)                                   |
| `npm run test:unit`            | Unit tests (`*.test.ts`, no external services), after `scripts/app-config`'s own (`npm run test:tools`, `node --test`)                           |
| `npm run test:integration`     | Integration tests (`*.int.test.ts`) against the local Postgres                                                                                   |
| `npm run dev:api`              | Run the API with reload on change (`http://127.0.0.1:3000/health/ready`)                                                                         |
| `npm run dev:worker`           | Run the worker with reload on change                                                                                                             |
| `npm run dev:web`              | Run the web app's dev server (`http://127.0.0.1:5173`); see [web.md](docs/features/web.md)                                                       |
| `npm run test:web`             | The web app's unit and component tests (`apps/web`, on jsdom)                                                                                    |
| `npm run web:build`            | Build the web app into `apps/web/dist` and fail if the files hold anything a browser must not get                                                |
| `npm run e2e:web`              | The web app's browser tests on Chromium, WebKit, and Firefox                                                                                     |
| `npm run dev:fake-marketplace` | Run the fake marketplace at `FAKE_MARKETPLACE_URL`, for the worker in development                                                                |
| `npm run dev:fake-ebay`        | Run the fake eBay at `EBAY_FAKE_URL`, which the worker lists on and sellers connect with under `EBAY_ENV=fake`                                   |
| `npm run dev:fake-depop`       | Run the fake Depop at `DEPOP_FAKE_URL`, which api-connected Depop listings use with `DEPOP_ENV=fake`                                             |
| `npm run ebay:sandbox-token`   | Sign a sandbox test seller in on eBay and save their refresh token in `.env` (see [the sandbox check](docs/features/ebay.md#sandbox-check))      |
| `npm run ebay:sandbox-check`   | Run the eBay adapter end to end against eBay's sandbox; fails with what to set when keys are missing                                             |
| `npm run e2e:stack`            | Start the local end-to-end stack (API, worker, fakes, scratch database, signed-in user); `make ios-test` runs the iOS tests inside it            |
| `npm run dev:fake-site`        | Run the fake marketplace site at `FAKE_AUTOMATION_SITE_URL`, which browser automation drives in development                                      |
| `npm run dev:fake-poshmark`    | Run the fake Poshmark at `FAKE_POSHMARK_URL`, which the Poshmark automation adapter drives in development                                        |
| `npm run dev:runner`           | Run the browser runner by hand (the worker starts it on demand otherwise)                                                                        |
| `npm run phone:bundle`         | Rebuild the iPhone app's phone runtime (`phone-runtime.js`) from the automation code; a test fails while it is stale                             |
| `npm run recordings:record`    | Record Depop, Poshmark, or Mercari pages, redacted, from the signed-in Chrome for the tests (docs/features/recorded-pages.md)                    |
| `npm run db:migrate`           | Apply pending migrations and the job queue schema to `DATABASE_URL`; `-- status` lists them, `-- down <name>` reverts the latest one             |
| `npm run admin -- --help`      | Operator CLI: AI costs, the spend check, the AI kill switch and blocks, data purges, the activity search, sale-check health and history reads    |
| `npm run perf:api`             | Benchmark the API's screens on a synthetic 2,000-item seller (scratch database); see [performance.md](docs/features/performance.md)              |
| `npm run eval`                 | Score the tag parsers, AI tag reading, and the full item analysis on the synthetic corpus (fake AI); `-- --provider anthropic` uses the real API |
| `npm run eval -- scan`         | Backtest the thrift scan's call on a private set of sold items; see [thrift-scan.md](docs/features/thrift-scan.md)                               |
| `npm run corpus:render`        | Regenerate the synthetic tag corpus and its fake AI fixtures after changing the corpus generator                                                 |
| `scripts/dev-db.sh start`      | Initialize if needed and start the cluster; create the `listora` and `listora_test` databases (the default command)                              |
| `scripts/dev-db.sh stop`       | Stop the cluster                                                                                                                                 |
| `scripts/dev-db.sh reset`      | Delete all local data and start a fresh cluster                                                                                                  |
| `scripts/dev-db.sh status`     | Show whether the cluster is running and on which port                                                                                            |
| `scripts/dev-db.sh url test`   | Print a connection URL (`dev` or `test`)                                                                                                         |
| `scripts/dev-db.sh psql`       | Open psql on the dev database                                                                                                                    |
| `scripts/dev-browser.sh`       | Install the headless Chromium that the browser runner and its tests use, in `.local/playwright`                                                  |

The iOS app has its own `make` targets, run from the repository root. The full list is in
[apps/ios/README.md](apps/ios/README.md#commands).

| Command         | What it does                                                                            |
| --------------- | --------------------------------------------------------------------------------------- |
| `make ios-test` | Run every iOS test on the simulator, the UI tests against `npm run e2e:stack`           |
| `make e2e-full` | The full-stack end-to-end suite on fakes ([docs/features/e2e.md](docs/features/e2e.md)) |
| `make ios-lint` | SwiftLint (strict) and the SwiftFormat check                                            |
| `make ios-open` | Generate the Xcode project and open it in Xcode                                         |

The cluster listens only on `127.0.0.1`, on port `LISTORA_PG_PORT` (default 55432). Each
worktree has its own cluster. Give each worktree a different port in its `.env` if more than
one runs at the same time.

## Repository layout

```text
apps/api/               Fastify HTTP API (@listora/api)
apps/worker/            Background worker and the on-demand browser runner (@listora/worker)
apps/admin/             Operator CLI: AI cost reports, spend check, kill switch, blocks, activity search (@listora/admin)
apps/ios/               iPhone app: Swift 6 / SwiftUI, XcodeGen, local Swift packages
apps/web/               Web app: a static single-page app in React and Vite that talks to the API (@listora/web)
packages/ai/            AI provider layer: providers, price table, metering, budget guards, quota counter (@listora/ai)
packages/analysis/      Item analysis: prompt, output schema, provenance, marketplace copy, the job (@listora/analysis)
packages/batches/       Batch listing: batches, their items' state, the job that starts each item's analysis (@listora/batches)
packages/pricing/       Fee tables, cost floor, price tiers, research links, label guard (@listora/pricing)
packages/api-contract/  OpenAPI v1 contract + generated TS and Swift code (@listora/api-contract)
packages/db/            SQL migrations, migration runner, Kysely types (@listora/db)
packages/storage/       Object storage drivers: local disk (.local/storage) and S3 (@listora/storage)
packages/photos/        Image pipeline: derivatives, metadata stripping, hashes, processing job (@listora/photos)
packages/marketplaces/  Marketplace adapter framework, assisted adapters, the eBay and Depop adapters, eBay's connect client, the fake marketplace, fake eBay, and fake Depop (@listora/marketplaces)
packages/connections/   Marketplace connections: OAuth connect, token vault, browser session vault, credentials, health (@listora/connections)
packages/automation/    Browser automation: Playwright runner, safety rules, automation adapter base, the Poshmark, Mercari, Depop, and eBay adapters, sale checks, fake site and fake marketplace sites (@listora/automation)
packages/operations/    Operation engine on Graphile Worker (@listora/operations)
packages/observability/ Trust metrics: catalog, CloudWatch EMF output, worker metrics job (@listora/observability)
packages/sales/         Sale intake, eBay notifications, the order poll, eBay account deletion (@listora/sales)
packages/consignment/   Consignment money: the deal's terms, a sale's split, statements, payouts, take-home (@listora/consignment)
packages/email-sales/   Email sale detection: forwarding addresses, folder and SES ingest, DKIM/SPF, parsers (@listora/email-sales)
packages/today/         The Today screen: card rules, the summary's queries, the morning summary (@listora/today)
packages/pack-check/    Pack check: label scans and verdicts, the to-ship list, packing, label reads' records (@listora/pack-check)
packages/activity/      The activity timeline and the sale explanation, from the records that keep them (@listora/activity)
packages/account-import/ Account import: a copy of one account, checked and loaded whole into an empty account (@listora/account-import)
packages/shared/        Shared types and utilities (@listora/shared)
packages/testing/       Test-only helpers (@listora/testing)
packages/tag-parse/     Deterministic tag-text parsers (@listora/tag-parse)
packages/sourcing/      Thrift-scan rules: comparisons, the sourcing kit, and the Buy / Your call / Skip call (@listora/sourcing)
packages/eval/          Synthetic tag corpus, eval harness CLI, thrift-scan backtest (@listora/eval)
packages/e2e/           Local end-to-end stack for the iOS UI tests: API, worker, and runner with fakes (@listora/e2e)
infra/                  AWS CDK stacks and deploy setup (@listora/infra; see infra/README.md)
scripts/                dev-db.sh (local PostgreSQL 18 cluster), dev-browser.sh (headless Chromium),
                        container-smoke.sh (image smoke test), ios-release.sh (iOS archive and
                        TestFlight upload)
Dockerfile              Images: `app` runs the API and the worker; `runner` adds headless Chromium
Makefile                iOS commands (make ios-*)
docs/                   Architecture overview, roadmap, one doc per feature (docs/features/)
```

## CI

`.github/workflows/ci.yml` runs on every pull request that is not a draft (marking a draft
ready for review starts it) and on every push to `main`. Branch pushes without a pull request
do not run CI, so one commit never runs twice. Its jobs:

| Job                                               | Runner             | When it does real work                                             |
| ------------------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `Detect changed areas`                            | Linux              | Always; decides whether the iOS, web, and image jobs do real work  |
| `Backend lint (Linux)`                            | Linux              | Always                                                             |
| `Backend static checks (Linux)`                   | Linux              | Always                                                             |
| `Backend unit tests (Linux)`                      | Linux              | Always                                                             |
| `Backend integration tests (Linux, shard N of 4)` | Linux, four shards | Always                                                             |
| `Backend check (Linux)`                           | Linux              | Always; passes when every backend job passed                       |
| `Server checks (Linux)`                           | Linux              | Always; passes when every server check passed, and says its files  |
| `Web app browser tests (Linux, <browser>)`        | Linux, three jobs  | Every push to `main`; a pull request only when a web input changed |
| `Web app (Linux)`                                 | Linux              | With the browser tests; passes when every browser's job passed     |
| `Application image build and smoke test (Linux)`  | Linux              | Only when an image input changed; otherwise a passing no-op        |
| `iOS lint (Linux)`                                | Linux              | Only when an iOS input changed; otherwise skipped                  |
| `iOS / Build (macOS)`                             | macOS              | Only when an iOS input changed, after the lint passed              |
| `iOS / Unit and package tests (macOS)`            | macOS              | Only when an iOS input changed, after the build                    |
| `iOS checks`                                      | Linux              | Always; passes when every iOS job the change needed passed         |
| `Prune superseded caches (Linux)`                 | Linux              | Pushes to `main` only                                              |

The iOS UI tests are not in this list: `.github/workflows/ios-nightly.yml` runs them once a
night (the installed app rule below).

**Installed app rule (December 2026; undo it on purpose).** A server change must reach `main`,
and so the live server, as soon as the server checks pass, without waiting for a macOS runner.
So on a pull request the iOS jobs run only when app source changed (`apps/ios/**`, or the
hand-written part of the `ListoraAPI` Swift package), and then only the build and the unit and
package tests. The Swift files `npm run contract:generate` writes, and the OpenAPI spec they come
from, do not count as app source: a server change that adds a field to the contract regenerates
them, and before this rule that alone started the whole iOS run. Neither does the phone runtime
`npm run phone:bundle` writes into the app (Phone runtime, below): on 2026-12-17 two server
changes each waited 20 to 28 minutes for the macOS build and tests because they rebuilt it. The three UI test shards have
left the pull request: `iOS nightly` (`.github/workflows/ios-nightly.yml`) runs the build, the
unit and package tests, and the UI shards once a night on `main` and when started by hand, so
every iOS test still runs every night and none was removed or loosened. Start it by hand on the
branch of a change to the app's screens before merging it:
`gh workflow run ios-nightly.yml --ref <branch>`. Three facts are the reason: GitHub runs only
about two macOS jobs at once for this repository; it cancels a job no runner took within 15
minutes, which happened whenever several pull requests each asked for four of them; and the app
installed on the seller's device cannot be updated for now, so the iOS tests of a pull request
protect nothing that can ship today, while the server changes they held back for hours ship the
minute they merge. What the rule costs: a change that breaks a UI test, or a contract change
that the app's source no longer compiles against, is found the next night instead of on its
pull request (the generated Swift itself is still compiled and tested on Linux by every
pull request, in `npm run contract:check`). When the app can ship again, undo it in `ci.yml`:
count `packages/api-contract/**` and `packages/e2e/**` as iOS inputs again in the `changes` job,
take the phone runtime's exclusion out of its `ios_app` filter, and pass `ui: true` where it
calls `ios-tests.yml`. The pull requests that added this rule show each line they changed.

The backend check is `npm run check` split into jobs that run side by side, so its result takes
about the longest of them instead of all of them in a row (about 18 minutes in one job before,
October 2026; about 10 with two integration shards, whose slower one held 22 minutes of test
files, until December 2026; about 6 since). The lint job runs the first two parts of
`npm run check:static`, the format check and the lint (eslint alone takes over two minutes),
and the static job the rest, so the two end with the longer half instead of the sum. The static job checks the migration order (`scripts/check-migration-order.sh`:
every migration a pull request adds sorts after the newest on its base branch, on `main`
after the newest before the push, and in every run after the newest on the first parent of the
commit it checked out; [architecture.md](docs/architecture.md#6-data-model)), then
runs the type check, the API contract check with the Swift
that comes with the runner image, and the infra synth. The unit job runs `npm run test:unit`.
Each integration shard installs PostgreSQL 18 from the PGDG apt repository, runs
`scripts/dev-db.sh` (with `PG_BIN_DIR=/usr/lib/postgresql/18/bin`) and
`scripts/dev-browser.sh --with-deps` (headless Chromium and its system libraries), then its
quarter of the test files, `npm run test:integration -- --shard=<n>/4` (vitest gives each shard
the same number of files, in an order that depends only on their paths). `Backend check (Linux)` sums them
up, and is the server check Deploy personal waits for. Every job installs with
`.github/actions/npm-ci` (Node from `.nvmrc`, then `npm ci`).

**The server checks run once (December 2026).** The server checks are `Detect changed areas`,
`Backend check (Linux)`, and the image job. `Server checks (Linux)` sums them up and, when all
passed, writes a notice that says what the run tested, `tree <tree> on <commit>`: the tree of
the commit every job checked out (its files, whatever the commit is called) and the commit that
tree changes, its first parent. A pull request's run checks out GitHub's merge of the branch
into `main`, so its notice holds the files `main` gets if the pull request is merged before
`main` moves, on the commit `main` is at. When it is merged, Deploy personal asks the pull
request for that check, passed, with the notice of the tree and parent of the new commit on
`main`: found, the same files changed from the same commit already passed every server check,
and the deploy starts without waiting for `main`'s run to repeat them (about 10 minutes sooner;
of the 15 pull requests merged before this rule, 10 were merged before `main` moved). When
`main` had moved between the pull request's run and the merge, the merged files are not the
ones that were tested, the notice says another tree or commit, and the deploy waits for
`main`'s run as before. (The notice was the job's name for one day: a run cancelled before it
had a name left a check called by its unread expression, cancelled, that no later run replaced
in the pull request's list of checks.) `main`'s own run still runs every job, and a server check that fails
there stops the deploy, whatever the pull request showed
([infra/README.md](infra/README.md#deploying-from-github)).

The web job runs the web app's tests (`npm run test:web`), builds it with the bundle guard
(`npm run web:build`), and runs its browser tests on Chromium, WebKit, and Firefox against the local stack
(`npm run e2e:web`; [docs/features/web.md](docs/features/web.md)). It is one job per browser,
`Web app browser tests (Linux, <browser>)`, side by side, each with its own local stack and
`npm run e2e:web -- --project <browser>`; the unit tests and the guarded build run once, beside
Chromium. `Web app (Linux)` sums them up. The same 60 browser tests take about 6 minutes on
Chromium, 9 on WebKit, and 10 on Firefox; one after another in one job they took 22 to 26, so
the web job took about 26 minutes and takes about 13 (December 2026). The web app's lint, type
check, and format check are part of the static job. On a pull request it runs only when the
change touches a web input (the `web` filter in the `changes` job): `apps/web/**`,
`package.json`, `package-lock.json`, or `.github/workflows/ci.yml`.
Otherwise it is skipped, so a server change does not wait for the browsers.
The server the pages call is not a web input, and since December 2026 neither are the API
contract (`packages/api-contract/**`) and the local stack the browser tests start
(`packages/e2e/**`): the static job compiles the pages against the contract's regenerated types
on every pull request, and a server change that breaks a page at run time is found the same way
whichever server package it is in.
Every push to `main` runs the web job whatever changed, because a change to the API can break the pages
that call it: `main` shows that within the quarter hour.

**Cache rule.** The repository's Actions caches share 10 GB, past which GitHub evicts the least
recently used. So only pushes to `main` save a cache, and pull requests restore `main`'s: the npm
downloads (keyed by the lockfile), headless Chromium (keyed by the pinned `playwright-core`
version, not the whole lockfile), the web tests' Chromium, WebKit, and Firefox (the same key, in a family
of its own), the packages apt downloads (below), the API contract's SwiftPM builds, and the iOS jobs' caches below. After each push to `main`, `Prune superseded caches` deletes every `main` entry but the
newest of each family (the key without its last part), so the caches stay near one entry each
(10.6 GB and evicting before, October 2026).

**Downloaded apt packages.** The integration shards and the web jobs install PostgreSQL 18 and
the browsers' system libraries with apt (20 MB and 23 MB for a shard, 222 MB for a web job),
normally in seconds. The runner's Ubuntu mirror is sometimes a thousand times slower (about
60 kB/s): on 2026-12-16 the web job twice spent its whole 40 minutes downloading them and never
ran a test. `.github/actions/apt-archives` makes apt keep its downloads in a directory the
Actions cache holds and restores the ones an earlier run downloaded, so an install fetches only
what the mirror has changed since; apt checks every file against the mirror's index before it
uses it. One entry a week for the shards and one for the web jobs, saved by `main`. The install
steps also stop after 10 minutes instead of using up the job's time.

The image job runs `scripts/container-smoke.sh`: it builds the application and runner images,
checks that the runner image's browser starts, runs the schema migrations, and starts the
API, the worker, and the browser runner from them, configured as in AWS, against a
PostgreSQL container. It builds only when the change touches what decides whether the images
build and start: `Dockerfile`, `.dockerignore`, `.nvmrc`, `.npmrc`, `package.json`,
`package-lock.json`, any `apps/*/package.json` or `packages/*/package.json`, the entry points
`apps/api/src/main.ts`, `apps/worker/src/main.ts`, and `apps/worker/src/runner/main.ts`, the
files they read from the image at startup (the feature discovery indexes
`apps/api/src/features.ts` and `apps/worker/src/features.ts`, and the bundled contract
`packages/api-contract/bundled/**`), `infra/**`, `scripts/container-smoke.sh`, or
`.github/workflows/ci.yml` (the `image` filter in the `changes` job).

The lint job runs `make ios-lint` on Linux, with the Linux builds of SwiftLint and SwiftFormat at
the versions the macOS runners have (pinned with checksums in `ci.yml`), so a lint failure never
reserves a macOS runner (7 of 58 failed macOS jobs in October 2026 failed only the lint). That
SwiftLint build has no SourceKit and skips `statement_position`, whose layout SwiftFormat also
enforces. The other iOS jobs run on macOS runners with Xcode 26.3, once the lint passed. They are
one workflow, `.github/workflows/ios-tests.yml`, that `ci.yml` and the nightly both call, so each
job is written once (its checks read `iOS / <job>`). One
build job runs `make ios-check-ats` (one `xcodebuild -showBuildSettings` per configuration) and
`make ios-build-for-testing`, then hands the built tests (the products
and their `.xctestrun`, as a tar that keeps file modes and symlinks) to the test jobs: the unit
job runs `make ios-unit-test IOS_PREBUILT=1` (every test target but the UI tests; no backend),
and, in the nightly only, each UI shard runs `make ios-ui-test IOS_PREBUILT=1
IOS_UI_SHARD=<n>/3` against its own local stack (`packages/e2e`), with Node (`npm ci`) and
PostgreSQL 18 from Homebrew. The UI shards start after the unit job and run one at a time, so a
run never asks for more than one macOS runner at once: macOS runners are shared by every open
pull request, and a job left waiting for one is cancelled after 15 minutes. One build serves
every test job of a run. `scripts/ios-ui-shard.sh` splits the UI test classes into shards of about equal running
time, from the times in `scripts/ios-ui-test-seconds.tsv` (`scripts/ios-ui-shard.sh plan 3`
shows the split; refresh the times with `scripts/ios-ui-shard.sh seconds <UI.xcresult>` when the
shards drift apart). The build uses the Xcode compilation cache (`IOS_COMPILATION_CACHE` in the
Makefile): unlike DerivedData, whose incremental build relies on file timestamps that a fresh
checkout resets, it is keyed by file contents. Pushes to `main` save it and the app's SwiftPM
checkouts; pull requests only restore them, which keeps the repository's cache space for the
caches every run uses. The cache starts over once it passes 4 GB. Each test job boots one exact
iPhone 17 simulator (`scripts/ios-ci-simulator.sh`: by its UDID, on the iOS runtime of the
Xcode's SDK, since a runner has one "iPhone 17" per installed runtime) while the built tests
download, and waits until it has booted and Xcode lists it before the tests. Every run, passed or failed, uploads each test job's results (`Unit.xcresult`,
or `UI.xcresult` and its re-runs with the UI tests' screenshots, the app's crash reports, and the
stack's API and worker logs) and the failing-test summary, and puts the summary in the job summary, so a failure names
its test instead of a bare `** TEST FAILED **`. `iOS checks` is the one result to require before
a merge.

**Flaky test rule.** `make ios-test` (and each of its halves) retries a failing test up to twice,
locally and in CI. The unit and package tests use xcodebuild's own retry
(`-retry-tests-on-failure -test-iterations 3`). That retry never ran for a UI test (every UI test
class sets `continueAfterFailure = false` in an async `setUp`, and XCTest then runs a failing test
once), so `scripts/ios-test-run.sh` runs the failed UI tests again by themselves, in the same
local stack, into `UI-rerun-1.xcresult` and `UI-rerun-2.xcresult`. A test that fails every try
fails the run. A test that passes only on a retry does not block the merge, but it is still
flaky: the summary lists it under "Flaky", and it gets a follow-up fix (open a task for it in
the pull request description) rather than being left to retry forever. The UI tests capture
screenshots, not a video (`IOS_UI_CAPTURE`, `scripts/ios-ui-capture.sh`): encoding a video of
every test competed for the runner's three cores with the simulator, the app, and the local stack.
Pass `IOS_UI_CAPTURE=screenRecording` for a video of each test.

**Phone runtime.** The bundled phone runtime
(`apps/ios/Packages/Features/Sources/PhoneExecutionFeature/Resources/phone-runtime.js`) lies in
`apps/ios` but is not app source: `npm run phone:bundle` writes it from
`packages/automation/src/phone`, and the backend check tests that code through the runtime and
fails while the file is stale. So under the installed app rule a change to this file starts no
macOS job on a pull request, alone or beside server code; a change to any other file of
`apps/ios` still does. The three sets of app tests that read the bundle (the phone execution
package tests `PhoneExecutionFeatureTests`, the app's `PhoneMarketplacePageIntegrationTests`,
and `PhoneExecutionUITests`) run in the nightly, and with the build and unit jobs of any pull
request that changes app source.

**Tested tree rule.** A push to `main` whose tree is exactly the head of the pull request it
merged (the pull request was up to date with `main`), and whose `iOS checks` passed on that head,
runs only the iOS build, which saves `main`'s compilation cache and SwiftPM checkouts: the same
files already passed the iOS tests, so running them again would only repeat that result. The
`changes` job decides it from the merged pull request's head commit and its `iOS checks` result.
A merge of a pull request that was behind `main` gets a tree no run has tested, and runs every
iOS job its change needs. Pushes to `main` were about a third of all macOS minutes (October 2026).

The build and unit jobs run only when the change touches app source or a file the build and the
unit tests read: `apps/ios/**` except Markdown and the phone runtime, `packages/api-contract/swift/**` except the
generated files in `Sources/ListoraAPI/Generated/` (so the `ListoraAPI` package's manifest, pins,
generator configuration, and tests), `packages/shared/fixtures/listing-urls.json` (the listing
URL fixtures the iOS parser is tested against), `Makefile`, `scripts/ios-*`,
`.github/workflows/ci.yml`, or `.github/workflows/ios-tests.yml`. The filters are the `changes`
job's. Backend changes do not run them, a change to the API contract included (the installed app
rule above): the backend job covers the server, the contract check compiles the generated Swift,
and the nightly compiles and tests the app against it.

**Capacity rule.** The macOS runners are the scarce ones (GitHub runs about two macOS jobs at
once for this repository, and an iOS run uses one at a time), so the iOS and image jobs build only when one of their
inputs changed, and one build serves every iOS test job. `iOS checks` and the image job still
report a result every time, so they can be required checks; they fail, rather than passing, when
change detection fails. When a build starts reading a new file, add it to its filter.

**Queue rule (December 2026).** GitHub cancels a job that no runner took about 15 minutes after
it was queued ("The job was not acquired by Runner of type hosted even after multiple
attempts"), and the run fails without anything of the change having run. It happens to the macOS
jobs when several runs want one (three times to one pull request's build on 2026-12-16, each
seen and started again by hand, about two hours in all; the same night to the full-stack suite).
`Retry jobs no runner took` (`.github/workflows/retry-unclaimed-jobs.yml`) runs when a run of
`CI`, `iOS nightly`, or `Full-stack E2E` ends failed: it finds the jobs that were cancelled with
no runner, no step, and that message, and starts them again with the jobs that wait for them. A
job that ran and failed is not started again, a run a newer push replaced is not looked at, and
after a run's third attempt it stops and says so. It runs from `main`'s copy of the file and
executes nothing from the run it looks at.

**A check that stays "in progress".** Seen once (2026-12-17): every job of a pull request's run
had passed and the run itself read `completed`, `success`, but GitHub left one job's check at
`in_progress` beside `conclusion: success`, so the pull request showed a check still running, and
the whole run was started again (84 minutes). No workflow can close a check GitHub left open.
Read the run instead of the job: `gh run view <run-id> --json status,conclusion`. The summary
checks (the server checks' one, `Backend check (Linux)`, `iOS checks`) pass only when each job
they sum up ended in success, and they read the job's result, not its check: when they have
passed, the pull request is green whatever one job's check still shows. Do not start the run
again: that repeats every job, the web and macOS ones included.

Which jobs do real work, by change:

| Change on a pull request                  | Real work                                         |
| ----------------------------------------- | ------------------------------------------------- |
| iOS only (`apps/ios/**`)                  | changes, backend, iOS lint, build, and unit tests |
| Backend only (`apps/api/src/**`)          | changes, backend                                  |
| Backend with a change to the API contract | changes, backend, image (the bundled contract)    |
| Backend that rebuilds the phone runtime   | changes, backend                                  |
| Web only (`apps/web/**`)                  | changes, backend, web                             |
| Infra (`infra/**`, `Dockerfile`)          | changes, backend, image                           |
| Docs only                                 | changes, backend                                  |
| Draft pull request                        | nothing until ready for review                    |

A backend-only pull request has its result in about 6 minutes (the slowest integration shard;
about 10 with two shards, December 2026), all of it on Linux runners, which seldom queue. A push
to `main` adds the web job to the same list.

Open a pull request as a draft while you are still pushing to it, and mark it ready once it is
done: every push to a ready pull request starts a full run, and a run cancelled by the next push
still spent its macOS minutes (24% of all macOS minutes in October 2026).

A new push to a pull request cancels the run it supersedes. A push to `main` cancels nothing:
every merged commit gets its own server checks to the end,
because Deploy personal releases a commit only when its own checks passed. (The web job of the
commit before used to give way; as three jobs of about ten minutes it runs to the end too, so
a commit of `main` never shows a web result that was only cut short.) Until December 2026
a push to `main` cancelled the whole run of the commit before; with merges a few minutes apart
no commit's checks ever ended, each release run gave up for the next one, and nothing reached
the live server for half an hour while every run read green
([infra/README.md](infra/README.md#deploying-from-github)). Every job has a `timeout-minutes`
limit.

The full-stack end-to-end suite is separate: `.github/workflows/e2e-full.yml` runs
`make e2e-full` on a macOS runner nightly and when started by hand, never on a pull request
([docs/features/e2e.md](docs/features/e2e.md)). `iOS nightly` starts two hours after it, once it
has finished, so the two never hold both macOS runners.

Deploys are separate: `.github/workflows/deploy.yml` runs only when started by hand for `staging`
or `prod`, and `.github/workflows/deploy-personal.yml` deploys `personal` (one reseller's own
low-cost setup, priced in [docs/features/costs.md](docs/features/costs.md)) after every push to
`main` whose server checks pass (`Backend check (Linux)` and the image build, not the iPhone checks),
and by hand. Each runs inside the protected GitHub environment of that name and
reaches AWS through OIDC with no stored keys. Setup and the first deploy are described in
[infra/README.md](infra/README.md).

TestFlight uploads are separate too: `.github/workflows/testflight.yml` runs only when started
by hand on `main` for the `staging` or `prod` app, and uploads a signed iOS build from a macOS
runner. Setup and the release steps are in
[Releases in apps/ios/README.md](apps/ios/README.md#releases).
