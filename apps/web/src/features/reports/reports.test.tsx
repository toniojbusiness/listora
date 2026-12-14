// Reports drawn in the whole app, over an API that lives in the test: the year as the server
// answered it (a figure it left out is "Not known yet", with why), and each spreadsheet handed
// to the browser under the server's file name, cleaned.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { errorResponse, testApp, type ApiHandler, type TestApp } from '../../testing/app.tsx';
import { feature } from './feature.ts';
import type { ReportTotals, YearReport } from './words.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });
const THIS_YEAR = new Date().getFullYear();

const nothing: ReportTotals = {
  salesCount: 0,
  itemsSold: 0,
  revenue: usd(0),
  shipping: usd(0),
  feesUnknownCount: 0,
  missingCostCount: 0,
};

const waiting = {
  label: 'You keep',
  parts: [],
  estimated: false,
  note: 'Shown once every fee and cost is known',
};

/** A year with clients whose December fees are not final: what she keeps is left out. */
function clientsYear(year: number): YearReport {
  const december: ReportTotals = {
    salesCount: 15,
    itemsSold: 16,
    revenue: usd(90900),
    shipping: usd(0),
    costOfGoods: usd(8000),
    feesUnknownCount: 13,
    missingCostCount: 0,
    keep: waiting,
  };
  const november: ReportTotals = {
    salesCount: 1,
    itemsSold: 1,
    revenue: usd(5000),
    shipping: usd(450),
    fees: usd(600),
    costOfGoods: usd(1000),
    netProfit: usd(2950),
    feesUnknownCount: 0,
    missingCostCount: 0,
    keep: { label: 'You keep', parts: [], estimated: false, amount: usd(2950) },
  };
  return {
    year,
    timeZone: 'America/New_York',
    total: { ...december, salesCount: 16, itemsSold: 17, revenue: usd(95900) },
    months: Array.from({ length: 12 }, (_, index) => ({
      month: `${String(year)}-${String(index + 1).padStart(2, '0')}`,
      totals: index === 11 ? december : index === 10 ? november : nothing,
    })),
    marketplaces: [
      { marketplace: 'ebay', totals: november },
      { marketplace: 'poshmark', totals: december },
    ],
    expenses: {
      mileage: {
        miles: 120,
        trips: 4,
        rate: { year, tenthCentsPerMile: 725, setBySeller: false },
        deduction: usd(8700),
      },
      spent: usd(4200),
      categories: [{ category: 'Supplies', spent: usd(4200), count: 2 }],
      total: usd(12900),
    },
  };
}

/** A year of her own items only, every number known. */
function ownYear(year: number): YearReport {
  const totals: ReportTotals = {
    salesCount: 2,
    itemsSold: 2,
    revenue: usd(10000),
    shipping: usd(900),
    fees: usd(1300),
    costOfGoods: usd(2000),
    netProfit: usd(5800),
    feesUnknownCount: 0,
    missingCostCount: 0,
  };
  return {
    year,
    timeZone: 'America/New_York',
    total: totals,
    months: [{ month: `${String(year)}-03`, totals }],
    marketplaces: [{ marketplace: 'mercari', totals }],
    expenses: {
      mileage: { miles: 10, trips: 1, rate: { year, setBySeller: false } },
      spent: usd(0),
      categories: [],
    },
    netAfterExpenses: usd(5800),
  };
}

const BOM = '﻿';
const salesFile = {
  // A name is never a path: only its last part is used.
  fileName: `../../exports/listora-sales-${String(THIS_YEAR)}.csv`,
  rowCount: 2,
  content: `${BOM}Sold on,Item\r\n2026-12-14,"Blazer, linen"\r\n2026-12-14,Jacket\r\n`,
};

