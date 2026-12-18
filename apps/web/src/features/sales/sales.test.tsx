// The sales screens drawn in the whole app, over an API that lives in the test: what the page
// asks for, and that every amount and status on it is the one the API answered.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { errorResponse, testApp, type ApiHandler, type TestApp } from '../../testing/app.tsx';
import { typeRemove } from '../../testing/removal.ts';
import { feature } from './feature.ts';
import type { Sale, SalesSummary } from './words.ts';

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
    const sale = SALES.find((entry) => pathname === `/v1/sales/${entry.id}`);
    return sale === undefined ? undefined : Response.json(sale);
  };
}

/**
 * Two other features, as the frame hands them to a sale's page: Money with the split, which
 * draws only for the client's sale, and one more that comes before it by its order.
 */
const others: readonly WebFeature[] = [
  {
    name: 'money',
    saleSections: [
      {
        id: 'split',
        title: 'The split',
        order: 20,
        Component: ({ saleId }) =>
          saleId === 'sale-client' ? <p>{`Money's split of ${saleId}`}</p> : null,
      },
    ],
  },
  {
    name: 'items',
    saleSections: [
      {
        id: 'item',
        title: 'The item',
        order: 10,
        Component: ({ saleId }) => <p>{`The item of ${saleId}`}</p>,
      },
    ],
  },
];

async function open(path: string, handler: ApiHandler = api()): Promise<TestApp> {
  window.history.pushState({}, '', path);
  const app = testApp({ handler, features: [feature, ...others] });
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

test('a client’s sale: the fees taken off and the profit before the split', async () => {
  const app = await open('/sales/sale-client');
  // By its name: until the sale has loaded, the page's heading is "Sale".
  await screen.findByRole('heading', { level: 1, name: 'Linen Blend Blazer' });
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getByText('Sold on Poshmark · Dec 14, 2026')).toBeDefined();
  expect(screen.getByText('New')).toBeDefined();

  // The other marketplace's delist, exactly as the server words it; nothing looks done.
  const others = screen.getByRole('region', { name: 'Other shops' });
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

  expect(screen.getByRole('link', { name: 'Open the item' }).getAttribute('href')).toBe(
    '/items/item-1',
  );
  // Nothing on this page changes a sale.
  expect(app.requests.every((request) => request.method === 'GET')).toBe(true);
});

test('a sale’s page ends with every section other features hand over, given the sale’s id', async () => {
  await open('/sales/sale-client');
  await screen.findByRole('heading', { level: 1, name: 'Linen Blend Blazer' });

  // In the frame's order, each under its own heading, after the page's own sections.
  const headings = screen.getAllByRole('heading', { level: 2 }).map((entry) => entry.textContent);
  expect(headings.slice(-3)).toEqual(['Dates', 'The item', 'The split']);
  const split = screen.getByRole('region', { name: 'The split' });
  expect(split.textContent).toContain("Money's split of sale-client");
  expect(split.id).toBe('split');
  expect(screen.getByRole('region', { name: 'The item' }).textContent).toContain(
    'The item of sale-client',
  );
});

test('a handed-over section that draws nothing for a sale is marked to be left out whole', async () => {
  await open('/sales/sale-own');
  await screen.findByRole('heading', { level: 1, name: 'Trucker Jacket' });
  // Money's split has nothing for her own item: its place is empty, and the style sheet hides
  // an empty place with its heading (`.sales-handed:has(.sales-handed-body:empty)`).
  const split = document.getElementById('split');
  expect(
    split?.closest('.sales-handed')?.querySelector('.sales-handed-body')?.childNodes,
  ).toHaveLength(0);
  const item = document.getElementById('item');
  expect(item?.querySelector('.sales-handed-body')?.textContent).toBe('The item of sale-own');
});

test('her own sale: the marketplace’s fees, the label, the cost, and a loss', async () => {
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

  expect(screen.queryByRole('region', { name: 'Other shops' })).toBeNull();
  expect(screen.getByText('12-34567-89012')).toBeDefined();
  // The split is Money's to ask for: this page asks only for the sale.
  expect(app.requests.some((request) => request.url.includes('/v1/consignment/'))).toBe(false);
});

