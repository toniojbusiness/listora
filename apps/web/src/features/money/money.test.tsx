import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test } from 'vitest';

import { AppContext } from '../../app-context.tsx';
import { dismissToasts } from '../../design/index.ts';
import { errorResponse } from '../../testing/app.tsx';
import { typeRemove } from '../../testing/removal.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { feature } from './feature.ts';
import { EveryoneMoneySection, MoneySection, owedNow } from './MoneySection.tsx';
import { currentMonthIn, monthTitle, shiftMonth, todayIn } from './month.ts';
import { SaleSplitSection } from './SaleSplitSection.tsx';
import { openMoney, type Answer } from './testing/api.tsx';
import {
  estimatedStatement,
  listedClient,
  openStatement,
  paidStatement,
  payday,
  saleLine,
  saleSplit,
  summary,
  supplies,
  takeHome,
  totals,
  usd,
  without,
} from './testing/fixtures.ts';

afterEach(dismissToasts);

const thisMonth = currentMonthIn(sellerTimeZone());
const today = todayIn(sellerTimeZone());
const STATEMENT = '/v1/consignment/clients/client-3/statements/2026-12';

test('Money shows the take-home, payday, and supplies of a month as the server sent them', async () => {
  const { sent, user } = await openMoney('/money', ({ path, query }) => {
    const month = query.get('month') ?? '';
    if (path === '/v1/consignment/take-home') return Response.json(takeHome({ month }));
    if (path === '/v1/consignment/payday') return Response.json(payday({ month }));
    if (path === '/v1/consignment/supplies') return Response.json(supplies({ month }));
    return undefined;
  });

  expect(await screen.findByRole('heading', { level: 1, name: 'Money' })).toBeDefined();
  expect(screen.getByRole('heading', { name: monthTitle(thisMonth) })).toBeDefined();

  const home = within(await screen.findByRole('region', { name: 'Your take-home' }));
  expect(home.getByText("Your share of clients' items").closest('div')?.textContent).toBe(
    "Your share of clients' items$54.001 item sold",
  );
  expect(home.getByText('Your own items').closest('div')?.textContent).toContain(
    '$41.252 items sold',
  );
  // Supplies are shown as the amount sent, named as taken off: nothing is negated here.
  expect(home.getByText('Supplies, taken off').closest('div')?.textContent).toContain('$12.00');
  expect(home.getByText('Take-home').closest('div')?.textContent).toContain('$83.25');
  expect(
    home.getByText(
      'Your clients earned $36.00. Profit, Today, and Reports show what you keep too, before supplies come off.',
    ),
  ).toBeDefined();

  const pay = within(screen.getByRole('region', { name: 'Payday' }));
  expect(pay.getByText('Owed to clients').closest('div')?.textContent).toContain('$36.00');
  expect(pay.queryByText('Already paid')).toBeNull();
  const row = pay.getByRole('link', { name: 'Client 3' });
  expect(row.getAttribute('href')).toBe(`/money/statements/client-3_${thisMonth}`);
  const item = row.closest('li');
  expect(item?.textContent).toContain('Invented Name 3 · Venmo @invented');
  expect(item?.textContent).toContain('$36.00');
  expect(item?.textContent).toContain('Owed');

  const bought = within(screen.getByRole('region', { name: 'Supplies' }));
  expect(bought.getByText('Spent on supplies').closest('div')?.textContent).toContain(
    '$12.001 restock',
  );
  expect(
    bought.getByText(/^Last restocked Dec 2(, 2026)?\. You restock about every 14 days\.$/),
  ).toBeDefined();
  expect(bought.getByRole('link', { name: 'Supplies log' }).getAttribute('href')).toBe(
    `/money/supplies?month=${thisMonth}`,
  );

  // Every read named the month and, where days are counted, the seller's time zone.
  expect([...new Set(sent.map((one) => one.path))].toSorted()).toEqual([
    '/v1/consignment/payday',
    '/v1/consignment/supplies',
    '/v1/consignment/take-home',
  ]);
  expect(sent.every((one) => one.query.get('month') === thisMonth)).toBe(true);
  expect(sent.find((one) => one.path.endsWith('payday'))?.query.get('timeZone')).toBe(
    sellerTimeZone(),
  );

  // The month never steps past the one that contains today; the month before is asked for.
  expect(screen.getByRole('button', { name: 'Next month' })).toHaveProperty('disabled', true);
  await user.click(screen.getByRole('button', { name: 'Previous month' }));
  const before = shiftMonth(thisMonth, -1);
  expect(await screen.findByRole('heading', { name: monthTitle(before) })).toBeDefined();
  await waitFor(() => {
    expect(
      new Set(sent.filter((one) => one.query.get('month') === before).map((one) => one.path)).size,
    ).toBe(3);
  });
  expect(window.location.search).toBe(`?month=${before}`);
  expect(screen.getByRole('button', { name: 'Next month' })).toHaveProperty('disabled', false);
});

