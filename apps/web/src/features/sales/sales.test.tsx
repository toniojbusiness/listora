// The sales screens drawn in the whole app, over an API that lives in the test: what the page
// asks for, and that every amount and status on it is the one the API answered.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse, testApp, type ApiHandler, type TestApp } from '../../testing/app.tsx';
import { feature } from './feature.ts';
import type { Sale, SaleSplit, SalesSummary } from './words.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

/** An invented client's blazer, sold on Poshmark, its fees still an estimate. */
const clientSale: Sale = {
  id: 'sale-client',
  marketplace: 'poshmark',
  items: [
    {
      itemId: 'item-1',
      sku: 'AJ-000001',
      clientCode: 'QC001',
      title: 'Linen Blend Blazer',
      salePrice: usd(10000),
    },
  ],
  soldAt: '2026-12-14T12:00:00Z',
  salePrice: usd(10000),
  fees: [{ type: 'marketplace', amount: usd(2000), source: 'estimated' }],
  feesEstimated: true,
  netProceeds: usd(8000),
  profit: usd(8000),
  cost: usd(0),
  detectionSource: 'manual',
  status: 'detected',
  availableActions: ['confirm', 'mark_shipped', 'cancel'],
  isDoubleSale: false,
  delistRuns: [
    {
      id: 'run-1',
      saleId: 'sale-client',
      itemId: 'item-1',
      soldOn: 'poshmark',
      status: 'needs_attention',
      statusDisplay: { tone: 'action_needed', label: 'Action needed - delist on Depop' },
      results: [
        {
          listingId: 'listing-1',
          marketplace: 'depop',
          mode: 'assisted',
          state: 'needs_user_action',
          statusDisplay: { tone: 'action_needed', label: 'Action needed - delist on Depop' },
          operationId: 'op-1',
          attempt: 1,
          maxAttempts: 6,
          updatedAt: '2026-12-14T12:00:00Z',
        },
      ],
      escalated: false,
      startedAt: '2026-12-14T12:00:00Z',
    },
  ],
  doubleSales: [],
  createdAt: '2026-12-14T12:00:00Z',
  updatedAt: '2026-12-14T12:00:00Z',
};

/** Her own jacket, shipped, its fees eBay's own; it lost money. */
const ownSale: Sale = {
  ...clientSale,
  id: 'sale-own',
  marketplace: 'ebay',
  items: [{ itemId: 'item-2', sku: 'AJ-000002', title: 'Trucker Jacket', salePrice: usd(1100) }],
  salePrice: usd(1100),
  shippingCharged: usd(500),
  fees: [
    { type: 'marketplace', amount: usd(612), source: 'actual', description: 'Final value fee' },
  ],
  feesEstimated: false,
  netProceeds: usd(988),
  shippingCost: usd(450),
  cost: usd(900),
  profit: usd(-362),
  roiBasisPoints: -4022,
  status: 'shipped',
  shippedAt: '2026-12-14T15:00:00Z',
  externalOrderId: '12-34567-89012',
  delistRuns: [],
};

const returned: Sale = { ...ownSale, id: 'sale-returned', status: 'returned' };
const noCost: Sale = {
  ...clientSale,
  id: 'sale-no-cost',
  marketplace: 'ebay',
  items: ownSale.items,
  status: 'confirmed',
  delistRuns: [],
};
delete noCost.profit;
delete noCost.cost;

const summary: SalesSummary = {
  total: { salesCount: 4, itemsSold: 5, revenue: usd(90900) },
  marketplaces: [
    { marketplace: 'ebay', salesCount: 3, itemsSold: 4, revenue: usd(80900) },
    { marketplace: 'depop', salesCount: 0, itemsSold: 0, revenue: usd(0) },
    { marketplace: 'poshmark', salesCount: 1, itemsSold: 1, revenue: usd(10000) },
  ],
  firstSoldAt: '2026-09-15T12:00:00Z',
};

const split: SaleSplit = {
  saleId: 'sale-client',
  lines: [
    {
      kind: 'sale',
      clientId: 'client-1',
      saleId: 'sale-client',
      itemId: 'item-1',
      occurredOn: '2026-12-14',
      marketplace: 'poshmark',
      clientCode: 'QC001',
      title: 'Linen Blend Blazer',
      salePrice: usd(10000),
      shippingCharged: usd(0),
      fees: usd(2000),
      shipping: usd(0),
      net: usd(8000),
      clientShareBasisPoints: 4000,
      clientShare: usd(3200),
      sellerShare: usd(4800),
      basis: 'estimated',
    },
  ],
  sitePayoutNeeded: true,
  sitePayoutAllowed: true,
};

const clientNoProfit: Sale = { ...clientSale, id: 'sale-client-no-profit' };
delete clientNoProfit.profit;
delete clientNoProfit.cost;

const SALES = [clientSale, ownSale, returned, noCost, clientNoProfit];

