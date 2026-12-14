// Sales and Reports in a real browser, against the local stack's real API (web piece W5): the
// sales list, a sale with its split (Money's section), the profit dashboard, the year, and each
// spreadsheet downloaded under the server's file name. Every amount on a page is compared with
// the amount the API answered: the page draws the server's numbers and works none out.
import { readFile } from 'node:fs/promises';

import type { components } from '@listora/api-contract/types';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';

import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

type Schemas = components['schemas'];
type Money = Schemas['Money'];

/** What `POST /consignment/sale` answers (packages/e2e, control.ts). */
interface SeededSale {
  readonly client: { readonly id: string; readonly number: number; readonly codeLetters: string };
  readonly item: { readonly id: string; readonly sku: string; readonly clientCode: string };
  readonly saleId: string;
  readonly salePriceCents: number;
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
/** An amount as the page writes it: `$100.00`. */
const written = (money: Money): string => dollars.format(money.amountCents / 100);

/** The answer the API gives to the page's next read of `path`. */
function answerTo(page: Page, path: string): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      response.url().startsWith(STACK_API_URL) &&
      new URL(response.url()).pathname === path,
  );
}

/** A client's item sold on Poshmark for $100.00, its fees an estimate (the stack's seed). */
async function seedClientSale(request: APIRequestContext): Promise<SeededSale> {
  const seeded = await request.post(`${STACK_CONTROL_URL}/consignment/sale`, { data: {} });
  expect(seeded.ok()).toBe(true);
  return (await seeded.json()) as SeededSale;
}

/** Signs in through the screen, as she does: her email, then the code from it. */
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
}