test('Money says what is estimated and already paid, and a month ahead shows this month', async () => {
  const { sent } = await openMoney('/money?month=2999-01', ({ path, query }) => {
    const month = query.get('month') ?? '';
    if (path === '/v1/consignment/take-home') {
      return Response.json(takeHome({ month, estimated: true }));
    }
    if (path === '/v1/consignment/payday') {
      return Response.json(
        payday({
          month,
          estimatedCount: 1,
          paidTotal: usd(20_00),
          clients: [
            {
              client: {
                id: 'client-3',
                number: 3,
                name: 'Invented Name 3',
                codeLetters: 'QAB',
                color: 'violet',
              },
              statement: summary({
                payBlocker: 'estimated_lines',
                payBlockerMessage: 'Type the payout first.',
                totals: totals({ estimatedCount: 1 }),
              }),
            },
          ],
        }),
      );
    }
    if (path === '/v1/consignment/supplies') {
      return Response.json(supplies({ month, entries: [], total: usd(0), restockDays: 0 }));
    }
    return undefined;
  });

  expect(await screen.findByText('Take-home (estimated)')).toBeDefined();
  expect(screen.getByText('Estimated: a sale this month still has estimated fees.')).toBeDefined();
  expect(
    screen.getByText(
      '1 sold item still has estimated fees. Type the payout its site showed before paying.',
    ),
  ).toBeDefined();
  expect(screen.getByText('Already paid').closest('div')?.textContent).toContain('$20.00');
  expect(
    within(screen.getByRole('main')).getByRole('link', { name: 'Client 3' }).closest('li')
      ?.textContent,
  ).toContain('1 estimated');
  expect(screen.getByText('No restock this month')).toBeDefined();
  expect(sent.every((one) => one.query.get('month') === thisMonth)).toBe(true);
});

test("Money that cannot be read says so in the API's words and tries again", async () => {
  let down = true;
  const { user } = await openMoney('/money', ({ path, query }) => {
    const month = query.get('month') ?? '';
    if (path === '/v1/consignment/take-home') {
      return down
        ? errorResponse(404, 'not_found', 'Money is not here right now.')
        : Response.json(takeHome({ month }));
    }
    if (path === '/v1/consignment/payday') return Response.json(payday({ month, clients: [] }));
    if (path === '/v1/consignment/supplies') return Response.json(supplies({ month }));
    return undefined;
  });
  expect((await screen.findByRole('alert')).textContent).toContain('Money is not here right now.');
  down = false;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Take-home')).toBeDefined();
  expect(
    screen.getByText('No clients yet. Add a client, and what they are owed shows here.'),
  ).toBeDefined();
});

test("a statement waits for its site's payout; once typed, it is marked paid for the total shown", async () => {
  let statement = estimatedStatement();
  const { user, changes } = await openMoney(
    '/money/statements/client-3_2026-12',
    ({ method, path }) => {
      if (method === 'GET' && path === STATEMENT) return Response.json(statement);
      if (method === 'PUT' && path === '/v1/consignment/sales/sale-1/site-payout') {
        statement = openStatement();
        return Response.json(saleSplit());
      }
      if (method === 'POST' && path === `${STATEMENT}/payout`) {
        statement = paidStatement();
        return Response.json(statement, { status: 201 });
      }
      return undefined;
    },
  );

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 3 - Invented Name 3 - QAB' }),
  ).toBeDefined();
  expect(screen.getByText('December 2026 statement')).toBeDefined();
  // The server's reason shows as given, and "Mark paid" is not offered while it stands.
  expect(screen.getByText('Not ready to pay')).toBeDefined();
  expect(
    screen.getByText(
      'One sold item still has estimated fees. Type the payout its site showed, then mark this paid.',
    ),
  ).toBeDefined();
  expect(screen.queryByRole('button', { name: /Mark paid/ })).toBeNull();
  expect(screen.getByText("Client 3's share (estimated)").closest('div')?.textContent).toContain(
    '$32.00',
  );
  const items = within(screen.getByRole('region', { name: 'Items' }));
  expect(items.getByText('Linen Blend Blazer')).toBeDefined();
  expect(items.getByText('QAB001')).toBeDefined();
  expect(items.getByText('Sold Dec 14 on Poshmark')).toBeDefined();
  expect(items.getByText("Client's 40%")).toBeDefined();
  expect(items.getByText('Estimated fees')).toBeDefined();
  // Each figure of the sentence is one the server sent.
  expect(
    items.getByText(
      'Sold for $100.00. $80.00 left to share after fees and shipping. You keep $48.00.',
    ),
  ).toBeDefined();
  expect(items.getByRole('link', { name: 'See the sale' }).getAttribute('href')).toBe(
    '/sales/sale-1',
  );

  await user.click(items.getByRole('button', { name: 'Type the payout Poshmark showed' }));
  const payout = within(screen.getByRole('dialog', { name: "Site's payout" }));
  await user.type(payout.getByLabelText('Payout Poshmark showed'), '90');
  await user.click(payout.getByRole('button', { name: 'Save payout' }));

  // The split is final: the statement was read again, and the total to pay is the server's.
  const markPaid = await screen.findByRole('button', { name: 'Mark paid · $36.00' });
  expect(screen.queryByText('Not ready to pay')).toBeNull();
  expect(screen.queryByText('Estimated fees')).toBeNull();
  expect(changes()[0]).toMatchObject({
    method: 'PUT',
    body: { payout: { amountCents: 9000, currency: 'USD' } },
  });
  expect(changes()[0]?.query.get('timeZone')).toBe(sellerTimeZone());

  await user.click(markPaid);
  const pay = within(screen.getByRole('dialog', { name: 'Mark paid' }));
  expect(pay.getByText('Pay Client 3').closest('div')?.textContent).toBe(
    'Pay Client 3$36.00Venmo @invented',
  );
  expect(
    pay.getByText('Listora moves no money. Pay Invented Name 3 yourself, then mark it here.'),
  ).toBeDefined();
  // Today to start with, never later.
  expect(pay.getByLabelText('Paid on')).toHaveProperty('value', today);
  expect(pay.getByLabelText('Paid on').getAttribute('max')).toBe(today);
  await user.type(pay.getByLabelText('Note (optional)'), ' In person ');
  await user.click(pay.getByRole('button', { name: 'Mark paid' }));

  expect(await screen.findByRole('region', { name: 'Payout' })).toBeDefined();
  const paid = changes()[1];
  expect(paid).toMatchObject({
    method: 'POST',
    path: `${STATEMENT}/payout`,
    body: {
      paidOn: today,
      timeZone: sellerTimeZone(),
      // The total as shown, so a statement that changed meanwhile is refused.
      expectedTotal: { amountCents: 3600, currency: 'USD' },
      note: 'In person',
    },
  });
  expect(paid?.key).toMatch(/^[0-9a-f-]{36}$/);
  // The dialog closes once the statement has been read again.
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Mark paid' })).toBeNull();
  });
  expect(screen.queryByRole('button', { name: /Mark paid/ })).toBeNull();
  expect(screen.getAllByText('Paid Dec 5').length).toBeGreaterThan(0);
  expect(screen.getByText('Paid Dec 5, 2026').closest('div')?.textContent).toContain(
    '$36.00Venmo @invented',
  );
  expect(screen.getByText('Paid in person')).toBeDefined();
});