function api(overrides: ApiHandler = () => undefined): ApiHandler {
  return async (request) => {
    const overridden = await overrides(request);
    if (overridden !== undefined) return overridden;
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/v1/clients') {
      return Response.json({ data: [], unsortedItemCount: 0, ownItemCount: 0 });
    }
    if (pathname === '/v1/sales/summary') return Response.json(summary);
    if (pathname === '/v1/sales') {
      // Two pages, so the page asks for the rest with the server's cursor.
      return searchParams.get('cursor') === 'next'
        ? Response.json({ data: SALES.slice(2) })
        : Response.json({ data: SALES.slice(0, 2), nextCursor: 'next' });
    }
    if (pathname === '/v1/consignment/sales/sale-client/split') return Response.json(split);
    const sale = SALES.find((entry) => pathname === `/v1/sales/${entry.id}`);
    return sale === undefined ? undefined : Response.json(sale);
  };
}

async function open(path: string, handler: ApiHandler = api()): Promise<TestApp> {
  window.history.pushState({}, '', path);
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

/** The row of the list that opens `saleId`. */
function row(saleId: string): HTMLElement {
  const link = within(screen.getByRole('list', { name: 'Sales' }))
    .getAllByRole('link')
    .find((entry) => entry.getAttribute('href') === `/sales/${saleId}`);
  const item = link?.closest('li');
  if (item === null || item === undefined) throw new Error(`no row opens ${saleId}`);
  return item;
}

afterEach(() => {
  dismissToasts();
});

test('the list shows her totals and each sale in the server’s numbers', async () => {
  const app = await open('/sales');
  await screen.findByRole('list', { name: 'Sales' });

  // Her totals, and each marketplace in the server's order, never ranked.
  expect(await screen.findByText('All your sales')).toBeDefined();
  expect(screen.getByText('$909.00')).toBeDefined();
  expect(screen.getByText('4 sales, 5 items, since Sep 2026')).toBeDefined();
  const terms = screen.getAllByRole('term').map((term) => term.textContent);
  expect(terms).toEqual(['eBay', 'Depop', 'Poshmark']);
  expect(screen.getByText('No sales yet')).toBeDefined();

  // A client's sale: the whole sale's profit, said to be before the split, and an estimate.
  const client = row('sale-client');
  expect(client.textContent).toContain('Linen Blend Blazer');
  expect(client.textContent).toContain('Poshmark · Dec 14, 2026');
  expect(client.textContent).toContain('$100.00');
  expect(client.textContent).toContain('Est. before split $80.00');
  // A new sale has no badge; a shipped one says so, and a loss is the server's own figure.
  expect(client.textContent).not.toContain('New');
  const own = row('sale-own');
  expect(own.textContent).toContain('Shipped');
  expect(own.textContent).toContain('Profit -$3.62');
  expect(own.querySelector('.sales-loss')).not.toBeNull();

  expect(asked(app, '/v1/sales')[0]?.searchParams.get('sort')).toBe('sold_newest');
  expect(screen.getByRole('link', { name: 'Profit dashboard' }).getAttribute('href')).toBe(
    '/sales/profit',
  );
  expect(screen.getByRole('link', { name: 'Reports and exports' }).getAttribute('href')).toBe(
    '/reports',
  );
});

test('more sales are asked for with the server’s cursor, and a sale that does not stand has no profit', async () => {
  const app = await open('/sales');
  await screen.findByRole('list', { name: 'Sales' });
  expect(screen.getByText('2 sales shown')).toBeDefined();
  await userEvent.click(screen.getByRole('button', { name: 'Show more sales' }));

  expect((await screen.findByText('5 sales')).textContent).toBe('5 sales');
  expect(asked(app, '/v1/sales').at(-1)?.searchParams.get('cursor')).toBe('next');
  expect(row('sale-returned').textContent).toContain('Returned');
  expect(row('sale-returned').textContent).toContain('No profit');
  expect(row('sale-no-cost').textContent).toContain('Add cost for profit');
  // A client's item has no cost of hers to add, so the row asks for none.
  expect(row('sale-client-no-profit').textContent).not.toContain('Add cost');
  expect(screen.queryByRole('button', { name: 'Show more sales' })).toBeNull();
});

test('another order is asked of the server and kept in the address', async () => {
  const app = await open('/sales');
  await screen.findByRole('list', { name: 'Sales' });
  await userEvent.selectOptions(screen.getByLabelText('Sort'), 'Profit: high to low');

  await screen.findByRole('list', { name: 'Sales' });
  expect(asked(app, '/v1/sales').at(-1)?.searchParams.get('sort')).toBe('profit_high');
  expect(window.location.search).toBe('?sort=profit_high');
  // The rows stay in the order the server gave: the page never sorts.
  const links = within(screen.getByRole('list', { name: 'Sales' })).getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/sales/sale-client',
    '/sales/sale-own',
  ]);
});

test('no sales yet says what puts one here; a failure is in the API’s words', async () => {
  await open(
    '/sales',
    api((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/sales') return Response.json({ data: [] });
      if (pathname === '/v1/sales/summary') {
        // An answer the page does not ask for again by itself.
        return errorResponse(403, 'forbidden', "Your sales' totals can't be shown right now.");
      }
      return undefined;
    }),
  );
  expect(await screen.findByText('No sales yet')).toBeDefined();
  expect(await screen.findByText("Your sales' totals can't be shown right now.")).toBeDefined();
  expect(screen.queryByText(/403|forbidden/)).toBeNull();
});

