// The client updates screens on the whole app, over a sign-in service and an API that live in
// the test. Every person here is invented.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import type { Client, WebFeature } from '../../frame/feature.ts';
import { clientFixture, errorResponse, testApp, type ApiHandler } from '../../testing/app.tsx';
import { feature } from './feature.ts';
import type { Channel, ClientReference, ClientUpdate, ClientUpdateSummary } from './words.ts';

const ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

const dana: ClientReference = {
  id: 'c7',
  number: 7,
  name: 'Invented Dana',
  codeLetters: 'WNX',
  color: 'cobalt',
};
const TEXT =
  "Hi Dana, here's this week's update on your items.\n\nSold so far: 1\n- Jacket, $100.00";
const EMAIL_BODY = `${TEXT}\n\nThanks!`;

function update(change: Partial<ClientUpdate> = {}): ClientUpdate {
  return {
    client: dana,
    cadence: 'weekly',
    due: { due: true, dueOn: '2026-12-11', label: 'Due 3 days ago' },
    summary: '0 listed, 1 sold, about $32.00 owed',
    channel: 'text',
    reach: [
      { channel: 'text', address: '+1 555 010 0199' },
      { channel: 'email', address: 'invented.dana@example.com' },
    ],
    text: TEXT,
    email: { subject: 'Update on your items, Dec 14', body: EMAIL_BODY },
    facts: {
      soldCount: 1,
      returnedCount: 0,
      owed: { amountCents: 3200, currency: 'USD' },
      owedEstimated: true,
      listedCount: 0,
      toListCount: 2,
      dueBackNowCount: 0,
      dueBackSoonCount: 2,
    },
    sent: [{ id: 's1', sentOn: '2026-12-04', via: 'text', createdAt: '2026-12-04T10:00:00Z' }],
    ...change,
  };
}

const summary = (
  number: number,
  letters: string,
  line: string,
  due: ClientUpdateSummary['due'],
): ClientUpdateSummary => ({
  client: {
    id: `c${String(number)}`,
    number,
    name: 'Invented',
    codeLetters: letters,
    color: 'teal',
  },
  cadence: 'weekly',
  due,
  summary: line,
});

/** The API of a test: `/v1/clients` for the side list, then what the test answers. */
function api(answer: ApiHandler): ApiHandler {
  return (request) =>
    new URL(request.url).pathname === '/v1/clients'
      ? Response.json({ data: [], unsortedItemCount: 0, ownItemCount: 0 })
      : answer(request);
}

/** The thing, which the test has just shown to be there. */
function the<Thing>(thing: Thing | undefined): Thing {
  if (thing === undefined) throw new Error('nothing there');
  return thing;
}

const path = (request: Request): string =>
  `${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`;

async function open(
  address: string,
  answer: ApiHandler,
  features: readonly WebFeature[] = [feature],
): Promise<{ user: UserEvent; requests: Request[] }> {
  window.history.pushState({}, '', address);
  const app = testApp({ handler: api(answer), features });
  app.draw();
  await app.services.session.restore();
  // Also puts a clipboard on the page, as a browser has.
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Email'), 'seller@example.com');
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code from the email'), '123456');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Listora' });
  return { user, requests: app.requests };
}

beforeEach(() => {
  window.history.pushState({}, '', '/');
});
afterEach(dismissToasts);

