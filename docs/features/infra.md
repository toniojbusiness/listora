# Hosting and deploys

Each environment (`staging`, `prod`, and `personal`, the low-cost layout for one reseller in
their own account, priced in [costs.md](costs.md)) is its own AWS account, defined by the CDK
app in `infra/` and documented in [infra/README.md](../../infra/README.md). In short:

- **One image, two services, and the runner.** The root `Dockerfile` installs production
  dependencies and the sources; ECS runs `node apps/api/src/main.ts` or
  `node apps/worker/src/main.ts` from it,
  on Fargate in private subnets, with a read-only root file system. The API is behind an
  HTTPS load balancer at `api.<domain>` that health-checks `/health/live`. ECS replaces
  tasks that fail it, so it checks no dependency: a database failover must not restart every
  task. `/health/ready` (database reachable) is for deploy checks and operators. `personal`
  runs both containers in one task in public subnets (no NAT) behind an API Gateway HTTP API
  instead of the load balancer, and ECS runs the same `/health/live` check in the container.
  Personal can also run without a domain: the API then answers at the HTTP API's default
  `execute-api` URL, and no sale email is received until a domain is added. The browser runner
  ([automation.md](automation.md)) is a third service (`runner`, sized by `browserRunner`) from
  the Dockerfile's `runner` stage (the same sources with headless Chromium, its own
  repository), with no task while idle: the worker sets its desired count to 1 and the runner
  sets it back to 0. Its writable `/tmp` is a volume the image declares and owns, because
  Fargate otherwise creates it root-owned and the unprivileged runner's Chromium cannot start. It never runs two tasks at once, and its role alone may decrypt sellers'
  browser sessions.
- **Configuration.** Containers get exactly the environment in `infra/src/containers.ts`, and
  a test runs the API's, the worker's, and the runner's config loaders on it. A task that adds a required config
  key adds it there (and, for a secret, to `APP_SECRETS` in `infra/src/config.ts`). The
  database password reaches the processes only as `PGPASSWORD` from the RDS secret.
- **Data.** RDS PostgreSQL 18 (Multi-AZ in prod; deletion protection in prod and personal), a
  private photo bucket whose `public/` prefix CloudFront serves by exact key (at its
  `*.cloudfront.net` domain; the bucket policy lets CloudFront read only `public/`), SES inbound mail for `in.<domain>` stored in a private bucket and announced to the worker's
  queue ([email-sales.md](email-sales.md)),
  and a KMS key for the envelope encryption of marketplace credentials (`TOKEN_KMS_KEY_ID`:
  every task may `GenerateDataKey`; the worker may also `Decrypt` OAuth tokens, and the runner
  browser sessions, each only its own purpose).
- **Deploys** run only from GitHub workflows on `main`, inside the protected GitHub
  environment, with OIDC role assumption (no stored AWS keys): staging and prod from the manual
  Deploy workflow, personal from Deploy personal (below). Each role trusts only its own workflow
  file, and those jobs install dependencies without install scripts. Images are tagged with the
  commit and immutable. The environment's protection rules and the CDK bootstrap's
  CloudFormation execution policy bound what a deploy can change (infra/README.md). Every
  bootstrap uses the restricted execution policy in `infra/src/deploy/execution-policy.ts`,
  never `AdministratorAccess`.
