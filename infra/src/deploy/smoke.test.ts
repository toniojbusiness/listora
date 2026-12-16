import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  runSiteSmoke,
  runSmoke,
  SmokeFailure,
  WEB_CONFIG_KEYS,
  type SiteSmokeOptions,
  type SmokeAuth,
} from './smoke.ts';

interface Answer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}
type Handler = (request: IncomingMessage, body: string) => Answer;

/** The API's own refusal of a request without a token (apps/api/src/errors.ts). */
const REFUSED: Answer = {
  status: 401,
  body: { error: { code: 'unauthenticated' } },
  headers: { 'www-authenticate': 'Bearer' },
};

/** Any server on a free loopback port, closed after the test. */
async function serve(
  listener: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<string> {
  const server: Server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

/** A fake API: answers each `METHOD /path` (ids replaced by `:id`) and records the requests. */
async function fakeApi(
  overrides: Record<string, Handler> = {},
  cors: (request: IncomingMessage) => Record<string, string> = () => ({}),
) {
  const requests: { route: string; headers: IncomingMessage['headers']; body: string }[] = [];
  const item = { id: '0b3f1c2e-0000-4000-8000-000000000001', sku: 'SM-000001', status: 'draft' };
  let deleted = false;
  const defaults: Record<string, Handler> = {
    'GET /health/live': () => ({ status: 200, body: { status: 'ok' } }),
    'GET /health/ready': () => ({
      status: 200,
      body: { status: 'ok', checks: { database: 'ok' } },
    }),
    'POST /dev/auth/codes': () => ({ status: 202, body: { expiresInSeconds: 600 } }),
    'POST /dev/auth/sessions': (_request, body) =>
      (JSON.parse(body) as { code: string }).code === '123456'
        ? { status: 200, body: { accessToken: 'dev-token', tokenType: 'Bearer' } }
        : { status: 401, body: { error: { code: 'unauthenticated' } } },
    'GET /v1/items': (request) =>
      request.headers.authorization === undefined ? REFUSED : { status: 200, body: { items: [] } },
    'POST /v1/items': () => ({ status: 201, body: item }),
    'GET /v1/items/:id': () => (deleted ? { status: 404 } : { status: 200, body: item }),
    'DELETE /v1/items/:id': () => {
      deleted = true;
      return { status: 204 };
    },
    'DELETE /v1/account': () => ({ status: 200, body: { marketplaceAccess: [] } }),
  };
  const handlers = { ...defaults, ...overrides };
  const url = await serve((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      const path = (request.url ?? '').replace(/[0-9a-f-]{36}/, ':id');
      const route = `${request.method ?? ''} ${path}`;
      requests.push({ route, headers: request.headers, body });
      const answer = handlers[route]?.(request, body) ?? { status: 404 };
      const headers = { 'content-type': 'application/json', ...answer.headers, ...cors(request) };
      response.writeHead(answer.status, headers);
      response.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
    });
  });
  return { url, requests, routes: () => requests.map((r) => r.route) };
}

const script = fileURLToPath(new URL('smoke.ts', import.meta.url));
/** Runs the smoke test's command line, as scripts/deploy-personal.sh does. */
const cli = (args: string[]) =>
  new Promise<{ status: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: { PATH: process.env['PATH'] },
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.on('close', (status) => {
      resolve({ status, output });
    });
  });

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

const dev: SmokeAuth = { driver: 'dev', readCode: () => Promise.resolve('123456') };
const run = (apiUrl: string, auth: SmokeAuth = dev, lines: string[] = []) =>
  runSmoke({ apiUrl, auth, log: (line) => lines.push(line) });

