// Today and Settings (web piece W8), through the screen, against the local stack's real API:
// Today's seeded pickup card opens that client's pickups; the profile saved; the listing layout
// saved; sign out. The app is the test build under the deployed site's headers, so everything
// here also runs under the content security policy.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

/** The stack's seller signed in as the web app's client: what the page itself is given. */
function webToken(): string {
  const token =
    process.env['LISTORA_E2E_WEB_ACCESS_TOKEN'] ?? process.env['LISTORA_E2E_ACCESS_TOKEN'];
  if (token === undefined) throw new Error('The local stack gave no seller token.');
  return token;
}

/** What the API answers the seller, read beside the page to compare the page's words with. */
async function apiGet<Body>(request: APIRequestContext, path: string): Promise<Body> {
  const answer = await request.get(`${STACK_API_URL}${path}`, {
    headers: { authorization: `Bearer ${webToken()}` },
  });
  expect(answer.status(), `GET ${path}`).toBe(200);
  return (await answer.json()) as Body;
}

/** Whatever the browser refused under the page's content security policy. */
function watchPolicy(page: Page): string[] {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) refused.push(message.text());
  });
  return refused;
}

/** Opens `path` signed out and signs in through the screen, with the code "from her email". */
async function signIn(page: Page, request: APIRequestContext, path: string): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByLabel('Code from the email')).toBeVisible();
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
}

interface TodayCard {
  kind: string;
  title: string;
  detail?: string;
  action: { label: string; clientId?: string };
  pickup?: { clientId: string; clientNumber: number };
}

test("Today is the first page, and the seeded pickup card opens that client's pickups", async ({
  page,
  request,
}) => {
  requireStack();
  const refused = watchPolicy(page);
  // A client whose pickup is past its 90 days, with two unsold items (packages/e2e, seed.ts).
  const seeded = await request.post(`${STACK_CONTROL_URL}/pickups/give-back`, { data: {} });
  expect(seeded.status()).toBe(201);
  const { client } = (await seeded.json()) as { client: { id: string; number: number } };

  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/today`)) asked.push(sent.url());
  });

  // The app's root opens Today.
  await signIn(page, request, '/');
  await expect(page).toHaveURL(`${STACK_ORIGIN}/today`);
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await expect(page).toHaveTitle('Today - Listora');

  // The card as the server wrote it, for this computer's time zone.
  const zone = await page.evaluate(() => new Intl.DateTimeFormat().resolvedOptions().timeZone);
  const today = await apiGet<{ cards: TodayCard[] }>(
    request,
    `/v1/today?timeZone=${encodeURIComponent(zone)}`,
  );
  const giveBack = today.cards.find(
    (card) => card.kind === 'give_back' && card.pickup?.clientId === client.id,
  );
  if (giveBack?.detail === undefined) throw new Error('The stack seeded no Give back card.');

  const card = page.getByRole('article', { name: giveBack.title });
  await expect(card).toBeVisible();
  // The server's sentence, word for word; the client by number; no day counted here.
  await expect(card.getByText(giveBack.detail, { exact: true })).toBeVisible();
  await expect(card.getByText(`Client ${String(client.number)}`, { exact: true })).toBeVisible();
  await expect(card.getByText(/^Due back [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/)).toBeVisible();
  await expect(page.getByText(/thing(s)? need(s)? you$/)).toBeVisible();
  // The page asked with the computer's time zone, which the server counts the days from.
  expect(asked.length).toBeGreaterThan(0);
  expect(new URL(asked[0] ?? '').searchParams.get('timeZone')).toBe(zone);

  const open = card.getByRole('link', { name: giveBack.action.label });
  await expect(open).toHaveAttribute('href', `/clients/${client.id}#pickups`);
  await open.click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/clients/${client.id}#pickups`);
  // Still inside the signed-in frame.
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();

  // The side list's row goes back to Today.
  await page
    .getByRole('navigation', { name: 'Listora' })
    .getByRole('link', { name: 'Today' })
    .click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/today`);
  await expect(card).toBeVisible();
  expect(refused).toEqual([]);
});

test('the profile is saved and still there after a reload', async ({ page, request }, testInfo) => {
  requireStack();
  const refused = watchPolicy(page);
  // Invented names, different for each browser so each run really changes something.
  const stamp = `${testInfo.project.name} ${String(Date.now())}`;
  const name = `Invented Seller ${stamp}`;
  const business = `Invented Closet ${stamp}`;

  await signIn(page, request, '/settings');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(main.getByText(STACK_EMAIL)).toBeVisible();
  await main.getByRole('link', { name: 'Edit profile' }).click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings/profile`);

  await expect(main.getByText('You sign in with this email.')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Save' })).toBeDisabled();
  await main.getByLabel('Your name').fill(`  ${name}  `);
  await main.getByLabel('Business name').fill(business);
  await main.getByRole('button', { name: 'Save' }).click();

  // Back on Settings, which leads with the saved name.
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings`);
  await expect(page.getByText('Profile saved')).toBeVisible();
  await expect(main.getByText(name, { exact: true })).toBeVisible();

  // The server holds it, trimmed.
  expect(await apiGet(request, '/v1/account/profile')).toMatchObject({
    email: STACK_EMAIL,
    displayName: name,
    businessName: business,
  });

  // A reload reads it again from the server.
  await page.reload();
  await expect(main.getByText(name, { exact: true })).toBeVisible();
  await main.getByRole('link', { name: 'Edit profile' }).click();
  await expect(main.getByLabel('Your name')).toHaveValue(name);
  await expect(main.getByLabel('Business name')).toHaveValue(business);

  // Emptying a name clears it: the business then leads.
  await main.getByLabel('Your name').fill('');
  await main.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings`);
  await expect(main.getByText(business, { exact: true })).toBeVisible();
  const cleared = await apiGet<{ displayName?: string }>(request, '/v1/account/profile');
  expect(cleared.displayName).toBeUndefined();
  expect(refused).toEqual([]);
});

