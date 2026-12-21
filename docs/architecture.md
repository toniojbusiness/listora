# Listora architecture

Listora is a mobile-first operating system for resellers: take photos once, create the item
once, and manage it everywhere (eBay, Depop, Poshmark, Mercari). This is the engineering
overview every task reads first: the principles that cut across features, and links to the
features' own docs in [features/](features/). Keep it accurate and short. If your change makes
something here wrong, fix this file in the same PR; a feature's details go in its own file
([README.md](README.md) says where). The phases are in [roadmap.md](roadmap.md).

## 1. Product invariants

These two rules from the product owner override every other design choice.

1. **Authorized integrations only.** Listora uses official marketplace APIs, authorized partner
   channels, or browser automation the marketplace has permitted (decision D1,
   [automation.md](features/automation.md)). It never stores marketplace passwords, never solves or
   bypasses CAPTCHAs or bot checks, never works around anti-bot protection, and never automates a
   marketplace in ways that put a seller's account at risk. Where none of these channels is
   available, or automation meets a check it must not pass, Listora uses **assisted mode**: it
   prepares the work and the user does the final step.
2. **Never report false success.** A marketplace action is shown as done only after one of two
   things: a read-back from the marketplace (its API, or the automated browser session)
   confirms the desired state, or the user explicitly confirms an assisted task. Every failure
   is visible and can be retried. See [operations.md](features/operations.md).

Sellers see only what passed a live end-to-end test on a real account: every customer feature
of a marketplace (offers, sales, imports, refresh) is hidden, and its checks never run, until
[verified-features.md](features/verified-features.md) lists it as verified. The one exception
is an account in Test mode (the deployment owner's, or one the owner granted it to;
[test-mode.md](features/test-mode.md)), so every
gate asks the account's `FeatureGate` (`isFeatureOn`), never the list alone.

A seller can also make a linked account read only: then nothing may change it, and every new
write path (a new operation kind, script, or automatic feature) must refuse or skip it as
[read-only.md](features/read-only.md) describes.

## 2. Stack

| Area       | Choice                                                                                            | Why                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| iPhone app | Native Swift 6 / SwiftUI, iOS 18+, XcodeGen, local SPM modules, GRDB                              | Camera, Vision OCR, barcodes, background upload, Share Extension, and StoreKit are native     |
| Backend    | TypeScript on Node 26: Fastify API plus a worker process                                          | One language for the API, worker, infra (CDK), and the web app                                |
| Web app    | A static single-page app: React 19, Vite, the contract's types through `openapi-fetch`            | No server of its own to run or secure ([web.md](features/web.md))                             |
| Contract   | OpenAPI 3.1 in `packages/api-contract` → generated TS types and Swift client; CI fails on drift   | Client and server cannot drift apart                                                          |
| Database   | PostgreSQL 18 (Homebrew locally, RDS in prod), Kysely, plain SQL migrations                       | Relational inventory, strong constraints, JSONB for marketplace payloads                      |
| Jobs       | Graphile Worker (Postgres-backed), enqueued in the same transaction as the operation row          | No second datastore; an operation can't be recorded without its job, or the reverse           |
| Photos     | Client sends JPEG without GPS; S3 + CloudFront (local-disk driver in dev); `sharp` derivatives    | Marketplaces fetch images by URL; GPS stripping protects privacy                              |
| Auth       | Amazon Cognito (Sign in with Apple, email OTP); dev OTP driver                                    | Managed and in the same AWS account                                                           |
| Billing    | Stripe (web) plus StoreKit 2 (in-app), with entitlements unified on the server                    | App Store rule 3.1.3(b)                                                                       |
| Hosting    | AWS: ECS Fargate, ALB, RDS, S3/CloudFront, SES, KMS, Secrets Manager, CloudWatch; CDK (`infra`)   | Standard, robust, one security boundary                                                       |
| Push       | APNs (token-based key); fake driver in dev                                                        | Delist alerts and assisted tasks                                                              |
| Automation | Playwright's headless Chromium in the browser runner (Fargate), or the iPhone app's own web views | Poshmark, Mercari, Depop, and eBay until their APIs ([automation.md](features/automation.md)) |
| Tooling    | npm workspaces, TypeScript strict, ESLint (flat config) + Prettier, Vitest                        | No extra package manager or build system                                                      |

### TypeScript conventions

- **No JavaScript build step.** Node 26 runs `.ts` files directly through type stripping
  (`node src/main.ts`), both in development and in production. `tsc --build` is only a type
  checker. It emits declarations into each workspace's gitignored `.tsbuild/` so that project
  references work. The one exception is the web app, which a browser runs: Vite bundles it
  ([features/web.md](features/web.md)).
- Because Node strips types without compiling them, code uses only erasable syntax
  (`erasableSyntaxOnly`): no `enum`, `namespace`, or constructor parameter properties. Use
  string-literal unions and `as const` objects instead.
- Relative imports name the real file, `./money.ts`, never `./money.js`. ESLint enforces this.
  Type-only imports use `import type`.
- Workspace packages export their `src/index.ts` directly (`"exports": { ".": "./src/index.ts" }`)
  and are consumed as `@listora/<name>`. A package may also export a `./testing` subpath with
  integration-test helpers for other workspaces (`@listora/db/testing`); runtime code never
  imports one.
- TypeScript is pinned to 6.0.x because typescript-eslint does not support TypeScript 7 yet.
- `npm run lint` runs ESLint with a 6 GB heap. Type-aware linting holds a TypeScript program
  for every workspace in one process, which outgrew Node's default heap of about 2 GB.
- Configuration comes only from environment variables. Each process parses them once at
  startup and fails fast (the API with a zod schema in `apps/api/src/config.ts`). Error
  messages name the bad key but never print its value. Every key is documented in
  `.env.example`.
- Logging goes through `createLogger()` from `@listora/shared`: structured JSON (pino),
  with credentials redacted by `REDACTED_LOG_PATHS`. Never log tokens, passwords, or full
  marketplace payloads that contain secrets.
- Money is always **integer cents plus a currency** (`Money` in `@listora/shared`). Never use
  floating-point dollars. The database also stores integer cents with a currency.
- Switches over unions end with `assertNever`, and ESLint's `switch-exhaustiveness-check`
  is on. Adding a capability mode or status then fails the type check until every switch
  handles it.

The iOS conventions are in [features/ios.md](features/ios.md).

## 3. Repository layout

