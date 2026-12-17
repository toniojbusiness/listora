# Listora infrastructure

AWS infrastructure as code for the staging, prod, and personal environments, written with AWS
CDK v2 in TypeScript (`@listora/infra`). Each environment is a separate AWS account. Synthesis
and all tests run offline: `npm run check` needs no AWS account and no credentials.

`staging` and `prod` are the product's environments. `personal` is the low-cost layout for one
reseller running Listora in their own AWS account; see
[The personal environment](#the-personal-environment) and [docs/features/costs.md](../docs/features/costs.md).

## Stacks

One CDK app defines one environment at a time (`-c env=staging|prod|personal`). Every stack is
named `listora-<env>-<name>`, tagged `project=listora` and `environment=<env>`, and in prod and
personal (`protectData`) has CloudFormation termination protection. The table describes
staging and prod; personal swaps a few pieces for cheaper ones (below).

| Stack           | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy-access` | GitHub OIDC provider and the `listora-<env>-github-deploy` role. Deployed once by an administrator; the workflow does not deploy it (a convention, not an enforced limit: see [Trust boundary](#trust-boundary)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `registry`      | ECR repositories `listora/app` and `listora/runner` (the browser runner's image): immutable tags (one per commit), scan on push, the newest 50 images kept.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `network`       | VPC across two zones: `public` (ALB, NAT), `app` (Fargate tasks), `data` (RDS, no route out). One NAT gateway in staging, one per zone in prod; an S3 gateway endpoint keeps photo and image traffic off NAT. Rejected-traffic flow logs. Every security group.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `secrets`       | KMS key `alias/listora-<env>-tokens` (yearly rotation, never deleted) for marketplace token envelope encryption, and the app secrets in `APP_SECRETS` (`listora/<env>/<name>`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `data`          | RDS PostgreSQL 18: encrypted, private, TLS required, daily backups (7 days staging, 30 prod), storage autoscaling, Multi-AZ and deletion protection in prod, a final snapshot on removal. The password is generated into `listora/<env>/database`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `migrate`       | The schema migration task `listora-<env>-migrate` (its own cluster, log group `/listora/<env>/migrate`, and roles): the worker's database access running `node packages/db/src/cli.ts latest` from the deployed image. Outputs the task subnets, worker security group, and public IP setting for `ecs run-task`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `storage`       | Private photo bucket (versioned, TLS only, old versions expire after 30 days, the browser runner's `automation/` screenshots after 30 days at most) and a CloudFront distribution that serves only `public/` objects by exact key, for marketplace image fetch (at `photos.<domain>`, TLS 1.2 or later, with a domain).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `web`           | Only where the website is turned on (personal, with a domain; [The website](#the-website)): a private bucket of the web app's built files and a CloudFront distribution that serves them at `app.<domain>`, HTTPS only, TLS 1.2 or later, with the security headers on every answer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `email`         | SES domain identity (Easy DKIM), MX for `in.<domain>`, a receipt rule that scans each message, stores it under `inbound/` in a private bucket, and notifies an SNS topic that feeds the worker's encrypted SQS queue (with a dead-letter queue); the worker deletes each message once processed, and a lifecycle rule removes any left after 14 days. Without a domain, only the empty bucket. See docs/features/email-sales.md.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `compute`       | ECS cluster with Fargate services `api` and `worker` (one image, private subnets, CPU autoscaling, rollback on a failed deploy), an HTTPS ALB at `api.<domain>` health-checked on `/health/live`, service log groups, and a task role per service; and the browser runner's `runner` service (its own image, 0 tasks while idle, at most 1, `/listora/<env>/runner` logs).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `observability` | Alarm topic, emailed through SES by the alert function with a weekly health summary (with an alarm email; docs/features/alerts.md), and baseline alarms: API 5xx, ALB 5xx, unhealthy tasks, p95 latency, running tasks (below desired with Container Insights, below the minimum without), CPU, and memory per service, database CPU, storage, and memory, plus RDS low-storage events (including storage autoscaling at its ceiling) and EventBridge rules that send unplanned ECS task stops (crash loops) and failed deploys (stack rollbacks, ECS deployment rollbacks, failed migrations) to the topic, plus the account's monthly AWS Budget (`monthlyCostAlarmUsd`). A `worker-heartbeat` alarm fires when the worker publishes no trust metrics for 15 minutes. Trust alarms on the worker's metrics (namespace `Listora`): an operation unverified for 30 minutes, any failed delist, an account's AI cost today over `aiDailyCostAlarmUsd`, a connection that needs relinking (a level alarm that suits one seller; multi-seller environments should switch to alarming on increases), and per marketplace, p95 delist latency over an hour above `delistLatencyAlarmMinutes` and a verified-success rate below 90% over a day. Behind the HTTP API (personal), `api-5xx` fires on any server error in 2 of 3 five-minute periods. Log groups sit with the stacks that write them; retention is 30 days in staging and 90 in prod. |

Sizes, redundancy, retention, and the network, ingress, and service layouts per environment
are in `ENVIRONMENT_SETTINGS` (`src/config.ts`), so a change shows up in review as a code and
snapshot diff.

### The personal environment

The same stacks, image, and deploy workflow, with every hourly charge that one user does not need
removed. It costs about $42 a month, or about $43 a month with browser automation, and $0.56 more
once a domain is added; [docs/features/costs.md](../docs/features/costs.md) has the line items, the
alternatives each choice beat, and the levers left.

| Piece       | staging and prod                                              | personal                                                                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Egress      | Tasks in private `app` subnets behind NAT gateways            | No `app` tier and no NAT: tasks run in the public subnets with a public IPv4 address, and their groups admit nothing from the internet                                                                                           |
| API ingress | HTTPS ALB at `api.<domain>`, health-checked on `/health/live` | API Gateway HTTP API (TLS 1.2+, throttled) with a VPC link to the task, found through Cloud Map (SRV): at the execute-api URL and, with a domain, at `api.<domain>` too (`disableDefaultEndpoint` turns the execute-api URL off) |
| Health      | The ALB's target health check                                 | The API container's own ECS health check on `/health/live`; the `app-running-tasks` alarm and the task-stopped rule replace the target-group alarms                                                                              |
| Services    | `api` and `worker`, each its own service and task role        | One `app` service whose task runs both containers (0.5 vCPU, 1 GiB), with one task role holding both sets of grants                                                                                                              |
| Database    | `t4g.micro` single-AZ (staging), `t4g.medium` Multi-AZ (prod) | `t4g.micro` single-AZ, 20 to 50 GiB, 7-day backups, deletion protection                                                                                                                                                          |
| Domain      | Required: the API certificate, SES inbound mail, and DKIM     | Optional: see [Without a domain](#without-a-domain)                                                                                                                                                                              |
| Logs        | Rejected-traffic flow logs; 30 or 90 days                     | Rejected-traffic flow logs; 7 days                                                                                                                                                                                               |

The HTTP API limits each request to 30 seconds and 10 MB. Photos upload straight to S3, so no
request comes near them. If no request passes through the VPC link for 60 days, API Gateway
removes its network interfaces, and the first request afterwards fails for a few minutes.

`browserRunner` sizes the headless-Chromium runner (1 vCPU, 4 GiB), the compute stack's
`runner` service in every environment. It runs the browser automation of decision D1 in
[docs/features/automation.md](../docs/features/automation.md) and follows its
rules: session cookies encrypted with the token key, never a password, human-paced actions,
and never a CAPTCHA or bot check solved (it stops and falls back to an assisted task).

- **On demand.** The service's desired count is 0. The worker sets it to 1 when automated
  steps or sale checks wait (`ecs:UpdateService` on that service only), and the runner sets it
  back to 0 as it exits after two idle minutes. A deploy resets it to 0; work still waiting
  starts a runner of the new release within a minute. Deployments stop the old task before a
  new one starts (minimum 0%, maximum 100%), so two runners never act at once.
- **Image.** The Dockerfile's `runner` stage: the application's files on top of Playwright's
  headless Chromium and its system libraries, which change only with the dependencies. The
  deploy workflow builds and pushes it next to the application image, with the same tag.
- **Task.** Read-only root file system with a writable `/tmp` volume for Chromium, the worker's
  network place with its own security group (out only on port 443, TCP and UDP for HTTP/3, and
  to the database on 5432; no ingress), and
  `PGPASSWORD` only. Fargate creates that volume owned by root (mode 0755) unless the image
  declares its path a `VOLUME`, so the runner stage declares `/tmp` one, owned by the
  unprivileged user the runner runs as; without it Chromium cannot start. A test checks that
  the image declares every path the task mounts, and the container smoke test runs the runner
  on the image's own volume instead of a tmpfs.

**The app.** The personal environment is the production environment for now, so the iOS
`Prod-Release` build is the one that uses it (there is no separate Personal build
configuration). That build carries no server address: it finds the server in a signed settings
file the owner publishes after a deploy
([docs/features/server-discovery.md](../docs/features/server-discovery.md);
[Point the app at it](#point-the-app-at-it) below). The address in that file is the compute
stack's `ApiUrl` output: `https://api.<domain>` with a domain, or the HTTP API's
`https://<id>.execute-api.<region>.amazonaws.com` without one.

#### Without a domain

Personal deploys with no domain and no Route 53 hosted zone (leave `domain` and
`hostedZoneId` unset), so a domain can be added later. Staging and prod always need one: a
load balancer serves only `api.<domain>`. Without a domain:

- **API.** The HTTP API's default `execute-api` endpoint stays on and is the `ApiUrl` output.
  AWS serves it over TLS with its own certificate. No hosted zone, certificate, custom domain,
  or DNS record is created, so none of them costs anything.
- **Photos.** Marketplaces fetch listing photos from the CloudFront distribution's own
  `*.cloudfront.net` domain (the storage stack's `PhotoCdnDomain` output). AWS serves that name
  with its default certificate, whose security policy allows TLS 1.0 and cannot be changed. With
  a domain (in `us-east-1`, where CloudFront takes certificates from), new photo URLs use
  `photos.<domain>` instead, with its own certificate and TLS 1.2 or later (`TLS_V1_2_2021`);
  the `*.cloudfront.net` URLs handed out before keep working.
- **Sales.** SES receives mail only for a verified domain, so email-forwarded sale detection
  is off: the email stack holds only its empty bucket, with no SES identity, MX record, receipt
  rules, topic, or queue, and the containers run with `EMAIL_INGEST=off` (the app shows the
  sale emails section as not available yet). Sales are still detected by the scheduled
  automation checks (about every 12 hours) and by marketplace API webhooks; forwarded sale
  emails are enabled once a domain is added
  ([docs/features/email-sales.md](../docs/features/email-sales.md)).

**Adding a domain later.** Without a domain, every URL registered with a third party points
at the execute-api URL: the marketplace OAuth redirect (`/v1/connections/{marketplace}/callback`,
the eBay RuName accept URL and the Depop redirect URI), marketplace sale webhooks, and Stripe
and App Store Server Notifications. Adding the domain keeps the execute-api URL on, so none of
them breaks; turning it off is a separate, later step:

1. Create the hosted zone (step 1), set `DOMAIN` and `HOSTED_ZONE_ID` in the GitHub
   environment, and run the Deploy workflow. That deploy adds `https://api.<domain>` (now the
   `ApiUrl` output) and the SES inbound pieces; the execute-api URL keeps serving.
2. Re-register every third-party URL above at `https://api.<domain>`: the eBay RuName accept
   URL, the Depop redirect URI, each marketplace's webhook endpoints, the Stripe webhook
   endpoint, and the App Store Server Notifications URL.
3. Publish the app's settings file again with the new `ApiUrl` and `PhotoCdnDomain` (step 8).
   No new build is needed.
4. Activate the receipt rule set (step 6). Each account's forwarding address (Settings > Link
   accounts > Sale emails) is then at `in.<domain>`, and the containers read sale emails
   (`EMAIL_INGEST=ses`).
5. Confirm everything works at the new URL: connect a marketplace, see a webhook and a Stripe
   and App Store notification arrive, and check that the app in use reads the new address
   (`node scripts/app-config/app-config.ts verify --published`).
6. Only then, optionally, set `disableDefaultEndpoint: true` in personal's `ingress`
   (`src/config.ts`), refresh the snapshots, and deploy, so only `https://api.<domain>`
   serves the API. A URL still registered at the execute-api URL fails from that deploy on.

#### The website

Listora in a browser at `https://app.<domain>`: the web app's built files (`apps/web`,
[docs/features/web.md](../docs/features/web.md)) in a private bucket behind CloudFront, signed in
to through the same user pool, calling the same API. The same person with the same email is the
same Listora account in the app and on the website.

