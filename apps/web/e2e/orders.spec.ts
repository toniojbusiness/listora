// Sold orders in a real browser, against the local stack's real API (docs/features/today.md, "Sold
// items"): packing and shipping from Today with one press each, taking either back, the same
// buttons on the sold item's page, and thirty orders on one page.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { askForTheCode } from './support/sign-in.ts';
import { requireStack, STACK_CONTROL_URL, STACK_EMAIL, STACK_ORIGIN } from './support/sites.ts';

interface SoldItem {
  readonly id: string;
  readonly saleId: string;
}

/** An item in bin B-12 that sold on eBay an hour ago (the stack's seed). */
async function seedSold(request: APIRequestContext): Promise<SoldItem> {
  const seeded = await request.post(`${STACK_CONTROL_URL}/today/sold-item`, { data: {} });
  expect(seeded.ok()).toBe(true);
  return (await seeded.json()) as SoldItem;
}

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
}

test.beforeEach(requireStack);

test('an order is packed, shipped, and taken back from Today, and its item leads with the same buttons', async ({
  page,
  request,
}) => {
  const sold = await seedSold(request);
  await signIn(page, request, '/today');
  const row = (list: string) =>
    page
      .getByRole('list', { name: list, exact: true })
      .getByRole('listitem')
      .filter({ has: page.locator(`a[href="/sales/${sold.saleId}"]`) });

  await expect(row('To Pack')).toContainText('Bin B-12');
  await row('To Pack')
    .getByRole('button', { name: /^Pack:/ })
    .click();
  await expect(row('To Ship')).toBeVisible();
  // Undo is offered at once, and puts it back where it was.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row('To Pack')).toBeVisible();

  await row('To Pack')
    .getByRole('button', { name: /^Already Shipped:/ })
    .click();
  await page.getByRole('button', { name: 'Show completed orders' }).click();
  await expect(row('Completed')).toContainText('Shipped');
  await row('Completed')
    .getByRole('button', { name: /^Undo shipped:/ })
    .click();
  await expect(row('To Pack')).toBeVisible();

  await page.goto(`${STACK_ORIGIN}/items/${sold.id}`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 }).first()).toHaveText('Order');
  await main.getByRole('button', { name: /^Pack:/ }).click();
  await expect(main).toContainText('Packed just now');
  await main.getByRole('button', { name: /^Already Shipped:/ }).click();
  await expect(main).toContainText('Shipped just now');
});

test('thirty orders are on one page, each with its own buttons, and none is wider than the page', async ({
  page,
  request,
}) => {
  for (let index = 0; index < 30; index += 1) await seedSold(request);
  // A pickup due back, so one of the day's cards is under the orders too.
  const pickup = await request.post(`${STACK_CONTROL_URL}/pickups/give-back`, { data: {} });
  expect(pickup.ok()).toBe(true);
  await signIn(page, request, '/today');
  const packs = page
    .getByRole('list', { name: 'To Pack', exact: true })
    .getByRole('button', { name: /^Pack:/ });
  await expect.poll(() => packs.count()).toBeGreaterThanOrEqual(30);
  await expect(page.getByRole('list', { name: 'What needs you', exact: true })).toBeVisible();
  for (const width of [1280, 820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const wider = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wider, `at ${String(width)} pixels`).toBeLessThanOrEqual(0);
  }
});