function api(overrides: ApiHandler = () => undefined): ApiHandler {
  return async (request) => {
    const overridden = await overrides(request);
    if (overridden !== undefined) return overridden;
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/v1/clients') {
      return Response.json({ data: [], unsortedItemCount: 0, ownItemCount: 0 });
    }
    if (pathname === '/v1/reports/year') {
      const year = Number(searchParams.get('year'));
      return Response.json(year === THIS_YEAR ? clientsYear(year) : ownYear(year));
    }
    if (pathname === '/v1/reports/sales-export') return Response.json(salesFile);
    if (pathname === '/v1/reports/expenses-export') {
      return Response.json({
        fileName: `listora-expenses-${String(THIS_YEAR)}.csv`,
        rowCount: 1,
        content: `${BOM}Day,Category\r\n2026-12-01,Supplies\r\n`,
      });
    }
    return undefined;
  };
}

async function open(handler: ApiHandler = api()): Promise<TestApp> {
  window.history.pushState({}, '', '/reports');
  const app = testApp({ handler, features: [feature] });
  app.draw();
  await app.services.session.restore();
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'seller@example.com');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code from the email'), '123456');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Listora' });
  return app;
}

const asked = (app: TestApp, path: string): URL[] =>
  app.requests.map((request) => new URL(request.url)).filter((url) => url.pathname === path);

const fact = (label: string): string =>
  screen.getAllByText(label)[0]?.closest('.ds-fact')?.textContent ?? '';

/** What the page handed to the browser's Downloads: each file's name and bytes. */
let saved: { name: string; bytes: Promise<ArrayBuffer> }[];

