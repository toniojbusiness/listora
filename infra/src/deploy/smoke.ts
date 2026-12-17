// Post-deploy smoke test of a deployed API (scripts/deploy-personal.sh runs it after every
// deploy; infra/README.md, The personal environment's first deploy). It checks health, that
// the API refuses a request without a token, signs in with the environment's configured auth
// driver, creates a draft item, reads it back, and deletes it. It never starts an analysis or
// touches a marketplace, so it costs no AI usage and changes nothing outside Listora. With the
// dev driver it also deletes the throwaway account it signed in to, leaving nothing behind.
//
// With the cognito driver it also checks that the dev sign-in is off. An owner pool has one
// user, the owner, and no smoke user, so the signed-in steps run only with the ID token of a
// user the caller chose (LISTORA_SMOKE_ID_TOKEN); without one they are skipped.
//
// Where the environment hosts the website, `--web-origin` adds what a browser's page must and
// must not get from the API (`runSmoke`), and `--site` checks the hosting itself (`runSiteSmoke`):
// `before-upload`, that the bucket's own address refuses a stranger, which the deploy requires
// before it uploads any file; and `live`, after the upload, that the site answers with its
// security headers and a `config.json` that is exactly the one the deploy wrote.
//
//   node infra/src/deploy/smoke.ts --api-url <url> --auth dev --log-group /listora/<env>/api
//   [LISTORA_SMOKE_ID_TOKEN=<id token>] node infra/src/deploy/smoke.ts --api-url <url> --auth cognito
//       [--web-origin <https://app.domain>]
//   node infra/src/deploy/smoke.ts --site before-upload --bucket-url <https://bucket.s3...>
//   node infra/src/deploy/smoke.ts --site live --bucket-url <url> --site-url <https://app.domain>
//       --config <the config.json the deploy uploaded>
//
// The dev driver prints sign-in codes to the API log, so the dev path reads its code from the
// API's CloudWatch log group with the ambient AWS credentials (`aws logs filter-log-events`).
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

/** How the smoke test gets a bearer token: the driver the deployed API is configured with. */
export type SmokeAuth =
  | {
      readonly driver: 'dev';
      /** The sign-in code the API logged for `email` at or after `sinceMs`. */
      readonly readCode: (email: string, sinceMs: number) => Promise<string>;
    }
  | {
      readonly driver: 'cognito';
      /**
       * An ID token of a user of the environment's user pool, whose account gets the smoke item;
       * without one, the signed-in steps are skipped.
       */
      readonly idToken: string | undefined;
    };

export interface SmokeOptions {
  readonly apiUrl: string;
  readonly auth: SmokeAuth;
  readonly log: (line: string) => void;
  /** Milliseconds since the epoch; injectable for tests. */
  readonly now?: () => number;
  /**
   * The website's origin, where the environment hosts it. The API must then refuse a request
   * from its page without a token exactly as it refuses any other, in an answer the page can
   * read, answer the page's preflight, and give no other site's page anything.
   */
  readonly webOrigin?: string;
}

/** A failed smoke step; `step` names what was being checked. */
export class SmokeFailure extends Error {
  readonly step: string;

  constructor(step: string, message: string) {
    super(`${step}: ${message}`);
    this.name = 'SmokeFailure';
    this.step = step;
  }
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Headers;
}

/** An origin that is never Listora's, standing for any other site's page. */
const ANOTHER_SITE = 'https://another-site.example';

/**
 * One request. The website's checks take a redirect as an answer to check (`manual`), never as
 * one to follow to somewhere else; an environment without the website is asked as it always
 * was (`follow`).
 */