```text
apps/
  api/          Fastify HTTP API (@listora/api)
  worker/       Background worker: operation engine, plus one module per feature's jobs in
                src/features/ (account deletion, connection deletion, data retention, AI spend
                check, item analysis, batch items' analysis start, photo processing, trust
                metrics, the daily connection health check, the delist SLA, push delivery, sale
                fees, the morning summary, sale email ingest, sale-check health, background read
                alerts, listing imports, the listing refresh schedule, the price drop schedule,
                package photos, the account import); and the
                on-demand browser runner (src/runner/main.ts)
                (@listora/worker)
  admin/        Operator CLI (`npm run admin`): AI cost reports, spend check, AI kill switch
                and account blocks, marketplace data purges, the activity search, sale-check
                health, background read health, the account import, and the count of
                imports' doubles (@listora/admin)
  ios/          iPhone app: XcodeGen project.yml, app and Share Extension targets, Packages/
                (Core, DesignSystem, APIClient, Features); not an npm workspace
  web/          Web app: a static single-page app (React, Vite) that talks to the API; its
                features plug in by folder, and it is built, never run by Node (@listora/web)
packages/
  ai/           AI provider layer: provider interface, model registry, price table, usage
                metering, budget guards, plan quota counter, fake and Anthropic providers
                (@listora/ai)
  analysis/     Item analysis: canonical vocabulary, marketplace copy limits, prompt assembly,
                the strict output schema, provenance, escalation, the analysis job, the
                marketplace pre-fill's AI pick, the seller's description style
                (@listora/analysis)
  batches/      Batch listing: batches and their items' state, the job that starts each submitted
                item's analysis once its photos are processed (@listora/batches)
  imports/      Importing existing listings: starting an import, settling each listing it read
                into an item (the match, photos, details), the seller's answers; the sold items
                of the seller's sales history (@listora/imports)
  pricing/      Pricing v1: versioned fee tables, cost floor, AI-estimate tiers, research
                links, sold-data label guard; pure, no I/O (@listora/pricing)
  api-contract/ OpenAPI v1 contract + generated TS and Swift code (@listora/api-contract)
  db/           SQL migrations, migration runner, Kysely types, SKU allocator, client number and
                code allocators, deletion
                completion records, Postgres notifications (LISTEN) and keyed signals for
                long-polls (@listora/db)
  storage/      Object storage: local-disk driver with signed upload and read URLs, S3 driver
                (presigned reads, CloudFront invalidation), checked purges (@listora/storage)
  photos/       Image pipeline: verification, metadata stripping, derivatives, sha256 and pHash,
                the photo processing job, an item's photo-set hash (@listora/photos)
  marketplaces/ Marketplace adapter framework: interface, capabilities, registry, listing content,
                assisted adapters, conformance suite; the eBay adapter and connect client (ebay/)
                and the Depop adapter (depop/); fake marketplace, fake eBay, and fake Depop with
                fault injection (@listora/marketplaces)
  connections/  Marketplace account connections: OAuth connect, the token vault (local key or KMS)
                for OAuth tokens and browser sessions, the session vault, use-time credentials
                with single-flight refresh, health checks, revocation, unlinking and its
                deletion job (@listora/connections)
  automation/   Browser automation (decision D1): the Playwright runner, its safety rules, the
                automation adapter base, sale-check scheduling, records, and health, background
                read health and the owner's alerts (read-health/), the runner launcher, the
                fake marketplace site, and the Poshmark, Mercari, Depop, and eBay adapters with
                their fake sites (poshmark/, mercari/, depop/, ebay/); the marketplace pre-fill
                over their category trees and forms (prefill/); reading buyers' offers and
                answering them (offers/); the thrift scan's logged-out comparison reads of
                marketplaces' public searches (comps/) (@listora/automation)
  operations/   Operation engine: enqueue, state machine, executor, crash recovery, listing
                drift resync (@listora/operations)
  consignment/  Consignment money: the deal's terms, the split of a client item's sale, statements
                and their payouts, the payout typed for a sale, take-home, the restock pace
                (@listora/consignment)
  sales/        Sale intake: inbound events, recording sales (which starts their auto-delist);
                the sale lifecycle, fee lines, payout and profit, the profit dashboard's and the
                reports' math; eBay notifications, the order poll, eBay account deletion
                (@listora/sales)
  email-sales/  Email sale detection: forwarding addresses, the folder and SES ingest drivers,
                DKIM and SPF checks, the sold-email parsers, matching, confirm and review tasks
                (@listora/email-sales)
  activity/     The activity timeline of items, operations, sales, and marketplaces, read from
                the records that keep them, and the sale explanation (@listora/activity)
  auto-delist/  The auto-delist orchestrator: the fan-out after a sale, delist runs and their
                per-marketplace truth, SLA re-alerts, double-sale incidents (@listora/auto-delist)
  push/         Push notifications: the notification, the sender interface and its recording
                fake, the outbox job (@listora/push)
  today/        The Today screen: card rules, the summary's plain queries, the money summary, the
                morning summary job and its setting (@listora/today)
  listing-refresh/ Listing refresh: the cadence and quiet-window rules, the settings, each live
                listing's next and last refresh, the paced schedule (@listora/listing-refresh)
  price-drops/  Smart price drops: the seller's rules per item or brand, the defaults from their
                days to sell, each live listing's planned drop, the paced schedule
                (@listora/price-drops)
  pack-check/   Pack check: label scans and their verdicts, the to-ship list, packing (one label
                per package), label reads' records, the setting, private package photos and
                their job (@listora/pack-check)
  accounts/     Account lifecycle: deleted identities, the account deletion tombstone and its job,
                Cognito user administration, marketplace grant revocation (@listora/accounts)
  observability/ Trust metrics: metric catalog, CloudWatch EMF output, the worker's metrics job
                (@listora/observability)
  alerts/       Operator email: alert emails for the alarm topic, the weekly health summary, the
                SES mailer and its fake, the worker's owner alert configuration, the Lambda
                handlers and their bundle (@listora/alerts)
  retention/    Data retention: how long logs and raw payloads are kept, the daily job that
                deletes what expired (@listora/retention)
  account-import/ Account import: a copy of one account from another Listora server, checked
                and loaded whole into an empty account, as a worker job
                (@listora/account-import)
  shared/       Types and utilities used by every backend workspace (@listora/shared)
  testing/      Test-only helpers: test DB URL, scratch databases, process harness, free ports
                (@listora/testing)
  tag-parse/    Tag-text parsers: RN/CA, UPC/EAN, size, fiber, origin, style (@listora/tag-parse)
  sourcing/     Thrift-scan rules with no I/O: price quartiles, own-sales comparisons (the
                scan's and the price screen's per marketplace), the marketplace comparisons'
                matching and demand (also bundled for the phone), the sourcing kit's groups, the
                Buy / Your call / Skip call (Grab, Maybe, Leave on the card), its why, and its
                defaults (@listora/sourcing)
  eval/         Synthetic tag corpus (corpus/), the eval harness CLI, and the thrift-scan
                backtest (scan/) (@listora/eval)
  e2e/          Local end-to-end stack: the API and worker with fakes on a scratch database and
                a signed-in user, which the iOS UI tests run against; with every marketplace, also
                the fake Depop, the fake sites, and the browser runner (@listora/e2e)
infra/          AWS CDK v2 app: one environment per synth, stacks per lifecycle (@listora/infra)
scripts/
  dev-db.sh     Local PostgreSQL 18 cluster in .local/pg
  dev-browser.sh  The browser runner's headless Chromium, in .local/playwright
  container-smoke.sh  Builds the application image and runs it as AWS does (CI)
  admin-remote.sh  Runs the operator CLI against a deployed environment's database
  ios-release.sh  iOS release archive and TestFlight upload (make ios-archive, ios-testflight)
Dockerfile      Images: `app` runs the API and the worker; `runner` adds headless Chromium
docs/           This overview, the roadmap, one doc per feature in docs/features/, and the
                privacy policy and terms drafts in docs/legal/
Makefile        iOS commands (make ios-test, ios-lint, ...)
```