test('the list: the due clients first as the server sent them, each opening its update', async () => {
  const { requests } = await open('/updates', (request) =>
    path(request) === `GET /v1/client-updates?timeZone=${encodeURIComponent(ZONE)}`
      ? Response.json({
          dueCount: 1,
          data: [
            summary(7, 'WNX', '0 listed, 1 sold, about $32.00 owed', {
              due: true,
              label: 'Due 3 days ago',
            }),
            summary(1, 'JR', '0 listed, 0 sold', { due: false, label: 'Next due Dec 21' }),
            summary(2, 'SP', '0 listed, 0 sold', { due: false, label: 'No items yet' }),
          ],
        })
      : undefined,
  );

  expect(await screen.findByRole('heading', { level: 1, name: 'Client updates' })).toBeDefined();
  expect(await screen.findByRole('heading', { name: '1 client is due an update' })).toBeDefined();
  const rows = within(screen.getByRole('list', { name: 'Client updates' })).getAllByRole(
    'listitem',
  );
  expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
    'Client 7',
    'Client 1',
    'Client 2',
  ]);
  const [first, second] = rows;
  expect(first?.textContent).toContain('0 listed, 1 sold, about $32.00 owed');
  expect(first?.textContent).toContain('Due 3 days ago');
  expect(first?.textContent).toContain('WNX');
  // A list tells clients apart by number: the name shows only on the client's own screens.
  expect(first?.textContent).not.toContain('Invented');
  expect(within(the(first)).getByRole('link').getAttribute('href')).toBe('/updates/c7');
  expect(second?.textContent).toContain('Next due Dec 21');
  // The side list has the screen's row.
  const side = screen.getByRole('navigation', { name: 'Listora' });
  expect(within(side).getByRole('link', { name: 'Client updates' }).getAttribute('href')).toBe(
    '/updates',
  );
  expect(requests.some((request) => new URL(request.url).pathname === '/v1/client-updates')).toBe(
    true,
  );
});

test('the list with no client says what would put one there', async () => {
  await open('/updates', (request) =>
    request.method === 'GET' ? Response.json({ dueCount: 0, data: [] }) : undefined,
  );
  expect(await screen.findByText('No clients to write to yet')).toBeDefined();
  expect(screen.queryByRole('list', { name: 'Client updates' })).toBeNull();
});

test('the list that cannot be read says so in the API’s words, and tries again', async () => {
  let fail = true;
  const { user } = await open('/updates', () =>
    fail
      ? errorResponse(503, 'unavailable', 'Listora is restarting. Try again in a moment.')
      : Response.json({ dueCount: 0, data: [] }),
  );
  // A read that can work later is tried again twice before the screen gives up.
  expect(
    await screen.findByText('Listora is restarting. Try again in a moment.', undefined, {
      timeout: 5000,
    }),
  ).toBeDefined();
  fail = false;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No clients to write to yet')).toBeDefined();
});

test('the update: the words as a text, then as an email kept as the client’s way', async () => {
  let current = update();
  const { user, requests } = await open('/updates/c7', async (request) => {
    switch (path(request)) {
      case `GET /v1/client-updates/c7?timeZone=${encodeURIComponent(ZONE)}`:
        return Response.json(current);
      case `PUT /v1/client-updates/c7/channel?timeZone=${encodeURIComponent(ZONE)}`:
        current = update({
          channel: ((await request.clone().json()) as { channel: Channel }).channel,
        });
        return Response.json(current);
      default:
        return undefined;
    }
  });

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 7 - Invented Dana - WNX' }),
  ).toBeDefined();
  expect(screen.getByText('Due 3 days ago')).toBeDefined();
  expect(screen.getByText('Weekly')).toBeDefined();
  expect(screen.getByText('Their share is an estimate for now')).toBeDefined();

  // The client's own way first: a text, to their phone number, with the server's words whole.
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Text' }).checked).toBe(true);
  expect(screen.getByText('To:').parentElement?.textContent).toBe('To: +1 555 010 0199');
  expect(screen.queryByText('Subject:')).toBeNull();
  expect(screen.getByText(/^Hi Dana/).textContent).toBe(TEXT);
  // A browser cannot open a text: nothing offers to, and Copy is the way.
  expect(screen.queryByRole('link', { name: 'Open email' })).toBeNull();
  expect(
    screen.getByText(
      "A computer can't open a text. Copy the update and paste it wherever you text +1 555 010 0199 from.",
    ),
  ).toBeDefined();

  await user.click(screen.getByRole('radio', { name: 'Email' }));
  expect(screen.getByText('To:').parentElement?.textContent).toBe('To: invented.dana@example.com');
  expect(screen.getByText('Subject:').parentElement?.textContent).toBe(
    'Subject: Update on your items, Dec 14',
  );
  expect(screen.getByText(/^Hi Dana/).textContent).toBe(EMAIL_BODY);
  // Chosen, and kept as how this client gets their update.
  await waitFor(() => {
    expect(requests.filter((request) => request.method === 'PUT')).toHaveLength(1);
  });

  // The email opens in the mail program, written and addressed to the client and nobody else.
  const link = new URL(screen.getByRole('link', { name: 'Open email' }).getAttribute('href') ?? '');
  expect(link.protocol).toBe('mailto:');
  expect(link.pathname).toBe('invented.dana@example.com');
  expect([...link.searchParams.keys()]).toEqual(['subject', 'body']);
  expect(link.searchParams.get('subject')).toBe('Update on your items, Dec 14');
  expect(link.searchParams.get('body')).toBe(EMAIL_BODY.replaceAll('\n', '\r\n'));

  // Back to the text: the way is kept again, and each choice was sent once.
  await user.click(screen.getByRole('radio', { name: 'Text' }));
  await waitFor(() => {
    expect(requests.filter((request) => request.method === 'PUT')).toHaveLength(2);
  });
});

