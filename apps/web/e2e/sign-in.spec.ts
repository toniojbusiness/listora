// Signing in through the screen against the local stack's real API (the dev sign-in), and the
// frame drawn from what the API answers.
import { expect, test } from '@playwright/test';

import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

test('sign in with the emailed code, see the clients, reload, and sign out', async ({
  page,
  request,
}) => {
  requireStack();
  // The stack's two invented clients (packages/e2e, control.ts).
  const seeded = await request.post(`${STACK_CONTROL_URL}/clients`, { data: {} });
  expect(seeded.ok()).toBe(true);
  const clients = (await seeded.json()) as { id: string; number: number; codeLetters: string }[];

  const answered: { path: string; status: number }[] = [];
  page.on('response', (response) => {
    if (response.url().startsWith(STACK_API_URL)) {
      answered.push({ path: new URL(response.url()).pathname, status: response.status() });
    }
  });

  await page.goto(`${STACK_ORIGIN}/clients/${clients[0]?.id ?? ''}`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByLabel('Code from the email')).toBeVisible();

  // What she reads from her email: the newest code the dev sign-in printed for her.
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };

  await page.getByLabel('Code from the email').fill('000000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('That sign-in code is not correct.');

  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();

  const side = page.getByRole('navigation', { name: 'Listora' });
  for (const client of clients) {
    // By its whole name: the stack may hold a Client 1 and a Client 10.
    const row = side.getByRole('link', { name: `Client ${String(client.number)}`, exact: true });
    await expect(row).toContainText(client.codeLetters);
    await expect(row).toHaveAttribute('href', `/clients/${client.id}`);
  }
  await expect(side.getByText(STACK_EMAIL)).toBeVisible();
  // Signed in, the API answered the page with data, readable across origins.
  expect(answered).toContainEqual({ path: '/v1/clients', status: 200 });

  await page.reload();
  await expect(side.getByRole('link', { name: 'Client 1', exact: true })).toBeVisible();

  await side.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('You are signed out.');
  expect(await page.evaluate(() => window.sessionStorage.length)).toBe(0);
});