interface DescriptionStyle {
  depop: string;
  depopIsDefault: boolean;
  layouts: { id: string; name: string; depop: string }[];
}

test('the listing layout is saved as her own words, then put back to the default', async ({
  page,
  request,
}, testInfo) => {
  requireStack();
  const refused = watchPolicy(page);
  const before = await apiGet<DescriptionStyle>(request, '/v1/account/description-style');
  const standard = before.layouts[0];
  if (standard === undefined) throw new Error('The API offers no layout to start from.');
  const own = `End every listing with the word ${testInfo.project.name}${String(Date.now())}.`;

  await signIn(page, request, '/settings');
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'Listing layout' }).click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings/listing-layout`);

  const text = main.getByLabel('Instructions');
  await expect(text).toHaveValue(before.depop);
  await expect(main.getByRole('button', { name: 'Save' })).toBeDisabled();

  // Her own words, typed at a keyboard.
  await text.fill(`${standard.depop}\n${own}  `);
  await expect(main.getByText('Your own words')).toBeVisible();
  await main.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings`);
  await expect(page.getByText('Listing layout saved')).toBeVisible();
  expect(await apiGet(request, '/v1/account/description-style')).toMatchObject({
    depop: `${standard.depop}\n${own}`,
    depopIsDefault: false,
  });

  // Opened again it shows what was saved; starting from Listora's layout goes back to it.
  await main.getByRole('link', { name: 'Listing layout' }).click();
  await expect(text).toHaveValue(`${standard.depop}\n${own}`);
  await main.getByRole('button', { name: `Use ${standard.name}` }).click();
  await expect(text).toHaveValue(standard.depop);
  await expect(main.getByText('Your own words')).toHaveCount(0);
  await main.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings`);
  expect(await apiGet(request, '/v1/account/description-style')).toMatchObject({
    depop: standard.depop,
    depopIsDefault: true,
  });
  expect(refused).toEqual([]);
});

test('the marketplaces are shown as the server says, with nothing to change them', async ({
  page,
  request,
}) => {
  requireStack();
  const { data } = await apiGet<{ data: { statusDisplay: { label: string } }[] }>(
    request,
    '/v1/connections',
  );
  const changes: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(STACK_API_URL) && !['GET', 'OPTIONS'].includes(sent.method())) {
      changes.push(`${sent.method()} ${new URL(sent.url()).pathname}`);
    }
  });

  await signIn(page, request, '/settings/marketplaces');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Marketplaces' })).toBeVisible();
  await expect(main.getByText('Marketplaces are linked on your iPad or iPhone')).toBeVisible();
  const cards = main.getByRole('list').last().getByRole('listitem');
  await expect(cards).toHaveCount(data.length);
  for (const [index, connection] of data.entries()) {
    await expect(cards.nth(index)).toContainText(connection.statusDisplay.label);
  }
  await expect(main.getByRole('button')).toHaveCount(0);
  // Apart from signing in, the page only read.
  expect(changes.filter((change) => !change.includes('/dev/auth'))).toEqual([]);
});

test('signed out, Settings is only the sign-in; Sign out in Settings keeps nothing, and Back shows the sign-in', async ({
  page,
  request,
}) => {
  requireStack();
  // Signed out, a deep link into Settings shows only the sign-in and asks the API nothing.
  const early: string[] = [];
  const watch = (sent: { url(): string }): void => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`)) early.push(sent.url());
  };
  page.on('request', watch);
  await page.goto(`${STACK_ORIGIN}/settings/profile`);
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Profile' })).toHaveCount(0);
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  expect(early).toEqual([]);
  page.off('request', watch);

  await signIn(page, request, '/today');
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Listora' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/settings`);
  const main = page.getByRole('main');
  await expect(main.getByText(STACK_EMAIL)).toBeVisible();
  expect(await page.evaluate(() => window.sessionStorage.length)).toBe(1);

  const afterSignOut: string[] = [];
  await main.getByRole('button', { name: 'Sign out' }).click();
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`)) afterSignOut.push(sent.url());
  });

  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('You are signed out.');
  await expect(page.getByRole('navigation', { name: 'Listora' })).toHaveCount(0);
  // Nothing is kept anywhere in the browser.
  expect(
    await page.evaluate(() => ({
      session: window.sessionStorage.length,
      local: window.localStorage.length,
      cookies: document.cookie,
    })),
  ).toEqual({ session: 0, local: 0, cookies: '' });

  // Back, Forward, and a reload show the sign-in on every address, and ask the API nothing.
  await page.goBack();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today' })).toHaveCount(0);
  await page.goForward();
  await expect(page.getByLabel('Email')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByText(STACK_EMAIL)).toHaveCount(0);
  expect(afterSignOut).toEqual([]);
});