describe('runSmoke', () => {
  it('checks health, signs in, creates, reads, and deletes an item, then deletes the account', async () => {
    const api = await fakeApi();
    const lines: string[] = [];
    await run(api.url, dev, lines);
    expect(api.routes()).toEqual([
      'GET /health/live',
      'GET /health/ready',
      'GET /v1/items',
      'POST /dev/auth/codes',
      'POST /dev/auth/sessions',
      'POST /v1/items',
      'GET /v1/items/:id',
      'DELETE /v1/items/:id',
      'GET /v1/items/:id',
      'DELETE /v1/account',
    ]);
    const create = api.requests.find((request) => request.route === 'POST /v1/items');
    expect(create?.headers.authorization).toBe('Bearer dev-token');
    expect(create?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    // Never an analysis or a marketplace call: the smoke test costs no AI usage.
    expect(api.routes().some((route) => /analyses|listings|connections/.test(route))).toBe(false);
    expect(lines.at(-1)).toBe('smoke: ok');
  });

  it('fails when the database is unreachable, before signing in', async () => {
    const api = await fakeApi({
      'GET /health/ready': () => ({
        status: 503,
        body: { status: 'unavailable', checks: { database: 'unavailable' } },
      }),
    });
    await expect(run(api.url)).rejects.toThrow(
      new SmokeFailure(
        'health/ready',
        'expected HTTP 200, got 503: {"status":"unavailable","checks":{"database":"unavailable"}}',
      ),
    );
    expect(api.routes()).toEqual(['GET /health/live', 'GET /health/ready']);
  });

  it('fails on a wrong sign-in code', async () => {
    const api = await fakeApi();
    const wrong: SmokeAuth = { driver: 'dev', readCode: () => Promise.resolve('000000') };
    await expect(run(api.url, wrong)).rejects.toThrow(
      /sign-in \(dev\): exchange the code: expected HTTP 200, got 401/,
    );
  });

  it('reports a failed step and still cleans up the item and the account', async () => {
    const api = await fakeApi({
      'GET /v1/items/:id': () => ({ status: 500, body: { error: { code: 'internal_error' } } }),
    });
    await expect(run(api.url)).rejects.toThrow(/^read the item: expected HTTP 200, got 500/);
    expect(api.routes().slice(-2)).toEqual(['DELETE /v1/items/:id', 'DELETE /v1/account']);
  });

  it('fails when the item is still there after deleting it', async () => {
    const api = await fakeApi({
      'GET /v1/items/:id': () => ({ status: 200, body: { sku: 'SM-000001' } }),
    });
    await expect(run(api.url)).rejects.toThrow(
      /^the deleted item is gone: expected HTTP 404, got 200/,
    );
  });

  it('fails when the smoke account cannot be deleted', async () => {
    const api = await fakeApi({ 'DELETE /v1/account': () => ({ status: 503, body: {} }) });
    await expect(run(api.url)).rejects.toThrow(
      /^delete the smoke account: expected HTTP 200, got 503/,
    );
  });

  /** The cognito driver serves no dev sign-in routes. */
  const cognitoApi = () => fakeApi({ 'POST /dev/auth/codes': () => ({ status: 404 }) });

  it('signs in with a Cognito ID token and keeps the Cognito user', async () => {
    const api = await cognitoApi();
    await run(api.url, { driver: 'cognito', idToken: 'cognito-id-token' });
    expect(api.routes()).not.toContain('POST /dev/auth/sessions');
    expect(api.routes()).not.toContain('DELETE /v1/account');
    const create = api.requests.find((request) => request.route === 'POST /v1/items');
    expect(create?.headers.authorization).toBe('Bearer cognito-id-token');
  });

  it('with Cognito and no ID token, checks that the dev sign-in is off and skips the signed-in steps', async () => {
    const api = await cognitoApi();
    const lines: string[] = [];
    await run(api.url, { driver: 'cognito', idToken: undefined }, lines);
    expect(api.routes()).toEqual([
      'GET /health/live',
      'GET /health/ready',
      'GET /v1/items',
      'POST /dev/auth/codes',
    ]);
    expect(lines.at(-1)).toContain('the signed-in steps were skipped');
  });

  it('fails when a Cognito API still serves the dev sign-in', async () => {
    const api = await fakeApi();
    await expect(run(api.url, { driver: 'cognito', idToken: undefined })).rejects.toThrow(
      'the dev sign-in is off: expected HTTP 404, got 202',
    );
  });

  it('fails when the API answers a request without a token', async () => {
    const api = await fakeApi({ 'GET /v1/items': () => ({ status: 200, body: { items: [] } }) });
    await expect(run(api.url)).rejects.toThrow(
      'refuse a request without a token: expected HTTP 401, got 200',
    );
    expect(api.routes()).not.toContain('POST /dev/auth/codes');
  });

  it('without the website, asks as it always did: a 401 is the refusal, and a redirect is followed', async () => {
    // The stricter checks come with the website (below). An environment that does not host it
    // gets the smoke test it had before there was one, so its deploys cannot start to fail.
    const api = await fakeApi({
      'GET /v1/items': (request) =>
        request.headers.authorization === undefined
          ? { status: 401, body: { error: { code: 'unauthenticated' } } }
          : { status: 200, body: { items: [] } },
      'GET /health/live': () => ({ status: 307, headers: { location: '/health/moved' } }),
      'GET /health/moved': () => ({ status: 200, body: { status: 'ok' } }),
    });
    const lines: string[] = [];
    await run(api.url, dev, lines);
    expect(api.routes().slice(0, 4)).toEqual([
      'GET /health/live',
      'GET /health/moved',
      'GET /health/ready',
      'GET /v1/items',
    ]);
    expect(lines.at(-1)).toBe('smoke: ok');
  });

  it('fails when the API cannot be reached', async () => {
    await expect(run('http://127.0.0.1:9')).rejects.toThrow();
  });
});

describe('runSmoke for an environment that hosts the website', () => {
  const SITE = 'https://app.example.com';
  const OTHER = 'https://another-site.example';
  /** The API's cross-origin rules (apps/api/src/cors.ts): the listed origin, exactly, and no other. */
  const listed =
    (origins: readonly string[]) =>
    (request: IncomingMessage): Record<string, string> => {
      const origin = request.headers.origin;
      return origin !== undefined && origins.includes(origin)
        ? { 'access-control-allow-origin': origin, vary: 'Origin' }
        : {};
    };
  const preflight: Record<string, Handler> = {
    'OPTIONS /v1/items': (request) =>
      request.headers.origin === SITE ? { status: 204 } : { status: 404 },
  };
  const cognito = (apiUrl: string, lines: string[] = []) =>
    runSmoke({
      apiUrl,
      auth: { driver: 'cognito', idToken: undefined },
      log: (line) => lines.push(line),
      webOrigin: SITE,
    });
  const api = (
    overrides: Record<string, Handler> = {},
    cors: (request: IncomingMessage) => Record<string, string> = listed([SITE]),
  ) =>
    fakeApi({ 'POST /dev/auth/codes': () => ({ status: 404 }), ...preflight, ...overrides }, cors);

  it("passes when the page is refused without a token in an answer it can read, and no other site's page is answered", async () => {
    const stand = await api();
    const lines: string[] = [];
    await cognito(stand.url, lines);
    expect(
      stand.requests.map((request) => [request.route, request.headers.origin ?? 'no origin']),
    ).toEqual([
      ['GET /health/live', 'no origin'],
      ['GET /health/ready', 'no origin'],
      ['GET /v1/items', 'no origin'],
      // Before anything else of the site: the page, its preflight, and another site's page.
      ['GET /v1/items', SITE],
      ['OPTIONS /v1/items', SITE],
      ['GET /v1/items', OTHER],
      ['OPTIONS /v1/items', OTHER],
      ['POST /dev/auth/codes', 'no origin'],
    ]);
    // Never a token on any of them: every one is a stranger's request.
    expect(stand.requests.every((request) => request.headers.authorization === undefined)).toBe(
      true,
    );
    expect(lines).toContain(
      `smoke: the API refuses ${SITE}'s page without a token, in an answer the page can read, and answers no other site's page`,
    );
  });

  it("fails on a 401 that is not the API's own refusal: one that does not name the Bearer scheme", () => {
    // A gateway or a proxy in front can answer 401 too; only the token check names the scheme.
    return Promise.all(
      [undefined, { 'www-authenticate': 'Basic realm="x"' }].map(async (headers) => {
        const stand = await api({
          'GET /v1/items': () => ({ status: 401, ...(headers === undefined ? {} : { headers }) }),
        });
        await expect(cognito(stand.url)).rejects.toThrow(
          /^refuse a request without a token: the 401 is not the API's own refusal: WWW-Authenticate is (missing|Basic realm="x"), not Bearer$/,
        );
        // Nothing of the website was asked for after it.
        expect(stand.routes()).not.toContain('OPTIONS /v1/items');
      }),
    );
  });

  it("takes the API's refusal under the name API Gateway can give its header", async () => {
    // A header named X-Amzn-Remapped-* was sent by the API behind the gateway, not by the gateway.
    const stand = await api({
      'GET /v1/items': () => ({
        status: 401,
        body: { error: { code: 'unauthenticated' } },
        headers: { 'x-amzn-remapped-www-authenticate': 'Bearer' },
      }),
    });
    const lines: string[] = [];
    await cognito(stand.url, lines);
    expect(lines).toContain(
      `smoke: the API refuses ${SITE}'s page without a token, in an answer the page can read, and answers no other site's page`,
    );
  });

  it('never follows a redirect: it is an answer to check, and here the wrong one', async () => {
    const stand = await api({
      'GET /health/live': () => ({ status: 307, headers: { location: '/health/moved' } }),
      'GET /health/moved': () => ({ status: 200, body: { status: 'ok' } }),
    });
    await expect(cognito(stand.url)).rejects.toThrow('health/live: expected HTTP 200, got 307');
    expect(stand.routes()).toEqual(['GET /health/live']);
  });

  it('fails when a request from the page gets data without a token', async () => {
    const stand = await api({
      'GET /v1/items': (request) =>
        request.headers.origin === SITE ? { status: 200, body: { items: [] } } : REFUSED,
    });
    await expect(cognito(stand.url)).rejects.toThrow(
      "refuse the website's page without a token: expected HTTP 401, got 200",
    );
    expect(stand.routes()).not.toContain('OPTIONS /v1/items');
  });

  it('fails when the API does not allow the origin, so the page could not read the refusal', async () => {
    const stand = await api({}, listed([]));
    await expect(cognito(stand.url)).rejects.toThrow(
      `the page could not read the answer: Access-Control-Allow-Origin is missing, not ${SITE} (the API must run with WEB_ORIGINS=${SITE})`,
    );
  });

  it("fails when the page's preflight is not answered", async () => {
    const stand = await api({ 'OPTIONS /v1/items': () => ({ status: 404 }) });
    await expect(cognito(stand.url)).rejects.toThrow(
      `answer the website's preflight: expected a 2xx allowing ${SITE}, got 404`,
    );
  });

  it('fails when the API echoes back whatever origin it was sent', async () => {
    const echo = (request: IncomingMessage): Record<string, string> =>
      request.headers.origin === undefined
        ? {}
        : { 'access-control-allow-origin': request.headers.origin };
    const stand = await api({}, echo);
    await expect(cognito(stand.url)).rejects.toThrow(
      `answer no other site's page: a request from ${OTHER} was answered with Access-Control-Allow-Origin: ${OTHER}`,
    );
  });

  it("fails when another site's preflight is allowed", async () => {
    const stand = await api({
      'OPTIONS /v1/items': (request) => ({
        status: 204,
        headers: { 'access-control-allow-origin': request.headers.origin ?? '' },
      }),
    });
    await expect(cognito(stand.url)).rejects.toThrow(
      `answer no other site's page: a request from ${OTHER} was answered`,
    );
  });

  it('fails on a wildcard or on credentials, even for the page itself', async () => {
    const wildcard = await api({}, () => ({ 'access-control-allow-origin': '*' }));
    await expect(cognito(wildcard.url)).rejects.toThrow(
      'Access-Control-Allow-Origin is *, which admits every site',
    );
    const credentials = await api({}, (request) => ({
      ...listed([SITE])(request),
      'access-control-allow-credentials': 'true',
    }));
    await expect(cognito(credentials.url)).rejects.toThrow(
      'the answer carries Access-Control-Allow-Credentials',
    );
  });

  it('runs from the command line with --web-origin, as the deploy runs it', async () => {
    const stand = await api();
    const run = await cli(['--api-url', stand.url, '--auth', 'cognito', '--web-origin', SITE]);
    expect(run.output).toContain(`smoke: the API refuses ${SITE}'s page without a token`);
    expect(run.status).toBe(0);
    const closed = await api({}, listed([]));
    const refused = await cli(['--api-url', closed.url, '--auth', 'cognito', '--web-origin', SITE]);
    expect(refused.status).toBe(1);
    expect(refused.output).toContain(
      "smoke: FAILED: refuse the website's page without a token: the page could not read the answer",
    );
  }, 30_000);

  it('asks nothing of browsers where there is no website', async () => {
    const stand = await api();
    await runSmoke({
      apiUrl: stand.url,
      auth: { driver: 'cognito', idToken: undefined },
      log: () => undefined,
    });
    expect(stand.requests.some((request) => request.headers.origin !== undefined)).toBe(false);
  });
});

describe('runSiteSmoke', () => {
  const CSP =
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: https://photos.example.com; " +
    "connect-src 'self' https://api.example.com https://cognito-idp.us-east-1.amazonaws.com https://photos.example.com; " +
    "frame-ancestors 'none'; object-src 'none'";
  const HEADERS: Record<string, string> = {
    'content-security-policy': CSP,
    'strict-transport-security': 'max-age=63072000',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'cache-control': 'no-cache',
  };
  const CONFIG = {
    apiBaseUrl: 'https://api.example.com',
    photoBaseUrl: 'https://photos.example.com',
    signIn: { driver: 'cognito', region: 'us-east-1', clientId: '2example23456789abcdefghij' },
    idleSignOutMinutes: 30,
  };
  const PAGE = '<!doctype html><title>Listora</title><div id="root"></div>';
  const S3_REFUSAL =
    '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>';

  /** S3 answering an anonymous request for a private bucket, or whatever `answer` says. */
  const bucket = (answer: { status: number; body: string } = { status: 403, body: S3_REFUSAL }) =>
    serve((_request, response) => {
      response.writeHead(answer.status, { 'content-type': 'application/xml' });
      response.end(answer.body);
    });

  /**
   * CloudFront in front of the bucket: a file by its name, the app for an address with no dot in
   * its last part (the page function), S3's refusal for a file that is not there, and the
   * security headers on every answer.
   */
  const site = ({
    files = { '/index.html': PAGE, '/config.json': JSON.stringify(CONFIG) },
    headers = HEADERS,
    pageFunction = true,
    fallback,
  }: {
    files?: Record<string, string>;
    headers?: Record<string, string>;
    pageFunction?: boolean;
    fallback?: string;
  } = {}) =>
    serve((request, response) => {
      const asked = (request.url ?? '/').split('?')[0] ?? '/';
      const isPage = !asked.slice(asked.lastIndexOf('/') + 1).includes('.');
      const path = isPage && (pageFunction || asked === '/') ? '/index.html' : asked;
      const file = files[path] ?? fallback;
      if (file === undefined) {
        response.writeHead(403, { ...headers, 'content-type': 'application/xml' });
        response.end(S3_REFUSAL);
        return;
      }
      const type = path.endsWith('.json') ? 'application/json' : 'text/html';
      response.writeHead(200, { ...headers, 'content-type': type });
      response.end(file);
    });

  const live = async (
    siteUrl: string,
    overrides: Partial<Extract<SiteSmokeOptions, { stage: 'live' }>> = {},
    lines: string[] = [],
  ) =>
    runSiteSmoke({
      stage: 'live',
      bucketUrl: await bucket(),
      siteUrl,
      config: CONFIG,
      log: (line) => lines.push(line),
      ...overrides,
    });

  it("before any upload, passes only on S3's own refusal at the bucket's address", async () => {
    const lines: string[] = [];
    await runSiteSmoke({
      stage: 'before-upload',
      bucketUrl: `${await bucket()}/`,
      log: (line) => lines.push(line),
    });
    expect(lines).toEqual([
      "smoke: the website bucket's own address refuses a stranger (403 AccessDenied)",
    ]);
  });

  it("fails when the bucket answers a stranger, or the refusal is not the bucket's", async () => {
    const before = (bucketUrl: string) =>
      runSiteSmoke({ stage: 'before-upload', bucketUrl, log: () => undefined });
    // A public bucket: the listing, or a file.
    await expect(
      before(await bucket({ status: 200, body: '<ListBucketResult></ListBucketResult>' })),
    ).rejects.toThrow(
      "the bucket's own address refuses a stranger (/): expected S3's 403 AccessDenied, got HTTP 200",
    );
    // A bare 403 proves nothing: it could be anything in front of, or instead of, the bucket.
    await expect(before(await bucket({ status: 403, body: 'Forbidden' }))).rejects.toThrow(
      "expected S3's 403 AccessDenied, got HTTP 403",
    );
    await expect(
      before(await bucket({ status: 404, body: '<Error><Code>NoSuchBucket</Code></Error>' })),
    ).rejects.toThrow("expected S3's 403 AccessDenied, got HTTP 404");
    await expect(before('http://127.0.0.1:9')).rejects.toThrow();
  });

  it('live, passes when the site answers the app with every header and the deployed config.json', async () => {
    const lines: string[] = [];
    const url = await site();
    await live(url, {}, lines);
    expect(lines.at(-1)).toBe(
      `smoke: ${url} answers the app with its security headers, a missing file is not the app, and config.json is the one deployed`,
    );
  });

  it('live, still requires the bucket to refuse a stranger', async () => {
    await expect(
      live(await site(), { bucketUrl: await bucket({ status: 200, body: PAGE }) }),
    ).rejects.toThrow("expected S3's 403 AccessDenied, got HTTP 200");
  });

  it.each(Object.keys(HEADERS).filter((name) => name !== 'cache-control'))(
    'live, fails when the site answers without %s',
    async (name) => {
      const rest = Object.fromEntries(Object.entries(HEADERS).filter(([key]) => key !== name));
      await expect(live(await site({ headers: rest }))).rejects.toThrow(
        new RegExp(`^the site answers: ${name} must say .*, got nothing$`),
      );
    },
  );

  it('live, fails on a weakened policy', async () => {
    for (const [name, value, message] of [
      [
        'content-security-policy',
        CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
        "content-security-policy must say script-src 'self' only",
      ],
      ['x-frame-options', 'SAMEORIGIN', 'x-frame-options must say DENY, got SAMEORIGIN'],
      [
        'strict-transport-security',
        'max-age=300',
        'strict-transport-security must say two years, got max-age=300',
      ],
    ] as const) {
      await expect(live(await site({ headers: { ...HEADERS, [name]: value } }))).rejects.toThrow(
        message,
      );
    }
  });

  it("live, fails when the site lets another site's page read it", async () => {
    await expect(
      live(await site({ headers: { ...HEADERS, 'access-control-allow-origin': '*' } })),
    ).rejects.toThrow('Access-Control-Allow-Origin is *, which admits every site');
    await expect(
      live(
        await site({
          headers: { ...HEADERS, 'access-control-allow-origin': 'https://another-site.example' },
        }),
      ),
    ).rejects.toThrow("the site answers another site's page");
  });

  it('live, fails when a bookmarked address does not open the app', async () => {
    await expect(live(await site({ pageFunction: false }))).rejects.toThrow(
      'a bookmarked address answers the app: expected HTTP 200, got 403',
    );
  });

  it('live, fails when a file that does not exist answers as the app', async () => {
    await expect(live(await site({ fallback: PAGE }))).rejects.toThrow(
      'a file that does not exist is not the app: it answered HTTP 200',
    );
  });

  it('live, fails when config.json is missing, is another one, or holds anything but the public settings', async () => {
    await expect(live(await site({ files: { '/index.html': PAGE } }))).rejects.toThrow(
      'config.json is the public settings the deploy wrote: expected HTTP 200, got 403',
    );
    const other = JSON.stringify({
      ...CONFIG,
      signIn: { ...CONFIG.signIn, clientId: 'the-iphone-apps-client' },
    });
    await expect(
      live(await site({ files: { '/index.html': PAGE, '/config.json': other } })),
    ).rejects.toThrow('the site serves another one');
    await expect(
      live(await site(), { config: { ...CONFIG, databaseUrl: 'postgres://example' } }),
    ).rejects.toThrow(`it may hold only ${WEB_CONFIG_KEYS.join(', ')}, not databaseUrl`);
    expect(Object.keys(CONFIG)).toEqual([...WEB_CONFIG_KEYS]);
  });

  it('live, fails when config.json signs in with anything but the user pool', async () => {
    // The dev sign-in lets anyone ask for a code that is printed in a log: never on a deployed site.
    for (const signIn of [
      { driver: 'dev' },
      { driver: 'cognito', region: 'us-east-1' },
      { ...CONFIG.signIn, clientSecret: 'never' },
      undefined,
    ]) {
      const config = { ...CONFIG, signIn };
      const files = { '/index.html': PAGE, '/config.json': JSON.stringify(config) };
      await expect(live(await site({ files }), { config })).rejects.toThrow(
        "signIn must be the user pool's public client (driver cognito, region, clientId), not",
      );
    }
  });

  it("live, fails when the page's policy would not let it reach the API it is told to call", async () => {
    const config = { ...CONFIG, apiBaseUrl: 'https://abc123.execute-api.us-east-1.amazonaws.com' };
    await expect(
      live(await site({ files: { '/index.html': PAGE, '/config.json': JSON.stringify(config) } }), {
        config,
      }),
    ).rejects.toThrow(
      "apiBaseUrl (https://abc123.execute-api.us-east-1.amazonaws.com) is not in the site's connect-src",
    );
  });
});

describe('node infra/src/deploy/smoke.ts --site', () => {
  const refusal = '<Error><Code>AccessDenied</Code></Error>';
  const bucket = (status: number) =>
    serve((_request, response) => {
      response.writeHead(status, { 'content-type': 'application/xml' });
      response.end(refusal);
    });

  it('before-upload exits 0 only when the bucket refuses a stranger', async () => {
    const closed = await cli(['--site', 'before-upload', '--bucket-url', await bucket(403)]);
    expect(closed).toEqual({
      status: 0,
      output: "smoke: the website bucket's own address refuses a stranger (403 AccessDenied)\n",
    });
    const open = await cli(['--site', 'before-upload', '--bucket-url', await bucket(200)]);
    expect(open.status).toBe(1);
    expect(open.output).toContain(
      "smoke: FAILED: the bucket's own address refuses a stranger (/): expected S3's 403 AccessDenied, got HTTP 200",
    );
  }, 30_000);

  it('live reads the config.json the deploy wrote, and fails when the site does not serve it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smoke-site-'));
    try {
      const config = join(dir, 'config.json');
      writeFileSync(config, JSON.stringify({ apiBaseUrl: 'https://api.example.com' }));
      // Nothing answers as the site: the bucket's refusal passes, the site's check fails.
      const run = await cli([
        '--site',
        'live',
        '--bucket-url',
        await bucket(403),
        '--site-url',
        await bucket(403),
        '--config',
        config,
      ]);
      expect(run.status).toBe(1);
      expect(run.output).toContain('smoke: FAILED: the site answers: expected HTTP 200, got 403');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('prints its usage for a stage it does not know or an argument it lacks', async () => {
    for (const args of [
      ['--site', 'later', '--bucket-url', 'http://127.0.0.1:9'],
      ['--site', 'before-upload'],
      ['--site', 'live', '--bucket-url', 'http://127.0.0.1:9', '--site-url', 'http://127.0.0.1:9'],
    ]) {
      const run = await cli(args);
      expect(run.status).toBe(2);
      expect(run.output).toContain('usage: node infra/src/deploy/smoke.ts');
    }
  }, 30_000);
});
