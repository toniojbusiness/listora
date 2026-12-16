// The checks that prove a visitor who is not signed in gets nothing (docs/features/web.md,
// "The checks that an anonymous visitor is refused").
import { expect, test, type Page } from '@playwright/test';

import { FakePool, signInOnPoolSite } from './support/pool.ts';
import {
  POOL,
  POOL_ENDPOINT,
  POOL_ORIGIN,
  requireStack,
  STACK_API_URL,
  STACK_ORIGIN,
} from './support/sites.ts';

const DEEP_LINKS = [
  '/',
  '/clients/00000000-0000-4000-8000-000000000001',
  '/items?search=JR044',
  '/money/statements/2026-11',
  '/backups',
  '/settings#profile',
];

/** Every request the page makes to an API, and what came back. */
function watchApi(page: Page, apiBaseUrl: string): { url: string; status: number | undefined }[] {
  const seen: { url: string; status: number | undefined }[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(apiBaseUrl)) seen.push({ url: request.url(), status: undefined });
  });
  page.on('response', (response) => {
    const entry = seen.findLast((request) => request.url === response.url());
    if (entry !== undefined) entry.status = response.status();
  });
  return seen;
}

async function expectOnlyTheSignIn(page: Page): Promise<void> {
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email me a code' })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('link')).toHaveCount(0);
}

for (const [site, origin, api] of [
  ['the stack site', STACK_ORIGIN, STACK_API_URL],
  ['the production build', POOL_ORIGIN, POOL.apiBaseUrl],
] as const) {
  test(`${site}: a deep link opened signed out shows only the sign-in, and no /v1 request is made`, async ({
    page,
  }) => {
    const requests = watchApi(page, api);
    for (const link of DEEP_LINKS) {
      await page.goto(`${origin}${link}`);
      await expectOnlyTheSignIn(page);
      // The address stays: signing in opens the page that was asked for.
      expect(page.url()).toBe(`${origin}${link}`);
    }
    // Not "no data came back": nothing was asked at all. No screen's code runs signed out.
    expect(requests).toEqual([]);
  });
}

test('the API itself refuses a request from the web origin that has no token', async ({
  request,
}) => {
  requireStack();
  for (const path of ['/v1/items', '/v1/clients', '/v1/account/profile']) {
    const response = await request.get(`${STACK_API_URL}${path}`, {
      headers: { origin: STACK_ORIGIN },
    });
    // The gate's own refusal, not a missing route or a server that is down.
    expect(response.status(), path).toBe(401);
    expect(response.headers()['www-authenticate'], path).toBe('Bearer');
    const body = (await response.json()) as { error?: { code?: string }; data?: unknown };
    expect(body.error?.code, path).toBe('unauthenticated');
    expect(body.data, path).toBeUndefined();
  }
});

test('after sign-out, Back shows the sign-in, nothing is kept, and the old refresh token is refused', async ({
  page,
  context,
}) => {
  const pool = new FakePool(page);
  await pool.install();
  await signInOnPoolSite(page, '/money');
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  await page.getByRole('link', { name: /Client 1/ }).click();
  await expect(page).toHaveURL(`${POOL_ORIGIN}/clients/client-1`);

  const kept = await page.evaluate(() => window.sessionStorage.getItem('listora.session'));
  const refreshToken = (JSON.parse(kept ?? '{}') as { refreshToken?: string }).refreshToken;
  expect(refreshToken).toBe('refresh-1');
  // The bearer is nowhere but the page's memory.
  expect(kept).not.toContain('eyJ');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expectOnlyTheSignIn(page);
  await expect(page.getByRole('status')).toHaveText('You are signed out.');

  // The pool was told, with the token this tab held.
  await expect
    .poll(() => pool.calls.at(-1))
    .toEqual({ operation: 'RevokeToken', body: { ClientId: POOL.clientId, Token: 'refresh-1' } });
  // What the API was asked before the sign-out, counted once the pool has heard of the
  // sign-out: the test hears of each request a moment after the page sends it, in the order
  // they were sent, and the client's page may still have been sending its own at the click.
  const requestsBefore = pool.apiRequests.length;

  // Back, Forward, and a reload: the addresses of the pages she had open show the sign-in only.
  await page.goBack();
  await expect(page).toHaveURL(`${POOL_ORIGIN}/money`);
  await expectOnlyTheSignIn(page);
  await page.goForward();
  await expect(page).toHaveURL(`${POOL_ORIGIN}/clients/client-1`);
  await expectOnlyTheSignIn(page);
  await page.reload();
  await expectOnlyTheSignIn(page);
  expect(pool.apiRequests.length).toBe(requestsBefore);

  // Nothing is left in the browser.
  const left = await page.evaluate(() => ({
    session: window.sessionStorage.length,
    local: window.localStorage.length,
    cookie: document.cookie,
  }));
  expect(left).toEqual({ session: 0, local: 0, cookie: '' });
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0);
  expect(
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
  ).toBe(0);

  // The old refresh token no longer renews anything.
  const refused = await page.evaluate(
    async ({ endpoint, clientId, token }) => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-amz-json-1.1',
          'x-amz-target': 'AWSCognitoIdentityProviderService.GetTokensFromRefreshToken',
        },
        body: JSON.stringify({ ClientId: clientId, RefreshToken: token }),
      });
      return { status: response.status, body: (await response.json()) as { __type?: string } };
    },
    { endpoint: POOL_ENDPOINT, clientId: POOL.clientId, token: 'refresh-1' },
  );
  expect(refused).toEqual({
    status: 400,
    body: { __type: 'NotAuthorizedException', message: 'NotAuthorizedException' },
  });
});
