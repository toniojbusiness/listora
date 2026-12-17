// The money screens drawn in the whole app, over an API that lives in the test.
import { screen } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';

import { clientFixture, testApp, type TestApp } from '../../../testing/app.tsx';
import { feature } from '../feature.ts';

/** One request the page sent, read once so a test can look at it afterwards. */
export interface Sent {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly key: string | null;
  /** The word typed in a removal's question (`Listora-Confirm`), when the request carries it. */
  readonly typedRemoval: string | null;
  readonly body: unknown;
}

/** What the API in the test answers `sent` with; undefined is "no such route". */
export type Answer = (sent: Sent) => Response | undefined;

export interface MoneyApp {
  readonly app: TestApp;
  readonly user: UserEvent;
  /** Every request but the frame's own list of clients, in order. */
  readonly sent: Sent[];
  /** The requests that change something. */
  readonly changes: () => Sent[];
}

/**
 * Opens `path` signed in, with the money feature as the app's only one. The frame's client list
 * is answered here: one invented client, Client 3, paid by Venmo.
 */
export async function openMoney(path: string, answer: Answer): Promise<MoneyApp> {
  window.history.pushState({}, '', path);
  const sent: Sent[] = [];
  const app = testApp({
    features: [feature],
    handler: async (request) => {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/v1/clients') {
        return Response.json({
          data: [
            {
              ...clientFixture(3, 'QAB', 'violet'),
              id: 'client-3',
              payoutMethod: { label: 'Venmo', handle: '@invented' },
            },
          ],
          unsortedItemCount: 0,
          ownItemCount: 0,
        });
      }
      const text = await request.text();
      const one: Sent = {
        method: request.method,
        path: url.pathname,
        query: url.searchParams,
        key: request.headers.get('idempotency-key'),
        typedRemoval: request.headers.get('listora-confirm'),
        body: text === '' ? undefined : (JSON.parse(text) as unknown),
      };
      sent.push(one);
      return answer(one);
    },
  });
  app.draw();
  await app.services.session.restore();
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'seller@example.com');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code from the email'), '123456');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Listora' });
  return { app, user, sent, changes: () => sent.filter((one) => one.method !== 'GET') };
}