New backend libraries go in `packages/<name>` (for example `packages/marketplaces` for
adapters). Add each one to the root
`tsconfig.json` references. Tests sit next to the code: `*.test.ts` files are unit tests with
no external services, and `*.int.test.ts` files are integration tests against the real local
Postgres.

### Where a feature plugs in

Independent features touch independent files, so parallel branches do not conflict. A feature
adds its own files to these places instead of editing a shared list:

- **API routes.** A folder under `apps/api/src/<feature>/` with `routes.ts` and a
  `feature.ts` that exports `feature: ApiFeature`. `buildApp` registers every folder's
  `feature.ts` that `apps/api/src/features.ts` finds; app.ts lists only the routes every
  deployment has (health, the auth driver's, the local storage driver's).
- **Worker jobs.** A file `apps/worker/src/features/<feature>.ts` that exports
  `feature: WorkerFeature`: its Graphile Worker tasks and scheduled tasks. The worker runs every
  file `apps/worker/src/features.ts` finds and refuses two features with one task name.
- **API contract.** The resource's paths in `packages/api-contract/paths/<tag>.yaml` and its
  schemas in `packages/api-contract/components/schemas/<area>.yaml`, plus one `$ref` line per
  new path or component in the root `openapi.yaml` (see the package README).
- **Migrations.** A new pair of files named by UTC timestamp (section 6).
- **Web screens.** A folder `apps/web/src/features/<feature>/` and its browser test
  `apps/web/e2e/<feature>.spec.ts` ([features/web.md](features/web.md)).
- **Docs.** The feature's file in `docs/features/` ([README.md](README.md)).

## 4. API conventions

The API is `apps/api`; every feature's routes follow these rules.

```text
src/
  main.ts        Entry point: config, logger, database, auth driver, graceful shutdown
  app.ts         buildApp(): request ids, error handling, routes (tests drive it with inject)
  features.ts    Finds each feature folder's feature.ts, whose routes buildApp registers
  config.ts      Environment, parsed once with a zod schema
  errors.ts      ApiError and the contract's ErrorResponse; HTTP status per error code
  contract/      Validators compiled from the bundled contract, and contractRoute()
  auth/          AuthDriver interface; the dev driver (with its /dev/auth endpoints) and the
                 Cognito driver
  profile/       The profile Settings shows (getProfile, replaceProfile)
  description-style/  The account's description style for AI drafts (getDescriptionStyle,
                 replaceDescriptionStyle)
  account/       Account deletion (deleteAccount); the job that finishes it is in
                 @listora/accounts
  invites/       Invites: the owner's invites and the people who joined, and the public
                 redemption an invitee signs up with (docs/features/invites.md)
  tenancy.ts     Tenant resolution: the tenancy guard
  idempotency.ts Idempotency-Key handling for POSTs
  rate-limits.ts Request limits per source address and per account (429 before any work)
  items/ photos/ One folder per resource: routes.ts, feature.ts, repository.ts, mapping and views
  analyses/      Start, get, escalate, and apply analyses; the guard pre-check
  batches/       Batches of items photographed in one session: items by position, submits, the
                 measured interaction
  hauls/         Hauls: items bought together for one price, each costing its share
                 (docs/features/hauls.md)
  uploads/       Upload sessions (createUploadSession, getUploadSession) and the file claim
  storage/       The local storage driver's HTTP routes (signed PUTs, public GETs)
  pricing/       getItemPricing: loads cost, snapshots, and actual fees for @listora/pricing
  sourcing/      The household's own sales that count, the sourcing kit (getSourcingKit), and
                 the price screen's own history (docs/features/thrift-scan.md)
  sourcing-runs/ Thrift scan runs: a trip to a store, started, ended, and checked out into a
                 haul, and the run's summary with its estimated profit
  scans/         The thrift scan: an item's read at the store, its prices and call held until
                 the web research and the comparisons are in, Keep, and the marketplace
                 comparisons the iPhone reads (docs/features/thrift-scan.md)
  storage-locations/ Storage bins: making, renaming, and deleting bins, and putting items in
                 and taking them out (docs/features/storage-bins.md)
  clients/       Clients: the people whose items the seller sells, their pickups, whose each item
                 is, and a client item's code (docs/features/clients.md)
  pickups/       The 90-day clock of a client's pickup, the Give back list, giving an item back,
                 and what counts as stock once one went back (docs/features/pickups.md)
  consignment/   Consignment money: the deal's terms, a sale's split and its typed payout, a
                 client's statements and marking one paid, payday, take-home, the supplies log
                 (docs/features/consignment.md)
  backups/       The small backup's and the full backup's files, and the full one's photos, for the
                 app to zip (docs/features/backups.md)
  client-updates/ The update written for each client, who is due one, and the sent log
                 (docs/features/client-updates.md)
  usage/         getUsage: the plan's quota use, from the counters the AI guards enforce
  listings/      Draft listings, the listing actions (publish, price, revise, end, relist,
                 verify) queued on the operation engine, honest views, shared-listing links
  operations/    Operations, their history, Retry, and Cancel
  tasks/         The task inbox: assisted steps, and the user's confirmation or dismissal;
                 a sale email's confirm and review tasks
  sale-emails/   The sale email forwarding address, its status and setting, `POST /dev/email`
  connections/   Marketplace connections, the health summary and Retry check, connect attempts,
                 and the public OAuth callback
  marketplace-sessions/  Linking marketplaces by signing in: stores the session the app hands
                 over and reports its check (docs/features/marketplace-linking.md)
  phone/         The seller's devices, and the marketplace work their iPhone claims and
                 answers (docs/features/phone-execution.md)
  sales/         The sales feed (listSales, getSale) with each sale's money, delist runs, and
                 double sales; the sales in total and per marketplace (getSalesSummary); Mark as
                 sold (createSale), the lifecycle, and the relist question
  profit/        The profit dashboard (getProfit): the period's totals, breakdowns, dead stock
  reports/       Reports (getYearReport) and the sales, expenses, and inventory CSV exports
                 (docs/features/reports.md)
  expenses/      Expenses for taxes: miles and money spent, the year's mileage rate
                 (docs/features/expenses.md)
  today/         The Today summary (getToday) and the morning summary setting
  listing-refresh/ The listing refresh setting and an item's own cadence
                 (docs/features/listing-refresh.md)
  price-drops/   Price drop rules, their defaults, and every planned drop
                 (docs/features/price-drops.md)
  pack-check/    Pack check: the to-ship list, label reads, scans, packing, the package photo
                 (docs/features/pack-check.md)
  activity/      An item's and an operation's activity, and a sale's explanation
  voice/         interpretVoiceCorrection: the text model's reading of a spoken correction
  prefill/       Each marketplace's sell form pre-filled for an item, and the review's questions
                 (docs/features/marketplace-prefill.md)
  imports/       Importing the seller's existing listings, and the import's questions
                 (docs/features/imports.md)
  offers/        Buyers' offers: their reads, an offer and its quote, the seller's answer
                 (docs/features/offers.md)
  sync/          Sync now: read-only checks of every linked marketplace, and what each found
                 (docs/features/sync.md)
  marketplace-features/  Each marketplace's features that passed live, the only ones the app
                 shows (docs/features/verified-features.md), and the owner's Test mode
                 (docs/features/test-mode.md)
  webhooks/      eBay's notification endpoint (`/webhooks/ebay`, outside `/v1` and the contract)
  perf/          The synthetic seller and the latency benchmark (`npm run perf:api`); not served
```