test('a client’s sale the server gave no profit for asks for no cost', async () => {
  await open('/sales/sale-client-no-profit');
  await screen.findByRole('region', { name: 'Fees and profit' });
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

/** The explanation of a corrected sale: its timeline holds the change in the server's words. */
const HISTORY = {
  saleId: 'sale-own',
  marketplace: 'ebay',
  soldAt: '2026-12-14T12:00:00Z',
  recordedAt: '2026-12-14T12:00:00Z',
  detectionSource: 'manual',
  detection: 'You marked it sold.',
  delists: [],
  entries: [
    {
      id: 'item:2',
      at: '2026-12-15T15:30:00Z',
      kind: 'item',
      source: 'you',
      outcome: 'info',
      title: 'You changed the label cost from $4.50 to $5.25',
    },
    {
      id: 'sale_check:1',
      at: '2026-12-15T15:00:00Z',
      kind: 'sale_check',
      source: 'listora',
      outcome: 'succeeded',
      title: 'Checked eBay for sales',
    },
    {
      id: 'item:1',
      at: '2026-12-14T12:00:00Z',
      kind: 'item',
      source: 'you',
      outcome: 'info',
      title: 'Sold on eBay',
    },
  ],
} as const;

/** What a correction sent: the figures, the seller's time zone, and the typed word if any. */
interface SentCorrection {
  readonly path: string;
  readonly timeZone: string | null;
  readonly typed: string | null;
  readonly body: unknown;
}

/**
 * The sales API with `correctSale` answered by `answer`, and every correction kept in `sent`.
 * A sale the answer saved is the one its page reads from then on, as on the server.
 */
function correcting(answer: (sent: SentCorrection, count: number) => Sale | Response): {
  readonly handler: ApiHandler;
  readonly sent: SentCorrection[];
} {
  const sent: SentCorrection[] = [];
  const saved = new Map<string, Sale>();
  const handler = api(async (request) => {
    const url = new URL(request.url);
    if (request.method !== 'PATCH') {
      // A corrected sale's history: the correction over the sale, a check that is not hers.
      if (url.pathname.endsWith('/explanation')) return Response.json(HISTORY);
      const now = saved.get(url.pathname);
      return now === undefined ? undefined : Response.json(now);
    }
    const one: SentCorrection = {
      path: url.pathname,
      timeZone: url.searchParams.get('timeZone'),
      typed: request.headers.get('listora-confirm'),
      body: (await request.json()) as unknown,
    };
    sent.push(one);
    const answered = answer(one, sent.length);
    if (answered instanceof Response) return answered;
    saved.set(url.pathname, answered);
    return Response.json(answered);
  });
  return { handler, sent };
}

test('Edit opens with the sale as it is and sends only the figures she changed', async () => {
  const corrected: Sale = {
    ...ownSale,
    marketplace: 'poshmark',
    shippingCost: usd(525),
    profit: usd(-437),
    correctedFigures: ['marketplace', 'shipping_cost'],
  };
  const { handler, sent } = correcting(() => corrected);
  await open('/sales/sale-own', handler);
  await screen.findByRole('heading', { level: 1, name: 'Trucker Jacket' });
  // A sale she marked sold herself and never corrected says nothing about whose its figures are.
  expect(screen.queryByText(/You corrected/)).toBeNull();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Edit' }));

  const form = within(screen.getByRole('dialog', { name: 'Edit sale' }));
  expect(
    form.getByText(
      "This changes the sale in Listora only. Nothing changes on a shop, and each change is kept in the sale's history.",
    ),
  ).toBeDefined();
  expect(form.getByLabelText('Sold for')).toHaveProperty('value', '11.00');
  expect(form.getByLabelText('Shipping the buyer paid')).toHaveProperty('value', '5.00');
  expect(form.getByLabelText('Day it sold')).toHaveProperty('value', '2026-12-14');
  expect(form.getByLabelText('Fees')).toHaveProperty('value', '6.12');
  expect(form.getByText('As eBay reported them.')).toBeDefined();
  expect(form.getByLabelText('Label cost')).toHaveProperty('value', '4.50');
  expect(form.getByLabelText('Where it sold')).toHaveProperty('value', 'ebay');
  // With nothing changed there is nothing to save.
  const save = form.getByRole('button', { name: 'Save' });
  expect(save).toHaveProperty('disabled', true);

  await user.clear(form.getByLabelText('Label cost'));
  await user.type(form.getByLabelText('Label cost'), '5.25');
  await user.selectOptions(form.getByLabelText('Where it sold'), 'Poshmark');
  await user.click(save);

  // The page shows the server's answer, and says which figures are hers now.
  expect(await screen.findByText('You corrected where it sold and the label cost.')).toBeDefined();
  // The form closes with the answer too, a moment after the page shows it.
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit sale' })).toBeNull();
  });
  expect(screen.getByText('Sold on Poshmark · Dec 14, 2026')).toBeDefined();
  // The history keeps the change in plain words, newest first, without Listora's own checks.
  const history = await screen.findByRole('region', { name: 'History' });
  expect(
    within(history)
      .getAllByRole('listitem')
      .map((line) => line.firstElementChild?.textContent),
  ).toEqual(['You changed the label cost from $4.50 to $5.25', 'Sold on eBay']);
  expect(sent).toEqual([
    {
      path: '/v1/sales/sale-own',
      timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
      typed: null,
      body: { marketplace: 'poshmark', shippingCost: usd(525) },
    },
  ]);
});