test('a statement that changed since it was shown is refused, read again, and shows its new total', async () => {
  let statement = openStatement();
  const { user, changes, sent } = await openMoney(
    '/money/statements/client-3_2026-12',
    ({ method, path }) => {
      if (method === 'GET' && path === STATEMENT) return Response.json(statement);
      if (method === 'POST' && path === `${STATEMENT}/payout`) {
        // Meanwhile, on the iPad, another of the client's items sold.
        statement = openStatement({
          totals: totals({ lineCount: 2, clientTotal: usd(52_00), sellerTotal: usd(78_00) }),
          lines: [
            saleLine(),
            saleLine({ saleId: 'sale-2', clientCode: 'QAB002', title: 'Wool Scarf' }),
          ],
        });
        return errorResponse(
          409,
          'version_conflict',
          'This statement changed since you opened it. Check the new total, then mark it paid.',
        );
      }
      return undefined;
    },
  );

  await user.click(await screen.findByRole('button', { name: 'Mark paid · $36.00' }));
  const pay = within(screen.getByRole('dialog', { name: 'Mark paid' }));
  await user.click(pay.getByRole('button', { name: 'Mark paid' }));

  // Nothing was paid: the API's words show, and the dialog now holds the new total.
  expect((await pay.findByRole('alert')).textContent).toContain(
    'This statement changed since you opened it. Check the new total, then mark it paid.',
  );
  await waitFor(() => {
    expect(pay.getByText('Pay Client 3').closest('div')?.textContent).toContain('$52.00');
  });
  expect(
    sent.filter((one) => one.method === 'GET' && one.path === STATEMENT).length,
  ).toBeGreaterThan(1);
  expect(screen.getByText('Wool Scarf')).toBeDefined();

  // Paying the new total is a new payment: its own key, and the new total as expected.
  await user.click(pay.getByRole('button', { name: 'Mark paid' }));
  await waitFor(() => {
    expect(changes()).toHaveLength(2);
  });
  const [first, second] = changes();
  expect(first?.body).toMatchObject({ expectedTotal: { amountCents: 3600 } });
  expect(second?.body).toMatchObject({ expectedTotal: { amountCents: 5200 } });
  expect(second?.key).not.toBe(first?.key);
});

test('a payment whose answer was lost is sent again with the same key, so it is paid once', async () => {
  let lost = true;
  const { user, changes } = await openMoney(
    '/money/statements/client-3_2026-12',
    ({ method, path }) => {
      if (method === 'GET' && path === STATEMENT) return Response.json(openStatement());
      if (method === 'POST' && path === `${STATEMENT}/payout`) {
        if (lost) {
          lost = false;
          return errorResponse(503, 'unavailable', "Listora isn't available right now.");
        }
        return Response.json(paidStatement(), { status: 201 });
      }
      return undefined;
    },
  );
  await user.click(await screen.findByRole('button', { name: 'Mark paid · $36.00' }));
  const pay = within(screen.getByRole('dialog', { name: 'Mark paid' }));
  await user.click(pay.getByRole('button', { name: 'Mark paid' }));
  expect((await pay.findByRole('alert')).textContent).toContain(
    "Listora isn't available right now.",
  );
  await user.click(pay.getByRole('button', { name: 'Mark paid' }));
  await waitFor(() => {
    expect(changes()).toHaveLength(2);
  });
  expect(changes()[1]?.key).toBe(changes()[0]?.key);
  expect(changes()[1]?.body).toEqual(changes()[0]?.body);
});

