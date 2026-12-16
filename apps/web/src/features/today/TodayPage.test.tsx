import { screen, within } from '@testing-library/react';
import { beforeEach, expect, test } from 'vitest';

import { errorResponse, testApp } from '../../testing/app.tsx';
import { feature } from './feature.ts';
import { drawSignedIn, GIVE_BACK_CARD, QUIET_WEEK, routes, SHIP_CARD, usd } from './testing/app.ts';

const QUIET_MONEY = { thisWeek: QUIET_WEEK, lastWeek: QUIET_WEEK };

function todayAnswer(body: { cards: unknown[]; money?: unknown }): Response {
  return Response.json({ generatedAt: '2026-12-14T12:00:00Z', money: QUIET_MONEY, ...body });
}

beforeEach(() => {
  window.history.pushState({}, '', '/');
});

test('Today is the first page: the cards as the server wrote and ordered them, each with its action', async () => {
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/today': () => todayAnswer({ cards: [SHIP_CARD, GIVE_BACK_CARD] }),
    }),
  });
  await drawSignedIn(app);

  expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
  expect(await screen.findByText('2 things need you')).toBeDefined();
  const side = screen.getByRole('navigation', { name: 'Listora' });
  expect(within(side).getByRole('link', { name: 'Today' }).getAttribute('href')).toBe('/today');
  // The app's root opened Today, under its own address.
  expect(window.location.pathname).toBe('/today');

  const cards = within(screen.getByRole('list', { name: 'What needs you' })).getAllByRole(
    'article',
  );
  expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual([
    'Ship Lululemon Align pant',
    'Give back 4 items to Client 1',
  ]);

  const [ship, giveBack] = cards as [HTMLElement, HTMLElement];
  expect(within(ship).getByText('Urgent')).toBeDefined();
  expect(within(ship).getByText('Sold on eBay')).toBeDefined();
  expect(within(ship).getByText('B-12 · Garage shelf 3')).toBeDefined();
  expect(within(ship).getByRole('link', { name: 'Open sale' }).getAttribute('href')).toBe(
    '/sales/sale-1',
  );

  // The pickup card: the server's sentence, the client by number, and their pickups to open.
  expect(within(giveBack).getByText('Soon')).toBeDefined();
  expect(within(giveBack).getByText(/Their 90 days ended yesterday\./)).toBeDefined();
  expect(within(giveBack).getByText('Client 1')).toBeDefined();
  expect(within(giveBack).getByText('Due back Dec 13')).toBeDefined();
  expect(
    within(giveBack).getByRole('link', { name: 'Open Give back list' }).getAttribute('href'),
  ).toBe('/clients/client-1#pickups');

  // Neither week had a sale: no money summary.
  expect(screen.queryByRole('heading', { name: 'This week' })).toBeNull();

  // The computer's time zone says what day it is for her, which the server counts from.
  const asked = app.requests.find((request) => new URL(request.url).pathname === '/v1/today');
  expect(new URL(asked?.url ?? '').searchParams.get('timeZone')).toBe(
    new Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
});

test("the week's money is the server's figures, side by side, with nothing worked out here", async () => {
  const money = {
    thisWeek: {
      ...QUIET_WEEK,
      sales: 9,
      itemsSold: 15,
      salesTotal: usd(90_900),
      keep: {
        label: 'You keep',
        amount: usd(56_019),
        estimated: true,
        note: "An estimate until every sale's fees are final.",
        parts: [
          { label: 'Whole shop profit', amount: usd(72_219) },
          { label: "Clients' share", amount: usd(-16_200) },
        ],
      },
    },
    lastWeek: {
      ...QUIET_WEEK,
      keep: { label: 'You keep', amount: usd(20_000), estimated: false, parts: [] },
    },
  };
  const app = testApp({
    features: [feature],
    handler: routes({ 'GET /v1/today': () => todayAnswer({ cards: [], money }) }),
  });
  await drawSignedIn(app);

  const summary = (await screen.findByRole('heading', { name: 'This week' })).closest('section');
  if (summary === null) throw new Error('no money summary');
  const text = summary.textContent;
  expect(text).toContain('You keep (estimated)');
  expect(text).toContain('$560.19');
  expect(text).toContain('15 items sold');
  expect(text).toContain('Last week: $200.00');
  expect(text).toContain("An estimate until every sale's fees are final.");
  expect(text).toContain('Sales$909.00');
  expect(text).toContain('Whole shop profit$722.19');
  expect(text).toContain("Clients' share-$162.00");
  // $560.19 less $200.00 is $360.19: a figure the server never sent is never on the page.
  expect(document.body.textContent).not.toContain('360.19');
  expect(document.body.textContent).not.toMatch(/than last week/);

  // No card, but money to show: caught up, in a line.
  expect(screen.getByText("You're all caught up")).toBeDefined();
  expect(screen.getByText('Nothing needs you right now.')).toBeDefined();
});

test('with nothing to do and no sale, the page says she is caught up', async () => {
  const app = testApp({
    features: [feature],
    handler: routes({ 'GET /v1/today': () => todayAnswer({ cards: [] }) }),
  });
  await drawSignedIn(app);
  expect(await screen.findByRole('heading', { name: "You're all caught up" })).toBeDefined();
  expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeDefined();
});

test("a failure is shown in the API's words, and Try again asks again", async () => {
  let fail = true;
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/today': () =>
        fail
          ? errorResponse(422, 'validation_failed', 'That time zone is not one Listora knows.')
          : todayAnswer({ cards: [SHIP_CARD] }),
    }),
  });
  const user = await drawSignedIn(app);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('That time zone is not one Listora knows.');
  fail = false;
  await user.click(within(alert).getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('1 thing needs you')).toBeDefined();
});
