// The web pass, part four (the web plan's piece W9, section 4.7): the checks that an anonymous
// caller is refused and that the page keeps what it must, over every screen of the app at once.
// The frame's own tests (anonymous.spec.ts, session.spec.ts) prove these on a few addresses and
// on the production build; this walks all of them against the local stack's real API.
//
// - Signed out, every screen's address shows only the sign-in, asks the API nothing, and shows
//   nothing of the shop (SEC-1).
// - The API refuses a request with no token from the web's own origin on every path the screens
//   read, with the gate's own answer, and lets no other origin read an answer (SEC-9, SEC-10).
// - Signed in, across every screen: each answer says not to be kept (SEC-12), the page talks
//   only to its own site and the API (SEC-16, SEC-18), nothing is kept but the tab's own
//   session (SEC-5, SEC-20), and the policy refuses nothing.
// - A sign-in from the web is refused the work only a device may do (SEC-13).
import { expect, test } from '@playwright/test';

import { requireStack, STACK_API_URL, STACK_ORIGIN } from '../support/sites.ts';
import { open, seedWorld, signIn, watchApi, watchPage } from './world.ts';

test.use({ timezoneId: 'UTC' });

/** The gate's own refusal: not a missing route, and not a server that is down. */
async function expectRefused(
  response: {
    status(): number;
    headers(): Record<string, string>;
    json(): Promise<unknown>;
  },
  what: string,
): Promise<void> {
  expect(response.status(), what).toBe(401);
  expect(response.headers()['www-authenticate'], what).toBe('Bearer');
  const body = (await response.json()) as { error?: { code?: string }; data?: unknown };
  expect(body.error?.code, what).toBe('unauthenticated');
  expect(body.data, what).toBeUndefined();
}

test('signed out, every screen is only the sign-in and asks the API nothing', async ({
  page,
  request,
}) => {
  const world = await seedWorld(request);
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(STACK_API_URL)) asked.push(`${sent.method()} ${sent.url()}`);
  });
  for (const screen of world.screens) {
    await page.goto(`${STACK_ORIGIN}${screen.path}`);
    await expect(page.getByLabel('Email'), screen.path).toBeVisible();
    await expect(page.getByRole('navigation'), screen.path).toHaveCount(0);
    // The one heading is the wordmark: no screen's heading, list, or figure is drawn.
    await expect(page.getByRole('heading'), screen.path).toHaveCount(1);
    await expect(page.getByRole('link'), screen.path).toHaveCount(0);
    // The address stays, so signing in opens the page that was asked for.
    expect(page.url()).toBe(`${STACK_ORIGIN}${screen.path}`);
  }
  // Not "no data came back": nothing was asked at all. No screen's code runs signed out.
  expect(asked).toEqual([]);
});

test('the API refuses every read the screens make when it carries no token, and lets no other origin read', async ({
  page,
  request,
  browserName,
}) => {
  requireStack();
  const world = await seedWorld(request);
  // What the screens ask: every `/v1` read of a walk through all of them.
  const calls = watchApi(page);
  watchPage(page, browserName);
  await signIn(page, request, '/today');
  for (const screen of world.screens) await open(page, screen.path);
  const reads = [
    ...new Set(
      calls.filter((call) => call.what.startsWith('GET ')).map((call) => call.what.slice(4)),
    ),
  ].sort();
  expect(reads.length).toBeGreaterThan(20);

  for (const path of reads) {
    // From the web's own origin, with no token: refused by the gate, readable by the page.
    const anonymous = await request.get(`${STACK_API_URL}${path}`, {
      headers: { origin: STACK_ORIGIN },
    });
    await expectRefused(anonymous, path);
    expect(anonymous.headers()['access-control-allow-origin'], path).toBe(STACK_ORIGIN);
    expect(anonymous.headers()['access-control-allow-credentials'], path).toBeUndefined();
    expect(anonymous.headers()['cache-control'], path).toBe('no-store');

    // A token that is not one: refused the same way.
    const forged = await request.get(`${STACK_API_URL}${path}`, {
      headers: { origin: STACK_ORIGIN, authorization: 'Bearer not-a-token' },
    });
    await expectRefused(forged, `${path} with a forged token`);

    // Another site's page: still refused, and given no leave to read even the refusal.
    const stranger = await request.get(`${STACK_API_URL}${path}`, {
      headers: { origin: 'https://not-listora.example' },
    });
    expect(stranger.status(), path).toBe(401);
    expect(stranger.headers()['access-control-allow-origin'], path).toBeUndefined();
    expect(stranger.headers()['access-control-allow-credentials'], path).toBeUndefined();
  }

  // A preflight from another site is given no leave either.
  const preflight = await request.fetch(`${STACK_API_URL}/v1/items`, {
    method: 'OPTIONS',
    headers: {
      origin: 'https://not-listora.example',
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization',
    },
  });
  expect(preflight.headers()['access-control-allow-origin']).toBeUndefined();
});