- **Routes come from the contract.** `contractRoute(app, deps, 'createItem', handler)` takes
  the method and URL from the contract by operationId and validates path, query, and body
  against the contract's own schemas (`loadContractDocument()` from `@listora/api-contract`,
  compiled with Ajv). A malformed path id is `404`; a query or body that breaks the schema is
  `422 validation_failed` with `fieldErrors`. Requests are held to `KnownX` values even where
  the shared schema is an open enum. Handler input and reply types are the generated contract
  types, so a reply that does not match the contract fails `tsc`. Integration tests also
  validate every response body against the contract (`call` in `src/test-support.ts`).
- **Tenancy guard.** Every `/v1` route is authenticated before its body is read, and its
  handler receives a `Tenant` (account and user). `AccountId` is a branded type that only
  `tenancy.ts` creates, and every repository function takes the `Tenant` and filters on its
  account, so another account's rows read as `404 not_found` and cannot be changed.
  `contractRoute` refuses operations the contract marks public. A person's first request
  creates their user, an account (SKU prefix from the email's initials), and the owner
  membership, if the sign-up policy gives them one (`SIGN_UP`: anyone, or only the owner and
  the people they invited, [invites.md](features/invites.md)); a user without exactly one
  account gets `403 forbidden`, and so does one whose invite was revoked. A token issued before
  its person deleted their account, or while the deletion still waits for the identity
  provider, is `401`, so it cannot provision a new account (checked under the lock deletion
  takes, so a deletion that commits meanwhile cannot be missed).
- **Idempotency.** A POST runs in one transaction that takes an advisory lock on (account,
  key) and stores its successful response in `idempotency_record` together with the change,
  so a retry replays it, a concurrent retry gets `409`, and a failure stores nothing. A record
  is found by the key's SHA-256 and its response is sealed (AES-256-GCM) under a key derived from
  the Idempotency-Key, so the table never holds a readable response (an invite's code). Each
  stored response also deletes up to 100 expired records (any account, oldest first, skipping
  rows another request holds), so the table stays about one retention period in size.
- **Request limits.** Every request but the health checks counts against its source address, a
  request no sign-in protects also against a smaller public budget, and a signed-in one against
  its account (`rate-limits.ts`, `API_RATE_LIMIT_*`); past a limit the answer is
  `429 rate_limited` with `Retry-After`, before the body is read
  ([security.md](features/security.md)).
- **Errors and logs.** Every error is the contract's `ErrorResponse`; unexpected failures are
  a generic `500 internal_error` and only the log has details. Each request has an id (a
  sane incoming `X-Request-Id`, otherwise a UUID) that is in the response header, in
  `error.requestId`, and as `requestId` on every log line of the request.
- **Shutdown.** On SIGTERM the server stops accepting connections, finishes in-flight
  requests (asking their keep-alive clients to close), then closes the database pool.

Sign-in and account deletion are in [features/auth.md](features/auth.md), items in
[features/items.md](features/items.md), and listings and shared-listing links in
[features/marketplaces.md](features/marketplaces.md#listings-in-the-api-appsapisrclistings).

## 5. Local development: fakes and environment switches

Nothing requires a real credential to build or test. Every external service sits behind an
interface with a fake or dev driver, selected by an environment variable. Each switch below
lands with the task that introduces that dependency, and its keys are added to `.env.example`.

| Dependency       | Dev/test                                                                                                                                                                | Production                 | Switch                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------- |
| Postgres         | `scripts/dev-db.sh` cluster in `.local/pg`                                                                                                                              | RDS                        | `DATABASE_URL`, `TEST_DATABASE_URL`           |
| Marketplaces     | Fake marketplace with fault injection (`@listora/marketplaces`, `npm run dev:fake-marketplace`)                                                                         | Real adapters (T-15, T-24) | `FAKE_MARKETPLACE_URL`                        |
| Assisted         | Poshmark, Mercari, Depop, and eBay (without its API keys) run as assisted adapters until a seller links a session (D1) or connects the API                              | The same                   | none                                          |
| Features         | Every built marketplace feature, verified live or not (`all`; the e2e stack and every Vitest file)                                                                      | Only verified ones         | `MARKETPLACE_FEATURES=verified\|all`          |
| Automation       | Fake marketplace site (`npm run dev:fake-site`) and each marketplace's fake site in local headless Chromium                                                             | Per-marketplace adapters   | `FAKE_AUTOMATION_SITE_URL`, `FAKE_*_SITE_URL` |
| Browser runner   | A child process of the worker (`npm run dev:runner` by hand)                                                                                                            | ECS service, 0 to 1 tasks  | `BROWSER_RUNNER_LAUNCH`                       |
| Storage          | Local-disk driver in `.local/storage`, with signed upload URLs served by the API                                                                                        | S3 + CloudFront            | `STORAGE_DRIVER=local\|s3`                    |
| AI               | `FakeAiProvider` (fixtures keyed by photo-set hash, `default.json` for any other photo set)                                                                             | Anthropic API              | `AI_PROVIDER=fake\|anthropic`                 |
| eBay             | `fake-ebay` server (OAuth consent, Commerce Identity, Trading XML subset, Media, Taxonomy, Fulfillment, signed notifications, fault injection; `npm run dev:fake-ebay`) | Sandbox, then production   | `EBAY_ENV=fake\|sandbox\|production`          |
| Depop            | `fake-depop` checked against Depop's published OpenAPI spec (OAuth with PKCE, rotating tokens, signed webhooks, fault injection; `npm run dev:fake-depop`)              | Sandbox, then production   | `DEPOP_ENV=fake\|sandbox\|production`         |
| Email ingest     | Folder drop `.local/inbox/*.eml` + `POST /dev/email` ([email-sales.md](features/email-sales.md))                                                                        | SES inbound → S3 + SQS     | `EMAIL_INGEST=folder\|ses\|off`               |
| Auth             | Dev OTP printed to the API log (`POST /dev/auth/codes`, then `/dev/auth/sessions`)                                                                                      | Cognito                    | `AUTH_DRIVER=dev\|cognito`                    |
| Sign-up          | Anyone gets an account (`SIGN_UP=open`); invitees' users are only the dev driver's tokens                                                                               | Invite-only, Cognito users | `SIGN_UP`, `INVITE_EMAIL_VERIFICATION`        |
| Payments         | Fake Stripe client + StoreKit configuration file                                                                                                                        | Stripe, App Store          | `BILLING_DRIVER=fake\|stripe`                 |
| Push             | Recording fake that logs each notification (`packages/push`)                                                                                                            | APNs (with device tokens)  | `PUSH_DRIVER=fake`                            |
| Token encryption | Local AES-GCM key from `.env` (`TOKEN_ENCRYPTION_KEY`), for OAuth tokens and browser sessions                                                                           | KMS envelope encryption    | `TOKEN_KMS_KEY_ID`                            |
| iOS              | iPhone 17 simulator, photo-library fixtures                                                                                                                             | Device / TestFlight        | xcconfig `API_BASE_URL`                       |

Live smoke tests for real providers skip automatically when their credential is absent. Fakes
must stay true to the real contract: shapes, error codes, and failure modes.

## 6. Data model

PostgreSQL, one schema, defined by the SQL migrations in `packages/db/migrations`.

- **Tenancy.** Every table has a non-null `account_id`, except `account` itself, `app_user`
  (a person's identity is global, and `membership` links it to accounts), the deleted
  identity tables `deleted_identity`, `account_deletion`, `account_deletion_grant`, and
  `account_deletion_object`, the deletion tables `connection_deletion`,
  `connection_deletion_object`, and `deletion_record` ([privacy.md](features/privacy.md#data)),
  and the platform tables `ai_kill_switch` and `ai_control_audit`, which belong to no single
  tenant. Child
  rows reference parents through composite `(account_id, <parent>_id)` foreign keys, so the
  database rejects a row that points at another tenant's data. The one exception is
  `account_invite`, whose invitee columns name the account and user the invite created, which
  belong to the invitee ([invites.md](features/invites.md#data)). Deleting an account deletes
  all of its data.
- **Columns.** Ids are `uuidv7()`. Money is `bigint` cents (`*_cents`) plus a `currency`
  column (`currency_code` domain, USD only for now). Status-like columns are text with a
  CHECK of allowed values, mirrored by the lists in `packages/db/src/values.ts`.
- **Timestamps.** `created_at` and `updated_at` default to `now()`, and a trigger maintains
  `updated_at`. The append-only tables (`operation_event`, `audit_log`, `ai_usage_event`,
  `ai_control_audit`) have
  only `created_at`, since their rows never change.
- **History is kept.** A trigger rejects updates and deletes on the append-only tables, and
  deletes on `marketplace_operation`. The only changes it lets through are foreign-key actions
  caused by deleting a parent row (for example deleting the account), never direct statements
  or other triggers, the retention job's deletes of expired rows, which name the one table
  they delete from in the transaction setting `listora.retention_delete`
  ([privacy.md](features/privacy.md#retention)), and an unlink's deletes of the item history
  that names the marketplace, named in `listora.unlink_delete`
  ([privacy.md](features/privacy.md#unlinking-a-marketplace)). So an operation goes away only
  with the account, and its `operation_event` history with the account or 180 days after it
  settled: deleting an item, or unlinking its marketplace, moves its listings' operations onto
  `deleted_listing` ([items.md](features/items.md#deleting-an-item)).
- **Invariants in the schema.** An operation can be `succeeded` only with `success_evidence`
  (`read_back` or `user_confirmation`), and `failed` only with a user-readable error. A create,
  revise, or relist has listing `content`, and no other kind does. Assisted connections can
  never hold credentials. `inventory_item.version` is bumped by a trigger on
  every update, for optimistic locking.

**Tables.** Each feature doc's Data section describes its tables.

- **Tenancy:** `account`, `app_user`, `membership`, and `sku_sequence` (gapless per-account
  SKUs such as `AJ-000184`, allocated by `createInventoryItem` / `allocateSku` in
  `@listora/db` inside the item-create transaction). `sku_prefix` lives on `account`, not on
  `membership` as the plan's data model sketched: SKUs and their counter are per account
  (decision D12), so every member of an account creates SKUs with the same prefix.
- **API:** `idempotency_record` (the stored first successful response per account and
  `Idempotency-Key`, kept 24 hours; written once, so it has no `updated_at`, and deleted in
  batches by later POSTs once expired). `key` is the key's SHA-256 and `response_ciphertext` the
  sealed response (migration `20261028172248_idempotency_sealed`); `response_body` is only a
  record's from before then.
- **Elsewhere:** connections and connect attempts in [connections.md](features/connections.md#data);
  automation runs and sale-check schedules in [automation.md](features/automation.md#data),
  sale-check records and health in [activity.md](features/activity.md#data), and background read
  health in [read-health.md](features/read-health.md#data);
  inventory, photos, and history in [items.md](features/items.md); batches in
  [batch.md](features/batch.md#data); hauls in [hauls.md](features/hauls.md#data); expenses and mileage rates in
  [expenses.md](features/expenses.md#data); uploads in
  [photos.md](features/photos.md); AI in [ai.md](features/ai.md); marketplaces in
  [marketplaces.md](features/marketplaces.md#data); sales, delist runs, and user tasks in
  [operations.md](features/operations.md#data) (double-sale incidents in
  [auto-delist.md](features/auto-delist.md#data), the lifecycle and fee columns in
  [sales.md](features/sales.md#data), the profit dashboard's index in
  [profit.md](features/profit.md#data)); pricing in [pricing.md](features/pricing.md#data);
  deleted identities and account deletion in [auth.md](features/auth.md#data); invites in
  [invites.md](features/invites.md#data); the morning
  summary setting in [today.md](features/today.md#data); the listing refresh setting in
  [listing-refresh.md](features/listing-refresh.md#data); sale email inboxes in
  [email-sales.md](features/email-sales.md#data); the marketplace pre-fill's answers and AI picks in
  [marketplace-prefill.md](features/marketplace-prefill.md#data); listing imports in
  [imports.md](features/imports.md#data); Pack check's setting, labels, and packages in
  [pack-check.md](features/pack-check.md#data); offers, their answers, and their reads in
  [offers.md](features/offers.md#data); thrift scan runs and scans in
  [thrift-scan.md](features/thrift-scan.md#data); storage bins in
  [storage-bins.md](features/storage-bins.md#data); clients, their pickups, and an item's owner
  and client code in [clients.md](features/clients.md#data). Billing
  (`subscription`, `entitlement`, `usage_counter`) has no doc of its own until billing lands (T-28);
  `usage_counter` holds the AI plan quotas ([ai.md](features/ai.md)).

**Migrations.** Each migration is a pair of plain SQL files, `<prefix>_name.up.sql` and
`<prefix>_name.down.sql`, run by Kysely's migrator in one transaction with a lock (`npm run
db:migrate`; in AWS, the deploy runs them before new code starts, see
[infra.md](features/infra.md)). Never edit a migration that has been merged; add a new one.

- **Names.** The prefix of a new migration is the UTC time you create it, `YYYYMMDDHHMMSS`
  (`date -u +%Y%m%d%H%M%S`), so branches written in parallel never pick the same name. The
  first migrations keep their four-digit numbers (`0001` to `0014`), which sort before every
  timestamp; no new numbered migration is added.
- **Order.** Migrations apply in name order. Keep each new migration after the newest one on
  `main`: at your final rebase before merge, if `origin/main` has a migration with a later
  timestamp than yours, rename yours (both files) to the current UTC time. Never rename a
  migration an environment has applied. CI checks this (`scripts/check-migration-order.sh`): a
  pull request fails when a migration it adds does not sort after the newest one on its base
  branch, and a push to `main` fails when one it adds does not sort after the newest one before
  the push. Two pull requests can each pass and still merge in the other order, so the migrator
  also runs with Kysely's `allowUnorderedMigrations`: a pending migration that sorts before one
  an environment already applied is applied after it, instead of stopping the deploy. Every
  migration must therefore work when applied after any migration merged beside it, which the
  expand-then-contract rule ([infra.md](features/infra.md)) already requires.
- **Checks.** `migrations.test.ts` checks that every migration has both files, that prefixes are
  unique, that timestamps are real UTC times, and that no numbered migration follows
  `0014_marketplace_connect`. The migration integration tests read the list from the directory, so a
  new migration edits no test.

A schema change updates the Kysely table types in `packages/db/src/schema.ts` and the value
lists in `values.ts` in the same change; `schema.int.test.ts` fails when they drift. `bigint`
columns read as numbers (throwing above `Number.MAX_SAFE_INTEGER`) and `date` columns as
`YYYY-MM-DD` strings. Write `jsonb` values with `jsonb(value)`.

## 7. Testing and CI

- `npm run check` runs the format check, lint (ESLint and shellcheck), type check, the API
  contract check, the offline `cdk synth` of every environment, unit tests, and integration
  tests. It must pass before merge. When iOS code
  is touched, `make ios-lint` and `make ios-test` must pass too. `make ios-test` runs the
  package and unit tests (`make ios-unit-test`), then the UI tests (`make ios-ui-test`), on an
  existing iPhone 17 simulator and keeps DerivedData in `.build/ios`. It runs the UI tests
  inside the local stack (`packages/e2e`, `npm run e2e:stack`): the
  API and worker from this checkout with the fake drivers, on a scratch database of the
  `scripts/dev-db.sh` cluster, with a signed-in test user. UI tests that go through the
  backend use it; the fake AI answers them from `apps/ios/ListoraUITests/FakeAI`. It retries a
  failing test up to twice and ends by naming the tests that failed and the ones that passed only
  on a retry (flaky: they do not block a merge but get a follow-up fix; the
  [README](../README.md#ci) has the rule).
- Integration tests use a real Postgres: the local `listora_test` database from
  `scripts/dev-db.sh` (locally and in CI), or `TEST_DATABASE_URL` when set. They fail, and
  never skip, when the database is unreachable. Tests that need their own schema create a
  throwaway database with `createScratchDatabase` from `@listora/testing` and drop it after.
- Tests cover acceptance criteria **and failure paths**. Process-level tests start the real
  entry points with `node src/main.ts` (see `startNodeProcess` in `@listora/testing`).
- A test server listens on port 0 and reads back the port it was given. Never probe a port, close
  it, and hand the number on: test files and CI shards run in parallel, and another listener or
  outgoing connection can take it in between. Only something that must know its URL before it
  listens (a child process given `API_PORT`) uses `startOnFreePort` from `@listora/testing`,
  which picks a port below the ephemeral range and starts again on another one if it was taken.
- Every marketplace adapter passes the shared conformance suite against its fake, and its payloads,
  validation results, and assisted tasks are pinned by golden files
  ([marketplaces.md](features/marketplaces.md#adapter-model)). Sample listing content for tests in
  any workspace comes from `@listora/marketplaces/testing`. The Depop, Poshmark, and Mercari
  scripts also run against recordings of the real pages, every form shape included
  ([recorded-pages.md](features/recorded-pages.md)); a page module change is tested there, not
  only on its fake.
- **API contract.** `packages/api-contract` (the root `openapi.yaml` and the per-resource files it
  references) is the only place an endpoint or payload shape is defined. The server imports its
  types from `@listora/api-contract` and the iOS app uses the generated `ListoraAPI` Swift package.
  `npm run contract:check` lints the spec, fails when the committed generated code is stale, and
  tests the Swift package. Its conventions (error model, idempotency keys, pagination, Money) are in
  [packages/api-contract/README.md](../packages/api-contract/README.md).
- **Full-stack end-to-end suite.** `make e2e-full` runs `FullStackUITests` against the stack with
  every marketplace on its fake and the browser runner: the one suite that crosses every feature
  end to end. It runs nightly and on demand, not per pull request
  ([features/e2e.md](features/e2e.md)).
- **The web app.** Its unit and component tests are the `web` Vitest project
  (`npm run test:web`, on jsdom); `npm run web:build` builds it and runs the bundle guard; its
  browser tests run on Chromium, WebKit, and Firefox (`npm run e2e:web`). `npm run check` runs the first
  two ([features/web.md](features/web.md)).
- CI runs the same fresh-clone path as local development; see the CI section of the
  [README](../README.md#ci). A Linux job builds the application image and smoke-tests it
  (`scripts/container-smoke.sh`) when an image input changed. A Linux job runs `make ios-lint`;
  once it passes, one macOS job builds and hands the built tests to the job that runs the unit
  tests, but only when app source changed (macOS runners are the scarce ones; a regenerated API
  contract does not count); `iOS checks` sums them up. The three UI test shards run once a night
  on `main`, not per pull request (the installed app rule in the README).
  A push to `main` whose tree already passed as a pull request's head runs only the build.
  The Linux backend check runs on every non-draft pull request, as parallel jobs (lint, static
  checks, unit tests, four integration shards) that `Backend check (Linux)` sums up.

## 8. Feature docs

| File                                                               | Covers                                                                                                                                                                     |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [features/operations.md](features/operations.md)                   | The operation engine, the honest status vocabulary                                                                                                                         |
| [features/auto-delist.md](features/auto-delist.md)                 | Sale intake, the delist fan-out, delist runs, SLA re-alerts, double sales                                                                                                  |
| [features/shop-removal.md](features/shop-removal.md)               | When a listing may be taken off a shop: a recorded sale or her own tap, the task that asks, looking again at joined pairs, and the repeated tap before anything is removed |
| [features/connections.md](features/connections.md)                 | Connecting accounts, the token vault, health checks, the health dashboard                                                                                                  |
| [features/push.md](features/push.md)                               | Push notifications: the outbox job and the drivers                                                                                                                         |
| [features/marketplaces.md](features/marketplaces.md)               | The adapter interface, capabilities, assisted adapters, conformance, listings                                                                                              |
| [features/ebay.md](features/ebay.md)                               | The eBay adapter, the fake eBay, the sandbox check                                                                                                                         |
| [features/ebay-notifications.md](features/ebay-notifications.md)   | eBay notifications, the order poll, eBay account deletion                                                                                                                  |
| [features/depop.md](features/depop.md)                             | Depop: the partner API adapter, dormant until access is granted                                                                                                            |
| [features/depop-automation.md](features/depop-automation.md)       | The Depop automation adapter until then, its mappings, the fake Depop site                                                                                                 |
| [features/ebay-automation.md](features/ebay-automation.md)         | The eBay automation adapter until the API keys exist, the fake eBay site                                                                                                   |
| [features/automation.md](features/automation.md)                   | Browser automation for marketplaces without an API (decision D1)                                                                                                           |
| [features/poshmark.md](features/poshmark.md)                       | The Poshmark automation adapter, its mapping tables, and the fake Poshmark                                                                                                 |
| [features/marketplace-linking.md](features/marketplace-linking.md) | Linking marketplaces from the iPhone by signing in, and each session's check                                                                                               |
| [features/read-only.md](features/read-only.md)                     | Read-only connections: Listora only reads the account; every write refuses                                                                                                 |
| [features/phone-execution.md](features/phone-execution.md)         | Running marketplaces' automated steps on the seller's iPhone                                                                                                               |
| [features/mercari.md](features/mercari.md)                         | The Mercari automation adapter, its mappings, the fake Mercari site                                                                                                        |
| [features/vinted.md](features/vinted.md)                           | Vinted: assisted mode now, its automation milestones, and what differs there                                                                                               |
| [features/ai.md](features/ai.md)                                   | The AI pipeline, item analysis, cost metering and controls                                                                                                                 |
| [features/pricing.md](features/pricing.md)                         | Pricing data rules, floors, fee tables, tiers, the label guard                                                                                                             |
| [features/photos.md](features/photos.md)                           | Uploads, storage drivers, photo processing                                                                                                                                 |
| [features/items.md](features/items.md)                             | Inventory items, item status, the audit log                                                                                                                                |
| [features/auth.md](features/auth.md)                               | Sign-in drivers, the Cognito user pool, account deletion                                                                                                                   |
| [features/invites.md](features/invites.md)                         | Invite-based sign-up: invites, redemption, revoking, separate accounts                                                                                                     |
| [features/profile.md](features/profile.md)                         | Profile and settings: the avatar, names, the photo, diagnostics, the API                                                                                                   |
| [features/description-style.md](features/description-style.md)     | The seller's listing layout: Listora's default on Depop, their own on three sites                                                                                          |
| [features/measurements.md](features/measurements.md)               | Garment measurements on the review, written into Depop, Poshmark, and Vinted descriptions                                                                                  |
| [features/infra.md](features/infra.md)                             | Hosting and deploys                                                                                                                                                        |
| [features/costs.md](features/costs.md)                             | The personal environment's monthly cost                                                                                                                                    |
| [features/observability.md](features/observability.md)             | Logs, request ids, the signals alarms key on                                                                                                                               |
| [features/alerts.md](features/alerts.md)                           | Alert emails, the weekly health summary, backups, and the restore steps                                                                                                    |
| [features/activity.md](features/activity.md)                       | The activity timeline, sale-check records and health, explaining a sale                                                                                                    |
| [features/read-health.md](features/read-health.md)                 | The owner's email when a background read keeps failing, the read-health view                                                                                               |
| [features/ios.md](features/ios.md)                                 | iOS app conventions                                                                                                                                                        |
| [features/review.md](features/review.md)                           | The iPhone review, cost, and price screens and the interaction-time metric                                                                                                 |
| [features/batch.md](features/batch.md)                             | Batch listing: a whole haul shot at once, grouped, analyzed, rapid review                                                                                                  |
| [features/hauls.md](features/hauls.md)                             | Hauls: one price for many items, each item's share, the leftover cents                                                                                                     |
| [features/design.md](features/design.md)                           | The iPhone app's design system, screenshots, and UI audit                                                                                                                  |
| [features/inventory.md](features/inventory.md)                     | The Inventory tab, the item screen, the listing flow and its API                                                                                                           |
| [features/removals.md](features/removals.md)                       | The one question before a removal: the word "remove" typed, in the app and on the web                                                                                      |
| [features/sales.md](features/sales.md)                             | Mark as sold, the sale lifecycle, relisting by choice, fees, profit and ROI                                                                                                |
| [features/sorting.md](features/sorting.md)                         | Sorting Inventory and Sales on the server, keyset paging, the kept choice                                                                                                  |
| [features/email-sales.md](features/email-sales.md)                 | Sale emails: forwarding address, SES ingest, DKIM/SPF, parsers, matching                                                                                                   |
| [features/tasks.md](features/tasks.md)                             | Assisted mode: the task inbox, copy-assist, confirmations, reminders                                                                                                       |
| [features/profit.md](features/profit.md)                           | The profit dashboard: periods, breakdowns, dead stock, the eBay licence rule                                                                                               |
| [features/expenses.md](features/expenses.md)                       | Expenses: a run's miles and trip spend, money spent, the mileage rate, in Reports                                                                                          |
| [features/reports.md](features/reports.md)                         | Reports: the year by month and marketplace, the sales and inventory CSV files                                                                                              |
| [features/today.md](features/today.md)                             | The Today tab (the home), its card rules and money summary, the morning push                                                                                               |
| [features/listing-refresh.md](features/listing-refresh.md)         | Refreshing live listings that haven't sold, its schedule, pace, and settings                                                                                               |
| [features/price-drops.md](features/price-drops.md)                 | Smart price drops: rules per item or brand, the planned drops, the schedule and daily cap                                                                                  |
| [features/pack-check.md](features/pack-check.md)                   | Pack check: the to-ship list, label scans, the duplicate-print guard, stickers                                                                                             |
| [features/voice.md](features/voice.md)                             | Spoken corrections on the review, common values, and "Next to check"                                                                                                       |
| [features/marketplace-prefill.md](features/marketplace-prefill.md) | Each marketplace's form pre-filled on the review, and its one-tap questions                                                                                                |
| [features/failed-posts.md](features/failed-posts.md)               | A listing that did not go through: its form as the shop got it, what the record says of each field, and what Try again sends                                               |
| [features/imports.md](features/imports.md)                         | Importing existing listings as items, the match, questions, List on the others                                                                                             |
| [features/security.md](features/security.md)                       | The security review: findings, severities, fixes, and follow-ups                                                                                                           |
| [features/performance.md](features/performance.md)                 | Latency, idle cost, AI cost per item, and the API benchmark at 2,000 items                                                                                                 |
| [features/privacy.md](features/privacy.md)                         | Deletions with completion records, unlinking, retention, photo metadata                                                                                                    |
| [features/threat-model.md](features/threat-model.md)               | Assets, trust boundaries, the main threats, and where each is mitigated                                                                                                    |
| [features/bugs.md](features/bugs.md)                               | The bug bash: each bug found, how to see it, its fix and test, the follow-ups                                                                                              |
| [features/e2e.md](features/e2e.md)                                 | The full-stack end-to-end suite, the full local stack, nightly CI                                                                                                          |
| [features/recorded-pages.md](features/recorded-pages.md)           | Scripts tested on recorded real pages: the recorder, redaction, the replay                                                                                                 |
| [features/offers.md](features/offers.md)                           | Buyers' offers in Tasks, and accepting, declining, or countering them                                                                                                      |
| [features/sync.md](features/sync.md)                               | Sync now, the sync on opening the app, its indicator, and "Last synced"                                                                                                    |
| [features/verified-features.md](features/verified-features.md)     | Sellers see only features that passed live: the list, its evidence, the gate                                                                                               |
| [features/test-mode.md](features/test-mode.md)                     | The owner's Test mode: live-testing hidden features, and the owner's log                                                                                                   |
| [features/thrift-scan.md](features/thrift-scan.md)                 | The thrift scan: Scan mode, its read and call, comparisons, Keep, offline, drafts, own sales                                                                               |
| [features/storage-bins.md](features/storage-bins.md)               | Storage bins: bins, their stickers, putting items in, "Find it" on sales and in Pack check                                                                                 |
| [features/clients.md](features/clients.md)                         | Clients (consignment): numbers, letters, pickups, whose an item is, client codes, the slots                                                                                |
| [features/pickups.md](features/pickups.md)                         | The 90-day clock of a client's pickup, days left, the Give back list, returned items                                                                                       |
| [features/consignment.md](features/consignment.md)                 | Consignment money: the split, statements, payouts, supplies, take-home, and their screens                                                                                  |
| [features/backups.md](features/backups.md)                         | Back up now: the small file to email, the full locked one, the weekly backup, the zip format                                                                               |
| [features/client-updates.md](features/client-updates.md)           | The update written for each client, who is due one, how the seller sends it, the sent log                                                                                  |
| [features/server-discovery.md](features/server-discovery.md)       | How the release app finds its server: the signed settings file, publishing one, moving                                                                                     |
| [features/offline.md](features/offline.md)                         | Looking things up and adding items with no internet; an item created once                                                                                                  |
| [features/account-import.md](features/account-import.md)           | Loading a copy of one account from another server: its checks, what is loaded, running it                                                                                  |
| [features/web.md](features/web.md)                                 | The web app: sign-in and tokens, the API client, how a screen plugs in, its rules and checks                                                                               |

### Former section numbers

Code comments and merged migrations written before the split cite sections of this file by
number. They now live here:

| Old section                  | Now                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 2, 3, 7, 11               | Sections 1, 2, 3, 5, and 7 of this file                                                                                                      |
| 3, "The API"                 | Section 4 of this file                                                                                                                       |
| 3, "Photos and storage"      | [features/photos.md](features/photos.md)                                                                                                     |
| 4, marketplace adapter model | [features/marketplaces.md](features/marketplaces.md), [features/ebay.md](features/ebay.md), [features/automation.md](features/automation.md) |
| 5, pricing data rules        | [features/pricing.md](features/pricing.md)                                                                                                   |
| 6, operation engine          | [features/operations.md](features/operations.md)                                                                                             |
| 8, AI pipeline               | [features/ai.md](features/ai.md)                                                                                                             |
| 9, data model                | Section 6 of this file and each feature doc's Data section                                                                                   |
| 10, hosting and deploys      | [features/infra.md](features/infra.md)                                                                                                       |
