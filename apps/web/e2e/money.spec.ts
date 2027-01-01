// Money, against the local stack's real API and its seeded sale (docs/features/consignment.md):
// a client's item that sold on Poshmark, its fees an estimate until the site's payout is typed.
// Every amount on the page is one the API answered: the tests read the API's answers and look
// for those figures, and nothing is computed in the browser.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { typeRemove } from './support/removal.ts';
import { askForTheCode } from './support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

interface SeededSale {
  readonly client: { id: string; number: number; name: string; codeLetters: string };
  readonly item: { id: string; sku: string; clientCode: string };
  readonly saleId: string;
  readonly salePriceCents: number;
}

interface Money {
  readonly amountCents: number;
  readonly currency: string;
}

/** An amount as the page writes it: `$36.00`. */
const dollars = (money: Money): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: money.currency }).format(
    money.amountCents / 100,
  );

/** Signs in through the screen, as she does: the code is read from where the stack "emailed" it. */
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

/** What the page's policy refused, and what the page logged as an error: both must stay empty. */
function watchPage(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  return problems;
}

/** What an accessibility scan of the page finds (WCAG 2.2 A and AA, and best practices). */
async function scan(page: Page): Promise<string[]> {
  // What moves (a dialog opening, a toast) is scanned once it has settled.
  await page.evaluate(async () => {
    const moving = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(moving.map((animation) => animation.finished));
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return results.violations.map(
    (violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(' | ')}`,
  );
}

/** Whether the page is wider than its window, so that it would scroll sideways. */
const overflows = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

/** Every answer of the API to the page for `path`, as they arrive. */
function answers<Body>(page: Page, path: string): Body[] {
  const seen: Body[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (!response.url().startsWith(STACK_API_URL) || url.pathname !== path) return;
    if (response.request().method() !== 'GET' || !response.ok()) return;
    void response.json().then((body: Body) => seen.push(body));
  });
  return seen;
}

test('a signed-out visitor to a statement gets only the sign-in, and the API is asked nothing', async ({
  page,
}) => {
  requireStack();
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(STACK_API_URL)) asked.push(sent.url());
  });
  for (const path of [
    '/money',
    '/money/supplies',
    '/money/statements/00000000-0000-4000-8000-000000000000_2026-12',
  ]) {
    await page.goto(`${STACK_ORIGIN}${path}`);
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByText('Money', { exact: true })).toHaveCount(0);
  }
  expect(asked).toEqual([]);
});

test('the seeded sale: the payout typed, the split final, a changed statement refused and read again, marked paid, and undone', async ({
  page,
  request,
}) => {
  requireStack();
  const seeded = await request.post(`${STACK_CONTROL_URL}/consignment/sale`, { data: {} });
  expect(seeded.ok()).toBe(true);
  const sale = (await seeded.json()) as SeededSale;
  const clientLabel = `Client ${String(sale.client.number)}`;

  const problems = watchPage(page);
  // The page's own bearer, to change the sale behind its back as the iPad would.
  let bearer = '';
  const payments: { status: number; key: string | undefined }[] = [];
  page.on('response', (response) => {
    const sent = response.request();
    if (!response.url().startsWith(STACK_API_URL)) return;
    bearer = sent.headers()['authorization'] ?? bearer;
    if (sent.method() === 'POST' && new URL(response.url()).pathname.endsWith('/payout')) {
      payments.push({ status: response.status(), key: sent.headers()['idempotency-key'] });
    }
  });

  await signIn(page, request, '/money');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Money' })).toBeVisible();

  // Payday: the client by number, waiting for the site's payout. The estimate marks take-home.
  const payday = main.getByRole('region', { name: 'Payday' });
  const row = payday.getByRole('listitem').filter({ hasText: clientLabel });
  await expect(row).toContainText(`${sale.client.name} · Venmo @mo-vance`);
  await expect(row).toContainText('1 estimated');
  await expect(main.getByText('Take-home (estimated)')).toBeVisible();
  expect(await scan(page)).toEqual([]);

  await row.getByRole('link', { name: clientLabel, exact: true }).click();
  await expect(
    main.getByRole('heading', {
      level: 1,
      name: `${clientLabel} - ${sale.client.name} - ${sale.client.codeLetters}`,
    }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/money/statements/${sale.client.id}_\\d{4}-\\d{2}$`));

  // The server's reason shows, and the statement cannot be marked paid while it stands.
  await expect(main.getByText('Not ready to pay')).toBeVisible();
  await expect(main.getByRole('button', { name: /Mark paid/ })).toHaveCount(0);
  const items = main.getByRole('region', { name: 'Items' });
  await expect(items.getByText(sale.item.clientCode)).toBeVisible();
  await expect(items.getByText('Estimated fees')).toBeVisible();
  await expect(items.getByText(/^Sold .+ on Poshmark$/)).toBeVisible();
  expect(await scan(page)).toEqual([]);

  // Type the payout Poshmark showed: $80.00 of the $100.00 sale. The split is final.
  await items.getByRole('button', { name: 'Type the payout Poshmark showed' }).click();
  const payout = page.getByRole('dialog', { name: "Site's payout" });
  await payout.getByLabel('Payout Poshmark showed').fill('80');
  expect(await scan(page)).toEqual([]);
  await payout.getByRole('button', { name: 'Save payout' }).click();
  await expect(payout).toBeHidden();
  await expect(items.getByText('Estimated fees')).toHaveCount(0);
  await expect(main.getByText('Not ready to pay')).toHaveCount(0);
  await expect(
    items.getByText(
      'Sold for $100.00. $80.00 left to share after fees and shipping. You keep $48.00.',
    ),
  ).toBeVisible();
  await expect(items.getByText("Client's 40%")).toBeVisible();

  // Mark paid shows the total. Meanwhile the payout is corrected elsewhere (as on the iPad).
  await main.getByRole('button', { name: 'Mark paid · $32.00' }).click();
  const pay = page.getByRole('dialog', { name: 'Mark paid' });
  await expect(pay.getByText('Venmo @mo-vance')).toBeVisible();
  await expect(
    pay.getByText(`Listora moves no money. Pay ${sale.client.name} yourself, then mark it here.`),
  ).toBeVisible();
  const timeZone = await page.evaluate(() => new Intl.DateTimeFormat().resolvedOptions().timeZone);
  const changed = await request.put(
    `${STACK_API_URL}/v1/consignment/sales/${sale.saleId}/site-payout`,
    {
      params: { timeZone },
      headers: { authorization: bearer },
      data: { payout: { amountCents: 90_00, currency: 'USD' } },
    },
  );
  expect(changed.ok()).toBe(true);

  // The total shown is no longer the statement's: refused, nothing paid, read again.
  await pay.getByRole('button', { name: 'Mark paid' }).click();
  await expect(pay.getByRole('alert')).toContainText('Not marked paid');
  await expect(pay.getByText('$36.00', { exact: true })).toBeVisible();
  // The refusal in the dialog, and the page behind it, read well too.
  expect(await scan(page)).toEqual([]);
  await expect(pay.getByText('$32.00', { exact: true })).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Payout' })).toHaveCount(0);

  // The new total, as shown, is paid.
  await pay.getByRole('button', { name: 'Mark paid' }).click();
  await expect(pay).toBeHidden();
  const paid = main.getByRole('region', { name: 'Payout' });
  await expect(paid).toContainText('$36.00');
  expect(await scan(page)).toEqual([]);
  await expect(paid).toContainText('Venmo @mo-vance');
  await expect(main.getByRole('button', { name: /Mark paid/ })).toHaveCount(0);
  await expect(items.getByRole('button', { name: /Type the payout/ })).toHaveCount(0);
  // The $32.00 shown first was refused by the server and the $36.00 shown next was accepted:
  // the amount paid is always the amount shown.
  expect(payments.map(({ status }) => status)).toEqual([409, 201]);
  // A changed payment is a new one: it does not reuse the refused one's key.
  expect(payments[0]?.key).toBeTruthy();
  expect(payments[1]?.key).not.toBe(payments[0]?.key);

  // Undo asks first; "Keep it paid" changes nothing; then, with the word typed, the statement
  // is open again.
  await paid.getByRole('button', { name: 'Undo payout' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Undo this payout?' });
  await expect(ask.getByRole('button', { name: 'Undo payout' })).toBeDisabled();
  await ask.getByRole('button', { name: 'Keep it paid' }).click();
  await expect(paid).toBeVisible();
  await paid.getByRole('button', { name: 'Undo payout' }).click();
  await typeRemove(ask);
  await ask.getByRole('button', { name: 'Undo payout' }).click();
  await expect(main.getByRole('region', { name: 'Payout' })).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Mark paid · $36.00' })).toBeVisible();

  // Paid again, Money says so for the client and in the totals, and nothing is estimated.
  await main.getByRole('button', { name: 'Mark paid · $36.00' }).click();
  await pay.getByLabel('Note (optional)').fill('Paid by Venmo');
  await pay.getByRole('button', { name: 'Mark paid' }).click();
  await expect(main.getByRole('region', { name: 'Payout' })).toContainText('Paid by Venmo');

  const paydays = answers<{ paidTotal: Money; owedTotal: Money }>(page, '/v1/consignment/payday');
  await main.getByRole('link', { name: 'Money' }).click();
  const paidRow = main
    .getByRole('region', { name: 'Payday' })
    .getByRole('listitem')
    .filter({ hasText: clientLabel });
  await expect(paidRow).toContainText('$36.00');
  await expect(paidRow).toContainText(/Paid [A-Z][a-z]{2} \d{1,2}/);
  await expect.poll(() => paydays.length).toBeGreaterThan(0);
  const totals = paydays.at(-1);
  if (totals === undefined) throw new Error('payday was not read');
  await expect(
    main
      .getByRole('region', { name: 'Payday' })
      .getByText('Already paid')
      .locator('xpath=ancestor::div[1]'),
  ).toContainText(dollars(totals.paidTotal));

  // The page ran under the deployed site's policy and logged nothing. A refused request (the
  // 409 above) is the browser's own line, not the page's.
  expect(problems.filter((line) => !line.includes('409'))).toEqual([]);
});

test('a supplies purchase is added, comes off the take-home the server sends, and is deleted', async ({
  page,
  request,
}) => {
  requireStack();
  const problems = watchPage(page);
  interface TakeHome {
    readonly supplies: Money;
    readonly takeHome: Money;
  }
  const takeHomes = answers<TakeHome>(page, '/v1/consignment/take-home');
  const expenseKeys: (string | undefined)[] = [];
  page.on('request', (sent) => {
    if (sent.method() === 'POST' && sent.url() === `${STACK_API_URL}/v1/expenses`) {
      expenseKeys.push(sent.headers()['idempotency-key']);
    }
  });

  // Its own name each run, so a purchase another run left behind is never mistaken for it.
  const what = `Invented poly mailers ${String(Date.now())}`;

  await signIn(page, request, '/money');
  const main = page.getByRole('main');
  const takeHome = main.getByRole('region', { name: 'Your take-home' });
  await expect(takeHome.getByText(/^Take-home/)).toBeVisible();
  await expect.poll(() => takeHomes.length).toBeGreaterThan(0);
  const before = takeHomes.at(-1);
  if (before === undefined) throw new Error('take-home was not read');
  await expect(
    takeHome.getByText('Supplies, taken off').locator('xpath=ancestor::div[1]'),
  ).toContainText(dollars(before.supplies));
  await expect(takeHome.getByText(/^Take-home/).locator('xpath=ancestor::div[1]')).toContainText(
    dollars(before.takeHome),
  );

  await main.getByRole('link', { name: 'Supplies log' }).click();
  await expect(main.getByRole('heading', { level: 1, name: /^Supplies, / })).toBeVisible();
  await main.getByRole('button', { name: 'Add supplies' }).click();
  const add = page.getByRole('dialog', { name: 'Add supplies' });
  // Nothing to add until there is an amount; the day is today.
  await expect(add.getByRole('button', { name: 'Add supplies' })).toBeDisabled();
  await expect(add.getByLabel('Bought on')).not.toHaveValue('');
  await add.getByLabel('What you bought').fill(what);
  await add.getByLabel('Amount').fill('12.50');
  await add.getByRole('button', { name: 'Add supplies' }).click();
  await expect(add).toBeHidden();

  const bought = main.getByRole('listitem').filter({ hasText: what });
  await expect(bought).toContainText('$12.50');
  expect(await scan(page)).toEqual([]);
  // Recorded once, with its key; it shows in the log, which reads only the supplies category.
  expect(expenseKeys).toHaveLength(1);
  expect(expenseKeys[0]).toBeTruthy();

  // Take-home is the server's figure after the purchase: the page shows it and subtracts nothing.
  const reads = takeHomes.length;
  await main.getByRole('link', { name: 'Money' }).click();
  await expect.poll(() => takeHomes.length).toBeGreaterThan(reads);
  const after = takeHomes.at(-1);
  if (after === undefined) throw new Error('take-home was not read again');
  expect(after.supplies.amountCents).toBe(before.supplies.amountCents + 12_50);
  expect(after.takeHome.amountCents).toBe(before.takeHome.amountCents - 12_50);
  await expect(
    takeHome.getByText('Supplies, taken off').locator('xpath=ancestor::div[1]'),
  ).toContainText(dollars(after.supplies));
  await expect(takeHome.getByText(/^Take-home/).locator('xpath=ancestor::div[1]')).toContainText(
    dollars(after.takeHome),
  );
  await expect(
    main
      .getByRole('region', { name: 'Supplies' })
      .getByText('Spent on supplies')
      .locator('xpath=ancestor::div[1]'),
  ).toContainText(dollars(after.supplies));

  // Money in dark, at a phone's width: nothing is cut off or scrolls sideways, and it reads well.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(takeHome.getByText(/^Take-home/)).toBeVisible();
  expect(await overflows(page)).toBe(false);
  expect(await scan(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1280, height: 720 });

  // One recorded by mistake is deleted, after asking.
  await main.getByRole('link', { name: 'Supplies log' }).click();
  await bought.getByRole('button', { name: `Delete ${what}`, exact: false }).click();
  const deleting = page.getByRole('alertdialog', { name: 'Delete this purchase?' });
  await typeRemove(deleting);
  await deleting.getByRole('button', { name: 'Delete purchase' }).click();
  await expect(bought).toHaveCount(0);

  expect(problems).toEqual([]);
});