async function request(
  url: string,
  method: string,
  init: RequestInit = {},
  redirect: 'follow' | 'manual' = 'manual',
): Promise<Reply> {
  const response = await fetch(url, {
    ...init,
    method,
    redirect,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text === '' ? undefined : JSON.parse(text);
  } catch {
    // Not JSON (a gateway error page, say); keep the text for the failure message.
  }
  return { status: response.status, body, headers: response.headers };
}

function expectStatus(step: string, reply: Reply, status: number): void {
  if (reply.status !== status) {
    throw new SmokeFailure(
      step,
      `expected HTTP ${String(status)}, got ${String(reply.status)}: ${JSON.stringify(reply.body)}`,
    );
  }
}

/**
 * The name API Gateway can give a header its integration sent (`X-Amzn-Remapped-<name>`; its
 * REST APIs do so for `WWW-Authenticate`). A header under this name came from the API behind
 * the gateway, never from the gateway itself, so it identifies the API's refusal just as well.
 */
const REMAPPED_SCHEME_HEADER = 'x-amzn-remapped-www-authenticate';

/**
 * The API's own refusal of a request without a token: `401` naming the scheme
 * (`WWW-Authenticate: Bearer`, apps/api/src/errors.ts). The header is what tells the token check
 * from a gateway's error, a missing route, or a service that is not deployed, none of which
 * proves anyone is refused.
 */
function expectRefused(step: string, reply: Reply): void {
  expectStatus(step, reply, 401);
  const scheme = reply.headers.get('www-authenticate') ?? reply.headers.get(REMAPPED_SCHEME_HEADER);
  if (scheme === null || !/^bearer\b/i.test(scheme)) {
    throw new SmokeFailure(
      step,
      `the 401 is not the API's own refusal: WWW-Authenticate is ${scheme ?? 'missing'}, not Bearer`,
    );
  }
}

/** No answer may let every origin in, or carry the browser's cookies. */
function expectNoOpenDoor(step: string, reply: Reply): void {
  if (reply.headers.get('access-control-allow-origin') === '*') {
    throw new SmokeFailure(step, 'Access-Control-Allow-Origin is *, which admits every site');
  }
  if (reply.headers.has('access-control-allow-credentials')) {
    throw new SmokeFailure(step, 'the answer carries Access-Control-Allow-Credentials');
  }
}

/** Runs every smoke step in order; throws `SmokeFailure` at the first one that fails. */
export async function runSmoke(options: SmokeOptions): Promise<void> {
  const base = options.apiUrl.replace(/\/+$/, '');
  const now = options.now ?? Date.now;
  // Without the website, this is the smoke test every deploy has always run, request for
  // request: the stricter checks below come with the website and are not put on an environment
  // that does not host it.
  const hostsWebsite = options.webOrigin !== undefined;
  const call = (method: string, path: string, init: RequestInit = {}): Promise<Reply> =>
    request(`${base}${path}`, method, init, hostsWebsite ? 'manual' : 'follow');
  const field = (value: unknown, key: string): unknown =>
    typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)[key]
      : undefined;

  expectStatus('health/live', await call('GET', '/health/live'), 200);
  const ready = await call('GET', '/health/ready');
  expectStatus('health/ready', ready, 200);
  if (field(field(ready.body, 'checks'), 'database') !== 'ok') {
    throw new SmokeFailure('health/ready', `database not ok: ${JSON.stringify(ready.body)}`);
  }
  options.log('smoke: health ok (live, and ready with the database reachable)');

  const anonymous = await call('GET', '/v1/items');
  if (options.webOrigin === undefined) {
    expectStatus('refuse a request without a token', anonymous, 401);
  } else {
    // Before any file of the website is uploaded, the refusal must be identifiably the API's.
    expectRefused('refuse a request without a token', anonymous);
    await browserChecks(call, options.webOrigin, options.log);
  }
  if (options.auth.driver === 'cognito') {
    const json = { 'content-type': 'application/json' };
    const devCode = await call('POST', '/dev/auth/codes', {
      headers: json,
      body: JSON.stringify({ email: 'smoke@example.com' }),
    });
    expectStatus('the dev sign-in is off', devCode, 404);
    options.log('smoke: the API refuses requests without a token, and the dev sign-in is off');
    if (options.auth.idToken === undefined) {
      options.log(
        'smoke: ok (no LISTORA_SMOKE_ID_TOKEN, so the signed-in steps were skipped: the user pool has no smoke user)',
      );
      return;
    }
  }

  let token: string;
  const email = `smoke-${randomBytes(6).toString('hex')}@example.com`;
  if (options.auth.driver === 'dev') {
    const json = { 'content-type': 'application/json' };
    const since = now();
    const requested = await call('POST', '/dev/auth/codes', {
      headers: json,
      body: JSON.stringify({ email }),
    });
    expectStatus('sign-in (dev): request a code', requested, 202);
    const code = await options.auth.readCode(email, since);
    const session = await call('POST', '/dev/auth/sessions', {
      headers: json,
      body: JSON.stringify({ email, code }),
    });
    expectStatus('sign-in (dev): exchange the code', session, 200);
    const accessToken = field(session.body, 'accessToken');
    if (typeof accessToken !== 'string') {
      throw new SmokeFailure('sign-in (dev)', 'the session has no accessToken');
    }
    token = accessToken;
    options.log(`smoke: signed in with the dev driver as ${email}`);
  } else {
    token = options.auth.idToken ?? '';
    options.log('smoke: signing in with the Cognito ID token');
  }
  // A delete is done only once it is confirmed (docs/features/shop-removal.md): the smoke test
  // removes only what it made itself, and says so as a client with the typed box does.
  const CONFIRMED = { 'listora-confirm': 'remove' };
  const authorized = (headers: Record<string, string> = {}) => ({
    authorization: `Bearer ${token}`,
    ...headers,
  });

  let itemId: string | undefined;
  let failure: Error | undefined;
  try {
    const created = await call('POST', '/v1/items', {
      headers: authorized({ 'content-type': 'application/json', 'idempotency-key': randomUUID() }),
      body: JSON.stringify({ details: { title: 'Listora deploy smoke test' } }),
    });
    expectStatus('create an item', created, 201);
    const id = field(created.body, 'id');
    const sku = field(created.body, 'sku');
    if (typeof id !== 'string' || typeof sku !== 'string') {
      throw new SmokeFailure('create an item', `no id or sku: ${JSON.stringify(created.body)}`);
    }
    itemId = id;
    if (field(created.body, 'status') !== 'draft') {
      throw new SmokeFailure('create an item', `expected a draft: ${JSON.stringify(created.body)}`);
    }
    options.log(`smoke: created draft item ${sku}`);

    const read = await call('GET', `/v1/items/${id}`, { headers: authorized() });
    expectStatus('read the item', read, 200);
    if (field(read.body, 'sku') !== sku) {
      throw new SmokeFailure('read the item', `expected ${sku}: ${JSON.stringify(read.body)}`);
    }

    expectStatus(
      'delete the item',
      await call('DELETE', `/v1/items/${id}`, { headers: authorized(CONFIRMED) }),
      204,
    );
    itemId = undefined;
    expectStatus(
      'the deleted item is gone',
      await call('GET', `/v1/items/${id}`, { headers: authorized() }),
      404,
    );
    options.log(`smoke: deleted item ${sku}`);
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  } finally {
    // Leave nothing behind, even after a failed step: the item, then (dev only) the account.
    // A Cognito user is kept, since deleting the account would delete the smoke user too.
    if (itemId !== undefined) {
      await call('DELETE', `/v1/items/${itemId}`, { headers: authorized(CONFIRMED) }).catch(
        () => undefined,
      );
    }
    if (options.auth.driver === 'dev') {
      const deleted = await call('DELETE', '/v1/account', { headers: authorized(CONFIRMED) }).catch(
        (error: unknown) => ({ status: 0, body: String(error) }),
      );
      if (failure === undefined && deleted.status !== 200) {
        failure = new SmokeFailure(
          'delete the smoke account',
          `expected HTTP 200, got ${String(deleted.status)}: ${JSON.stringify(deleted.body)}`,
        );
      } else if (failure === undefined) {
        options.log('smoke: deleted the smoke account');
      }
    }
  }
  if (failure !== undefined) throw failure;
  options.log('smoke: ok');
}