test('a way chosen while the last one is still being kept is kept too, after it', async () => {
  let current = update();
  // The server answers each choice when the test lets it.
  const answers: (() => void)[] = [];
  const asked: Channel[] = [];
  const { user } = await open('/updates/c7', async (request) => {
    switch (path(request)) {
      case `GET /v1/client-updates/c7?timeZone=${encodeURIComponent(ZONE)}`:
        return Response.json(current);
      case `PUT /v1/client-updates/c7/channel?timeZone=${encodeURIComponent(ZONE)}`: {
        const { channel } = (await request.clone().json()) as { channel: Channel };
        asked.push(channel);
        await new Promise<void>((answer) => {
          answers.push(answer);
        });
        current = update({ channel });
        return Response.json(current);
      }
      default:
        return undefined;
    }
  });
  await screen.findByRole('heading', { level: 1, name: 'Client 7 - Invented Dana - WNX' });

  // She looks at the email and goes straight back to the text, before the server has answered.
  await user.click(screen.getByRole('radio', { name: 'Email' }));
  await waitFor(() => {
    expect(asked).toEqual(['email']);
  });
  await user.click(screen.getByRole('radio', { name: 'Text' }));
  // One at a time: the text is asked for once the email has been answered, so the server ends
  // with the way she chose last.
  expect(asked).toEqual(['email']);
  answers[0]?.();
  await waitFor(() => {
    expect(asked).toEqual(['email', 'text']);
  });
  answers[1]?.();
  await waitFor(() => {
    expect(current.channel).toBe('text');
  });
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Text' }).checked).toBe(true);
});

test('Copy copies the words shown, and says to mark the update as sent', async () => {
  const { user } = await open('/updates/c7', (request) =>
    request.method === 'GET' ? Response.json(update()) : undefined,
  );
  await user.click(await screen.findByRole('button', { name: 'Copy' }));
  expect(await navigator.clipboard.readText()).toBe(TEXT);
  expect(await screen.findByText("Copied. Once you've sent it, press Mark as sent.")).toBeDefined();

  await user.click(screen.getByRole('radio', { name: 'Email' }));
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(await navigator.clipboard.readText()).toBe(EMAIL_BODY);
});

test('a browser that refuses the copy leaves the words selected, and says so', async () => {
  const { user } = await open('/updates/c7', (request) =>
    request.method === 'GET' ? Response.json(update()) : undefined,
  );
  const copy = await screen.findByRole('button', { name: 'Copy' });
  const refused = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError'));
  try {
    await user.click(copy);
    expect(
      await screen.findByText(
        "Your browser didn't allow the copy. The words are selected: copy them yourself.",
      ),
    ).toBeDefined();
    expect(window.getSelection()?.toString()).toBe(TEXT);
    expect(screen.queryByText("Copied. Once you've sent it, press Mark as sent.")).toBeNull();
  } finally {
    refused.mockRestore();
  }
});