test('a payout cannot be dated after today', async () => {
  const { user, changes } = await openMoney(
    '/money/statements/client-3_2026-12',
    ({ method, path }) =>
      method === 'GET' && path === STATEMENT ? Response.json(openStatement()) : undefined,
  );
  await user.click(await screen.findByRole('button', { name: 'Mark paid · $36.00' }));
  const pay = within(screen.getByRole('dialog', { name: 'Mark paid' }));
  await user.clear(pay.getByLabelText('Paid on'));
  await user.type(pay.getByLabelText('Paid on'), '2999-01-01');
  await user.click(pay.getByRole('button', { name: 'Mark paid' }));
  expect(await pay.findByText('Choose the day you paid, today or earlier.')).toBeDefined();
  expect(changes()).toEqual([]);
});

test('a paid statement shows how it was paid, and its payout is undone only after asking', async () => {
  let statement = paidStatement();
  let refuse = true;
  const { user, changes } = await openMoney(
    '/money/statements/client-3_2026-12',
    ({ method, path }) => {
      if (method === 'GET' && path === STATEMENT) return Response.json(statement);
      if (method === 'DELETE' && path === `${STATEMENT}/payout`) {
        if (refuse) {
          refuse = false;
          return errorResponse(
            409,
            'invalid_state_transition',
            'Only the latest paid statement can be undone.',
          );
        }
        statement = openStatement();
        return new Response(null, { status: 204 });
      }
      return undefined;
    },
  );

  const payout = within(await screen.findByRole('region', { name: 'Payout' }));
  // A frozen line says the day it was paid and takes no payout.
  expect(screen.queryByRole('button', { name: /Type the payout/ })).toBeNull();
  await user.click(payout.getByRole('button', { name: 'Undo payout' }));
  const ask = within(screen.getByRole('alertdialog', { name: 'Undo this payout?' }));
  expect(
    ask.getByText(
      'The statement is open again and follows the sales as they are now. The day you paid and your note leave Listora. Use this for a payout marked by mistake. Nothing is sent to your client.',
    ),
  ).toBeDefined();
  // The button that undoes waits for the word, and "Keep it paid" changes nothing.
  expect(ask.getByRole('button', { name: 'Undo payout' })).toHaveProperty('disabled', true);
  await user.click(ask.getByRole('button', { name: 'Keep it paid' }));
  expect(changes()).toEqual([]);

  await user.click(payout.getByRole('button', { name: 'Undo payout' }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Undo payout' }),
  );
  expect(await screen.findByText("That didn't go through")).toBeDefined();
  expect(screen.getByText('Only the latest paid statement can be undone.')).toBeDefined();
  expect(screen.getByRole('region', { name: 'Payout' })).toBeDefined();

  await user.click(payout.getByRole('button', { name: 'Undo payout' }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Undo payout' }),
  );
  expect(await screen.findByRole('button', { name: 'Mark paid · $36.00' })).toBeDefined();
  expect(screen.queryByRole('region', { name: 'Payout' })).toBeNull();
  // Each undo carried the word she typed, and nothing else did.
  expect(changes().map((one) => one.typedRemoval)).toEqual(
    changes().map((one) => (one.method === 'DELETE' ? 'remove' : null)),
  );
  expect(changes().map((one) => `${one.method} ${one.path}`)).toEqual([
    `DELETE ${STATEMENT}/payout`,
    `DELETE ${STATEMENT}/payout`,
  ]);
});

test('a return and a carried line show their amounts as the server sent them', async () => {
  await openMoney('/money/statements/client-3_2026-12', ({ method, path }) =>
    method === 'GET' && path === STATEMENT
      ? Response.json(
          openStatement({
            totals: totals({
              lineCount: 2,
              salePrice: usd(0),
              deductions: usd(0),
              net: usd(0),
              clientTotal: usd(0),
              sellerTotal: usd(0),
              carriedClientTotal: usd(36_00),
            }),
            lines: [
              saleLine({ carriedOver: true, occurredOn: '2026-11-20' }),
              saleLine({
                kind: 'return',
                occurredOn: '2026-12-02',
                salePrice: usd(-100_00),
                fees: usd(-10_00),
                net: usd(-90_00),
                clientShare: usd(-36_00),
                sellerShare: usd(-54_00),
              }),
            ],
            payBlocker: 'nothing_owed',
            payBlockerMessage: 'Nothing is owed: it carries to the next statement.',
          }),
        )
      : undefined,
  );
  expect(await screen.findByText('Nothing to pay')).toBeDefined();
  expect(screen.getByText('Nothing is owed: it carries to the next statement.')).toBeDefined();
  expect(
    screen.getByText('$36.00 of their share is carried over from earlier months.'),
  ).toBeDefined();
  const [carried, returned] = within(screen.getByRole('region', { name: 'Items' })).getAllByRole(
    'listitem',
  );
  expect(carried?.textContent).toContain('Sold Nov 20 on Poshmark');
  expect(carried?.textContent).toContain('Carried over');
  expect(returned?.textContent).toContain('Returned Dec 2');
  expect(returned?.textContent).toContain('-$36.00');
  expect(returned?.textContent).toContain(
    'Takes back a sale that was paid out. What was shared changes by -$90.00, your share by -$54.00.',
  );
  expect(returned?.textContent).toContain('Return');
  // A return takes no payout.
  if (returned === undefined) throw new Error('the return has no line');
  expect(within(returned).queryByRole('button')).toBeNull();
});

test("a statement that cannot be read says so; a month ahead is the API's to refuse", async () => {
  await openMoney('/money/statements/client-3_2999-01', () =>
    errorResponse(422, 'validation_failed', 'That month has not started yet.'),
  );
  expect((await screen.findByRole('alert')).textContent).toContain(
    'That month has not started yet.',
  );
  expect(
    within(screen.getByRole('main')).getByRole('link', { name: 'Money' }).getAttribute('href'),
  ).toBe('/money?month=2999-01');
});

test("the supplies log adds a purchase under the log's category and deletes one after asking", async () => {
  let log = supplies({ month: thisMonth });
  const { user, changes } = await openMoney('/money/supplies', ({ method, path, body }) => {
    if (method === 'GET' && path === '/v1/consignment/supplies') return Response.json(log);
    if (method === 'POST' && path === '/v1/expenses') {
      const expense = { ...(body as object), id: 'expense-2', createdAt: '2026-12-14T12:00:00Z' };
      log = supplies({
        month: thisMonth,
        entries: [...log.entries, expense as (typeof log.entries)[number]],
        total: usd(20_50),
        restockDays: 2,
      });
      return Response.json(expense, { status: 201 });
    }
    if (method === 'DELETE' && path === '/v1/expenses/expense-1') {
      log = supplies({ month: thisMonth, entries: log.entries.slice(1), total: usd(8_50) });
      return new Response(null, { status: 204 });
    }
    return undefined;
  });

  expect(
    await screen.findByRole('heading', { level: 1, name: `Supplies, ${monthTitle(thisMonth)}` }),
  ).toBeDefined();
  expect((await screen.findByText('Poly mailers')).closest('li')?.textContent).toContain('$12.00');

  await user.click(screen.getByRole('button', { name: 'Add supplies' }));
  const add = within(screen.getByRole('dialog', { name: 'Add supplies' }));
  expect(add.getByLabelText('Bought on')).toHaveProperty('value', today);
  // Nothing to add until there is an amount.
  expect(add.getByRole('button', { name: 'Add supplies' })).toHaveProperty('disabled', true);
  await user.type(add.getByLabelText('What you bought'), ' Tape ');
  await user.type(add.getByLabelText('Amount'), '8.50');

  // A day outside the month shown is refused in words, and nothing is sent.
  await user.clear(add.getByLabelText('Bought on'));
  await user.type(add.getByLabelText('Bought on'), '2020-01-15');
  await user.click(add.getByRole('button', { name: 'Add supplies' }));
  expect(
    await add.findByText(`Choose a day in ${monthTitle(thisMonth)}, today or earlier.`),
  ).toBeDefined();
  expect(changes()).toEqual([]);

  await user.clear(add.getByLabelText('Bought on'));
  await user.type(add.getByLabelText('Bought on'), today);
  await user.click(add.getByRole('button', { name: 'Add supplies' }));
  expect(await screen.findByText('Tape')).toBeDefined();
  expect(changes()[0]).toMatchObject({
    method: 'POST',
    path: '/v1/expenses',
    body: {
      incurredOn: today,
      category: 'Supplies',
      description: 'Tape',
      amount: { amountCents: 850, currency: 'USD' },
    },
  });
  expect(changes()[0]?.key).toMatch(/^[0-9a-f-]{36}$/);
  expect(screen.getByText('Spent on supplies').closest('div')?.textContent).toContain('$20.50');

  await user.click(screen.getByRole('button', { name: /^Delete Poly mailers/ }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog', { name: 'Delete this purchase?' })).getByRole('button', {
      name: 'Delete purchase',
    }),
  );
  await waitFor(() => {
    expect(screen.queryByText('Poly mailers')).toBeNull();
  });
  expect(changes()[1]).toMatchObject({
    method: 'DELETE',
    path: '/v1/expenses/expense-1',
    typedRemoval: 'remove',
  });
  // Adding the purchase carried no word: nothing was removed.
  expect(changes()[0]?.typedRemoval).toBeNull();
});

test('a supplies purchase opens with Edit as it is, and a change is saved under the same category', async () => {
  // A purchase on the first of the month shown, so its day is in the month whenever this runs.
  const first = {
    id: 'expense-1',
    incurredOn: `${thisMonth}-01`,
    category: 'Supplies',
    description: 'Poly mailers',
    amount: usd(12_00),
    createdAt: `${thisMonth}-01T15:00:00Z`,
  };
  let log = supplies({ month: thisMonth, entries: [first] });
  const { user, changes } = await openMoney('/money/supplies', ({ method, path, body }) => {
    if (method === 'GET' && path === '/v1/consignment/supplies') return Response.json(log);
    if (method === 'PUT' && path === '/v1/expenses/expense-1') {
      const changed = { ...first, ...(body as object) };
      log = supplies({ month: thisMonth, entries: [changed], total: usd(14_00) });
      return Response.json(changed);
    }
    return undefined;
  });
  expect((await screen.findByText('Poly mailers')).closest('li')?.textContent).toContain('$12.00');

  await user.click(screen.getByRole('button', { name: /^Edit Poly mailers/ }));
  const edit = within(screen.getByRole('dialog', { name: 'Edit supplies' }));
  // It opens as it is, with nothing to save, and says what a change does.
  expect(edit.getByLabelText('Bought on')).toHaveProperty('value', `${thisMonth}-01`);
  expect(edit.getByLabelText('What you bought')).toHaveProperty('value', 'Poly mailers');
  expect(edit.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', true);
  expect(
    edit.getByText(
      'Saving changes this purchase in your Listora records and your take-home. Nothing changes on a shop.',
    ),
  ).toBeDefined();
  expect(changes()).toEqual([]);

  await user.clear(edit.getByLabelText('Amount'));
  await user.type(edit.getByLabelText('Amount'), '14.00');
  await user.click(edit.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit supplies' })).toBeNull();
  });
  expect((await screen.findByText('Poly mailers')).closest('li')?.textContent).toContain('$14.00');
  expect(changes()).toHaveLength(1);
  expect(changes()[0]).toMatchObject({
    method: 'PUT',
    path: '/v1/expenses/expense-1',
    body: {
      incurredOn: `${thisMonth}-01`,
      category: 'Supplies',
      description: 'Poly mailers',
      amount: { amountCents: 1400, currency: 'USD' },
    },
  });
  // A change removes nothing, so it carries no typed word.
  expect(changes()[0]?.typedRemoval).toBeNull();
});

test('an empty supplies log of an earlier month says what to add, and asks for the day', async () => {
  const before = shiftMonth(thisMonth, -1);
  const { user } = await openMoney(`/money/supplies?month=${before}`, ({ path }) =>
    path === '/v1/consignment/supplies'
      ? Response.json(
          without(
            supplies({ month: before, entries: [], total: usd(0), restockDays: 0 }),
            'lastRestockedOn',
            'averageDaysBetweenRestocks',
          ),
        )
      : undefined,
  );
  expect(
    await screen.findByText(
      `No supplies bought in ${monthTitle(before)} yet. Add what you buy (mailers, tape, labels) to see how often you restock.`,
    ),
  ).toBeDefined();
  expect(
    within(screen.getByRole('main')).getByRole('link', { name: 'Money' }).getAttribute('href'),
  ).toBe(`/money?month=${before}`);
  await user.click(screen.getByRole('button', { name: 'Add supplies' }));
  const day = within(screen.getByRole('dialog', { name: 'Add supplies' })).getByLabelText(
    'Bought on',
  );
  // Not today, which is outside that month: the seller picks the day.
  expect(day).toHaveProperty('value', '');
  expect(day.getAttribute('min')).toBe(`${before}-01`);
});

test('an address that names no statement says so and asks the API nothing', async () => {
  const { sent } = await openMoney('/money/statements/nonsense', () => undefined);
  expect(await screen.findByText('This statement does not exist')).toBeDefined();
  expect(sent).toEqual([]);
});

test('every statement of a client is listed, the newest month first', async () => {
  await openMoney('/money/statements?client=client-3', ({ path }) =>
    path === '/v1/consignment/clients/client-3/statements'
      ? Response.json({
          data: [
            summary(),
            summary({ month: '2026-11', status: 'settled', settledByMonth: '2026-12' }),
          ],
        })
      : undefined,
  );
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 3 - Invented Name 3 - QAB' }),
  ).toBeDefined();
  const rows = await screen.findAllByRole('link', { name: /2026$/ });
  expect(rows.map((row) => row.getAttribute('href'))).toEqual([
    '/money/statements/client-3_2026-12',
    '/money/statements/client-3_2026-11',
  ]);
  expect(rows[1]?.closest('li')?.textContent).toContain('Settled in December');
});