/**
 * What a browser's page gets from the API, checked before any file of the website is uploaded.
 * Cross-origin rules admit a page, never a person: the website's own page without a token is
 * refused like anyone, in an answer it can read (so it can show the sign-in), and its preflight
 * is answered; another site's page gets no cross-origin header on an answer or a preflight.
 */
async function browserChecks(
  call: (method: string, path: string, init?: RequestInit) => Promise<Reply>,
  webOrigin: string,
  log: (line: string) => void,
): Promise<void> {
  const allowed = (reply: Reply): string | null => reply.headers.get('access-control-allow-origin');
  const preflight = (origin: string): Promise<Reply> =>
    call('OPTIONS', '/v1/items', {
      headers: {
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });

  const refusal = "refuse the website's page without a token";
  const fromPage = await call('GET', '/v1/items', { headers: { origin: webOrigin } });
  expectRefused(refusal, fromPage);
  expectNoOpenDoor(refusal, fromPage);
  if (allowed(fromPage) !== webOrigin) {
    throw new SmokeFailure(
      refusal,
      `the page could not read the answer: Access-Control-Allow-Origin is ` +
        `${allowed(fromPage) ?? 'missing'}, not ${webOrigin} (the API must run with WEB_ORIGINS=${webOrigin})`,
    );
  }

  const ownPreflight = "answer the website's preflight";
  const asked = await preflight(webOrigin);
  expectNoOpenDoor(ownPreflight, asked);
  if (asked.status < 200 || asked.status > 299 || allowed(asked) !== webOrigin) {
    throw new SmokeFailure(
      ownPreflight,
      `expected a 2xx allowing ${webOrigin}, got ${String(asked.status)} allowing ${allowed(asked) ?? 'nothing'}`,
    );
  }

  const stranger = "answer no other site's page";
  const fromStranger = await call('GET', '/v1/items', { headers: { origin: ANOTHER_SITE } });
  expectRefused(stranger, fromStranger);
  for (const reply of [fromStranger, await preflight(ANOTHER_SITE)]) {
    expectNoOpenDoor(stranger, reply);
    if (allowed(reply) !== null) {
      throw new SmokeFailure(
        stranger,
        `a request from ${ANOTHER_SITE} was answered with Access-Control-Allow-Origin: ${String(allowed(reply))}`,
      );
    }
  }
  log(
    `smoke: the API refuses ${webOrigin}'s page without a token, in an answer the page can read, and answers no other site's page`,
  );
}

/**
 * The keys of the website's `config.json` (docs/features/web.md, config.json), all of them
 * public: where the API and the photos are, how to sign in (the user pool's region and the web
 * app client's id; a public client has no secret), and the idle minutes before the page signs
 * out. The deploy writes exactly these (scripts/deploy-personal.sh) and the page reads them
 * (apps/web/src/config/config.ts).
 */
export const WEB_CONFIG_KEYS = [
  'apiBaseUrl',
  'photoBaseUrl',
  'signIn',
  'idleSignOutMinutes',
] as const;

/** The keys of `signIn` in a deployed `config.json`: the pool's public client, by name. */
const WEB_SIGN_IN_KEYS = ['clientId', 'driver', 'region'] as const;

export type SiteSmokeOptions = {
  /** The bucket's own address, `https://<bucket>.s3.<region>.amazonaws.com`. */
  readonly bucketUrl: string;
  readonly log: (line: string) => void;
} & (
  | {
      /** Before any file is uploaded: only that a stranger gets nothing from the bucket. */
      readonly stage: 'before-upload';
    }
  | {
      /** After the upload: the site as a browser gets it. */
      readonly stage: 'live';
      /** The website's address, `https://app.<domain>`. */
      readonly siteUrl: string;
      /** The `config.json` the deploy uploaded; the site must serve exactly it. */
      readonly config: Readonly<Record<string, unknown>>;
    }
);

/** The security headers every file of the site carries (infra/src/stacks/web-stack.ts). */
const SITE_HEADERS: readonly (readonly [name: string, expected: RegExp, meaning: string])[] = [
  ['content-security-policy', /(^|; )default-src 'none'(;|$)/, "default-src 'none'"],
  ['content-security-policy', /(^|; )script-src 'self'(;|$)/, "script-src 'self' only"],
  ['content-security-policy', /(^|; )frame-ancestors 'none'(;|$)/, "frame-ancestors 'none'"],
  ['strict-transport-security', /^max-age=63072000\b/, 'two years'],
  ['x-content-type-options', /^nosniff$/, 'nosniff'],
  ['x-frame-options', /^DENY$/, 'DENY'],
  ['referrer-policy', /^no-referrer$/, 'no-referrer'],
  ['cross-origin-opener-policy', /^same-origin$/, 'same-origin'],
  ['permissions-policy', /camera=\(\)/, 'camera off'],
];

/**
 * Checks the website's hosting from outside, with no credentials. In both stages the bucket's
 * own address must answer a stranger with S3's `403 AccessDenied` (identifiably the bucket's
 * refusal: only its distribution reads it). `live` then reads the site as a browser would: the
 * page and a bookmarked address answer the app with every security header, the content
 * security policy lets the page reach the API it is configured with, a file that does not
 * exist is not the app, no answer is readable by another site's page, and `config.json` is
 * exactly the public settings the deploy wrote.
 */
export async function runSiteSmoke(options: SiteSmokeOptions): Promise<void> {
  const bucket = options.bucketUrl.replace(/\/+$/, '');
  for (const path of ['/', '/index.html', '/config.json']) {
    const step = `the bucket's own address refuses a stranger (${path})`;
    const reply = await request(`${bucket}${path}`, 'GET');
    if (reply.status !== 403 || !String(reply.body).includes('<Code>AccessDenied</Code>')) {
      throw new SmokeFailure(
        step,
        `expected S3's 403 AccessDenied, got HTTP ${String(reply.status)}: ${JSON.stringify(reply.body).slice(0, 300)}`,
      );
    }
  }
  options.log("smoke: the website bucket's own address refuses a stranger (403 AccessDenied)");
  if (options.stage === 'before-upload') return;

  const site = options.siteUrl.replace(/\/+$/, '');
  const get = (path: string): Promise<Reply> =>
    request(`${site}${path}`, 'GET', { headers: { origin: ANOTHER_SITE } });
  const expectPage = (step: string, reply: Reply): void => {
    expectStatus(step, reply, 200);
    if (!/^text\/html\b/.test(reply.headers.get('content-type') ?? '')) {
      throw new SmokeFailure(
        step,
        `expected a page, got ${reply.headers.get('content-type') ?? 'no content type'}`,
      );
    }
    for (const [name, expected, meaning] of SITE_HEADERS) {
      const value = reply.headers.get(name);
      if (value === null || !expected.test(value)) {
        throw new SmokeFailure(step, `${name} must say ${meaning}, got ${value ?? 'nothing'}`);
      }
    }
    expectNoOpenDoor(step, reply);
    if (reply.headers.has('access-control-allow-origin')) {
      throw new SmokeFailure(step, "the site answers another site's page");
    }
  };

  const home = await get('/');
  expectPage('the site answers', home);
  const bookmarked = await get('/clients/smoke');
  expectPage('a bookmarked address answers the app', bookmarked);
  if (bookmarked.body !== home.body) {
    throw new SmokeFailure('a bookmarked address answers the app', 'it is not the same page');
  }

  const missing = await get(`/assets/smoke-${randomBytes(6).toString('hex')}.js`);
  if (missing.status === 200) {
    throw new SmokeFailure('a file that does not exist is not the app', 'it answered HTTP 200');
  }

  const step = 'config.json is the public settings the deploy wrote';
  const served = await get('/config.json');
  expectStatus(step, served, 200);
  const unknown = Object.keys(options.config).filter(
    (key) => !WEB_CONFIG_KEYS.some((known) => known === key),
  );
  if (unknown.length > 0) {
    throw new SmokeFailure(
      step,
      `it may hold only ${WEB_CONFIG_KEYS.join(', ')}, not ${unknown.join(', ')}`,
    );
  }
  // A deployed site signs in with the user pool, never with the dev sign-in.
  const signIn: unknown = options.config['signIn'];
  const signInKeys = typeof signIn === 'object' && signIn !== null ? Object.keys(signIn) : [];
  if (
    (signIn as { driver?: unknown } | null)?.driver !== 'cognito' ||
    signInKeys.sort().join() !== WEB_SIGN_IN_KEYS.join()
  ) {
    throw new SmokeFailure(
      step,
      `signIn must be the user pool's public client (driver cognito, region, clientId), not ${JSON.stringify(signIn)}`,
    );
  }
  if (JSON.stringify(served.body) !== JSON.stringify(options.config)) {
    throw new SmokeFailure(
      step,
      `the site serves another one: ${JSON.stringify(served.body).slice(0, 300)}`,
    );
  }
  // The page can only reach what its policy names, so the API it is told to call must be there.
  const policy = home.headers.get('content-security-policy') ?? '';
  const connect = /(?:^|; )connect-src ([^;]*)/.exec(policy)?.[1]?.split(' ') ?? [];
  for (const key of ['apiBaseUrl', 'photoBaseUrl'] as const) {
    const url = options.config[key];
    if (typeof url !== 'string' || !connect.includes(url)) {
      throw new SmokeFailure(
        step,
        `${key} (${String(url)}) is not in the site's connect-src: ${connect.join(' ')}`,
      );
    }
  }
  options.log(
    `smoke: ${site} answers the app with its security headers, a missing file is not the app, and config.json is the one deployed`,
  );
}

const execFileAsync = promisify(execFile);

/**
 * Reads a dev sign-in code from the API's CloudWatch log group: the JSON log line the dev
 * driver writes (`{ email, devSignInCode }`). Log delivery takes seconds, so it polls for up to
 * two minutes.
 */
export function cloudWatchCodeReader(
  logGroup: string,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
): (email: string, sinceMs: number) => Promise<string> {
  return async (email, sinceMs) => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const { stdout } = await execFileAsync('aws', [
        'logs',
        'filter-log-events',
        '--log-group-name',
        logGroup,
        '--start-time',
        String(sinceMs - 60_000),
        '--filter-pattern',
        `{ $.email = "${email}" && $.devSignInCode = * }`,
        '--output',
        'json',
      ]);
      const events = (JSON.parse(stdout) as { events?: { message?: string }[] }).events ?? [];
      for (const event of events.toReversed()) {
        try {
          const line = JSON.parse(event.message ?? '') as {
            email?: unknown;
            devSignInCode?: unknown;
          };
          if (line.email === email && typeof line.devSignInCode === 'string') {
            return line.devSignInCode;
          }
        } catch {
          // Not a JSON log line.
        }
      }
      await sleep(3_000);
    }
    throw new SmokeFailure('sign-in (dev)', `no sign-in code for ${email} in ${logGroup}`);
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values } = parseArgs({
    options: {
      'api-url': { type: 'string' },
      auth: { type: 'string' },
      'log-group': { type: 'string' },
      'web-origin': { type: 'string' },
      site: { type: 'string' },
      'site-url': { type: 'string' },
      'bucket-url': { type: 'string' },
      config: { type: 'string' },
    },
  });
  const apiUrl = values['api-url'];
  const usage =
    'usage: node infra/src/deploy/smoke.ts --api-url <url> --auth dev --log-group <group>\n' +
    '       [LISTORA_SMOKE_ID_TOKEN=<token>] node infra/src/deploy/smoke.ts --api-url <url> --auth cognito [--web-origin <origin>]\n' +
    '       node infra/src/deploy/smoke.ts --site before-upload --bucket-url <url>\n' +
    '       node infra/src/deploy/smoke.ts --site live --bucket-url <url> --site-url <url> --config <file>\n';
  const log = (line: string): void => {
    process.stdout.write(`${line}\n`);
  };
  const failed = (error: unknown): never => {
    process.stderr.write(
      `smoke: FAILED: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  };
  if (values.site !== undefined) {
    const bucketUrl = values['bucket-url'];
    const siteUrl = values['site-url'];
    const config = values.config;
    let site: SiteSmokeOptions | undefined;
    if (values.site === 'before-upload' && bucketUrl !== undefined) {
      site = { stage: 'before-upload', bucketUrl, log };
    } else if (
      values.site === 'live' &&
      bucketUrl !== undefined &&
      siteUrl !== undefined &&
      config !== undefined
    ) {
      site = {
        stage: 'live',
        bucketUrl,
        siteUrl,
        config: JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>,
        log,
      };
    }
    if (site === undefined) {
      process.stderr.write(usage);
      process.exit(2);
    }
    await runSiteSmoke(site).catch(failed);
    process.exit(0);
  }
  let auth: SmokeAuth | undefined;
  if (values.auth === 'dev' && values['log-group'] !== undefined) {
    auth = { driver: 'dev', readCode: cloudWatchCodeReader(values['log-group']) };
  } else if (values.auth === 'cognito') {
    const idToken = process.env['LISTORA_SMOKE_ID_TOKEN'];
    auth = { driver: 'cognito', idToken: idToken === '' ? undefined : idToken };
  }
  if (apiUrl === undefined || auth === undefined) {
    process.stderr.write(usage);
    process.exit(2);
  }
  const webOrigin = values['web-origin'];
  await runSmoke({
    apiUrl,
    auth,
    log,
    ...(webOrigin === undefined || webOrigin === '' ? {} : { webOrigin }),
  }).catch(failed);
}
