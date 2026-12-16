import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';

import { useFeatures } from './frame/features.ts';
import { NAV_ORDER } from './frame/nav-order.ts';
import {
  clientFixture,
  errorResponse,
  testApp,
  type ApiHandler,
  type TestApp,
} from './testing/app.tsx';

const clients: ApiHandler = (request) =>
  new URL(request.url).pathname === '/v1/clients'
    ? Response.json({
        data: [clientFixture(1, 'JR', 'coral'), clientFixture(2, 'MK', 'teal')],
        unsortedItemCount: 0,
        ownItemCount: 0,
      })
    : undefined;

async function signInThroughTheScreen(app: TestApp): Promise<void> {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'seller@example.com');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code from the email'), '123456');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Listora' });
  expect(app.services.session.getState().status).toBe('signed_in');
}

beforeEach(() => {
  window.history.pushState({}, '', '/');
});

test('a deep link opened signed out shows only the sign-in, and asks the API nothing', async () => {
  window.history.pushState({}, '', '/clients/client-1');
  const app = testApp({ handler: clients });
  app.draw();
  await app.services.session.restore();
  expect(await screen.findByLabelText('Email')).toBeDefined();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(app.requests).toEqual([]);
  // The address stays, so signing in opens the page that was asked for.
  expect(window.location.pathname).toBe('/clients/client-1');
});

test('signing in with the emailed code opens the frame with the clients by number', async () => {
  const app = testApp({ handler: clients });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);

  const side = screen.getByRole('navigation', { name: 'Listora' });
  const first = await within(side).findByRole('link', { name: /Client 1/ });
  expect(first.getAttribute('href')).toBe('/clients/client-1');
  expect(first.textContent).toContain('JR');
  expect(within(side).getByRole('link', { name: /Client 2/ }).textContent).toContain('MK');
  // The name shows only on the client's own page, as on the iPad.
  expect(side.textContent).not.toContain('Invented Name');
  expect(within(side).getByText('seller@example.com')).toBeDefined();

  const [request] = app.requests;
  expect(request?.headers.get('authorization')).toBe('Bearer bearer-1');
});

test('the code step never says whether the address has an account', async () => {
  const app = testApp();
  app.draw();
  await app.services.session.restore();
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'nobody@example.com');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  expect(
    await screen.findByText(
      'If nobody@example.com can sign in to Listora, a code is on its way to that inbox.',
    ),
  ).toBeDefined();
});

test('a wrong code is said in words, and the right one still works', async () => {
  const app = testApp({ handler: clients });
  app.draw();
  await app.services.session.restore();
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'seller@example.com');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code from the email'), '999999');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    "That code isn't right. Check the email and try again.",
  );
  await user.clear(screen.getByLabelText('Code from the email'));
  await user.type(screen.getByLabelText('Code from the email'), '123456');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Listora' });
});

test('signing out shows the sign-in, keeps nothing, and drops every cached answer', async () => {
  const app = testApp({ handler: clients });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  await screen.findByRole('link', { name: /Client 1/ });
  expect(app.services.queryClient.getQueryCache().getAll()).toHaveLength(1);

  await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByLabelText('Email')).toBeDefined();
  expect((await screen.findByRole('status')).textContent).toBe('You are signed out.');
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(app.store.kept).toBeUndefined();
  expect(app.services.queryClient.getQueryCache().getAll()).toEqual([]);
  expect(app.driver.revoked).toEqual(['refresh-1']);
});

test('after the idle time the page signs out by itself and says why', async () => {
  const app = testApp({ handler: clients });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  app.clock.advance(30 * 60_000);
  app.services.session.checkIdle();
  // By its words: "Loading your clients" is a status too, while the clients are still loading.
  const said = await screen.findByText(
    'You were signed out because Listora was not used for 30 minutes.',
  );
  expect(said.closest('[role="status"]')).not.toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
});

test('a token that ran out is renewed and the request sent again, unseen', async () => {
  const app = testApp({
    handler: (request) =>
      request.headers.get('authorization') === 'Bearer bearer-1'
        ? errorResponse(401, 'unauthenticated', 'Sign in to continue.')
        : clients(request),
  });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  expect(await screen.findByRole('link', { name: /Client 1/ })).toBeDefined();
  // Strict mode draws the frame twice, so the clients are asked for twice: both requests were
  // refused, and one refresh served them both.
  const bearers = app.requests.map((request) => request.headers.get('authorization'));
  expect(bearers[0]).toBe('Bearer bearer-1');
  expect(bearers.at(-1)).toBe('Bearer bearer-2');
  expect(new Set(bearers)).toEqual(new Set(['Bearer bearer-1', 'Bearer bearer-2']));
  expect(app.driver.refreshes).toBe(1);
});

test('"too many requests" is shown in words, with how long to wait', async () => {
  let limited = true;
  const app = testApp({
    handler: (request) =>
      limited
        ? errorResponse(429, 'rate_limited', 'Too many requests. Try again in a moment.', {
            retryAfterSeconds: 30,
          })
        : clients(request),
  });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Too many requests. Try again in a moment.');
  expect(alert.textContent).toContain('You can try again in 30 seconds.');
  expect(alert.textContent).not.toContain('429');
  // It is not asked again by itself; the seller presses the button.
  const asked = app.requests.length;
  await new Promise((done) => setTimeout(done, 50));
  expect(app.requests).toHaveLength(asked);
  limited = false;
  await userEvent.setup().click(within(alert).getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('link', { name: /Client 1/ })).toBeDefined();
});

test('no clients yet is said, not left blank', async () => {
  const app = testApp({
    handler: () => Response.json({ data: [], unsortedItemCount: 0, ownItemCount: 0 }),
  });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  expect(await screen.findByText('No clients yet.')).toBeDefined();
});

