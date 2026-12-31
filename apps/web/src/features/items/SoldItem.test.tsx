import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { activityFixture, itemFixture, itemsApp, listingFixture } from './testing/fixtures.ts';
import type { Item } from './words.ts';

afterEach(dismissToasts);

const SALE = {
  id: 'sale-1',
  marketplace: 'depop',
  items: [
    { itemId: 'item-1', sku: 'LST-000001', salePrice: { amountCents: 5000, currency: 'USD' } },
  ],
  soldAt: '2026-12-02T18:00:00Z',
  salePrice: { amountCents: 5000, currency: 'USD' },
  detectionSource: 'poll',
  status: 'detected',
  fulfillment: {
    stage: 'to_pack',
    statusDisplay: { tone: 'neutral', label: 'To pack' },
    canPack: true,
    canShip: true,
    canUndoPack: false,
    canUndoShip: false,
  },
  availableActions: ['mark_shipped'],
  isDoubleSale: false,
  delistRuns: [],
  doubleSales: [],
  createdAt: '2026-12-02T18:00:00Z',
  updatedAt: '2026-12-02T18:00:00Z',
};

async function draw(item: Item) {
  const sent: { path: string; body: unknown }[] = [];
  await itemsApp('/items/item-1', async (request, url) => {
    if (url.pathname === '/v1/items/item-1/activity') {
      return Response.json({ data: [activityFixture('a1')] });
    }
    if (url.pathname === '/v1/items/item-1') return Response.json(item);
    if (url.pathname === '/v1/sales/sale-1') return Response.json(SALE);
    if (request.method === 'POST') {
      const text = await request.text();
      sent.push({ path: url.pathname, body: text === '' ? null : JSON.parse(text) });
      return Response.json(SALE, { status: url.pathname === '/v1/sales' ? 201 : 200 });
    }
    return undefined;
  });
  return { user: userEvent.setup(), sent };
}

test('a sold item leads with its order and its buttons, and its marketplaces are folded away', async () => {
  const { user, sent } = await draw(
    itemFixture({
      status: 'sold',
      listings: [listingFixture()],
      saleSummary: {
        saleId: 'sale-1',
        soldAt: SALE.soldAt,
        salePrice: { amountCents: 5000, currency: 'USD' },
      },
      delistRun: {
        id: 'run-1',
        saleId: 'sale-1',
        itemId: 'item-1',
        soldOn: 'depop',
        status: 'needs_attention',
        statusDisplay: { tone: 'failed', label: "Couldn't end the listing on eBay." },
        escalated: false,
        startedAt: SALE.soldAt,
        results: [
          {
            listingId: 'listing-1',
            marketplace: 'ebay',
            mode: 'api',
            state: 'failed',
            statusDisplay: { tone: 'failed', label: "Couldn't end the listing. Tap Retry." },
            operationId: 'op-1',
            attempt: 7,
            maxAttempts: 7,
            updatedAt: SALE.soldAt,
          },
        ],
      },
    }),
  );
  const headings = async () => {
    await screen.findByRole('button', { name: /^Pack:/ });
    return within(screen.getByRole('main'))
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
  };
  expect((await headings()).slice(0, 2)).toEqual(['Order', 'Marketplaces']);
  expect(screen.queryByRole('list', { name: 'Marketplaces' })).toBeNull();

  // The failed end is a short warning with Retry; it does not hold up Pack.
  await user.click(screen.getByRole('button', { name: /^Retry:/ }));
  await user.click(screen.getByRole('button', { name: /^Pack:/ }));
  await waitFor(() => {
    expect(sent.map(({ path }) => path)).toEqual([
      '/v1/operations/op-1/retry',
      '/v1/sales/sale-1/pack',
    ]);
  });
  await user.click(screen.getByRole('button', { name: 'Show marketplaces' }));
  expect(screen.getByRole('list', { name: 'Marketplaces' })).toBeDefined();
});

test('a sold item with no sale offers Mark as sold: the shop, the price, and the day', async () => {
  const item = itemFixture({ status: 'sold', listings: [listingFixture({ status: 'sold' })] });
  const { user, sent } = await draw(item);
  await user.click(await screen.findByRole('button', { name: 'Mark as sold' }));
  const dialog = await screen.findByRole('dialog', { name: 'Mark as sold' });
  // It says what recording the sale does elsewhere, and the shop its listing says sold is chosen.
  expect(dialog.textContent).toContain('Listora ends its listing there.');
  expect(screen.getByLabelText<HTMLSelectElement>('Where it sold').value).toBe('ebay');
  await user.type(screen.getByLabelText('Sold for'), '45');
  await user.click(screen.getAllByRole('button', { name: 'Mark as sold' }).at(-1) ?? document.body);
  await waitFor(() => {
    expect(sent).toHaveLength(1);
  });
  expect(sent[0]).toMatchObject({
    path: '/v1/sales',
    body: {
      marketplace: 'ebay',
      items: [{ itemId: 'item-1', salePrice: { amountCents: 4500, currency: 'USD' } }],
    },
  });
});