**Off unless it is turned on.** Nothing of the website exists unless the deploy target says
`web=on` (`LISTORA_WEB=on`), so nothing about it is reachable until the owner decides it should
be. With it off, every template is byte for byte what it was before there was a website (a test
compares them with the committed snapshots), and adding a domain does not put a site up. Turning
it on needs an owner pool (so personal), a domain (the site is `app.<domain>`, held to TLS 1.2 or
later), and the region CloudFront takes certificates from (`us-east-1`); `loadDeployTarget`
refuses it otherwise. On adds, and off removes, all of these together (a test checks they come
and go together):

| Stack           | What the website adds                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `web` (new)     | The bucket of the built files, its CloudFront distribution with a certificate and `A`/`AAAA` records for `app.<domain>`, two response headers policies, and one CloudFront function. No role, no Lambda, and no reference to another stack, so it deploys on top of an environment that is already running                                                                                                               |
| `auth`          | A second app client, `web-app`, in the same pool: public (no secret), `USER_AUTH` only, no hosted page or OAuth, token revocation on, existence errors hidden, `locale` the only writable attribute, and refresh-token rotation, so each refresh replaces the refresh token and the page refreshes with `GetTokensFromRefreshToken` (rotation and `REFRESH_TOKEN_AUTH` do not go together)                               |
| `compute`       | The web client's id in the API's `COGNITO_CLIENT_IDS`, named apart in `COGNITO_WEB_CLIENT_IDS` so a browser's token is refused what only a device may do, and `WEB_ORIGINS=https://app.<domain>`: the one origin whose pages the API answers. It is an exact origin (the container environment refuses a pattern, a path, or plain HTTP), and without the website none of the three is there, so the API answers no page |
| `storage`       | A response headers policy on the photo CDN that lets a page of that one origin read a photo's bytes (`GET` and `HEAD`, no credentials, `Vary: Origin`), which the browser's backup needs to put photos in a zip. Showing a photo needs nothing. The bucket itself gets no cross-origin rule: no browser uploads to it                                                                                                    |
| `deploy-access` | Three statements on the GitHub deploy role, naming the web stack's one bucket and one distribution: list the bucket, write and delete its objects (never read them), and create and watch a cache invalidation. Deploy this stack again, as an administrator, after the website is first turned on; until then a GitHub deploy cannot upload the site, and a deploy from a Mac does it (see below)                       |

**What is public, and what is not.** The site's files are public by design and hold nothing to
protect: code, fonts, icons, and one `config.json`. Everything about a shop (clients, items,
money, photo addresses) is answered only by the API, only to a request with a valid token of the
pool. The website adds no way around that: cross-origin rules admit a page, never a person, so
the API refuses the website's own page without a token exactly as it refuses anyone
(`401` with `WWW-Authenticate: Bearer`).

- **The bucket** blocks all public access, takes TLS only, has no ACL and no website endpoint,
  and its policy has one `Allow`: `s3:GetObject` for CloudFront, only as this one distribution
  (origin access control). There is no list permission, so a file that does not exist answers
  `403`, the same as on the photo CDN. The deploy refuses to go on unless the synthesized
  template says all of this, and checks the deployed bucket's own address from outside.
