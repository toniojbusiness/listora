// A long inventory (docs/features/inventory.md, "A long list"), in real browsers against the
// local stack's real API: more items load as she scrolls with no button to press, the page
// says how many are loaded and how many there are, Back from an item shows the same items at
// the same place with the same search and order, and items added meanwhile show when she comes
// back to the tab, with nothing she had loaded dropped. Every item is invented.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { askForTheCode } from './support/sign-in.ts';
import { requireStack, STACK_CONTROL_URL, STACK_EMAIL, STACK_ORIGIN } from './support/sites.ts';

/** A word no other item has: the stack keeps what the other tests and browsers seeded. */
function ownBrand(): string {
  return `Zest${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** Invented items of `brand`, written straight into the stack, each with a photo. */
async function seedMany(request: APIRequestContext, brand: string, count: number): Promise<void> {
  const answer = await request.post(`${STACK_CONTROL_URL}/items/many`, {
    data: { email: STACK_EMAIL, count, brand },
    timeout: 120_000,
  });
  expect(answer.ok(), await answer.text()).toBe(true);
}

/** Opens `path` signed out, and signs in through the screen with the code "from her email". */
async function signIn(page: Page, request: APIRequestContext, path: string): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await askForTheCode(page);
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
}

const scrolledTo = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

test.beforeEach(() => {
  requireStack();
});

test('a long inventory loads as she scrolls, says how many there are, and keeps her place', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const brand = ownBrand();
  await seedMany(request, brand, 150);
  const problems: string[] = [];
  page.on('pageerror', (error) => {
    problems.push(error.message);
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, request, `/items?q=${brand}&sort=price_low`);

  const items = page.getByRole('list', { name: 'Items' });
  await expect(page.getByText('48 of 150 items', { exact: true })).toBeVisible();
  await expect(items.getByRole('link')).toHaveCount(48);
  // No button: coming near the end of what is loaded is what loads more.
  await expect(page.getByRole('button', { name: 'Show more items' })).toHaveCount(0);
  await expect
    .poll(
      async () => {
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
        });
        return items.getByRole('link').count();
      },
      { timeout: 60_000 },
    )
    .toBe(150);
  await expect(page.getByText('150 items', { exact: true })).toBeVisible();

  // She opens an item far down and comes back with the browser's Back.
  const far = items.getByRole('link').nth(120);
  await far.scrollIntoViewIfNeeded();
  const title = (await far.textContent()) ?? '';
  const place = await scrolledTo(page);
  expect(place).toBeGreaterThan(1000);
  await far.click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await page.goBack();

  // The same items, at the same place, under the same search and order.
  await expect(page.getByText('150 items', { exact: true })).toBeVisible();
  await expect(items.getByRole('link')).toHaveCount(150);
  await expect.poll(() => scrolledTo(page)).toBeGreaterThan(place - 3);
  expect(await scrolledTo(page)).toBeLessThan(place + 3);
  await expect(items.getByRole('link', { name: title, exact: true })).toBeInViewport();
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(brand);
  await expect(page.getByRole('combobox', { name: 'Sort' })).toHaveValue('price_low');

  // Three more arrive meanwhile (an import, the iPad): back on the tab they are counted and
  // shown, and nothing she had loaded is dropped.
  // Everything coming back asked for has been answered: what follows is the tab's doing.
  await page.waitForLoadState('networkidle');
  await seedMany(request, brand, 3);
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await expect(page.getByText('153 items', { exact: true })).toBeVisible();
  await expect(items.getByRole('link')).toHaveCount(153);

  expect(problems).toEqual([]);
});
