// Client updates in a real browser, against the local stack's real API (web W6): the seeded
// client who is due an update, the message as a text and as an email in the server's own words,
// Copy, the `mailto:` link's address and words, Mark as sent, Undo, and clients the profile gives
// no address for. Every person here is invented.
import { randomUUID } from 'node:crypto';

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

/** The seller's time zone in these tests: the page sends the browser's, and the test reads in it. */
const ZONE = 'America/New_York';
test.use({ timezoneId: ZONE });

interface Update {
  client: { id: string; number: number; name: string; codeLetters: string };
  due: { due: boolean; label: string };
  summary: string;
  channel?: string;
  text: string;
  email: { subject: string; body: string };
  facts: { owedEstimated: boolean };
  sent: { id: string; sentOn: string; via: string }[];
}

interface UpdateList {
  dueCount: number;
  data: { client: { id: string; number: number }; due: { label: string }; summary: string }[];
}

/** The seeded client who is due their weekly update (packages/e2e, `seedClientUpdate`). */
interface SeededUpdate {
  client: { id: string; number: number; name: string; codeLetters: string };
  phone: string;
  email: string;
  soldTitle: string;
}

/** The stack's seller, signed in as the web app, for what the test itself asks the API. */
function bearer(): Record<string, string> {
  const token = process.env['LISTORA_E2E_WEB_ACCESS_TOKEN'];
  if (token === undefined) throw new Error('The stack gave no web seller: run `npm run e2e:web`.');
  return { authorization: `Bearer ${token}` };
}

async function readUpdate(request: APIRequestContext, clientId: string): Promise<Update> {
  const answer = await request.get(`${STACK_API_URL}/v1/client-updates/${clientId}`, {
    params: { timeZone: ZONE },
    headers: bearer(),
  });
  expect(answer.status()).toBe(200);
  return (await answer.json()) as Update;
}

async function readList(request: APIRequestContext): Promise<UpdateList> {
  const answer = await request.get(`${STACK_API_URL}/v1/client-updates`, {
    params: { timeZone: ZONE },
    headers: bearer(),
  });
  expect(answer.status()).toBe(200);
  return (await answer.json()) as UpdateList;
}

/** A client of the test's own, with letters no other client of the stack has. */
async function addClient(
  request: APIRequestContext,
  details: { name: string; phone?: string; email?: string },
): Promise<{ id: string; number: number }> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
    const answer = await request.post(`${STACK_API_URL}/v1/clients`, {
      headers: { ...bearer(), 'idempotency-key': randomUUID() },
      data: { ...details, codeLetters: `Q${letter()}${letter()}`, updateCadence: 'weekly' },
    });
    if (answer.status() === 201) return (await answer.json()) as { id: string; number: number };
    // Letters another client has: try others.
    expect(answer.status()).toBe(409);
  }
  throw new Error('no free code letters');
}

/** A day as the screens write it: `2026-12-04` as "Dec 4". */
function shortDay(day: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** What the page did that it should not have: a broken content security policy, an error. */
function watchPage(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/**
 * Keeps what the page copies, where the test can read it in any browser. Headless Chromium asks
 * before a page may write to the clipboard, which a seller's own Chrome does not do for a button
 * she pressed, so the test answers yes for it.
 */
async function watchClipboard(page: Page): Promise<() => Promise<string[]>> {
  const context = page.context();
  if (context.browser()?.browserType().name() === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: STACK_ORIGIN });
  }
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { copiedByTheTest: string[] }).copiedByTheTest = copied;
    const write = navigator.clipboard.writeText.bind(navigator.clipboard);
    navigator.clipboard.writeText = async (text: string) => {
      await write(text);
      // Only what the browser really took is counted as copied.
      copied.push(text);
    };
  });
  return () =>
    page.evaluate(() => (window as unknown as { copiedByTheTest: string[] }).copiedByTheTest);
}