/** A section drawn by itself, as another feature's page draws it. */
async function drawSection(section: ReactNode, answer: Answer) {
  const money = await openMoney('/', answer);
  const drawn = render(
    <AppContext value={money.app.services}>
      <QueryClientProvider client={money.app.services.queryClient}>
        <MemoryRouter>{section}</MemoryRouter>
      </QueryClientProvider>
    </AppContext>,
  );
  return { ...money, section: within(drawn.container), container: drawn.container };
}

test("a client's page says what they are owed now and lists their statements", async () => {
  const months = ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08'];
  const { section, sent } = await drawSection(<MoneySection client={listedClient} />, ({ path }) =>
    path === '/v1/consignment/clients/client-3/statements'
      ? Response.json({
          data: months.map((month, index) =>
            index === 0
              ? summary({ month })
              : summary({
                  month,
                  status: 'paid',
                  payout: {
                    paidOn: `${month}-28`,
                    amount: usd(10_00),
                    markedAt: '2026-12-01T00:00:00Z',
                  },
                }),
          ),
        })
      : undefined,
  );
  expect((await section.findByText('Owed to Client 3 now')).closest('div')?.textContent).toContain(
    '$36.00',
  );
  expect(
    section.getByText('Fees and shipping come off each sale first, then the split.'),
  ).toBeDefined();
  // Four statements, then the way to all of them.
  expect(section.getAllByRole('link', { name: /2026$/ })).toHaveLength(4);
  expect(section.getByRole('link', { name: 'December 2026' }).closest('li')?.textContent).toContain(
    '1 item on it',
  );
  expect(section.getByRole('link', { name: 'All 5 statements' }).getAttribute('href')).toBe(
    '/money/statements?client=client-3',
  );
  expect(sent[0]?.query.get('timeZone')).toBe(sellerTimeZone());
});