/** Reads RFC 4180 text into rows of cells: quoted cells, doubled quotes, CRLF line ends. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? '';
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\r' && text[index + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      index += 1;
    } else {
      cell += character;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

let problems: string[];

test.beforeEach(({ page }) => {
  requireStack();
  // The page must not break its own content security policy, or throw.
  problems = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  page.on('pageerror', (error) => problems.push(error.message));
});

test.afterEach(({ browserName }) => {
  // WebKit reports the inside of its own <select> against the policy (src/design/README.md).
  const own = problems.filter(
    (problem) => !(browserName === 'webkit' && problem.includes('Content Security Policy')),
  );
  expect(own).toEqual([]);
});

test('the sales list: her totals, each sale in the server’s numbers, and the order she picks', async ({
  page,
  request,
}) => {
  const seeded = await seedClientSale(request);
  const listed = answerTo(page, '/v1/sales');
  const totals = answerTo(page, '/v1/sales/summary');
  await signIn(page, request, '/sales');

  const side = page.getByRole('navigation', { name: 'Listora' });
  await expect(side.getByRole('link', { name: 'Sales', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();

  const summary = (await (await totals).json()) as Schemas['SalesSummary'];
  await expect(page.getByText('All your sales')).toBeVisible();
  await expect(page.getByText(written(summary.total.revenue)).first()).toBeVisible();

  const sales = ((await (await listed).json()) as Schemas['SalePage']).data;
  const sale = sales.find((entry) => entry.id === seeded.saleId);
  if (sale === undefined) throw new Error('the seeded sale is not in the list the API answered');
  const row = page
    .getByRole('list', { name: 'Sales' })
    .getByRole('listitem')
    .filter({ has: page.locator(`a[href="/sales/${seeded.saleId}"]`) });
  await expect(row).toContainText('Poshmark');
  await expect(row).toContainText(written(sale.salePrice));
  expect(sale.salePrice.amountCents).toBe(seeded.salePriceCents);
  // A client's sale shows the whole sale's profit, said to be before the split.
  if (sale.profit !== undefined) {
    await expect(row).toContainText(`Est. before split ${written(sale.profit)}`);
  }

  // Another order is asked of the server, never made in the browser.
  const sorted = page.waitForResponse(
    (response) =>
      response.url().startsWith(`${STACK_API_URL}/v1/sales?`) &&
      new URL(response.url()).searchParams.get('sort') === 'price_high',
  );
  await page.getByLabel('Sort').selectOption({ label: 'Price: high to low' });
  expect((await sorted).status()).toBe(200);
  await expect(page).toHaveURL(/\/sales\?sort=price_high$/);
  await expect(row).toBeVisible();
});

test('a client’s sale with its split: every amount the server’s own, the split Money’s section', async ({
  page,
  request,
}) => {
  const seeded = await seedClientSale(request);
  const saleAnswer = answerTo(page, `/v1/sales/${seeded.saleId}`);
  const splitAnswer = answerTo(page, `/v1/consignment/sales/${seeded.saleId}/split`);
  await signIn(page, request, `/sales/${seeded.saleId}`);

  const sale = (await (await saleAnswer).json()) as Schemas['Sale'];
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    sale.items[0]?.title ?? seeded.item.clientCode,
  );
  await expect(page.getByText(/^Sold on Poshmark · /)).toBeVisible();
  await expect(page.getByText('New', { exact: true })).toBeVisible();

  const money = page.getByRole('region', { name: 'Fees and profit' });
  const fact = (label: string): Locator => money.locator('.ds-fact').filter({ hasText: label });
  await expect(fact('Sale price')).toContainText(written(sale.salePrice));
  expect(sale.feesEstimated).toBe(true);
  await expect(money).toContainText(
    "Fees are estimated from Poshmark's published fees until it reports them.",
  );
  for (const fee of sale.fees ?? []) {
    await expect(money).toContainText(`-${written(fee.amount)}`);
  }
  if (sale.netProceeds !== undefined) {
    await expect(fact('Payout (estimated)')).toContainText(written(sale.netProceeds));
  }
  if (sale.profit === undefined) {
    // A client's item has no cost of hers to add, so the page asks for none.
    await expect(money).not.toContainText('cost');
  } else {
    await expect(fact('Profit before the split (estimated)')).toContainText(written(sale.profit));
  }
  await expect(page.getByRole('link', { name: 'Open the item' })).toHaveAttribute(
    'href',
    `/items/${seeded.item.id}`,
  );

  // The split is Money's, handed over through the frame's `saleSections` and drawn last
  // (src/features/sales/SaleSections.tsx), with the sale's id: each side's share is the API's.
  const split = (await (await splitAnswer).json()) as Schemas['SaleSplit'];
  const [line] = split.lines;
  if (line === undefined) throw new Error('the seeded sale has no split line');
  const shares = page.getByRole('region', { name: 'Split with your client' });
  await expect(shares).toBeVisible();
  await expect(shares).toContainText(written(line.clientShare));
  await expect(shares).toContainText(written(line.sellerShare));
  await expect(shares).toContainText(seeded.item.clientCode);
  await expect(page.getByRole('heading', { level: 2 }).last()).toHaveText('Split with your client');
  // No section another feature hands over is a bare heading.
  for (const handed of await page.locator('.sales-handed').all()) {
    const drawn = await handed.locator('.sales-handed-body > *').count();
    if (drawn === 0) await expect(handed).toBeHidden();
    else await expect(handed.getByRole('heading', { level: 2 })).toBeVisible();
  }
  // This page changes nothing: it only reads.
  await page.getByRole('link', { name: 'Sales' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
});

test('the profit dashboard for a month and a year, in the server’s words and numbers', async ({
  page,
  request,
}) => {
  await seedClientSale(request);
  const monthAnswer = answerTo(page, '/v1/profit');
  await signIn(page, request, '/sales/profit');
  await expect(page.getByRole('heading', { level: 1, name: 'Profit' })).toBeVisible();

  const month = (await (await monthAnswer).json()) as Schemas['ProfitReport'];
  const { keep } = month.summary;
  if (keep === undefined) throw new Error('a seller with a client has a figure she keeps');
  // The figure to lead with and each line under it are the server's.
  await expect(
    page.getByText(keep.estimated ? `${keep.label} (estimated)` : keep.label).first(),
  ).toBeVisible();
  if (keep.amount !== undefined) {
    await expect(page.getByText(written(keep.amount)).first()).toBeVisible();
  }
  for (const part of keep.parts) {
    await expect(page.locator('.ds-fact').filter({ hasText: part.label })).toContainText(
      written(part.amount),
    );
  }
  await expect(page.locator('.ds-fact').filter({ hasText: 'Revenue' }).first()).toContainText(
    written(month.summary.revenue),
  );
  await expect(page.getByRole('region', { name: 'Your totals by marketplace' })).toContainText(
    'Poshmark',
  );

  // A year is asked of the server as its first and last calendar day.
  const yearAnswer = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/v1/profit' && (url.searchParams.get('from') ?? '').endsWith('-01-01');
  });
  await page.getByRole('radio', { name: 'Year' }).check();
  const year = new URL((await yearAnswer).url()).searchParams;
  expect(year.get('to')).toMatch(/^\d{4}-12-31$/);
  await expect(page.getByRole('button', { name: 'Next year' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Previous year' })).toBeEnabled();
});

test('the year, and each spreadsheet downloaded under the server’s file name', async ({
  page,
  request,
}) => {
  await seedClientSale(request);
  const yearAnswer = answerTo(page, '/v1/reports/year');
  await signIn(page, request, '/reports');

  const side = page.getByRole('navigation', { name: 'Listora' });
  await expect(side.getByRole('link', { name: 'Reports', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();

  const report = (await (await yearAnswer).json()) as Schemas['YearReport'];
  await expect(page.getByText(String(report.year), { exact: true })).toBeVisible();
  await expect(page.locator('.ds-fact').filter({ hasText: 'Revenue' }).first()).toContainText(
    written(report.total.revenue),
  );
  // A figure the server left out is said to be not known, with the server's reason.
  const { keep } = report.total;
  if (keep === undefined) throw new Error('a seller with a client has a figure she keeps');
  if (keep.amount === undefined) {
    await expect(page.getByText('Not known yet').first()).toBeVisible();
    if (keep.note !== undefined) await expect(page.getByText(keep.note)).toBeVisible();
  } else {
    await expect(page.getByText(written(keep.amount)).first()).toBeVisible();
  }
  const months = page.getByRole('region', { name: `${String(report.year)} by month` });
  const sold = report.months.filter((entry) => entry.totals.itemsSold > 0);
  expect(sold.length).toBeGreaterThan(0);
  await expect(months.getByRole('row')).toHaveCount(sold.length + 1);
  for (const entry of sold) {
    await expect(months).toContainText(written(entry.totals.revenue));
  }
  await expect(
    page.getByRole('region', { name: `${String(report.year)} by marketplace` }),
  ).toContainText('Poshmark');

  const files = [
    { button: `Download Sales in ${String(report.year)}`, path: '/v1/reports/sales-export' },
    { button: `Download Expenses in ${String(report.year)}`, path: '/v1/reports/expenses-export' },
    { button: 'Download Inventory today', path: '/v1/reports/inventory-export' },
  ];
  for (const file of files) {
    const answered = answerTo(page, file.path);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: file.button }).click();
    const exported = (await (await answered).json()) as Schemas['CsvExport'];
    const download = await downloading;

    // The file's name is the server's, and the file is what the server wrote, to the byte.
    expect(download.suggestedFilename()).toBe(exported.fileName);
    expect(exported.fileName).toMatch(/^listora-[a-z0-9-]+\.csv$/);
    const bytes = await readFile(await download.path());
    expect(bytes.equals(Buffer.from(exported.content, 'utf8'))).toBe(true);
    // It opens as a spreadsheet: the byte order mark, a header, and whole rows.
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const rows = parseCsv(bytes.toString('utf8').slice(1));
    expect(rows).toHaveLength(exported.rowCount + 1);
    const [header = []] = rows;
    expect(header.length).toBeGreaterThan(3);
    for (const row of rows) expect(row).toHaveLength(header.length);

    const rowsWord = exported.rowCount === 1 ? '1 row' : `${String(exported.rowCount)} rows`;
    await expect(page.getByText(`Downloaded ${exported.fileName}, ${rowsWord}`)).toBeVisible();
  }
  // The sold item is a row of the year's sales file.
  expect(report.total.itemsSold).toBeGreaterThan(0);

  // Nothing of a file, or of anything read, is kept in the browser.
  const kept = await page.evaluate(() => ({
    local: window.localStorage.length,
    cookies: document.cookie,
  }));
  expect(kept).toEqual({ local: 0, cookies: '' });
});

test('a visitor who is not signed in gets only the sign-in on these pages', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (new URL(sent.url()).pathname.startsWith('/v1/')) asked.push(sent.url());
  });
  for (const path of ['/sales', '/sales/profit', '/sales/any-sale', '/reports']) {
    await page.goto(`${STACK_ORIGIN}${path}`);
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Sales|Profit|Reports/ })).toHaveCount(0);
  }
  expect(asked).toEqual([]);
});