test('a client’s sale: the fees taken off, the profit before the split, and each side’s share', async () => {
  const app = await open('/sales/sale-client');
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Linen Blend Blazer');
  expect(screen.getByText('Sold on Poshmark · Dec 14, 2026')).toBeDefined();
  expect(screen.getByText('New')).toBeDefined();

  // The other marketplace's delist, exactly as the server words it; nothing looks done.
  const others = screen.getByRole('region', { name: 'Other marketplaces' });
  expect(within(others).getAllByText('Action needed - delist on Depop')).toHaveLength(2);

  const money = screen.getByRole('region', { name: 'Fees and profit' });
  expect(money.textContent).toContain(
    "Fees are estimated from Poshmark's published fees until it reports them.",
  );
  const fact = (within_: HTMLElement, label: string): string =>
    within(within_).getByText(label).closest('.ds-fact')?.textContent ?? '';
  expect(fact(money, 'Sale price')).toContain('$100.00');
  expect(fact(money, 'Marketplace fee')).toContain('-$20.00');
  expect(fact(money, 'Marketplace fee')).toContain('Estimated');
  expect(fact(money, 'Payout (estimated)')).toContain('$80.00');
  expect(fact(money, 'Profit before the split (estimated)')).toContain('$80.00');

  const shares = await screen.findByRole('region', { name: 'Split with your client' });
  expect(shares.textContent).toContain("Estimated until you type Poshmark's payout");
  expect(fact(shares, 'Left after fees and shipping')).toContain('$80.00');
  expect(fact(shares, "Client's share (40%)")).toContain('$32.00');
  expect(fact(shares, "Client's share (40%)")).toContain('QC001');
  expect(fact(shares, 'Your share (estimated)')).toContain('$48.00');
  expect(within(shares).getByRole('link', { name: 'Type it in Money' }).getAttribute('href')).toBe(
    '/money',
  );
  expect(screen.getByRole('link', { name: 'Open the item' }).getAttribute('href')).toBe(
    '/items/item-1',
  );
  // The split is asked for in her time zone, and nothing on this page changes a sale.
  expect(
    asked(app, '/v1/consignment/sales/sale-client/split')[0]?.searchParams.get('timeZone'),
  ).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(app.requests.every((request) => request.method === 'GET')).toBe(true);
});

test('her own sale: the marketplace’s fees, the label, the cost, and a loss; no split is asked for', async () => {
  const app = await open('/sales/sale-own');
  await screen.findByRole('heading', { level: 1, name: 'Trucker Jacket' });
  const money = screen.getByRole('region', { name: 'Fees and profit' });
  const fact = (label: string): string =>
    within(money).getByText(label).closest('.ds-fact')?.textContent ?? '';
  expect(fact('Shipping paid by buyer')).toContain('$5.00');
  expect(fact('Final value fee')).toContain('-$6.12');
  expect(fact('Final value fee')).toContain('From eBay');
  expect(fact('Payout')).toContain('$9.88');
  expect(fact('Shipping label')).toContain('-$4.50');
  expect(fact('Cost')).toContain('-$9.00');
  expect(fact('Profit')).toContain('-$3.62');
  expect(fact('Profit')).toContain('-40.2% ROI');
  expect(money.textContent).not.toContain('estimated');

  expect(screen.queryByRole('region', { name: 'Split with your client' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Other marketplaces' })).toBeNull();
  expect(screen.getByText('12-34567-89012')).toBeDefined();
  expect(asked(app, '/v1/consignment/sales/sale-own/split')).toEqual([]);
});

test('a client’s sale the server gave no profit for asks for no cost', async () => {
  await open(
    '/sales/sale-client-no-profit',
    api((request) =>
      new URL(request.url).pathname === '/v1/consignment/sales/sale-client-no-profit/split'
        ? Response.json({ ...split, saleId: 'sale-client-no-profit' })
        : undefined,
    ),
  );
  expect(await screen.findByRole('region', { name: 'Split with your client' })).toBeDefined();
  expect(screen.queryByText(/cost to see the profit/)).toBeNull();
});

test('a returned sale says it made no profit', async () => {
  await open('/sales/sale-returned');
  expect(await screen.findByText('No profit: the sale was returned.')).toBeDefined();
});

test('a sale that is not there is said in the API’s words, with the way back', async () => {
  await open(
    '/sales/sale-gone',
    api((request) =>
      new URL(request.url).pathname === '/v1/sales/sale-gone'
        ? errorResponse(404, 'not_found', 'That sale is not in your Listora.')
        : undefined,
    ),
  );
  expect(await screen.findByText('That sale is not in your Listora.')).toBeDefined();
  const back = screen
    .getAllByRole('link', { name: 'Sales' })
    .filter((link) => link.closest('nav') === null);
  expect(back.map((link) => link.getAttribute('href'))).toEqual(['/sales']);
});