test('a client with nothing sold, and what is owed when returns outweigh the sales', async () => {
  const { section } = await drawSection(<MoneySection client={listedClient} />, ({ path }) =>
    path === '/v1/consignment/clients/client-3/statements'
      ? Response.json({ data: [] })
      : undefined,
  );
  expect(
    await section.findByText("Nothing sold yet. A statement starts with Client 3's first sale."),
  ).toBeDefined();
  expect(section.getByText('Owed to Client 3 now').closest('div')?.textContent).toContain('$0.00');

  // The newest open statement alone is the amount; a total below zero is nothing owed.
  expect(
    owedNow([
      summary({ status: 'paid' }),
      summary({ totals: totals({ clientTotal: usd(36_00) }) }),
      summary({ totals: totals({ clientTotal: usd(99_00) }) }),
    ]),
  ).toEqual(usd(36_00));
  expect(owedNow([summary({ totals: totals({ clientTotal: usd(-5_00) }) })])).toEqual(usd(0));
  expect(owedNow([summary({ status: 'paid' })])).toBeUndefined();
});

test("the Everyone page's money card: this month's owed total and take-home, and the way to Money", async () => {
  const { section, sent } = await drawSection(<EveryoneMoneySection />, ({ path, query }) => {
    const month = query.get('month') ?? '';
    if (path === '/v1/consignment/payday') return Response.json(payday({ month }));
    if (path === '/v1/consignment/take-home') {
      return Response.json(takeHome({ month, estimated: true }));
    }
    return undefined;
  });
  expect((await section.findByText('Owed to clients')).closest('div')?.textContent).toContain(
    '$36.00',
  );
  expect(section.getByText('Your take-home (estimated)').closest('div')?.textContent).toContain(
    '$83.25',
  );
  expect(section.getByText(monthTitle(thisMonth))).toBeDefined();
  expect(
    section.getByRole('link', { name: 'Payday, supplies, and take-home' }).getAttribute('href'),
  ).toBe('/money');
  expect(sent.every((one) => one.query.get('month') === thisMonth)).toBe(true);
});