test('signed in, across every screen: answers are not kept, the page talks only to its own site and the API, and stores only its session', async ({
  page,
  request,
  context,
  browserName,
}) => {
  test.setTimeout(10 * 60_000);
  const world = await seedWorld(request);
  const problems = watchPage(page, browserName);
  const calls = watchApi(page);
  const hosts = new Set<string>();
  page.on('request', (sent) => {
    const url = new URL(sent.url());
    if (url.protocol === 'http:' || url.protocol === 'https:') hosts.add(url.origin);
  });
  let bearer = '';
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`)) {
      bearer = sent.headers()['authorization'] ?? bearer;
    }
  });

  await signIn(page, request, '/today');
  for (const screen of world.screens) await open(page, screen.path);

  // Every answer of the API says it must not be kept, and may not be read as another type.
  expect(calls.length).toBeGreaterThan(world.screens.length);
  for (const call of calls) {
    expect(call.headers['cache-control'], call.what).toBe('no-store');
    expect(call.headers['x-content-type-options'], call.what).toBe('nosniff');
  }
  // The page talked to its own site and to the API (which also serves the photos here), and to
  // no one else: no analytics, no font host, no embed.
  expect([...hosts].sort()).toEqual([STACK_API_URL, STACK_ORIGIN].sort());

  // Nothing is kept between visits, and of this visit only the tab's own session.
  const kept = await page.evaluate(async () => ({
    session: Object.keys(window.sessionStorage),
    local: window.localStorage.length,
    cookie: document.cookie,
    databases: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  expect(kept).toEqual({
    session: ['listora.session'],
    local: 0,
    cookie: '',
    databases: 0,
    caches: 0,
    workers: 0,
  });
  expect(await context.cookies()).toEqual([]);
  // (That the bearer itself is nowhere but the page's memory is proven on the production
  // build, in session.spec.ts and anonymous.spec.ts: this build's dev sign-in has no refresh
  // token, so it keeps its one session token in the tab.)
  expect(bearer).toMatch(/^Bearer .+/);

  // The work only a device may do is refused to this sign-in, which came from the web: a token
  // taken from a browser cannot run her shops or hand over a marketplace session.
  for (const [method, path] of [
    ['GET', '/v1/phone-runtime'],
    ['POST', '/v1/phone-runs'],
    ['GET', '/v1/phone-runs/wait'],
  ] as const) {
    const refused = await request.fetch(`${STACK_API_URL}${path}`, {
      method,
      headers: {
        origin: STACK_ORIGIN,
        authorization: bearer,
        'content-type': 'application/json',
        'idempotency-key': crypto.randomUUID(),
      },
      ...(method === 'POST' ? { data: {} } : {}),
    });
    expect(refused.status(), `${method} ${path}`).toBe(403);
    const body = (await refused.json()) as { error?: { code?: string } };
    expect(body.error?.code, `${method} ${path}`).toBe('forbidden');
  }

  expect(problems).toEqual([]);
});
