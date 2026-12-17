// Edit on a sale and on a paid statement, in a real browser against the local stack's real API
// (docs/features/sales.md, "Correcting a sale"). The stack seeds a client's item that sold on
// Poshmark for $100.00. Its payout is typed and the client's statement marked paid; the payout's
// note is then corrected without undoing it, and the sale's fees are corrected: the server
// asks first, because the client was already paid, and saves once the word is typed. Every
// amount looked for is one the API answered.
import AxeBuilder from '@axe-core/playwright';
import type { components } from '@listora/api-contract/types';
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

type Schemas = components['schemas'];

/** What `POST /consignment/sale` answers (packages/e2e, control.ts). */
interface SeededSale {
  readonly client: { id: string; number: number; name: string; codeLetters: string };
  readonly item: { id: string; sku: string; clientCode: string };
  readonly saleId: string;
}

/** An amount as the page writes it: `$36.00`. */
const dollars = (money: Schemas['Money']): string =>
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

test("a paid statement's note is corrected without undoing it, and a paid sale's fees only with the typed word", async ({
  page,
  request,
  browserName,
}, testInfo) => {
  requireStack();
  const seeded = await request.post(`${STACK_CONTROL_URL}/consignment/sale`, { data: {} });
  expect(seeded.ok()).toBe(true);
  const sale = (await seeded.json()) as SeededSale;
  const clientLabel = `Client ${String(sale.client.number)}`;

  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
  // Each correction the page sent, with the word it carried and what the API answered.
  const corrections: { path: string; status: number; typed: string | undefined; body: unknown }[] =
    [];
  page.on('response', (response) => {
    const sent = response.request();
    if (!response.url().startsWith(STACK_API_URL) || sent.method() !== 'PATCH') return;
    corrections.push({
      path: new URL(response.url()).pathname,
      status: response.status(),
      typed: sent.headers()['listora-confirm'],
      body: sent.postDataJSON() as unknown,
    });
  });
  const shot = (name: string): Promise<Buffer> =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  // The statement, made payable and marked paid for the client's $33.00 of an $82.50 payout.
  await signIn(page, request, '/money');
  const main = page.getByRole('main');
  const row = main
    .getByRole('region', { name: 'Payday' })
    .getByRole('listitem')
    .filter({ hasText: clientLabel });
  await row.getByRole('link', { name: clientLabel, exact: true }).click();
  const items = main.getByRole('region', { name: 'Items' });
  await items.getByRole('button', { name: 'Type the payout Poshmark showed' }).click();
  const typed = page.getByRole('dialog', { name: "Site's payout" });
  await typed.getByLabel('Payout Poshmark showed').fill('82.50');
  await typed.getByRole('button', { name: 'Save payout' }).click();
  await expect(typed).toBeHidden();
  await main.getByRole('button', { name: 'Mark paid · $33.00' }).click();
  const pay = page.getByRole('dialog', { name: 'Mark paid' });
  await pay.getByRole('button', { name: 'Mark paid' }).click();
  await expect(pay).toBeHidden();
  const paid = main.getByRole('region', { name: 'Payout' });
  await expect(paid).toContainText('$33.00');

  // Edit day or note: the amount has no field, and nothing is to save until something differs.
  await paid.getByRole('button', { name: 'Edit day or note' }).click();
  const payout = page.getByRole('dialog', { name: 'Edit payout' });
  await expect(payout.getByText('$33.00', { exact: true })).toBeVisible();
  await expect(payout.getByRole('button', { name: 'Save' })).toBeDisabled();
  const note = `Paid by Venmo ${sale.client.codeLetters}`;
  await payout.getByLabel('Note (optional)').fill(note);
  expect(await scan(page)).toEqual([]);
  await shot('payout-edit');
  await payout.getByRole('button', { name: 'Save' }).click();
  await expect(payout).toBeHidden();
  await expect(paid.getByText(note)).toBeVisible();
  // Still paid, for what was paid.
  await expect(paid).toContainText('$33.00');
  await expect(main.getByRole('button', { name: /Mark paid/ })).toHaveCount(0);
  await shot('payout-corrected');

  // The sale: Edit opens as the sale is, and the fees are typed again.
  await items.getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/sales/${sale.saleId}$`));
  const money = main.getByRole('region', { name: 'Fees and profit' });
  await expect(money).toContainText('$82.50');
  await main.getByRole('button', { name: 'Edit' }).click();
  const form = page.getByRole('dialog', { name: 'Edit sale' });
  await expect(form.getByLabel('Sold for')).toHaveValue('100.00');
  await expect(form.getByLabel('Fees')).toHaveValue('17.50');
  await expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(await scan(page)).toEqual([]);
  await shot('sale-edit');
  await form.getByLabel('Fees').fill('20');
  await form.getByRole('button', { name: 'Save' }).click();

  // The client was paid $33.00 and would now be due $32.00: asked before anything is saved.
  const ask = page.getByRole('alertdialog', { name: 'Save the change to a paid sale?' });
  await expect(ask).toContainText(`This sale is on ${clientLabel}'s statement for`);
  await expect(ask).toContainText(
    'their share of it comes to $32.00, not the $33.00 you paid them: $1.00 less.',
  );
  await expect(ask).not.toContainText('send it again');
  await expect(ask.getByRole('button', { name: 'Save the change' })).toBeDisabled();
  expect(await scan(page)).toEqual([]);
  await shot('sale-edit-question');
  await typeRemove(ask);
  const answered = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.ok(),
  );
  await ask.getByRole('button', { name: 'Save the change' }).click();
  const corrected = (await (await answered).json()) as Schemas['Sale'];
  await expect(form).toBeHidden();

  // The page shows the server's answer: the fees are hers, and the payout follows them.
  expect(corrected.correctedFigures).toEqual(['fees']);
  expect(corrected.netProceeds).toBeDefined();
  await expect(money.getByText('You corrected the fees.')).toBeVisible();
  await expect(money.getByText('Corrected by you')).toBeVisible();
  // The history keeps the change in plain words: what it was, and what it is now.
  await expect(
    main.getByRole('region', { name: 'History' }).getByRole('listitem').first(),
  ).toContainText('You changed the fees from $17.50 to $20.00');
  if (corrected.netProceeds !== undefined) {
    await expect(money).toContainText(dollars(corrected.netProceeds));
  }
  await expect(money).not.toContainText('$82.50');
  expect(await scan(page)).toEqual([]);
  await shot('sale-corrected');

  // Only the request made from the question's own button carried the word.
  const [noted, ...ofTheSale] = corrections.map(({ path, status, typed: word }) => ({
    path,
    status,
    word,
  }));
  expect(noted?.path).toMatch(/\/statements\/\d{4}-\d{2}\/payout$/);
  expect(noted?.status).toBe(200);
  expect(noted?.word).toBeUndefined();
  expect(ofTheSale).toEqual([
    { path: `/v1/sales/${sale.saleId}`, status: 409, word: undefined },
    { path: `/v1/sales/${sale.saleId}`, status: 200, word: 'remove' },
  ]);
  expect(corrections.slice(1).map(({ body }) => body)).toEqual([
    { fees: { amountCents: 2000, currency: 'USD' } },
    { fees: { amountCents: 2000, currency: 'USD' } },
  ]);

  // WebKit reports the inside of its own <select> against the policy (src/design/README.md).
  const own = problems.filter(
    (problem) => !(browserName === 'webkit' && problem.includes('Content Security Policy')),
  );
  // The 409 that asks is the API's answer to the page, which the browser logs as a failed load.
  expect(own.filter((problem) => !problem.includes('409'))).toEqual([]);
});