test("a sale's split is estimated until the site's payout is typed, then it can be changed or cleared", async () => {
  let split = saleSplit({
    lines: [
      saleLine({
        basis: 'estimated',
        net: usd(80_00),
        clientShare: usd(32_00),
        sellerShare: usd(48_00),
      }),
    ],
    sitePayoutNeeded: true,
  });
  const { section, user, changes } = await drawSection(
    <SaleSplitSection saleId="sale-1" />,
    ({ method, path }) => {
      if (path === '/v1/consignment/sales/sale-1/split') return Response.json(split);
      if (method === 'PUT' && path === '/v1/consignment/sales/sale-1/site-payout') {
        split = saleSplit({ sitePayout: usd(90_00) });
        return Response.json(split);
      }
      if (method === 'DELETE' && path === '/v1/consignment/sales/sale-1/site-payout') {
        split = saleSplit({ sitePayoutNeeded: true, lines: [saleLine({ basis: 'estimated' })] });
        return new Response(null, { status: 204 });
      }
      return undefined;
    },
  );

  expect(await section.findByText("Estimated until you type Poshmark's payout")).toBeDefined();
  expect(section.getByText('Your share (estimated)').closest('div')?.textContent).toContain(
    '$48.00',
  );
  expect(section.getByText("Client's share (40%)").closest('div')?.textContent).toContain(
    '$32.00QAB001',
  );
  // One item: it is not named again under the sale's own title.
  expect(section.queryByText('Linen Blend Blazer')).toBeNull();

  await user.click(section.getByRole('button', { name: 'Type the payout' }));
  let form = within(screen.getByRole('dialog', { name: "Site's payout" }));
  // Nothing was typed before, so there is no estimate to go back to.
  expect(form.queryByRole('button', { name: 'Go back to the estimate' })).toBeNull();
  await user.type(form.getByLabelText('Payout Poshmark showed'), '90.00');
  await user.click(form.getByRole('button', { name: 'Save payout' }));

  expect((await section.findByText('Payout you typed')).closest('div')?.textContent).toContain(
    '$90.00',
  );
  expect(section.queryByText("Estimated until you type Poshmark's payout")).toBeNull();
  expect(section.getByText('Your share').closest('div')?.textContent).toContain('$54.00');

  await user.click(section.getByRole('button', { name: 'Change' }));
  form = within(screen.getByRole('dialog', { name: "Site's payout" }));
  expect(form.getByLabelText('Payout Poshmark showed')).toHaveProperty('value', '90.00');
  await user.click(form.getByRole('button', { name: 'Go back to the estimate' }));
  // It asks first: the payout she typed is taken away.
  const ask = screen.getByRole('alertdialog', { name: 'Go back to the estimate?' });
  expect(ask.textContent).toContain(
    "The payout you typed for this sale leaves Listora, and the sale's fees are Listora's estimate again. Nothing changes on Poshmark.",
  );
  expect(changes().map((one) => one.method)).toEqual(['PUT']);
  await typeRemove(user, ask);
  await user.click(within(ask).getByRole('button', { name: 'Go back to the estimate' }));
  expect(await section.findByText("Estimated until you type Poshmark's payout")).toBeDefined();
  expect(changes().map((one) => one.method)).toEqual(['PUT', 'DELETE']);
  expect(changes().map((one) => one.typedRemoval)).toEqual([null, 'remove']);
});