test('Mark as sent logs it once, and Undo takes the latest line off', async () => {
  let sent = update().sent;
  const { user, requests } = await open('/updates/c7', (request) => {
    const route = `${request.method} ${new URL(request.url).pathname}`;
    if (route === 'GET /v1/client-updates/c7') {
      return Response.json(
        update({
          sent,
          due:
            sent.length > 1
              ? { due: false, dueOn: '2026-12-21', label: 'Next due Dec 21' }
              : { due: true, dueOn: '2026-12-11', label: 'Due 3 days ago' },
        }),
      );
    }
    if (route === 'POST /v1/client-updates/c7/sent') {
      sent = [
        { id: 's2', sentOn: '2026-12-14', via: 'other', createdAt: '2026-12-14T10:00:00Z' },
        ...sent,
      ];
      return Response.json(
        update({ sent, due: { due: false, dueOn: '2026-12-21', label: 'Next due Dec 21' } }),
        { status: 201 },
      );
    }
    if (route === 'DELETE /v1/client-updates/c7/sent/s2') {
      sent = sent.filter((line) => line.id !== 's2');
      return new Response(null, { status: 204 });
    }
    return undefined;
  });

  expect(await screen.findByText('Sent Dec 4 by text')).toBeDefined();
  await user.click(screen.getByRole('button', { name: 'Mark as sent' }));

  expect(await screen.findByText('Sent Dec 14 another way')).toBeDefined();
  expect(screen.getByText('Next due Dec 21')).toBeDefined();
  expect(screen.getByText('Marked as sent today.')).toBeDefined();
  const [posted] = requests.filter((request) => request.method === 'POST');
  expect(new URL(posted?.url ?? '').search).toBe(`?timeZone=${encodeURIComponent(ZONE)}`);
  expect(posted?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
  expect(await posted?.clone().json()).toEqual({ via: 'other' });

  // Only the latest line has Undo.
  const undo = screen.getAllByRole('button', { name: /^Undo/ });
  expect(undo).toHaveLength(1);
  expect(undo[0]?.getAttribute('aria-label')).toBe(
    'Undo: take Sent Dec 14 another way off the log',
  );
  await user.click(the(undo[0]));
  await waitFor(() => {
    expect(screen.queryByText('Sent Dec 14 another way')).toBeNull();
  });
  expect(await screen.findByText('Due 3 days ago')).toBeDefined();
  expect(screen.getByText('Sent Dec 4 by text')).toBeDefined();
});

test('a log that could not be written is tried again with the same key', async () => {
  let fail = true;
  const { user, requests } = await open('/updates/c7', (request) => {
    if (request.method === 'GET') return Response.json(update());
    if (request.method !== 'POST') return undefined;
    if (fail) return errorResponse(503, 'unavailable', 'Listora is restarting.');
    return Response.json(
      update({
        sent: [{ id: 's2', sentOn: '2026-12-14', via: 'other', createdAt: '2026-12-14T10:00:00Z' }],
      }),
      { status: 201 },
    );
  });
  await user.click(await screen.findByRole('button', { name: 'Mark as sent' }));
  const failure = await screen.findByRole('alert');
  expect(failure.textContent).toContain("Couldn't log it as sent: Listora is restarting.");

  fail = false;
  await user.click(within(failure).getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Sent Dec 14 another way')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
  const keys = requests
    .filter((request) => request.method === 'POST')
    .map((request) => request.headers.get('idempotency-key'));
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);

  // A later update is a new line of the log, with a key of its own.
  await user.click(screen.getByRole('button', { name: 'Mark as sent' }));
  await waitFor(() => {
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(3);
  });
  expect(
    requests.findLast((request) => request.method === 'POST')?.headers.get('idempotency-key'),
  ).not.toBe(keys[0]);
});

test('a line already gone from the log is what Undo asked for', async () => {
  let sent = update().sent;
  const { user } = await open('/updates/c7', (request) => {
    if (request.method === 'GET') return Response.json(update({ sent }));
    if (request.method === 'DELETE') {
      sent = [];
      return errorResponse(404, 'not_found', 'That line is not on the log.');
    }
    return undefined;
  });
  await user.click(await screen.findByRole('button', { name: /^Undo/ }));
  expect(await screen.findByText('No update sent yet.')).toBeDefined();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a client with no email: the email can be read and copied, not opened or kept', async () => {
  const { user, requests } = await open('/updates/c7', (request) =>
    request.method === 'GET'
      ? Response.json(update({ reach: [{ channel: 'text', address: '+1 555 010 0199' }] }))
      : undefined,
  );
  await user.click(await screen.findByRole('radio', { name: 'Email' }));
  expect(
    screen.getByText('Client 7 has no email address. Add one on their profile to email them.'),
  ).toBeDefined();
  expect(screen.queryByText('To:')).toBeNull();
  expect(screen.getByText(/^Hi Dana/).textContent).toBe(EMAIL_BODY);
  expect(screen.queryByRole('link', { name: 'Open email' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Open email' }).disabled).toBe(true);
  expect(screen.getByRole('link', { name: "Open Client 7's page" }).getAttribute('href')).toBe(
    '/clients/c7',
  );
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(await navigator.clipboard.readText()).toBe(EMAIL_BODY);
  // A way the profile has no address for is never asked of the server (it would be refused).
  expect(requests.some((request) => request.method === 'PUT')).toBe(false);
});

test('a client with no phone and no email can only be sent a copy', async () => {
  const { user } = await open('/updates/c7', (request) =>
    request.method === 'GET'
      ? Response.json({ ...update({ reach: [], sent: [] }), channel: undefined })
      : undefined,
  );
  expect(
    await screen.findByText('Client 7 has no phone number. Add one on their profile to text them.'),
  ).toBeDefined();
  expect(screen.getByText('No update sent yet.')).toBeDefined();
  expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(await navigator.clipboard.readText()).toBe(TEXT);
  expect(screen.getByRole('button', { name: 'Mark as sent' })).toBeDefined();
});

test('a way added after this build is shown as a text to copy', async () => {
  await open('/updates/c7', (request) =>
    request.method === 'GET'
      ? Response.json(
          // What a later server may answer: a way this build's types do not hold.
          {
            ...update(),
            channel: 'carrier_pigeon',
            reach: [{ channel: 'carrier_pigeon', address: 'loft 3' }],
          },
        )
      : undefined,
  );
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Text' })).checked).toBe(true);
  expect(screen.queryByText('To:')).toBeNull();
});

test('a share that is final has no estimate banner', async () => {
  await open('/updates/c7', (request) =>
    request.method === 'GET'
      ? Response.json(update({ facts: { ...update().facts, owedEstimated: false } }))
      : undefined,
  );
  await screen.findByRole('heading', { level: 1, name: 'Client 7 - Invented Dana - WNX' });
  expect(screen.queryByText('Their share is an estimate for now')).toBeNull();
});

test('another account’s client is not found, in the API’s words', async () => {
  await open('/updates/nobody', () =>
    errorResponse(404, 'not_found', 'That client was not found.'),
  );
  expect(await screen.findByText('That client was not found.')).toBeDefined();
  // The way back up, beside the side list's own row.
  expect(
    within(screen.getByRole('main')).getByRole('link', { name: 'Client updates' }),
  ).toBeDefined();
});

test('the Update section of a client’s page: due, the one line, the last sent, and the way in', async () => {
  const [section] = feature.clientSections ?? [];
  expect(section).toMatchObject({ id: 'updates', title: 'Update' });
  const Section = section?.Component ?? (() => null);
  const client = { ...clientFixture(7, 'WNX', 'cobalt'), id: 'c7' } as Client;
  // A stand-in for the clients feature, which draws each feature's section on a client's page.
  const clients: WebFeature = {
    name: 'clients',
    routes: [{ path: 'clients/:id', Component: () => <Section client={client} /> }],
  };
  await open(
    '/clients/c7',
    (request) => (request.method === 'GET' ? Response.json(update()) : undefined),
    [feature, clients],
  );
  expect(await screen.findByText('0 listed, 1 sold, about $32.00 owed')).toBeDefined();
  expect(screen.getByText('Due 3 days ago')).toBeDefined();
  expect(screen.getByText('Weekly')).toBeDefined();
  expect(screen.getByText('Sent Dec 4 by text')).toBeDefined();
  expect(screen.getByRole('link', { name: 'Send update' }).getAttribute('href')).toBe(
    '/updates/c7',
  );
});
