import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse, testApp } from '../../testing/app.tsx';
import { feature } from './feature.ts';
import type { TodayIssue, TodayOrder } from './OrderSections.tsx';
import {
  drawSignedIn,
  GIVE_BACK_CARD,
  orderFixture,
  QUIET_WEEK,
  routes,
  SHIP_CARD,
} from './testing/app.ts';

const ISSUE: TodayIssue = {
  id: 'issue:op-1',
  item: { id: 'item-9', sku: 'LST-000009', title: 'Wool coat' },
  saleId: 'sale-9',
  soldOn: 'depop',
  listingId: 'listing-9',
  marketplace: 'poshmark',
  title: 'Still for sale on Poshmark',
  detail: "It sold on Depop, but Listora couldn't end its Poshmark listing.",
  statusDisplay: { tone: 'failed', label: "Couldn't end the listing. Tap Retry." },
  action: 'retry',
  operationId: 'op-1',
};

/** An API that keeps the orders and moves one as the real one does. */
function shop(start: TodayOrder[], issues: TodayIssue[] = [], cards: unknown[] = []) {
  const state = { orders: start, issues, calls: [] as string[] };
  const at = (stage: string) => state.orders.filter((order) => order.fulfillment.stage === stage);
  const move = (id: string, stage: 'to_pack' | 'to_ship' | 'completed') => () => {
    state.calls.push(`${id}:${stage}`);
    state.orders = state.orders.map((order) =>
      order.saleId === `sale-${id}` ? orderFixture(id, order.items[0]?.title ?? '', stage) : order,
    );
    return Response.json({ id: `sale-${id}` });
  };
  const handler = routes({
    'GET /v1/today': () =>
      Response.json({
        generatedAt: '2026-12-14T12:00:00Z',
        money: { thisWeek: QUIET_WEEK, lastWeek: QUIET_WEEK },
        cards,
        orders: { toPack: at('to_pack'), toShip: at('to_ship'), completed: at('completed') },
        issues: state.issues,
      }),
    'POST /v1/sales/sale-1/pack': move('1', 'to_ship'),
    'POST /v1/sales/sale-1/unpack': move('1', 'to_pack'),
    'POST /v1/sales/sale-1/ship': move('1', 'completed'),
    'POST /v1/sales/sale-1/unship': move('1', 'to_ship'),
    'POST /v1/sales/sale-2/pack': () =>
      errorResponse(409, 'invalid_state_transition', 'This order no longer needs a package.'),
    'POST /v1/operations/op-1/retry': () => {
      state.issues = [];
      return Response.json({ id: 'op-1' });
    },
  });
  return { state, app: testApp({ features: [feature], handler }) };
}

beforeEach(() => {
  window.history.pushState({}, '', '/today');
});
afterEach(dismissToasts);

const list = (name: string) => screen.queryByRole('list', { name });

test('an order shows only what packing needs, and one press each packs it, ships it, and takes either back', async () => {
  const { state, app } = shop([orderFixture('1', 'Denim jacket'), orderFixture('2', 'Skirt')]);
  const user = await drawSignedIn(app);

  const toPack = await screen.findByRole('list', { name: 'To Pack' });
  expect(screen.getByRole('heading', { name: 'To Pack (2)' })).toBeDefined();
  const [row] = within(toPack).getAllByRole('listitem') as [HTMLElement];
  expect(row.textContent).toBe(
    'Denim jacket\u00a0·\u00a0MJR001 · Bin B-12Depop · Sold Dec 12 · $45.00To packPackAlready Shipped',
  );
  expect(within(row).getByRole('link').getAttribute('href')).toBe('/sales/sale-1');

  // Pack: no question, no scan. The row moves on, and Undo is offered.
  await user.click(screen.getByRole('button', { name: 'Pack: Denim jacket' }));
  expect(await screen.findByRole('heading', { name: 'To Ship (1)' })).toBeDefined();
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => {
    expect(list('To Ship')).toBeNull();
  });
  expect(state.calls).toEqual(['1:to_ship', '1:to_pack']);

  // Already Shipped, straight from To Pack: it leaves the open sections, and can be taken back
  // later from Completed, which is folded away.
  await user.click(screen.getByRole('button', { name: 'Already Shipped: Denim jacket' }));
  await screen.findByRole('heading', { name: 'Completed (1)' });
  expect(list('Completed')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show completed orders' }));
  await user.click(screen.getByRole('button', { name: 'Undo shipped: Denim jacket' }));
  await screen.findByRole('heading', { name: 'To Ship (1)' });
});

test("a refusal is said in the server's words, and the order stays where it is", async () => {
  const { app } = shop([orderFixture('2', 'Skirt')]);
  const user = await drawSignedIn(app);
  await user.click(await screen.findByRole('button', { name: 'Pack: Skirt' }));
  expect(await screen.findByText('Skirt: This order no longer needs a package.')).toBeDefined();
  expect(list('To Pack')).not.toBeNull();
});

test('an issue is apart from the orders, with Retry on it, and the old cards do not repeat either', async () => {
  const { app } = shop([orderFixture('1', 'Denim jacket')], [ISSUE], [SHIP_CARD, GIVE_BACK_CARD]);
  const user = await drawSignedIn(app);
  const issues = await screen.findByRole('list', { name: 'Marketplace Issues' });
  expect(issues.textContent).toContain('Wool coat: Still for sale on Poshmark');
  expect(screen.getByText('3 things need you')).toBeDefined();
  expect(
    within(screen.getByRole('list', { name: 'What needs you' })).getAllByRole('article'),
  ).toHaveLength(1);
  // The order's own buttons are there whatever the issue.
  expect(screen.getByRole('button', { name: 'Pack: Denim jacket' })).toBeDefined();
  await user.click(screen.getByRole('button', { name: 'Retry: Wool coat on Poshmark' }));
  await waitFor(() => {
    expect(list('Marketplace Issues')).toBeNull();
  });
});

test('thirty orders are thirty short rows, each with its own buttons', async () => {
  const many = Array.from({ length: 30 }, (_, index) =>
    orderFixture(String(index), `Item ${String(index)}`),
  );
  await drawSignedIn(shop(many).app);
  const toPack = await screen.findByRole('list', { name: 'To Pack' });
  expect(within(toPack).getAllByRole('listitem')).toHaveLength(30);
  expect(within(toPack).getAllByRole('button', { name: /^Pack:/ })).toHaveLength(30);
});