- **Viewers** get HTTPS only (plain HTTP is redirected), TLS 1.2 or later, at `app.<domain>`.
- **Every answer** carries the security headers, set at CloudFront so they hold for every file
  however it was uploaded: the content security policy (`contentSecurityPolicy` in
  `src/stacks/web-stack.ts`: nothing loads or runs but the site's own files, no inline script
  or style, no `eval`, Trusted Types required, no framing, and the page may connect only to
  itself, `api.<domain>`, the pool's regional endpoint, and `photos.<domain>`), two years of
  `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, and a
  `Permissions-Policy` that turns off the camera, microphone, location, and payment. They are
  the headers the web app's local preview serves (`apps/web/tools/security-headers.ts`), which
  a test keeps equal, so the app's browser tests run under the policy the site ships with.
- **Addresses.** An address whose last part has no dot is a page of the app and gets
  `index.html` (a CloudFront function), so a bookmark of a client's page opens. An address with
  a dot is a file and is passed on as asked: a missing file never answers as the app.
- **Caching.** Files under `assets/` (the build's content-hashed scripts and styles) may be kept
  by the browser for a year. Every other file (`index.html`, `config.json`, fonts) is `no-cache`:
  the browser checks it on each visit, so a release shows at once. The deploy also clears the
  distribution's own cache after each upload.

**Sign-in lifetimes are settings**, `webSession` in `ENVIRONMENT_SETTINGS` (`src/config.ts`),
because how long a computer stays signed in is the owner's decision:

| Setting              | Value | Meaning                                                                                                                                                              |
| -------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokenMinutes`       | 15    | How long the web client's ID and access tokens last. The stack refuses more than 60                                                                                  |
| `refreshTokenHours`  | 12    | How long an open tab stays signed in before it asks for a new emailed code. The page keeps the refresh token for the tab only, so a new tab or a closed one asks too |
| `idleSignOutMinutes` | 30    | Minutes without use before the page signs out. It reaches the page through `config.json`                                                                             |

These values are "a code each time the page is opened". Staying signed in for a week is
`refreshTokenHours: 168` and nothing else: the tokens stay short and the refresh token is still
replaced on every use. The iPhone app's client is untouched by any of it, and since the web
client is its own client, removing it signs every browser out and leaves the app alone.

**`config.json`** is written by the deploy, not by the build, from the deployed stacks' outputs,
in the shape the page reads (docs/features/web.md, config.json). It holds exactly these keys
(`WEB_CONFIG_KEYS` in `src/deploy/smoke.ts`), all public:

| Key                  | Value                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apiBaseUrl`         | The compute stack's `ApiUrl`, `https://api.<domain>`                                                                                                                     |
| `photoBaseUrl`       | `https://` and the storage stack's `PhotoCdnDomain`, `photos.<domain>`                                                                                                   |
| `signIn`             | `{ "driver": "cognito", "region": <the deploy's region>, "clientId": <the auth stack's WebClientId> }`: a public client's id, which has no secret. Never the dev sign-in |
| `idleSignOutMinutes` | `webSession.idleSignOutMinutes`, from the web stack's `WebIdleSignOutMinutes`                                                                                            |

**The deploy order is fixed**, and `scripts/deploy-personal.sh` encodes it (`--dry-run` prints
it). Denial is checked, not assumed, and nothing is uploaded before it is seen:

1. **Build**, before the run changes anything: `npm run web:build` (the production build into
   `apps/web/dist`, never with the dev sign-in), or the already built folder
   `LISTORA_WEB_DIST`. Either way the deploy runs the web app's bundle guard
   (`apps/web/tools/bundle-guard.ts`) on the very folder it uploads and refuses it otherwise: no
   `index.html`, a source map, the dev sign-in, a key, a data file (a `config.json` of the
   build's own included), or anything loaded from another site.
2. **The hosting, with no file in it**: the `web` stack. A new bucket is empty, so the site
   answers `403` for everything.
3. **The gate**: the `auth` stack (the web client) and the `compute` stack (the API allowing
   the website's origin), then the health check.
4. **The denial**, from outside with no credentials. The smoke test requires the API to refuse
   a request without a token with its own `401` (`WWW-Authenticate: Bearer`, as the API sent it
   or under the name API Gateway can give a header of what is behind it,
   `X-Amzn-Remapped-WWW-Authenticate`; a `401` without it could be a gateway's and proves
   nothing), the same for a request from the website's origin,
   in an answer the page can read (`Access-Control-Allow-Origin` is that origin, never `*`, and
   never with credentials), the page's preflight to be answered, and a request and a preflight
   from another site to get no cross-origin header at all. A release that fails any of it is
   rolled back like any failed release. Then the bucket's own address must answer a stranger
   with S3's `403 AccessDenied`.
5. **Only then the content**: `aws s3 sync --delete` of the built files (never `config.json`
   or a `*.map`, never following a symlink), then the `config.json` the deploy wrote, then a
   cache invalidation the deploy waits for.
6. **The live site**: the page and a bookmarked address answer the app with every security
   header, a file that does not exist is not the app, no answer is readable by another site's
   page, the bucket's own address still refuses, the content security policy lets the page
   reach the API and photo host in `config.json`, and the served `config.json` is exactly the
   one the deploy wrote, with no key but the four above and the user pool as its sign-in.

A failure at step 4 uploads nothing; a failure at any step fails the deploy, which is then
never reported as deployed. These checks come with the website: an environment that does not
host it keeps the smoke test it always had (a `401` without a token, redirects followed), and
its deploy asks AWS nothing more than before. `--code-only` runs steps 1 and 4 to 6 after its own rollout, so a
change to the web app alone deploys without CloudFormation.

**Turning it on**, on an environment that is already deployed:

1. Give the environment a domain first, if it has none
   ([Adding a domain later](#without-a-domain), step 1), and check the app still works.
2. Have a commit on `main` that holds the web app (`apps/web`) and an API that answers
   browsers (`WEB_ORIGINS`, `apps/api/src/cors.ts`). Without the second, step 4 above fails,
   the release is rolled back, and nothing is uploaded.
3. Export `LISTORA_WEB=on` beside `LISTORA_DOMAIN`, `LISTORA_HOSTED_ZONE_ID`, and the settings
   of every deploy, run `scripts/deploy-personal.sh --dry-run --profile <profile>` (it must end
   `dry run ok` and list the website steps), then the same without `--dry-run`. It is a full
   deploy, since it changes infrastructure. The first one also waits for the certificate to
   be validated in DNS and for the distribution to be created.
4. Keep `LISTORA_WEB=on` for every later deploy. A deploy that leaves it out on an
   environment that hosts the website (its user pool has the web app client) stops before it
   changes anything, so the website is never taken down by a forgotten setting.
5. For deploys from GitHub, straight after step 3. Until both halves are done, a deploy from
   GitHub stops before it changes anything, because it does not say `LISTORA_WEB=on`:
   - Deploy `deploy-access` again as an administrator, with the commands of
     [Deploying from GitHub](#deploying-from-github) and three more settings on the synthesis:
     `-c domain=<domain>`, `-c hostedZoneId=<zone id>`, and `-c web=on`. The role gains the
     three statements above, which name the bucket and the distribution step 3 made.
   - Set the `personal` environment's `WEB` variable to `on`, beside `DOMAIN` and
     `HOSTED_ZONE_ID`. The Deploy personal workflow passes it to the script as `LISTORA_WEB`;
     unset, the website is off.

   A narrower access level made by hand for deploys from a Mac needs the same three
   statements.

**Switching it off** is a deploy with `LISTORA_WEB=off` said out loud: it removes the web
client (every browser's tokens stop working at once), the allowed origin, and the photo rule.
The `web` stack and its files stay, still served but unable to sign anyone in, until the stack
is deleted by hand (turn off its termination protection first; the bucket is retained and is
then emptied and deleted by hand).

### How the pieces connect

- **Database credentials.** `DATABASE_URL` names the host, port, database, and user but no
  password. ECS injects `PGPASSWORD` from the RDS secret, and node-postgres uses it for a URL
  without a password. TLS is verified (`sslmode=verify-full`) against the RDS certificate
  bundle that the image installs.
- **Container configuration.** `src/containers.ts` is the only place the container
  environment is defined. `containers.test.ts` runs the API's, worker's, and runner's real
  config loaders on it, so a task that adds a required config key fails the tests until it
  adds the key there. The worker and the runner get the runner service's cluster and name
  (`BROWSER_RUNNER_*`), and the runner the token key's ARN (`TOKEN_KMS_KEY_ID`) and the photo
  bucket for its screenshots.
  The API and the worker share the photo bucket (`STORAGE_DRIVER=s3`, with the bucket, its
  region, and the CloudFront URL from the storage stack): the API stores uploads, and the
  worker processes and analyzes them. Both call the Anthropic API (`AI_PROVIDER=anthropic`)
  with the `anthropic-api-key` secret, which must be set by hand before analyses succeed;
  until then they fail visibly with the reason.
- **Task roles (least privilege).** Both services: read and write the photo bucket, and
  `kms:GenerateDataKey` on the token key (`TOKEN_KMS_KEY_ID`), to seal marketplace credentials.
  Worker only: `kms:Decrypt` on the token key for OAuth tokens only (the encryption context
  purpose `listora-marketplace-tokens`; only the worker opens tokens, at use time), read and
  delete raw sale email under `inbound/` and consume the sale email queue (with a domain), and
  start the browser runner (`ecs:UpdateService` on the
  `runner` service). The runner: `kms:Decrypt` and `kms:GenerateDataKey` for browser sessions
  only (the purpose `listora-marketplace-session`), put objects under `automation/`
  (screenshots), and scale its own service to zero. A combined task's role holds both
  services' grants. Each service can read only its own secrets. These grants are the designed
  access for T-07 (storage), T-16 (token vault), T-23 (email ingest), and the browser runner,
  which add their config keys to `src/containers.ts`. eBay connects once an environment has an
  eBay keyset (`EBAY_ENV`, `EBAY_CLIENT_ID`, `EBAY_RUNAME`, and an `EBAY_CLIENT_SECRET`
  secret), which the eBay go-live task adds (T-35); until then the app shows eBay as "Coming
  soon".
- **Schema migrations.** Every deploy runs the migration task after the image push and
  before the compute stack, waits for it to stop, and stops unless it exits 0. The previous
  release keeps serving while migrations apply, so **every migration must be compatible with
  the code currently running**: expand, then contract. Add a column or table in one release
  and start using it in the next; stop using a column in one release and drop it in a later
  one. A migration that renames, drops, or tightens something the running code uses breaks
  production until the new tasks are up.
- **Photo URLs.** CloudFront's origin path is `/public`, so `https://<cdn>/<key>` serves
  `public/<key>` and nothing else. It has no list permission, so a missing key looks the same
  as a forbidden one. Keys must be unguessable (random, at least 128 bits).
- **Cross-stack references** are weak (`Fn::GetStackOutput`, the CDK default for new
  projects), so a producing stack can change without being blocked by exports. App secrets and
  the image repository in the deploy role's policy are referenced by name.

## Commands

Run from the repository root.

| Command                                            | What it does                                                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run infra:synth`                              | `cdk synth` of every environment, of personal with a domain, and with the website: placeholder settings, AWS credentials hidden (offline)   |
| `npx vitest run --project unit infra`              | Infra tests: config, assertions per stack and environment, template snapshots, deploy and TestFlight workflows                              |
| `npx vitest run --project unit infra -u`           | Refresh the template snapshots in `src/__snapshots__/` after an intended change; review the diff                                            |
| `scripts/deploy-personal.sh --dry-run`             | The personal deploy's offline checks and the steps it would run ([Deploying the personal environment](#deploying-the-personal-environment)) |
| `scripts/deploy-personal.sh --code-only --dry-run` | The fast path's offline checks and steps, for a commit that changes only code ([Code-only deploys](#code-only-deploys))                     |

Commands that talk to AWS (`cdk diff`, `cdk deploy`) run from `infra/` with that account's
credentials and the settings below, for example `npx cdk diff -c env=staging`.

## Settings

Account ids and domains are never committed, except the personal account that
`scripts/deploy-personal.sh` pins so that it cannot deploy anywhere else. `loadDeployTarget` reads each setting from CDK
context (`-c key=value`) or else an environment variable (all documented in `.env.example`),
and fails fast, naming the missing or invalid key without printing its value.

| Context key          | Environment variable           | Required | Meaning                                                           |
| -------------------- | ------------------------------ | -------- | ----------------------------------------------------------------- |
| `env`                | `LISTORA_ENV`                  | yes      | `staging`, `prod`, or `personal`                                  |
| `account`            | `LISTORA_AWS_ACCOUNT_ID`       | yes      | The environment's 12-digit AWS account id                         |
| `region`             | `LISTORA_AWS_REGION`           | no       | Default `us-east-1`; SES must receive email there                 |
| `domain`             | `LISTORA_DOMAIN`               | yes      | For example `staging.listora.app`; optional for personal          |
| `hostedZoneId`       | `LISTORA_HOSTED_ZONE_ID`       | yes      | Route 53 public hosted zone for `domain`; set with `domain`       |
| `imageTag`           | `LISTORA_IMAGE_TAG`            | yes      | Image tag to run (the commit SHA); `latest` is refused            |
| `alarmEmail`         | `LISTORA_ALARM_EMAIL`          | no       | Receives alert emails; defaults to the owner where there is one   |
| `ownerEmail`         | `LISTORA_OWNER_EMAIL`          | personal | The owner, who invites the others (owner pool); refused elsewhere |
| `githubRepository`   | `LISTORA_GITHUB_REPOSITORY`    | no       | Repository allowed to deploy; default `toniojbusiness/listora`    |
| `githubOwnerId`      | `LISTORA_GITHUB_OWNER_ID`      | no       | Its owner's numeric id; default the default repository's          |
| `githubRepositoryId` | `LISTORA_GITHUB_REPOSITORY_ID` | no       | Its numeric id; default the default repository's                  |
| `githubOidcProvider` | `LISTORA_GITHUB_OIDC_PROVIDER` | no       | `create` (default) or `existing`: the account's GitHub provider   |
| `availabilityZones`  | `LISTORA_AVAILABILITY_ZONES`   | no       | Two zones of the region, comma-separated; default: the first two  |
| `web`                | `LISTORA_WEB`                  | no       | `on` hosts [the website](#the-website); default `off`             |

## Deploying the personal environment

The personal environment deploys with one script, `scripts/deploy-personal.sh`, which deploys
only to the captain's account, pinned in the script as `EXPECTED_ACCOUNT` (any other account is
refused; `<account>` below stands for it). While the pin is twelve zeros, which no account
has, the account does not exist yet and every deploy is refused: write its 12 digits on that
one line and commit ([The first deploy into a new account](#the-first-deploy-into-a-new-account)).
GitHub runs it after every push to `main` whose server checks pass
([Deploying from GitHub](#deploying-from-github)); from a Mac it is the first deploy, the
fallback, and the way to change what only an administrator may (the bootstrap, the Anthropic
key). Both run the same steps in the same order as the Deploy workflow.

**Before the first run:** sign in to the account's AWS CLI profile (for example
`aws sso login --profile listora-admin`; one sign-in covers the whole deploy, since `cdk` gets
the profile's credentials from the AWS CLI through `credential_process` in a private config the
script removes on exit, instead of the hour-long SSO token `cdk` cannot renew), start Docker
(or Finch, with `finch vm start` and `LISTORA_CONTAINER_CLI=finch`), and put the Anthropic key in `~/.config/listora/anthropic.env` as one
`ANTHROPIC_API_KEY=...` line. Export `LISTORA_OWNER_EMAIL`, the address you sign in to the app
with: the user pool's owner, who invites everyone else (docs/features/auth.md, The owner pool). Optional settings (`LISTORA_AWS_REGION`,
`LISTORA_AVAILABILITY_ZONES`, `LISTORA_ALARM_EMAIL`, `LISTORA_DOMAIN` with
`LISTORA_HOSTED_ZONE_ID`) come from the environment, as for `cdk` ([Settings](#settings)).

```sh
scripts/deploy-personal.sh --dry-run --profile listora-admin   # offline: checks and prints every step
scripts/deploy-personal.sh --profile listora-admin             # deploys
scripts/deploy-personal.sh --code-only --profile listora-admin # a commit that changes only code, fast
```

#### The first deploy into a new account

Two values are needed, and neither is a secret:

- **The account id.** In `scripts/deploy-personal.sh`, the line `readonly EXPECTED_ACCOUNT=`
  takes the account's 12 digits in place of the twelve zeros. Commit it: the script refuses a
  checkout with uncommitted changes. Nothing else names the account (the tests read the pin
  from the script).
- **The owner's address**, as `LISTORA_OWNER_EMAIL` in the environment of every deploy. It is
  not committed, so it stays out of a public repository, and it must be the same on every
  later deploy ([The owner's account](#the-owners-account)).

Then, with the `listora-admin` profile set up in `~/.aws/config` and the Anthropic key file in
place:

```sh
aws sso login --profile listora-admin          # approve in the browser
finch vm start                                 # if the container VM is not running
export LISTORA_OWNER_EMAIL=<the owner's app sign-in address> LISTORA_CONTAINER_CLI=finch
scripts/deploy-personal.sh --dry-run --profile listora-admin   # offline, prints every step
scripts/deploy-personal.sh --profile listora-admin             # the deploy
```

What a new account adds:

- **Email.** A new account's SES is in its sandbox: it sends only to addresses it has verified.
  The owner's address is verified by the link of step 7. For everyone the owner invites,
  personal runs with `inviteEmailVerification: 'ses'` (`src/config.ts`), so redeeming an invite
  first has AWS email the invitee a verification link
  ([docs/features/invites.md](../docs/features/invites.md#reaching-invitees-in-the-ses-sandbox)).
  Once AWS grants the account SES production access, set it back to `'none'`.
- **Zones.** Step 3's `use1-az3` refusal depends on the account, so another account's zones do
  not carry over. If the script asks for `LISTORA_AVAILABILITY_ZONES`, set what it prints and
  keep it for every later deploy.
- **Holds.** AWS can refuse a first CloudFront distribution or first containers in an account
  that is hours old and ask for the account to be verified. A stack that failed while being
  created is handled as in [Rollback](#rollback); the verification is a support request from
  the account's console.
- **Cost Explorer** shows nothing until it has been opened once in the console and a day has
  passed, so the first weekly health email may carry no cost.

From a clean checkout of the commit to deploy (the image is tagged with it), the script:

1. **Checks locally**: the tools, a clean checkout, `LISTORA_OWNER_EMAIL`, and the Anthropic
   key file (never printed).
2. **Verifies the account**: `aws sts get-caller-identity` must be the pinned account.
3. **Checks the zones and the stacks**: refuses `use1-az3` (no API Gateway VPC links) and
   suggests a `LISTORA_AVAILABILITY_ZONES` value; refuses any stack that is busy, failed, or
   `ROLLBACK_COMPLETE`, so it never deletes or replaces something that exists.
4. **Synthesizes offline** with the real settings into `infra/cdk.out/deploy-personal` and
   deploys exactly that assembly. It checks the templates first: the database has deletion
   protection, the API's `AUTH_DRIVER` is `cognito` (the dev driver is refused), the user pool
   allows no self sign-up, the only user it creates is `LISTORA_OWNER_EMAIL`, the API lets others
   sign up only by invite with that owner (`SIGN_UP=invite`, docs/features/invites.md), and
   `AI_PROVIDER` is not `fake`.
5. **Makes sure Listora's own CDK bootstrap is the restricted one**
   ([Trust boundary](#trust-boundary)). Listora bootstraps separately from any other CDK app
   in the account: qualifier `listora` and toolkit stack `CDKToolkit-listora`
   (`src/bootstrap.ts`; `cdk.json` makes every `cdk` command use them), so the account's
   default `CDKToolkit` and the apps deploying through it are never touched. The script first
   checks that every role of the synthesized stacks carries the role boundary, then checks
   `CDKToolkit-listora`: one with any other execution policy stops it before it changes
   anything. Then it creates the managed policies `listora-personal-role-boundary` and
   `listora-personal-cdk-execution` from `src/deploy/execution-policy.ts` (or makes the
   committed documents their default versions), and bootstraps with Listora's template
   (`src/deploy/bootstrap-template.ts`) when `CDKToolkit-listora` does not exist yet, or was
   made from another template (its `ListoraBootstrapTemplate` output names the template's
   hash), with:

   ```sh
   cd infra && node src/deploy/bootstrap-template.ts personal >cdk.out/bootstrap.yaml
   npx cdk bootstrap aws://<account>/us-east-1 --profile listora-admin \
     --template cdk.out/bootstrap.yaml \
     --qualifier listora --toolkit-stack-name CDKToolkit-listora \
     --cloudformation-execution-policies arn:aws:iam::<account>:policy/listora-personal-cdk-execution \
     --termination-protection
   ```

   plus `--force` when the stack exists (the CLI skips a toolkit stack of another template
   otherwise, with only a warning). It then reads the output again and fails unless it names
   the new template.

6. **Deploys** the registry, builds the `app` and `runner` images for `linux/amd64` (the
   tasks run on X86_64) and pushes them (reusing an image already pushed for the commit), then
   the state stacks and the migrate stack.
7. **Waits until SES has verified the owner's address** (and, with a domain, the domain), then
   deploys the auth stack (the user pool). The pool emails the sign-in codes through SES, which
   sends only to verified addresses while the account is in the SES sandbox. **The one manual
   step:** on the first deploy, the email stack makes the owner's address an SES identity and
   AWS emails it "Amazon Web Services - Email Address Verification Request"; click its link
   while the script waits (30 minutes at most; run the script again after that). No email?
   `aws ses verify-email-identity --email-address <owner> --profile <profile>` sends it again.
   Later deploys find it verified and go straight on. If the account already has the owner's
   address as an SES identity that no Listora stack owns, the script leaves it alone
   (`ownerEmailIdentity=existing`, `LISTORA_OWNER_EMAIL_IDENTITY`) and only waits until it is
   verified, since CloudFormation cannot create an identity that already exists.
8. **Stores the Anthropic key** in `listora/personal/anthropic-api-key` from a private
   temporary file, only when it differs; if the services were already running, it restarts
   them so they read it.
9. **Runs the migrations** (`scripts/run-migrations.sh`, the workflow's step, with the migrate
   stack's own task definition), then deploys compute and observability. If a
   [code-only deploy](#code-only-deploys) left a service on a revision the stack did not make
   (CloudFormation changes a service only when its template changes, as on a rollback to the
   commit it last deployed), it moves the service back to the stack's task definition.
10. **Waits for health** (`/health/ready` with the database ok, 10 minutes at most), runs the
    **smoke test**, and prints the API URL and the command that signs the app's settings
    file ([Point the app at it](#point-the-app-at-it)). A release that fails either is **rolled back**: before the services
    move, the script records the task definition each one runs, and it moves each back to that
    one (a rollout like any other, so the API stays up), checks health again, and fails the
    deploy, saying whether the previous release is healthy. The first deploy has nothing to go
    back to.

**Smoke test** (`src/deploy/smoke.ts`, also runnable on its own): `/health/live` and
`/health/ready`, a `401` for a request without a token, a sign-in with the configured driver,
then it creates a draft item, reads it, deletes it, and checks that it is gone. With the `dev`
driver it requests a code, reads it from the API's log group, and finally deletes the
throwaway account it signed in to. With `cognito` it also checks that the dev sign-in is off
(`404`), and signs in only with `LISTORA_SMOKE_ID_TOKEN`, an ID token of a user of the pool,
whose account it keeps. Personal's pool holds only real people (the owner and those they
invited), so the deploy runs without one and skips the signed-in steps; to run them against your own account, pass your ID token:
`LISTORA_SMOKE_ID_TOKEN=<token> node infra/src/deploy/smoke.ts --api-url <url> --auth cognito`.
It never starts an analysis or touches a marketplace, so it costs no AI usage. A failed step
fails the deploy with the step's name.

#### Point the app at it

The release app carries no server address, so nothing in `apps/ios/Config/Prod.xcconfig` is
edited and no build is made. The app finds its server in a small signed settings file
([docs/features/server-discovery.md](../docs/features/server-discovery.md)). A full deploy ends
by printing the command that writes and signs that file, with the four stack outputs it needs
already filled in: `ApiUrl` (compute), `UserPoolId` and `AppClientId` (auth), and
`PhotoCdnDomain` (storage), for example:

```sh
node scripts/app-config/app-config.ts sign \
  --api https://abc123.execute-api.us-east-1.amazonaws.com \
  --region us-east-1 --pool-id us-east-1_AbCdEf123 --client-id 1example23456789abcdefghij \
  --media https://d111111abcdef8.cloudfront.net
```

Run it from the repository root on the Mac that holds the signing key (made once with
`node scripts/app-config/app-config.ts init`). It prints the git commands that publish the
file; then `node scripts/app-config/app-config.ts verify --published` checks what the app will
read. An installed app picks the file up the next time it comes forward. Sign in with
`LISTORA_OWNER_EMAIL`: the app emails you a code. Publish a new file only when a value changes:
the address and the photo host when a domain is added ([Without a domain](#without-a-domain)),
the pool and client ids only if the auth stack is replaced.

**The owner's account.** The auth stack creates the owner's Cognito user, verified and without
a password, so the first sign-in is an emailed code like every later one. Changing
`LISTORA_OWNER_EMAIL` replaces that user, and the new one signs in to a new, empty Listora
account (the account belongs to the Cognito user's `sub`). Deleting the account in the app
deletes the Cognito user too; to sign in again, recreate it with
`aws cognito-idp admin-create-user --user-pool-id <UserPoolId output> --username <owner>
--user-attributes Name=email,Value=<owner> Name=email_verified,Value=true --message-action
SUPPRESS --profile <profile>`.

### Code-only deploys

Most commits change only code, and redeploying every stack through CloudFormation for them is
slow (a compute stack update alone takes about four minutes). `--code-only` is the fast path:

```sh
scripts/deploy-personal.sh --code-only --profile listora-admin
```

It runs the same local checks, account check, stack checks, and offline synthesis as the full
deploy, then:

1. **Refuses anything but code**, changing nothing: it checks Listora's bootstrap and execution
   policy without updating them, and compares every synthesized template with the deployed one
   (`aws cloudformation get-template`), ignoring only the image tag. Any other difference (a new
   resource, setting, container variable, or secret), or an Anthropic key in
   `~/.config/listora/anthropic.env` that differs from the stored one, stops it with the
   stacks that differ and the full deploy command to run instead. So does a stack that does not
   exist yet: the first deploy is always a full one.
2. **Builds and pushes the images** as the full deploy does, with layer caching: each image
   carries its cache (`--cache-to type=inline`), and the build reuses the layers of the images
   the services run (`--cache-from`) as well as the builder's own cache, so a code change
   rebuilds and pushes only its small source layers.
3. **Runs the migrations only when there are new ones**: when `packages/db/migrations` differs
   between the commit the services run (their image tag) and this one, or when that commit is
   not in the checkout. It registers a revision of the migrate stack's task definition with the
   new image and runs it with `scripts/run-migrations.sh`; a failed migration stops the deploy
   before any service moves.
4. **Moves the services to the new images through ECS**, without CloudFormation: for each
   service (`app`, `runner`) it registers a revision of the task definition the compute stack
   made, with only the image tags changed, points the service at it (`aws ecs update-service`),
   and waits until ECS reports the rollout complete with only the new revision running. If the
   circuit breaker rolls the service back, the deploy fails; it never reports a release that is
   not running.
5. **Waits for health and runs the smoke test**, as the full deploy does.

Every service rolls (minimum healthy 100%, maximum 200%), also personal's one-task app service:
the new task starts, and the old one serves until the new one passes its health check, so a
deploy never takes the API down. The deploy times are in
[docs/features/infra.md](../docs/features/infra.md#deploy-times).

The services then run revisions that CloudFormation did not make; the stacks still describe the
commit of the last full deploy. The next full deploy brings them back in line: it replaces the
revisions with its own, also when its commit is the one CloudFormation already has. The deploy
from GitHub runs the same script, so it does that too.

### Deploying from GitHub

The **Deploy personal** workflow (`.github/workflows/deploy-personal.yml`) deploys personal from
GitHub, so no deploy depends on a Mac's AWS sign-in or Docker. It runs for every push to `main`
(and by hand from the Actions tab, on `main`): it waits until CI's server checks have passed for
that commit (`Detect changed areas`, `Backend check (Linux)`, and
`Application image build and smoke test (Linux)`; the iPhone checks test nothing that ships with
the server, so they never hold a deploy back), fails without deploying when one of them fails,
and then deploys that commit.

**Releases keep landing while merges keep coming.** The runs go one at a time, in the order of
the pushes, and one that has started is never cancelled. A run releases its own commit also
when `main` has moved on meanwhile; the next run releases the newer commit after it. One run
waits behind the running one, and a newer run takes its place (GitHub shows the replaced one as
cancelled; its commit is part of the newer one). So with merges two minutes apart and no pull
request proof, the first is live about 17 minutes after its merge (its checks, then the
deploy), and the newest about 7 minutes after that. Before 2026-12-17 a run gave up as soon as
`main` moved, for the newer commit's run to deploy, and CI cancelled the checks of a commit
`main` had moved past: while merges kept coming every run was overtaken before its checks
ended, and seven runs in a row ended green without deploying anything. Two rules follow:

- **A run is green only when it released its commit.** It fails, and says why on its summary
  page ("Nothing released: ..."), when a server check failed for the commit, and when the
  commit is older than the one that is live. The second can only happen to a run started again
  long after its push: what is live is the commit of the environment's newest successful
  deployment on GitHub, and the gate refuses a commit that is not newer than it.
- **CI ends the server checks of every push to `main`.** Its concurrency group is the commit
  for a push (a pull request's is still its branch, so a new push replaces its run); only the
  web job gives way to a newer commit's.

**When the server checks have passed for a commit.** Either in `main`'s own CI run for it, or in
the run of the pull request merged as it, when that run tested the same files changed from the
same commit. CI's `server` job, `Server checks (Linux)`, is the proof: it passes only when the
three server checks passed, and then writes a notice, `tree <tree> on <commit>`, of the tree its
run checked out and that tree's first parent. A pull request's run checks out GitHub's merge of
the branch into `main`; the gate (the `Pick the commit` job) reads the tree and the first parent
of the commit on `main` and asks the head of the pull request merged as that commit for that
check, passed, with exactly that notice. So:

- the match is on the files, not on a name: a squash merge gives the commit on `main` another
  id than anything the pull request ran on, and the tree is the same only when every file is;
- when `main` had not moved between the pull request's run and the merge, the notice is this
  commit's, and the deploy starts within the minute instead of after `main`'s run (about 10
  minutes);
- when `main` had moved, the pull request tested other files or the same change on another
  commit, the notice says so, and the gate waits for `main`'s run, as it always did;
- a change that never passed is never released: a failed, cancelled, or unfinished check is not
  a proof, nor is a passed one without the notice or a notice on another check, a re-run counts
  by its newest result, and only the pull request merged as this very commit is asked;
- nothing is released from a red `main`: a server check that has failed in `main`'s own run for
  the commit stops the deploy first, whatever the pull request showed;
- the migration order rule holds: the static job of every run checks its migrations against
  the first parent of the commit it checked out, the commit in the notice, so the pull request's
  run made the comparison `main`'s run makes, with the commit before this one. (It also checks
  them against the base branch as it is when the job runs, which after the merge holds the
  change itself; that comparison alone would let a re-run after the merge pass.)

`infra/src/release-gate.test.ts` runs the gate's own shell against a fake GitHub for each of
these, and CI's naming step in a real repository. Its one deploy step is
`scripts/deploy-personal.sh --ci`: the full deploy, with the same checks, health check, smoke
test, and rollback, using the AWS credentials of the role the job assumes through OIDC (no AWS
keys exist in GitHub). With `--ci` the script:

- checks Listora's bootstrap template, execution policy, and role boundary and refuses when any
  is not the committed one, without changing them (the role cannot): update them with the
  deploy from a Mac;
- needs the owner's address already verified by SES, so the first deploy (which waits for the
  verification link to be clicked) is the one from a Mac;
- keeps the Anthropic key stored in `listora/personal/anthropic-api-key` (the role can neither
  read nor write it): store a new key with the deploy from a Mac;
- masks the owner's address in the log, which is public in a public repository.

**The deploy role** `listora-personal-github-deploy` (the `listora-personal-deploy-access`
stack, `src/stacks/deploy-access-stack.ts`) trusts only a GitHub OIDC token whose subject is
this repository, named by its immutable owner and repository ids (GitHub's immutable subject
form, `repo:toniojbusiness@266634719/listora@1431894048:environment:personal`), in the
`personal` GitHub environment, whose ref is `refs/heads/main`, and whose workflow is this one
(`job_workflow_ref` `toniojbusiness/listora/.github/workflows/deploy-personal.yml@refs/heads/main`):
another workflow file naming the `personal` environment cannot use it. The job installs
dependencies with `npm ci --ignore-scripts`, because GitHub lets every step of a job with
`id-token: write` ask for its OIDC token, an install script included. It may assume Listora's own
bootstrap deploy and asset publishing roles (`cdk-listora-{deploy,file-publishing,image-publishing}-role-*`;
never the lookup role, which reads the whole account, nor the default `CDKToolkit`'s or another
app's), push and pull the `listora/app` and `listora/runner` images, read the
`listora-personal-*` stacks, `CDKToolkit-listora`, the execution policy, and the role boundary,
run the migration task, and read and roll the services of the `listora-personal` cluster. What a
deploy can change through the bootstrap is bounded by Listora's bootstrap template (only
`listora-personal-*` stacks) and the restricted execution policy with the role boundary
([Trust boundary](#trust-boundary)), which exclude the deploy role itself.

**One-time setup**, after the workflow is on `main`, with administrator credentials (the
`listora-admin` profile in the examples):

1. **Deploy the role.** A new account has no GitHub OIDC provider, and the stack creates it
   (`githubOidcProvider=create`, the default). If the account already has one (an account can
   have only one per URL), add `-c githubOidcProvider=existing` to trust it as it is. The
   restricted bootstrap cannot deploy this stack, by design, so it deploys with plain
   CloudFormation:

   ```sh
   cd infra
   npx cdk synth listora-personal-deploy-access --quiet --output cdk.out/deploy-access \
     -c env=personal -c account=<account> -c imageTag="$(git rev-parse HEAD)" \
     -c ownerEmail=<owner>
   aws cloudformation deploy --profile listora-admin --region us-east-1 \
     --stack-name listora-personal-deploy-access \
     --template-file cdk.out/deploy-access/listora-personal-deploy-access.template.json \
     --capabilities CAPABILITY_NAMED_IAM --tags project=listora environment=personal
   aws cloudformation update-termination-protection --profile listora-admin --region us-east-1 \
     --enable-termination-protection --stack-name listora-personal-deploy-access
   ```

   Run it again only when `deploy-access-stack.ts` changes, and before renaming
   `deploy-personal.yml`: the role trusts only that file, so every deploy from a renamed one
   fails to assume it. To undo a trust change, run the same commands from the previous commit.
   A trust that no workflow run matches fails at `configure-aws-credentials` ("Not authorized to
   perform sts:AssumeRoleWithWebIdentity") before anything is changed.

2. **Create the `personal` GitHub environment**, which allows deployments from `main` only, and
   its settings. They must be the ones the deploy from a Mac uses (the `LISTORA_*` variables),
   or the two deploys synthesize different infrastructure:

   ```sh
   gh api -X PUT repos/toniojbusiness/listora/environments/personal --input - <<'JSON'
   {"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   JSON
   gh api -X POST repos/toniojbusiness/listora/environments/personal/deployment-branch-policies \
     -f name=main -f type=branch
   gh variable set AWS_ACCOUNT_ID --env personal --body <account>
   gh variable set AWS_REGION --env personal --body us-east-1
   gh secret set OWNER_EMAIL --env personal --body <owner, lowercase>
   ```

   Only when the deploy from a Mac sets them: the variables `AVAILABILITY_ZONES`,
   `ALARM_EMAIL`, and `DOMAIN` with `HOSTED_ZONE_ID`. `OWNER_EMAIL` is a secret only so that
   GitHub masks it in the public log. Required reviewers are optional: with them, every deploy
   waits for an approval.

3. **Check it**: run the workflow by hand (`gh workflow run deploy-personal.yml --ref main`)
   and watch it end with `deploy-personal: deployed <commit>`.

Do not deploy from a Mac while the workflow runs (or the other way round): the second deploy
finds a stack busy and stops, changing nothing.

### Rollback

- **A release that fails its health check or smoke test** is rolled back by the script itself
  (step 10 above): the services run the previous release again, and the deploy fails. The stacks
  still describe the failed commit, and the next deploy replaces what the services run, so fix
  the cause and deploy again (push the fix, or check out the last good commit and run the
  script).
- **A failed deploy step.** The script stops at the first failure. CloudFormation rolls the
  failing stack back to its last good state by itself, and a failed migration stops the deploy
  before any new task starts, so the previous release keeps serving. Fix the cause and run the
  script again.
- **A stack that failed while being created** is left `ROLLBACK_COMPLETE` and must be removed
  before it can be created again; the script refuses to touch it. For a stack without data
  (network, migrate, compute, observability): turn off its termination protection
  (`aws cloudformation update-termination-protection --no-enable-termination-protection
--stack-name <stack>`) and remove it (`aws cloudformation delete-stack --stack-name <stack>`).
  Never do this for the data stack without checking what it holds.
- **A bad release.** Check out the last good commit and run the script again (with
  `--code-only` when the releases between differ only in code): its image is still in ECR, so
  nothing is rebuilt, and because migrations are expand-then-contract, the older code runs on
  the newer schema. Do not revert migrations in the deployed database.
- **A bad Anthropic key.** Fix `~/.config/listora/anthropic.env` and run the script again.

### Teardown

Removing the personal environment destroys its data; there is no undo except the final
database snapshot. Remove the stacks in reverse order (observability, compute, auth, email,
storage, migrate, data, secrets, network, registry), turning off each stack's termination
protection first. The user pool has deletion protection and is retained: turn the protection
off (`aws cognito-idp update-user-pool --deletion-protection INACTIVE ...`) and delete it by
hand. Before the data stack:

- **The database has deletion protection.** Turn it off on purpose, or removing the stack
  fails: `aws rds modify-db-instance --db-instance-identifier <id> --no-deletion-protection
--apply-immediately`. Removing the stack then takes a final snapshot, which costs storage
  until you remove it.
- **Retained resources** outlive their stacks and keep costing (a little) until removed by
  hand: the photo and inbound-mail buckets, the ECR repository, the log groups, the app
  secrets, and the KMS token key (schedule its deletion; every stored marketplace token becomes
  unreadable).

Listora's bootstrap (`CDKToolkit-listora`, termination-protected) and the
`listora-personal-cdk-execution` policy go last. Leave a default `CDKToolkit` alone, if the
account has one: other apps deploy through it.

## First deploy of an environment

Do this once per environment (staging first), with administrator credentials for that
account. The examples use staging.

1. **Accounts and DNS.** Create the account (AWS Organizations) and a Route 53 public hosted
   zone for the environment's domain (for example `staging.listora.app`, delegated from the
   parent zone). Note the account id and hosted zone id. For personal, use the reseller's own
   account and, optionally, any domain they control; without one, skip the hosted zone
   ([Without a domain](#without-a-domain)).
   **Zones.** Zone names map to different zone ids in every account, and in us-east-1 the
   zone `use1-az3` has no API Gateway VPC links (which personal needs) and no Graviton
   instances. List the first two zones with
   `aws ec2 describe-availability-zones --query 'AvailabilityZones[0:2].[ZoneName,ZoneId]'`;
   if either is `use1-az3`, pick two other zones for the `availabilityZones` setting
   (`AVAILABILITY_ZONES` in the GitHub environment). Choose them before the first deploy:
   changing zones later replaces the network and everything in it.
2. **Bootstrap CDK** in the account and region, with Listora's template and the restricted
   execution policy: create `listora-<env>-role-boundary` from
   `node src/deploy/execution-policy.ts <env> <account> boundary` and
   `listora-<env>-cdk-execution` from `node src/deploy/execution-policy.ts <env> <account>`
   (`aws iam create-policy --policy-name <name> --policy-document file://policy.json`), write
   the template with `node src/deploy/bootstrap-template.ts <env> >cdk.out/bootstrap.yaml`,
   then from `infra/`:
   `npx cdk bootstrap aws://<account>/us-east-1 --template cdk.out/bootstrap.yaml --qualifier
listora --toolkit-stack-name CDKToolkit-listora --cloudformation-execution-policies
arn:aws:iam::<account>:policy/listora-<env>-cdk-execution --termination-protection`
   (Listora's own bootstrap, beside any other app's; `src/bootstrap.ts`). The
   bootstrap's CloudFormation execution policy is the ceiling on what any deploy can change;
   see [Trust boundary](#trust-boundary). It allows no OIDC provider, so `deploy-access`
   (step 3) cannot deploy through this bootstrap, by design: the administrator deploys its
   synthesized template with plain CloudFormation (`aws cloudformation deploy`). The personal
   environment needs neither: `scripts/deploy-personal.sh` does steps 2, 5, and 7
   ([Deploying the personal environment](#deploying-the-personal-environment)).
3. **Deploy access.** From `infra/`, with the settings exported (or as `-c` flags):
   `npx cdk deploy listora-staging-deploy-access`. If the account already has the GitHub OIDC
   provider (an account can have only one per URL), set `githubOidcProvider=existing` to trust
   it as it is. The role trusts only the Deploy workflow (`deploy.yml`) on `main`. For personal,
   see [Deploying from GitHub](#deploying-from-github).
4. **GitHub environment.** In the repository settings create the environment `staging` (and
   later `prod`) with protection rules: required reviewers, and deployment branches limited to
   `main`. Add the environment variables `AWS_ACCOUNT_ID`, `AWS_REGION`, `DOMAIN`,
   `HOSTED_ZONE_ID`, and optionally `ALARM_EMAIL` and `AVAILABILITY_ZONES`. No secrets are
   needed. Personal deploys with its own workflow and settings
   ([Deploying from GitHub](#deploying-from-github)), and the first time from a Mac.
5. **Deploy.** Run the **Deploy** workflow (Actions tab) on `main` with `staging`. It tests
   and synthesizes offline, assumes the deploy role through OIDC, deploys the registry, builds
   and pushes the application and runner images tagged with the commit, deploys the state
   stacks and the migrate stack, runs the schema migrations (on a first deploy, every
   migration from an empty database), and only then deploys compute and observability. With a
   domain, ACM and SES
   validate through the hosted zone, so the first run waits for DNS. If the migrations fail,
   the workflow stops before any new task starts; the task's logs are in
   `/listora/<env>/migrate`.
6. **Activate the SES receipt rule set** (with a domain only; one per account and region can
   be active, and CloudFormation cannot activate it):
   `aws ses set-active-receipt-rule-set --rule-set-name listora-staging`. Request SES
   production access if the account will send email.
7. **Set the app secrets.** Each secret in `APP_SECRETS` starts with a random placeholder.
   Set real values with `aws secretsmanager put-secret-value --secret-id
listora/staging/<name> --secret-string ...`, then redeploy or force a new ECS deployment so
   tasks read them.
8. **Point the app at it (personal only).** Sign and publish the app's settings file with the
   command the deploy printed ([Point the app at it](#point-the-app-at-it)); no xcconfig is
   edited and no build is made. Its values are stack outputs, which
   `aws cloudformation describe-stacks --stack-name listora-personal-<stack> --query
"Stacks[0].Outputs[?OutputKey=='<output>'].OutputValue" --output text` also reads: `ApiUrl`
   (compute), `UserPoolId` and `AppClientId` (auth), and `PhotoCdnDomain` (storage).
   Publish a new file whenever one of them changes (adding a domain later changes the address
   and the photo host; see [Adding a domain later](#without-a-domain)).

Later deploys are step 5 only.

## Trust boundary

The deploy role can assume the CDK bootstrap's deploy and publishing roles, and the bootstrap's
CloudFormation execution role can do whatever the bootstrap's execution policy allows
(`AdministratorAccess` unless the bootstrap restricted it). What actually bounds a deploy:

- the deploy role's trust policy (this repository by its immutable ids, the GitHub environment,
  and the `main` ref) and the GitHub environment's protection rules (required reviewers, `main`
  only), which decide who can run a job that assumes the role,
- Listora's bootstrap template, which decides which stacks that job can change, and
- the bootstrap's CloudFormation execution policy and the role boundary, which decide what
  those stacks can change.

**Listora's bootstrap template** (`src/deploy/bootstrap-template.ts`) is the CDK CLI's own,
generated from the CLI version in `package-lock.json`, with the deploy role's stack changes
(create, update, change sets, roll back, delete, and termination protection) limited to
`listora-<env>-*` stacks and stack refactoring removed. The default allows them on every stack
in the account, so a deploy could delete or change another app's stack (a stack with a service
role is deleted with that role's permissions). Generating it throws when a CDK upgrade changes
those statements, and a test checks that nothing else differs from the CLI's template.

**The restricted execution policy** (`src/deploy/execution-policy.ts`, managed policy
`listora-<env>-cdk-execution`) replaces `AdministratorAccess`. It grants every action of the
services the stacks use (`SERVICE_PREFIXES`; a test fails when a stack adds a resource of
another service), IAM only on roles named `listora-<env>-*` (attaching only the listed AWS
managed policies) and on service-linked roles, and it denies any change to the GitHub deploy
role, the bootstrap's roles, the bootstrap bucket's policy, and its own and the boundary's
managed policies. It grants nothing on IAM users, groups, OIDC providers, Organizations, or
account settings, so a deploy can no longer rewrite the deploy role's own permissions. Every
environment bootstraps with it (step 2).

**The role boundary** (`roleBoundaryPolicy` in the same file, managed policy
`listora-<env>-role-boundary`) is the permissions boundary of every role the stacks create
(`src/app.ts` sets it on every stack but `deploy-access`). It allows the services the stacks
use, plus Cost Explorer for the cost alert (`ROLE_ONLY_SERVICES`), and nothing on IAM, STS, or
any other service. The execution policy creates a role, sets its
boundary, and changes its inline or attached policies only with this boundary
(`iam:PermissionsBoundary`), and never removes a boundary, so no deploy can make a stack's role
an administrator, whatever inline policy it gives the role. Tests check that every role carries
it and that every action a role is given is within it.

**Follow-up (T-33, security hardening):** scoping the service grants to Listora's tagged
resources. They are service-wide (`ec2:*` on every resource), so in an account that also
holds another app's stacks a reviewed template can still name that app's resource of those
services. The personal account holds only Listora.

## Conventions

- Stacks extend `ListoraStack` (`src/stacks/common.ts`), which resolves availability zones at
  deploy time instead of looking them up, so synthesis never calls AWS. Never use `fromLookup`
  methods; pass ids through settings instead. `npm run infra:synth` hides AWS credentials, so
  a lookup fails there.
- `cdk.json` holds the app command and the CDK feature flags recommended for new projects;
  the tests load the same flags.
- The TypeScript settings are the repository's, except `exactOptionalPropertyTypes`, which
  aws-cdk-lib's own types do not support.