/** Signs in through the screen at `path`, with the code the dev sign-in "emailed". */
async function signInAt(page: Page, request: APIRequestContext, path: string): Promise<void> {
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

let problems: string[];

test.beforeEach(({ page }) => {
  requireStack();
  problems = watchPage(page);
});

test.afterEach(() => {
  expect(problems).toEqual([]);
});

test('the seeded due client: the update as a text and an email, Copy, Mark as sent, and Undo', async ({
  page,
  request,
  browserName,
}) => {
  const seeded = await request.post(`${STACK_CONTROL_URL}/client-updates/client`, { data: {} });
  expect(seeded.status()).toBe(201);
  const { client, phone, email, soldTitle } = (await seeded.json()) as SeededUpdate;
  const written = await readUpdate(request, client.id);
  expect(written.due.due).toBe(true);
  expect(written.text).toContain(soldTitle);
  const list = await readList(request);

  const copied = await watchClipboard(page);
  const changes: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`) && sent.method() !== 'GET') {
      changes.push(`${sent.method()} ${new URL(sent.url()).pathname}`);
    }
  });

  // The list: who is due, in the server's count, order, and words.
  await signInAt(page, request, '/updates');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Client updates' })).toBeVisible();
  await expect(
    main.getByRole('heading', {
      name:
        list.dueCount === 1
          ? '1 client is due an update'
          : `${String(list.dueCount)} clients are due an update`,
    }),
  ).toBeVisible();
  const rows = main.getByRole('list', { name: 'Client updates' }).getByRole('listitem');
  await expect(rows).toHaveCount(list.data.length);
  expect(await rows.getByRole('link').allTextContents()).toEqual(
    list.data.map((row) => `Client ${String(row.client.number)}`),
  );
  const row = rows.filter({
    has: page.getByRole('link', { name: `Client ${String(client.number)}`, exact: true }),
  });
  await expect(row).toContainText(written.summary);
  await expect(row).toContainText(written.due.label);
  await expect(row).toContainText(client.codeLetters);
  // A list tells clients apart by number: no name, phone number, or email address.
  await expect(row).not.toContainText(client.name);
  await row.getByRole('link').click();

  // The update: addressed to the client, in the words the server wrote, as a text first.
  await expect(page).toHaveURL(`${STACK_ORIGIN}/updates/${client.id}`);
  await expect(
    main.getByRole('heading', {
      level: 1,
      name: `Client ${String(client.number)} - ${client.name} - ${client.codeLetters}`,
    }),
  ).toBeVisible();
  await expect(main.getByText(written.due.label, { exact: true })).toBeVisible();
  await expect(main.getByText('Weekly', { exact: true })).toBeVisible();
  // The seeded sale is on estimated fees, and the words say "about".
  expect(written.facts.owedEstimated).toBe(true);
  await expect(main.getByText('Their share is an estimate for now')).toBeVisible();
  await expect(main.getByRole('radio', { name: 'Text' })).toBeChecked();
  await expect(main.getByText(`To: ${phone}`)).toBeVisible();
  await expect(main.getByText('Subject:')).toHaveCount(0);
  const words = main.locator('.cu-words');
  expect(await words.textContent()).toBe(written.text);
  // A browser cannot open a text: nothing offers to.
  await expect(main.getByRole('link', { name: 'Open email' })).toHaveCount(0);
  await expect(main.getByText(`wherever you text ${phone} from`)).toBeVisible();

  // Copy: the words shown, whole.
  await main.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByText("Copied. Once you've sent it, press Mark as sent.")).toBeVisible();
  expect(await copied()).toEqual([written.text]);
  if (browserName === 'chromium') {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(written.text);
  }

  // As an email: its subject and its words, and the choice is kept as the client's way.
  await main.getByRole('radio', { name: 'Email' }).check();
  await expect(main.getByText(`To: ${email}`)).toBeVisible();
  await expect(main.getByText(`Subject: ${written.email.subject}`)).toBeVisible();
  expect(await words.textContent()).toBe(written.email.body);
  await expect.poll(async () => (await readUpdate(request, client.id)).channel).toBe('email');
  await main.getByRole('button', { name: 'Copy' }).click();
  await expect.poll(copied).toEqual([written.text, written.email.body]);

  // The link opens the mail program with the email written, to the client and nobody else.
  const open = main.getByRole('link', { name: 'Open email' });
  const href = (await open.getAttribute('href')) ?? '';
  expect(href.startsWith(`mailto:${email}?subject=`)).toBe(true);
  await expect(open).not.toHaveAttribute('target');
  const link = new URL(href);
  expect(link.protocol).toBe('mailto:');
  expect(link.pathname).toBe(email);
  expect([...link.searchParams.keys()]).toEqual(['subject', 'body']);
  expect(link.searchParams.get('subject')).toBe(written.email.subject);
  expect(link.searchParams.get('body')).toBe(written.email.body.replaceAll('\n', '\r\n'));

  // Mark as sent: on the log for today, the way a copied update is, and no longer due.
  expect(written.sent.map((sent) => sent.via)).toEqual(['text']);
  const before = `Sent ${shortDay(written.sent[0]?.sentOn ?? '')} by text`;
  await expect(main.getByText(before, { exact: true })).toBeVisible();
  await main.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText('Marked as sent today.')).toBeVisible();
  const marked = await readUpdate(request, client.id);
  expect(marked.sent.map((sent) => sent.via)).toEqual(['other', 'text']);
  expect(marked.due.due).toBe(false);
  const latest = `Sent ${shortDay(marked.sent[0]?.sentOn ?? '')} another way`;
  await expect(main.getByText(latest, { exact: true })).toBeVisible();
  await expect(main.getByText(before, { exact: true })).toBeVisible();
  await expect(main.getByText(marked.due.label, { exact: true })).toBeVisible();
  await expect(main.getByText(written.due.label, { exact: true })).toHaveCount(0);

  // Undo, on the latest line only: off the log, and due again as if it never went.
  const undo = main.getByRole('button', { name: /^Undo/ });
  await expect(undo).toHaveCount(1);
  await expect(undo).toHaveAccessibleName(`Undo: take ${latest} off the log`);
  await undo.click();
  await expect(main.getByText(latest, { exact: true })).toHaveCount(0);
  await expect(main.getByText(written.due.label, { exact: true })).toBeVisible();
  await expect(main.getByText(before, { exact: true })).toBeVisible();
  const undone = await readUpdate(request, client.id);
  expect(undone.sent.map((sent) => sent.id)).toEqual(written.sent.map((sent) => sent.id));
  expect(undone.due).toEqual(written.due);

  expect(changes).toEqual([
    `PUT /v1/client-updates/${client.id}/channel`,
    `POST /v1/client-updates/${client.id}/sent`,
    `DELETE /v1/client-updates/${client.id}/sent/${marked.sent[0]?.id ?? ''}`,
  ]);

  // Nothing of the client is kept by the browser: not their name, number, or address, nor the
  // words (the tab keeps only what the sign-in needs).
  const kept = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: JSON.stringify(Object.entries(window.sessionStorage)),
    cookies: document.cookie,
  }));
  expect(kept.local).toBe(0);
  expect(kept.cookies).toBe('');
  for (const secret of [client.name, phone, email, soldTitle]) {
    expect(kept.session).not.toContain(secret);
  }

  // Back up to the list, by the page's own way back.
  await main.getByRole('link', { name: 'Client updates' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Client updates' })).toBeVisible();
});

test('opening the email hands it to the mail program and says to mark it as sent', async ({
  page,
  request,
}) => {
  const seeded = await request.post(`${STACK_CONTROL_URL}/client-updates/client`, { data: {} });
  const { client } = (await seeded.json()) as SeededUpdate;
  await signInAt(page, request, `/updates/${client.id}`);
  const main = page.getByRole('main');
  await main.getByRole('radio', { name: 'Email' }).check();
  await main.getByRole('link', { name: 'Open email' }).click();
  await expect(
    page.getByText("Opened in your mail program. Once it's sent, press Mark as sent."),
  ).toBeVisible();
  // The page stays where it was: opening is not sending, and nothing is logged.
  await expect(page).toHaveURL(`${STACK_ORIGIN}/updates/${client.id}`);
  await expect(main.getByRole('button', { name: 'Mark as sent' })).toBeVisible();
  expect((await readUpdate(request, client.id)).sent.map((sent) => sent.via)).toEqual(['text']);
});

test('a client with no email, and one with no phone number or email either', async ({
  page,
  request,
}) => {
  const phone = '+1 555 010 0177';
  const texted = await addClient(request, { name: 'Invented Rowan Vale', phone });
  const unreachable = await addClient(request, { name: 'Invented Ines Marsh' });
  const written = await readUpdate(request, texted.id);
  expect(written.channel).toBe('text');
  const copied = await watchClipboard(page);
  const changes: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`) && sent.method() !== 'GET') {
      changes.push(sent.method());
    }
  });

  await signInAt(page, request, `/updates/${texted.id}`);
  const main = page.getByRole('main');
  const label = `Client ${String(texted.number)}`;
  // A client with no item is never due; the server says so.
  await expect(main.getByText(written.due.label, { exact: true })).toBeVisible();
  await expect(main.getByText(`To: ${phone}`)).toBeVisible();
  await expect(main.getByText('No update sent yet.')).toBeVisible();
  await expect(main.getByRole('button', { name: /^Undo/ })).toHaveCount(0);

  // The email can be read and copied, but there is nobody to address it to.
  await main.getByRole('radio', { name: 'Email' }).check();
  await expect(
    main.getByText(`${label} has no email address. Add one on their profile to email them.`),
  ).toBeVisible();
  await expect(main.getByText('To:')).toHaveCount(0);
  await expect(main.getByText(`Subject: ${written.email.subject}`)).toBeVisible();
  expect(await main.locator('.cu-words').textContent()).toBe(written.email.body);
  await expect(main.getByRole('link', { name: 'Open email' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Open email' })).toBeDisabled();
  await expect(main.getByRole('link', { name: `Open ${label}'s page` })).toHaveAttribute(
    'href',
    `/clients/${texted.id}`,
  );
  await main.getByRole('button', { name: 'Copy' }).click();
  await expect.poll(copied).toEqual([written.email.body]);
  // A way the profile has no address for is not kept (the server would refuse it), and the
  // client's way is still a text.
  expect(changes).toEqual([]);
  expect((await readUpdate(request, texted.id)).channel).toBe('text');

  // Neither a phone number nor an email address: only a copy, which can still be marked as sent.
  const bare = await readUpdate(request, unreachable.id);
  expect(bare.channel).toBeUndefined();
  await page.goto(`${STACK_ORIGIN}/updates/${unreachable.id}`);
  const other = `Client ${String(unreachable.number)}`;
  await expect(
    main.getByText(`${other} has no phone number. Add one on their profile to text them.`),
  ).toBeVisible();
  await expect(main.getByText('To:')).toHaveCount(0);
  await main.getByRole('radio', { name: 'Email' }).check();
  await expect(
    main.getByText(`${other} has no email address. Add one on their profile to email them.`),
  ).toBeVisible();
  await expect(main.getByRole('button', { name: 'Open email' })).toBeDisabled();
  await main.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(page.getByText('Marked as sent today.')).toBeVisible();
  expect((await readUpdate(request, unreachable.id)).sent.map((sent) => sent.via)).toEqual([
    'other',
  ]);
});

test('an update opened signed out shows only the sign-in, and asks the API nothing', async ({
  page,
  request,
}) => {
  const seeded = await request.post(`${STACK_CONTROL_URL}/client-updates/client`, { data: {} });
  const { client, email, phone } = (await seeded.json()) as SeededUpdate;
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(STACK_API_URL)) asked.push(sent.url());
  });
  for (const path of ['/updates', `/updates/${client.id}`]) {
    await page.goto(`${STACK_ORIGIN}${path}`);
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    for (const secret of [client.name, email, phone]) {
      expect(await page.content()).not.toContain(secret);
    }
  }
  expect(asked).toEqual([]);
  // The API itself refuses the same reads with no token, to this page's origin too.
  for (const path of ['/v1/client-updates', `/v1/client-updates/${client.id}`]) {
    const refused = await request.get(`${STACK_API_URL}${path}`, {
      params: { timeZone: ZONE },
      headers: { origin: STACK_ORIGIN },
    });
    expect(refused.status()).toBe(401);
    expect(refused.headers()['www-authenticate']).toBe('Bearer');
  }
});