test("a refused payout shows the API's words and keeps what was typed", async () => {
  const { section, user } = await drawSection(
    <SaleSplitSection saleId="sale-1" />,
    ({ method, path }) => {
      if (path === '/v1/consignment/sales/sale-1/split') {
        return Response.json(saleSplit({ sitePayoutNeeded: true }));
      }
      if (method === 'PUT') {
        return errorResponse(
          422,
          'validation_failed',
          'The payout cannot be more than the buyer paid.',
        );
      }
      return undefined;
    },
  );
  await user.click(await section.findByRole('button', { name: 'Type the payout' }));
  const form = within(screen.getByRole('dialog', { name: "Site's payout" }));
  await user.type(form.getByLabelText('Payout Poshmark showed'), '500');
  await user.click(form.getByRole('button', { name: 'Save payout' }));
  expect((await form.findByRole('alert')).textContent).toContain(
    'The payout cannot be more than the buyer paid.',
  );
  expect(form.getByLabelText('Payout Poshmark showed')).toHaveProperty('value', '500.00');
});

test("a bundle names each item, a paid line says when, and a sale of the seller's own draws nothing", async () => {
  let split = saleSplit({
    sitePayoutAllowed: false,
    lines: [
      saleLine({ paidWith: { month: '2026-12', paidOn: '2026-12-05' } }),
      saleLine({ title: 'Wool Scarf', clientCode: 'QAB002', kind: 'return', net: usd(-90_00) }),
    ],
  });
  const { section, app, container } = await drawSection(
    <SaleSplitSection saleId="sale-1" />,
    ({ path }) =>
      path === '/v1/consignment/sales/sale-1/split' ? Response.json(split) : undefined,
  );
  expect(await section.findByText('Linen Blend Blazer')).toBeDefined();
  expect(section.getByText('Returned: Wool Scarf')).toBeDefined();
  expect(section.getByText("Paid Dec 5 with December's statement")).toBeDefined();
  expect(
    section.getByText('Taken back from what was shared').closest('div')?.textContent,
  ).toContain('-$90.00');

  // A sale with nothing to split draws nothing, so the sale's page leaves the section out.
  split = saleSplit({ lines: [], sitePayoutAllowed: false });
  await app.services.queryClient.invalidateQueries();
  await waitFor(() => {
    expect(container.textContent).toBe('');
  });
});

test("a split that cannot be read says so in the API's words and tries again", async () => {
  let down = true;
  const { section, user } = await drawSection(<SaleSplitSection saleId="sale-1" />, ({ path }) => {
    if (path !== '/v1/consignment/sales/sale-1/split') return undefined;
    return down
      ? errorResponse(404, 'not_found', 'That sale is not here.')
      : Response.json(saleSplit());
  });
  expect((await section.findByRole('alert')).textContent).toBe('That sale is not here.');
  down = false;
  await user.click(section.getByRole('button', { name: 'Try again' }));
  expect(await section.findByText('Your share')).toBeDefined();
});

test("the feature hands its sections to a client's page, a sale's page, and the Everyone page", () => {
  expect(feature.clientSections?.map(({ id, title }) => ({ id, title }))).toEqual([
    { id: 'money', title: 'Money' },
  ]);
  expect(
    feature.saleSections?.map(({ id, title, Component }) => ({ id, title, Component })),
  ).toEqual([{ id: 'split', title: 'Split with your client', Component: SaleSplitSection }]);
  expect(
    feature.everyoneSections?.map(({ id, title, Component }) => ({ id, title, Component })),
  ).toEqual([{ id: 'money', title: 'Money', Component: EveryoneMoneySection }]);
  expect(feature.routes?.map((route) => route.path)).toEqual([
    'money',
    'money/supplies',
    'money/statements',
    'money/statements/:statementId',
  ]);
});

test('nothing in the money screens does arithmetic on an amount of money', () => {
  const sources = import.meta.glob<string>('./*.{ts,tsx}', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const screens = Object.entries(sources).filter(([path]) => !path.includes('.test.'));
  expect(screens.length).toBeGreaterThan(8);
  for (const [path, source] of screens) {
    // An amount is compared (is anything owed, is it more than nothing) and written out. It is
    // never added to, taken from, multiplied, divided, or negated: every sum is the server's.
    const sums = source
      .split('\n')
      .filter(
        (line) =>
          /[-+*/%]=?\s*[\w.?]*(amountCents|cents)\b/i.test(line) ||
          /\b(amountCents|cents)\s*[-+*/%]/i.test(line) ||
          /Math\.(abs|round|floor|ceil|trunc)\([^)]*(amountCents|cents)/i.test(line),
      )
      // Comments describe; `//` starts one.
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
    expect(sums, path).toEqual([]);
  }
});
