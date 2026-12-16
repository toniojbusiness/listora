// The session in a real browser, on the production build under the deployed site's headers:
// the code sign-in against a pool, a token that runs out, the idle sign-out, a reload, and
// "too many requests" in words.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  FakePool,
  NO_SCREEN_PATH,
  POOL_CODE,
  POOL_EMAIL,
  apiError,
  signInOnPoolSite,
  standInAnswer,
} from './support/pool.ts';
import { askForTheCode } from './support/sign-in.ts';
import { POOL, POOL_ENDPOINT, POOL_ORIGIN } from './support/sites.ts';

const MINUTE = 60_000;

/** Fails the test if the page breaks its own content security policy or throws. */
function watchPage(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/** Makes the page ask for its clients again, as coming back to the tab does. */
async function comeBackToTheTab(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
}

let pool: FakePool;
let problems: string[];

test.beforeEach(async ({ page }) => {
  problems = watchPage(page);
  // The page's clock is the test's, so a token can run out and the idle time can pass.
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  pool = new FakePool(page);
  await pool.install();
});

test.afterEach(() => {
  expect(problems).toEqual([]);
});

test('signing in with the emailed code, on the production build under its headers', async ({
  page,
}) => {
  // The frame's own tests open an address no screen has, so the requests counted are the frame's.
  const response = await page.goto(`${POOL_ORIGIN}${NO_SCREEN_PATH}`);
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toBe(
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; " +
      `img-src 'self' blob: ${POOL.photoBaseUrl}; ` +
      `connect-src 'self' ${POOL.apiBaseUrl} ${POOL_ENDPOINT.slice(0, -1)} ${POOL.photoBaseUrl}; ` +
      "worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; " +
      "frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'",
  );
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['cross-origin-opener-policy']).toBe('same-origin');
  expect(headers['permissions-policy']).toBe(
    'camera=(), microphone=(), geolocation=(), payment=()',
  );

  await page.getByLabel('Email').fill(`  ${POOL_EMAIL.toUpperCase()} `);
  await askForTheCode(page);
  await expect(
    page.getByText(`If ${POOL_EMAIL} can sign in to Listora, a code is on its way to that inbox.`),
  ).toBeVisible();

  await page.getByLabel('Code from the email').fill('000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    "That code isn't right. Check the email and try again.",
  );
  // The browser reports the refused code as a console error; that one is the test's own doing.
  problems.splice(0);

  await page.getByLabel('Code from the email').fill(POOL_CODE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  const side = page.getByRole('navigation', { name: 'Listora' });
  await expect(side.getByRole('link', { name: /Client 1/ })).toContainText('JR');
  await expect(side.getByText(POOL_EMAIL)).toBeVisible();
  // The address she asked for before signing in.
  await expect(page).toHaveURL(`${POOL_ORIGIN}${NO_SCREEN_PATH}`);

  expect(pool.operations).toEqual([
    'InitiateAuth',
    'RespondToAuthChallenge',
    'RespondToAuthChallenge',
  ]);
  expect(pool.calls[0]?.body).toEqual({
    AuthFlow: 'USER_AUTH',
    ClientId: POOL.clientId,
    AuthParameters: { USERNAME: POOL_EMAIL, PREFERRED_CHALLENGE: 'EMAIL_OTP' },
  });
  expect(pool.apiRequests.map((request) => request.what)).toEqual(['GET /v1/clients']);
});

test('the sign-in page and the frame pass an accessibility scan', async ({ page }) => {
  await page.goto(`${POOL_ORIGIN}${NO_SCREEN_PATH}`);
  await expect(page.getByLabel('Email')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await signInOnPoolSite(page);
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('a token that ran out is renewed, and the refresh token it used stops working', async ({
  page,
}) => {
  await signInOnPoolSite(page);
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  const first = pool.apiRequests.at(-1)?.bearer;

  // The token lasts 15 minutes here. Just before its end the page renews it before asking.
  await page.clock.fastForward(14 * MINUTE + 30_000);
  await page.keyboard.press('Shift');
  await comeBackToTheTab(page);
  await expect.poll(() => pool.operations.at(-1)).toBe('GetTokensFromRefreshToken');
  await expect.poll(() => pool.apiRequests.length).toBe(2);
  expect(pool.apiRequests.at(-1)?.bearer).not.toBe(first);
  expect(pool.calls.at(-1)?.body).toEqual({ ClientId: POOL.clientId, RefreshToken: 'refresh-1' });
  expect([...pool.live]).toEqual(['refresh-2']);
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();

  // A bearer the API refuses although the page thought it good is renewed once and sent again:
  // the page finds out from the 401, and she sees nothing of it.
  pool.refuseCurrentBearer();
  await comeBackToTheTab(page);
  await expect.poll(() => pool.apiRequests.length).toBe(4);
  expect(pool.operations.at(-1)).toBe('GetTokensFromRefreshToken');
  expect(pool.apiRequests.at(-2)?.bearer).not.toBe(pool.apiRequests.at(-1)?.bearer);
  expect([...pool.live]).toEqual(['refresh-3']);
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The browser reports the 401 as a console error; that one is the test's own doing.
  problems.splice(0);
});

test('a reload keeps the session; the bearer is never written anywhere', async ({ page }) => {
  await signInOnPoolSite(page);
  await page.reload();
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  // No code was asked for again: the kept refresh token was renewed.
  expect(pool.operations).toEqual([
    'InitiateAuth',
    'RespondToAuthChallenge',
    'GetTokensFromRefreshToken',
  ]);
  const kept = await page.evaluate(() => ({
    keys: Object.keys(window.sessionStorage),
    session: window.sessionStorage.getItem('listora.session') ?? '',
    local: window.localStorage.length,
  }));
  expect(kept.keys).toEqual(['listora.session']);
  expect(JSON.parse(kept.session)).toMatchObject({ refreshToken: 'refresh-2' });
  expect(kept.local).toBe(0);
  for (const { bearer } of pool.apiRequests) {
    expect(kept.session).not.toContain(bearer ?? 'no bearer');
  }
});

test('thirty minutes without use signs out, says why, and revokes the token', async ({ page }) => {
  await signInOnPoolSite(page);
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  await page.clock.fastForward(29 * MINUTE);
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
  await page.clock.fastForward(MINUTE + 15_000);
  await expect(page.getByRole('status')).toHaveText(
    'You were signed out because Listora was not used for 30 minutes.',
  );
  await expect(page.getByRole('navigation')).toHaveCount(0);
  expect(pool.operations.at(-1)).toBe('RevokeToken');
  expect(await page.evaluate(() => window.sessionStorage.length)).toBe(0);
});

test('"too many requests" is shown in words with the wait, and Try again works', async ({
  page,
}) => {
  pool.apiAnswer = () =>
    apiError(429, 'rate_limited', 'Too many requests. Try again in a moment.', {
      retryAfterSeconds: 30,
    });
  await signInOnPoolSite(page);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Too many requests. Try again in a moment.');
  await expect(alert).toContainText('You can try again in 30 seconds.');
  await expect(alert).not.toContainText('429');
  // The page does not hammer: it asked once and waits for her.
  expect(pool.apiRequests).toHaveLength(1);

  pool.apiAnswer = standInAnswer;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  // The browser reports a failed request as a console error; that one is the test's own doing.
  problems.splice(0);
});

test('with no connection the page says so and stays signed in', async ({ page, context }) => {
  await signInOnPoolSite(page);
  await expect(page.getByRole('link', { name: /Client 1/ })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText('No internet connection.')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('No internet connection.')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
});