test('a feature found by folder gets its route and its row, in the side list order', async () => {
  window.history.pushState({}, '', '/money');
  const app = testApp({
    handler: clients,
    features: [
      {
        name: 'money',
        routes: [{ path: 'money', element: <h1>Take-home</h1> }],
        nav: [{ label: 'Money', to: '/money', order: NAV_ORDER.money }],
      },
      {
        name: 'today',
        routes: [{ index: true, element: <h1>Today</h1> }],
        nav: [{ label: 'Today', to: '/', order: NAV_ORDER.today }],
      },
    ],
  });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  // The page that was asked for before signing in.
  expect(await screen.findByRole('heading', { name: 'Take-home' })).toBeDefined();
  const side = screen.getByRole('navigation', { name: 'Listora' });
  const rows = within(side)
    .getAllByRole('link')
    .map((link) => link.textContent);
  expect(rows.slice(0, 3)).toEqual(['Listora', 'Today', 'Money']);
  expect(within(side).getByRole('link', { name: 'Money' }).getAttribute('aria-current')).toBe(
    'page',
  );

  await userEvent.setup().click(within(side).getByRole('link', { name: 'Today' }));
  expect(await screen.findByRole('heading', { name: 'Today' })).toBeDefined();
});

test('an address no screen has says so inside the frame', async () => {
  window.history.pushState({}, '', '/nowhere');
  const app = testApp({ handler: clients });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  expect(await screen.findByRole('heading', { name: 'This page does not exist' })).toBeDefined();
  expect(screen.getByRole('navigation', { name: 'Listora' })).toBeDefined();
});

test('a reload keeps the session without the code being asked again', async () => {
  const app = testApp({ handler: clients });
  app.store.write({ refreshToken: 'refresh-kept', lastActiveAt: app.clock.now() });
  app.driver.live.add('refresh-kept');
  app.draw();
  expect(screen.getByRole('status').textContent).toBe('Opening Listora');
  await app.services.session.restore();
  expect(await screen.findByRole('link', { name: /Client 1/ })).toBeDefined();
  await waitFor(() => {
    expect(app.store.kept?.refreshToken).toBe('refresh-1');
  });
});

test('under Clients: Everyone, each client, My own, and To sort only while something waits', async () => {
  window.history.pushState({}, '', '/clients/client-1');
  let unsorted = 0;
  const app = testApp({
    handler: (request) =>
      new URL(request.url).pathname === '/v1/clients'
        ? Response.json({
            data: [clientFixture(1, 'JR', 'coral')],
            unsortedItemCount: unsorted,
            ownItemCount: 4,
          })
        : undefined,
  });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  const side = screen.getByRole('navigation', { name: 'Listora' });
  await within(side).findByRole('link', { name: /Client 1/ });
  const rows = (): (string | null)[] =>
    within(side)
      .getAllByRole('link')
      .slice(1)
      .map((link) => link.getAttribute('href'));
  // Nothing to sort: the row is not there, as on the iPad.
  expect(rows()).toEqual(['/clients', '/clients/client-1', '/clients/my-own']);
  // Everyone is at /clients and is not lit on a client's own page under it.
  expect(within(side).getByRole('link', { name: 'Everyone' }).hasAttribute('aria-current')).toBe(
    false,
  );
  expect(
    within(side)
      .getByRole('link', { name: /Client 1/ })
      .getAttribute('aria-current'),
  ).toBe('page');
  await userEvent.setup().click(within(side).getByRole('link', { name: 'Everyone' }));
  expect(within(side).getByRole('link', { name: 'Everyone' }).getAttribute('aria-current')).toBe(
    'page',
  );

  unsorted = 3;
  await app.services.queryClient.invalidateQueries();
  expect(await within(side).findByRole('link', { name: 'To sort, 3 to sort' })).toBeDefined();
  expect(rows()).toEqual(['/clients', '/clients/client-1', '/clients/my-own', '/clients/to-sort']);
});

test('a row with `end` is lit only on its own address; a screen reads the features', async () => {
  window.history.pushState({}, '', '/items/item-1');
  function ItemPage() {
    const features = useFeatures();
    return (
      <h1>
        {`Item with ${String(features.saleSections.length)} sale and ${String(features.everyoneSections.length)} Everyone sections`}
      </h1>
    );
  }
  const Nothing = () => null;
  const app = testApp({
    handler: clients,
    features: [
      {
        name: 'items',
        routes: [
          { path: 'items', element: <h1>Items</h1> },
          { path: 'items/:itemId', element: <ItemPage /> },
        ],
        nav: [{ label: 'Inventory', to: '/items', order: NAV_ORDER.items, end: true }],
        saleSections: [{ id: 'item', title: 'Item', order: 1, Component: Nothing }],
      },
      {
        name: 'money',
        routes: [{ path: 'money/*', element: <h1>Money</h1> }],
        nav: [{ label: 'Money', to: '/money', order: NAV_ORDER.money }],
        everyoneSections: [{ id: 'money', title: 'Money', order: 1, Component: Nothing }],
      },
    ],
  });
  app.draw();
  await app.services.session.restore();
  await signInThroughTheScreen(app);
  expect(
    await screen.findByRole('heading', { name: 'Item with 1 sale and 1 Everyone sections' }),
  ).toBeDefined();
  const side = screen.getByRole('navigation', { name: 'Listora' });
  expect(within(side).getByRole('link', { name: 'Inventory' }).hasAttribute('aria-current')).toBe(
    false,
  );
  await userEvent.setup().click(within(side).getByRole('link', { name: 'Inventory' }));
  expect(within(side).getByRole('link', { name: 'Inventory' }).getAttribute('aria-current')).toBe(
    'page',
  );
});