test('a change to a sale on a paid statement is asked in the server’s sentence and saved only with the typed word', async () => {
  const question =
    "This sale is on Client 3's statement for December 2026, which you marked paid. With this change their share of it comes to $30.00, not the $32.00 you paid them: $2.00 less. The paid statement stays as it is, so settle the difference with them yourself. Nothing changes on a shop.";
  const corrected: Sale = {
    ...clientSale,
    fees: [
      {
        type: 'other',
        amount: usd(2500),
        source: 'actual',
        description: 'Fees, as you corrected them',
      },
    ],
    feesEstimated: false,
    netProceeds: usd(7500),
    profit: usd(7500),
    correctedFigures: ['fees'],
  };
  const { handler, sent } = correcting(({ typed }, count) => {
    if (count === 1) {
      return errorResponse(422, 'validation_failed', 'The fees are more than the buyer paid.');
    }
    return typed === 'remove'
      ? corrected
      : errorResponse(
          409,
          'confirmation_required',
          `${question} Nothing has changed yet. To save the change anyway, type the word and send it again.`,
          { fieldErrors: [{ field: 'listora-confirm', message: question }] },
        );
  });
  await open('/sales/sale-client', handler);
  await screen.findByRole('heading', { level: 1, name: 'Linen Blend Blazer' });
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('dialog', { name: 'Edit sale' }));
  expect(
    form.getByText("Listora's estimate. Type what Poshmark took to make it exact."),
  ).toBeDefined();
  await user.clear(form.getByLabelText('Fees'));
  await user.type(form.getByLabelText('Fees'), '25');

  // A refusal is shown in the API's words, and the form keeps what she typed.
  await user.click(form.getByRole('button', { name: 'Save' }));
  expect(await form.findByText('The fees are more than the buyer paid.')).toBeDefined();
  expect(form.getByLabelText('Fees')).toHaveProperty('value', '25.00');

  // The server asks before it changes a paid sale; keeping the sale sends nothing more.
  await user.click(form.getByRole('button', { name: 'Save' }));
  const ask = within(
    await screen.findByRole('alertdialog', { name: 'Save the change to a paid sale?' }),
  );
  expect(ask.getByText(question)).toBeDefined();
  expect(ask.getByRole('button', { name: 'Save the change' })).toHaveProperty('disabled', true);
  await user.click(ask.getByRole('button', { name: 'Keep the sale as it is' }));
  expect(sent).toHaveLength(2);
  expect(screen.getByRole('dialog', { name: 'Edit sale' })).toBeDefined();

  await user.click(form.getByRole('button', { name: 'Save' }));
  await typeRemove(user, await screen.findByRole('alertdialog'));
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Save the change' }),
  );
  expect(await screen.findByText('You corrected the fees.')).toBeDefined();
  // The fee line is hers now, and no longer said to be from the shop.
  const money = within(screen.getByRole('region', { name: 'Fees and profit' }));
  expect(money.getByText('Corrected by you')).toBeDefined();
  expect(money.queryByText('From Poshmark')).toBeNull();
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit sale' })).toBeNull();
  });
  // Only the request made from the question's own button carried the word, with the same figures.
  expect(sent.map((one) => one.typed)).toEqual([null, null, null, 'remove']);
  expect(sent.map((one) => one.body)).toEqual(
    Array.from({ length: 4 }, () => ({ fees: usd(2500) })),
  );
});

test('a sale read from a shop says so and keeps where it sold', async () => {
  const read: Sale = { ...ownSale, id: 'sale-read', detectionSource: 'poll' };
  const handler = api((request) =>
    new URL(request.url).pathname === '/v1/sales/sale-read' ? Response.json(read) : undefined,
  );
  const app = await open('/sales/sale-read', handler);
  await screen.findByRole('heading', { level: 1, name: 'Trucker Jacket' });
  expect(screen.getByText('eBay reported what it sold for and the day.')).toBeDefined();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('dialog', { name: 'Edit sale' }));
  expect(form.queryByLabelText('Where it sold')).toBeNull();
  expect(
    form.getByText('Where it sold: eBay. Listora read this sale from eBay, so this stays.'),
  ).toBeDefined();
  expect(form.getByText(/eBay reported this sale, so change a figure only where/)).toBeDefined();
  await user.click(form.getByRole('button', { name: 'Cancel' }));
  expect(app.requests.every((request) => request.method === 'GET')).toBe(true);
});

test('a sale that does not stand has no Edit', async () => {
  await open('/sales/sale-returned');
  await screen.findByText('No profit: the sale was returned.');
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
});