beforeEach(() => {
  saved = [];
  const files = new Map<string, Blob>();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
    const address = `blob:test/${String(files.size)}`;
    files.set(address, file as Blob);
    return address;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const file = files.get(this.href);
    if (file !== undefined) saved.push({ name: this.download, bytes: file.arrayBuffer() });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('a year with clients leads with what she keeps, and says what is not known and why', async () => {
  const app = await open();
  expect(await screen.findByText(`${String(THIS_YEAR)} you keep`)).toBeDefined();
  // The server left the figure out: the page says so in the server's words and guesses nothing.
  expect(screen.getByText('Shown once every fee and cost is known')).toBeDefined();
  expect(screen.getByText('16 sales, 17 items')).toBeDefined();
  expect(fact('Revenue')).toContain('$959.00');
  expect(fact('Fees')).toContain('Not known yet');
  expect(fact('Fees')).toContain("13 sales' fees aren't final from the marketplace");
  expect(fact('Shipping')).toContain('$0.00');
  expect(fact('Cost of goods')).toContain('-$80.00');

  // Only the months with a sale, January first; the marketplaces in the server's order.
  const months = screen.getByRole('region', { name: `${String(THIS_YEAR)} by month` });
  const rows = within(months)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);
  expect(rows).toEqual([
    'November1 sale$50.00You keep $29.50',
    'December15 sales, 16 items$909.00You keep waits for final fees',
  ]);
  const places = screen.getByRole('region', { name: `${String(THIS_YEAR)} by marketplace` });
  expect(
    within(places)
      .getAllByRole('rowheader')
      .map((cell) => cell.textContent),
  ).toEqual(['eBay', 'Poshmark']);

  expect(fact('Mileage')).toContain('$87.00');
  expect(fact('Mileage')).toContain('120 miles, 4 trips · 72.5¢ a mile, IRS rate');
  expect(fact('Supplies')).toContain('2 expenses');
  expect(fact('Total expenses')).toContain('$129.00');
  // The server sent no figure after expenses, so none is shown.
  expect(screen.queryByText(/after expenses/)).toBeNull();

  const [first] = asked(app, '/v1/reports/year');
  expect(first?.searchParams.get('year')).toBe(String(THIS_YEAR));
  expect(first?.searchParams.get('timeZone')).toBe(
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  expect(screen.getByRole('button', { name: 'Next year' })).toHaveProperty('disabled', true);
});

test('the year before, of her own items: the profit and what is left after expenses', async () => {
  const app = await open();
  await screen.findByText(`${String(THIS_YEAR)} you keep`);
  await userEvent.click(screen.getByRole('button', { name: 'Previous year' }));

  expect(await screen.findByText(`${String(THIS_YEAR - 1)} revenue`)).toBeDefined();
  expect(asked(app, '/v1/reports/year').at(-1)?.searchParams.get('year')).toBe(
    String(THIS_YEAR - 1),
  );
  expect(fact('Fees')).toContain('-$13.00');
  expect(fact('Profit')).toContain('$58.00');
  expect(fact('Mileage')).toContain('Not known yet');
  expect(fact('Mileage')).toContain("10 miles, 1 trip · set this year's rate to price them");
  expect(fact('Total expenses')).toContain('Shown once the year has a mileage rate');
  expect(fact('Profit after expenses')).toContain('$58.00');
  const months = screen.getByRole('region', { name: `${String(THIS_YEAR - 1)} by month` });
  expect(within(months).getAllByRole('row')[1]?.textContent).toBe(
    'March2 sales$100.00Profit $58.00',
  );
  expect(screen.getByRole('button', { name: 'Next year' })).toHaveProperty('disabled', false);
});

test('a spreadsheet is saved under the server’s file name, cleaned, with the server’s text', async () => {
  const app = await open();
  await screen.findByText(`${String(THIS_YEAR)} you keep`);
  const section = screen.getByRole('region', { name: 'Export for taxes' });
  // A seller with clients is told the file has the client's share.
  expect(section.textContent).toContain("the client's share, and what you keep");

  await userEvent.click(
    screen.getByRole('button', { name: `Download Sales in ${String(THIS_YEAR)}` }),
  );
  expect(
    await screen.findByText(`Downloaded listora-sales-${String(THIS_YEAR)}.csv, 2 rows`),
  ).toBeDefined();
  expect(saved.map((file) => file.name)).toEqual([`listora-sales-${String(THIS_YEAR)}.csv`]);
  // To the byte, the byte order mark included: a spreadsheet app reads accents right.
  const bytes = new Uint8Array((await saved[0]?.bytes) ?? new ArrayBuffer(0));
  expect([...bytes]).toEqual([...new TextEncoder().encode(salesFile.content)]);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const [request] = asked(app, '/v1/reports/sales-export');
  expect(request?.searchParams.get('year')).toBe(String(THIS_YEAR));
  expect(request?.searchParams.get('timeZone')).not.toBeNull();

  await userEvent.click(
    screen.getByRole('button', { name: `Download Expenses in ${String(THIS_YEAR)}` }),
  );
  expect(
    await screen.findByText(`Downloaded listora-expenses-${String(THIS_YEAR)}.csv, 1 row`),
  ).toBeDefined();
  expect(saved).toHaveLength(2);
});

test('a download that fails says why in the API’s words and can be tried again', async () => {
  let refuse = true;
  const app = await open(
    api((request) => {
      if (new URL(request.url).pathname !== '/v1/reports/inventory-export') return undefined;
      if (refuse) {
        return errorResponse(429, 'rate_limited', 'Too many requests.', { retryAfterSeconds: 30 });
      }
      return Response.json({ fileName: 'listora-inventory.csv', rowCount: 0, content: BOM });
    }),
  );
  await screen.findByText(`${String(THIS_YEAR)} you keep`);
  await userEvent.click(screen.getByRole('button', { name: 'Download Inventory today' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain("Couldn't download Inventory today");
  expect(alert.textContent).toContain('Too many requests. You can try again in 30 seconds.');
  expect(saved).toEqual([]);
  // A download is never sent twice by itself.
  expect(asked(app, '/v1/reports/inventory-export')).toHaveLength(1);

  refuse = false;
  await userEvent.click(screen.getByRole('button', { name: 'Try again: Inventory today' }));
  expect(await screen.findByText('Downloaded listora-inventory.csv, 0 rows')).toBeDefined();
  await waitFor(() => {
    expect(saved.map((file) => file.name)).toEqual(['listora-inventory.csv']);
  });
  expect(screen.queryByRole('alert')).toBeNull();
});