- **Personal deploys** run from GitHub: the Deploy personal workflow runs
  `scripts/deploy-personal.sh --ci` after every push to `main` whose server checks pass (not the
  iPhone checks; and by hand), with
  a deploy role that trusts only this repository's `main` branch in the protected `personal`
  GitHub environment and can touch only Listora's own stacks, bootstrap roles, images, and
  services (infra/README.md, Deploying from GitHub). The same script is one command from a Mac,
  `scripts/deploy-personal.sh --profile <profile>` (`--dry-run` checks everything offline and
  prints each step), for the first deploy and as the fallback. It refuses any
  account but the captain's, bootstraps with the restricted policy, runs the workflow's steps
  in the same order, stores the Anthropic key from `~/.config/listora/anthropic.env`, and ends
  with a smoke test (`infra/src/deploy/smoke.ts`: health, that the API refuses requests
  without a token and has no dev sign-in, and with `LISTORA_SMOKE_ID_TOKEN` creating and
  deleting an item; no AI usage). A release that fails the health check or the smoke test is
  rolled back: every service returns to the task definition it ran before the deploy (with the
  old tasks serving until the restored ones are healthy), and the deploy fails, so a failed
  release is never reported as deployed. Personal signs in only with its owner pool, the auth stack
  (a Cognito user pool whose users are `LISTORA_OWNER_EMAIL` and the people the owner invites;
  [auth.md](auth.md), [invites.md](invites.md)): the script refuses the dev driver and any
  sign-up but by invite, and on the first deploy waits for the owner to click SES's
  verification link before it deploys the pool. The steps, rollback, teardown (the database's deletion protection), and how to
  point the iPhone app at the printed URL are in infra/README.md, Deploying the personal
  environment.
- **Migrations** run on every deploy as a one-off ECS task (`listora-<env>-migrate`, the
  worker's database access) after the image push and before the new services start; a
  failed migration stops the deploy. The previous release is still serving while they run,
  so every migration must be compatible with the code currently running: expand, then
  contract (add first and use in a later release; stop using first and drop in a later
  release).
- **Alarms.** The observability stack alarms on the worker's trust metrics
  ([observability.md](observability.md#trust-metrics-and-alarms)) and emails every alarm, failed
  deploy, and cost-budget notice to the operator, with a weekly health summary; backups and the
  restore steps are in [alerts.md](alerts.md).
- **Offline.** Synthesis never calls AWS: no `fromLookup`, zones resolve at deploy time, and
  `npm run infra:synth` (part of `npm run check`) runs `cdk synth` of every environment with
  credentials hidden.
  Template snapshots in `infra/src/__snapshots__/` make every infrastructure change a
  reviewable diff.
- **Code-only deploys.** `scripts/deploy-personal.sh --code-only` is the fast path for a
  commit that changes no infrastructure. It compares every synthesized template (all but the
  image tag), the bootstrap's execution policy, and the Anthropic key with what is deployed
  and refuses, changing nothing, when anything differs, naming the full deploy to run instead.
  Otherwise it builds and pushes the images with layer caching (the deployed images' layers
  and the builder's cache), runs the migrations only when `packages/db/migrations` changed
  since the commit the services run, registers task definition revisions that differ from the
  compute stack's only in the image tags, and moves the services to them through ECS, waiting
  until each rollout completes (a circuit-breaker rollback fails the deploy); then the same
  health wait and smoke test. Every service rolls (minimum healthy 100%), personal's one-task
  app service too: the old task serves until the new one passes its health check, so a deploy
  never takes the API down (personal's replace-in-place deploys gave gateway 5xx for about a
  minute, 2026-10-27). A stopping API task keeps serving for 10 seconds after SIGTERM, until the
  HTTP API's VPC link, which learns of it from Cloud Map, stops routing to it. The next full
  deploy puts the services
  back on the stacks' own task definitions. Details: infra/README.md, Code-only deploys.
- **The website** (`https://app.<domain>`, the web app's built files) is off unless the deploy
  target turns it on (`LISTORA_WEB=on`, which needs a domain): off, there is no web stack, no
  web app client in the pool, and no origin the API answers, and every template is what it was
  before there was a website. On, a private bucket (all public access blocked, read only by
  its own CloudFront distribution) serves the files over HTTPS only, TLS 1.2 or later, with a
  content security policy and the other security headers on every answer; the pool gets a
  second, public client for browsers with 15-minute tokens and a 12-hour refresh token that is
  replaced on every use (`webSession`, settings so the owner can choose to stay signed in
  longer); the API answers that one exact origin; and the photo CDN lets a page of that origin
  read a photo's bytes for the browser's backup. The files are public and hold no data: a shop
  is answered only by the API, to a signed-in request. The deploy's order is fixed: the hosting
  with no file in it, then the API allowing the origin, then proof from outside that a stranger
  is refused (the API's own `401` with `WWW-Authenticate: Bearer`, also for the website's page;
  S3's `403` at the bucket's own address), and only then the files and the `config.json` the
  deploy writes, followed by a check of the live site. A deploy that leaves the setting out on
  an environment that hosts the website stops, so it is never taken down by accident. Details:
  infra/README.md, The website.

### Deploy times

Measured on the real personal environment (us-east-1, from an M1 Mac building `linux/amd64`
images with a warm builder cache), for a commit that changes no image input (docs only):

| Deploy                                                        | Time           | Of which                                                         |
| ------------------------------------------------------------- | -------------- | ---------------------------------------------------------------- |
| Full, before (`deploy-personal.sh`, rolling task replacement) | 7m52s          | compute stack update 4m43s, migrations 53s, other stacks 47s     |
| Full, after (task replaced in place)                          | 7m04s          | compute stack update 3m45s, migrations 67s, other stacks 51s     |
| `--code-only`, rolling task replacement                       | 4m27s          | ECS rollout 3m24s, images 28s, checks 32s                        |
| `--code-only`, task replaced in place (two runs)              | 4m02s to 4m25s | ECS rollout 2m56s to 3m22s, images 22s to 28s, checks 34s to 36s |

Most of what remains is ECS: starting a Fargate task takes about a minute, and ECS reports
the rollout complete one to two minutes after the new task is healthy and the old one has
stopped. The deploy waits for that, so a rollout the circuit breaker undoes is never reported
as deployed. A third code-only run took 5m35s while the Mac was heavily loaded (load average
about 35), which slowed every local step; the stack checks have run in parallel since. A
rollback to the commit of the last full deploy, after a code-only one, took 7m17s (the full
deploy, plus moving the services back to the stacks' task definitions).
