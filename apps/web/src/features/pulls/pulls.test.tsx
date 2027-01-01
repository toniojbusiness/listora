// The To pull page over an API that lives in the test: what it asks, what it sends, and that
// every sentence and count on the page is the one the server sent. Every item is invented.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';

import {
  clientFixture,
  errorResponse,
  testApp,
  type ApiHandler,
  type TestApp,
} from '../../testing/app.tsx';
import type { PullItem, PullList, PullScan } from './api.ts';
import { feature } from './feature.ts';

const ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

function entry(changes: {
  readonly id: string;
  readonly code?: string;
  readonly title: string;
  readonly bin?: string;
  readonly orderItems?: number;
  readonly orderPulled?: number;
}): PullItem {
  return {
    item: {
      itemId: `item-${changes.id}`,
      sku: `LS-00000${changes.id}`,
      ...(changes.code === undefined ? {} : { clientCode: changes.code }),
      description: changes.title.toLowerCase(),
      title: changes.title,
      ...(changes.bin === undefined ? {} : { location: { code: changes.bin } }),
      thumbnailUrl: `https://photos.listora.test/${changes.id}.jpg`,
    },
    saleId: `sale-${changes.id}`,
    marketplace: 'depop',
    soldAt: '2031-12-15T20:00:00Z',
    // A day and a shop the page could not have worked out: whatever it shows came from here.
    sold: 'Sold on Depop on Dec 15',
    orderItems: changes.orderItems ?? 1,
    orderPulled: changes.orderPulled ?? 0,
  };
}

const tee = entry({ id: '1', code: 'JR014', title: 'Invented Band Tee', bin: 'B-12' });
const jeans = entry({
  id: '2',
  code: 'MK031',
  title: 'Invented Wide Jeans',
  bin: 'B-12',
  orderItems: 3,
  orderPulled: 1,
});
const scarf = entry({ id: '3', title: 'Invented Wool Scarf', bin: 'B-2' });
const mug = entry({ id: '4', title: 'Invented Enamel Mug' });

function pullList(changes: Partial<PullList> = {}): PullList {
  return {
    enabled: true,
    bins: [
      { code: 'B-2', title: 'Bin B-2', items: [scarf] },
      { code: 'B-12', label: 'Garage shelf 3', title: 'Bin B-12', items: [tee, jeans] },
      { title: 'Not in a bin', items: [mug] },
    ],
    toPull: 4,
    pulled: 1,
    readyOrders: 0,
    summary: '4 items to pull from 2 bins and the shelf. 1 pulled so far.',
    pulledItems: [],
    pulledSummary: 'Nothing is pulled yet.',
    generatedAt: '2031-12-16T20:00:00Z',
    ...changes,
  };
}

const pulled: PullScan = {
  verdict: 'pulled',
  tone: 'success',
  headline: 'Sold on Depop on Dec 15. Ready to pack.',
  detail: 'Packing it needs only its shipping label.',
  item: tee.item,
  order: {
    saleId: 'sale-1',
    marketplace: 'depop',
    soldAt: '2031-12-15T20:00:00Z',
    description: 'the invented band tee',
    items: [tee.item],
    labelStatus: { tone: 'neutral', label: 'No label yet - scan it when you pack' },
    packStatus: { tone: 'success', label: 'Ready to pack' },
  },
  canPull: false,
  canPutBack: true,
};

const notSold: PullScan = {
  verdict: 'not_sold',
  tone: 'failed',
  headline: 'This one has not sold. Leave it on the shelf.',
  canPull: false,
  canPutBack: false,
};

const putBack: PullScan = {
  verdict: 'put_back',
  tone: 'neutral',
  headline: 'Put back. It is to pull again.',
  detail: 'It goes back in bin B-12. Its order is not ready to pack until you pull it again.',
  canPull: false,
  canPutBack: false,
};

const clientsAnswer = () =>
  Response.json({
    data: [clientFixture(1, 'JR', 'coral'), clientFixture(2, 'MK', 'teal')],
    unsortedItemCount: 0,
    ownItemCount: 0,
  });

/** An API that answers the clients and the list, and whatever `more` answers first. */
function api(answer: () => PullList, more?: ApiHandler): ApiHandler {
  return async (request) => {
    const extra = await more?.(request);
    if (extra !== undefined) return extra;
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET') return undefined;
    if (pathname === '/v1/clients') return clientsAnswer();
    if (pathname === '/v1/pack-check/pulls') return Response.json(answer());
    return undefined;
  };
}

async function signedIn(handler: ApiHandler): Promise<TestApp> {
  window.history.pushState({}, '', '/to-pull');
  const app = testApp({ handler, features: [feature] });
  await app.services.session.restore();
  const challenge = await app.services.session.requestCode('seller@example.com');
  await app.services.session.signIn(challenge, '123456');
  app.draw();
  return app;
}

const sent = (app: TestApp, method: string, path: string): Request[] =>
  app.requests.filter(
    (request) => request.method === method && new URL(request.url).pathname === path,
  );

test('the items to pull, bin by bin in the order and the words the server sent', async () => {
  const app = await signedIn(api(() => pullList()));

  expect(await screen.findByRole('heading', { level: 1, name: 'To pull' })).toBeDefined();
  const side = screen.getByRole('navigation', { name: 'Listora' });
  expect(within(side).getByRole('link', { name: 'To pull' }).getAttribute('href')).toBe('/to-pull');
  expect(
    await screen.findByText('4 items to pull from 2 bins and the shelf. 1 pulled so far.'),
  ).toBeDefined();

  // The bins as sent: B-2 before B-12, then the items in no bin.
  const bins = within(screen.getByRole('main'))
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(bins).toEqual(['Bin B-2', 'Bin B-12', 'Not in a bin']);
  expect(screen.getByText('Garage shelf 3')).toBeDefined();

  const shelf = within(screen.getByRole('list', { name: 'Bin B-12' })).getAllByRole('listitem');
  expect(shelf).toHaveLength(2);
  const [first, second] = shelf;
  if (first === undefined) throw new Error('the bin has no row');
  expect(within(first).getByRole('link', { name: 'Invented Band Tee' }).getAttribute('href')).toBe(
    '/items/item-1',
  );
  expect(first.textContent).toContain('JR014');
  expect(first.textContent).toContain('Sold on Depop on Dec 15');
  expect(first.querySelector('img')?.getAttribute('src')).toBe('https://photos.listora.test/1.jpg');
  // An order of several items says how far it is, with the server's two numbers.
  expect(second?.textContent).toContain(
    'Sold on Depop on Dec 15. 1 of 3 items of its order pulled.',
  );
  // An item with no code shows none, and no system code stands in for it.
  const loose = within(screen.getByRole('list', { name: 'Not in a bin' })).getByRole('listitem');
  expect(loose.textContent).toContain('Invented Enamel Mug');
  expect(loose.textContent).not.toContain('LS-');

  // The read names her time zone, so the server names the day on her calendar.
  const [read] = sent(app, 'GET', '/v1/pack-check/pulls');
  expect(new URL(read?.url ?? '').searchParams.get('timeZone')).toBe(ZONE);
});

test('a typed code is sent as she typed it, and the answer is the server’s own', async () => {
  const user = userEvent.setup();
  let list = pullList();
  const bodies: unknown[] = [];
  const app = await signedIn(
    api(
      () => list,
      async (request) => {
        const { pathname } = new URL(request.url);
        if (request.method === 'POST' && pathname === '/v1/pack-check/pulls') {
          bodies.push(await request.json());
          list = pullList({
            bins: [{ code: 'B-2', title: 'Bin B-2', items: [scarf] }],
            toPull: 1,
            pulled: 2,
            summary: '1 item to pull from 1 bin. 2 pulled so far.',
          });
          return Response.json(pulled);
        }
        return undefined;
      },
    ),
  );

  const field = await screen.findByLabelText<HTMLInputElement>('Code on the sticker');
  const mark = screen.getByRole<HTMLButtonElement>('button', { name: 'Mark as pulled' });
  expect(mark.disabled).toBe(true);
  await user.type(field, 'jr 14');
  await user.click(mark);

  // The server's large line and the line under it, and nothing the page made up.
  expect(await screen.findByText('Sold on Depop on Dec 15. Ready to pack.')).toBeDefined();
  expect(screen.getByText('Packing it needs only its shipping label.')).toBeDefined();
  expect(bodies).toEqual([{ code: 'jr 14' }]);
  const [post] = sent(app, 'POST', '/v1/pack-check/pulls');
  expect(post?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
  expect(new URL(post?.url ?? '').searchParams.get('timeZone')).toBe(ZONE);

  // The field is empty for the next code, and the list was read again: it counts down.
  await waitFor(() => {
    expect(field.value).toBe('');
  });
  expect(await screen.findByText('1 item to pull from 1 bin. 2 pulled so far.')).toBeDefined();
  expect(screen.queryByRole('list', { name: 'Bin B-12' })).toBeNull();
});

test('Put it back undoes the pull just made, with one press', async () => {
  const user = userEvent.setup();
  const app = await signedIn(
    api(
      () => pullList(),
      (request) => {
        const { pathname } = new URL(request.url);
        if (request.method === 'POST' && pathname === '/v1/pack-check/pulls') {
          return Response.json(pulled);
        }
        if (request.method === 'DELETE') return Response.json(putBack);
        return undefined;
      },
    ),
  );

  await user.type(await screen.findByLabelText('Code on the sticker'), 'JR014');
  await user.click(screen.getByRole('button', { name: 'Mark as pulled' }));
  await user.click(await screen.findByRole('button', { name: 'Put it back' }));

  expect(await screen.findByText('Put back. It is to pull again.')).toBeDefined();
  expect(
    screen.getByText(
      'It goes back in bin B-12. Its order is not ready to pack until you pull it again.',
    ),
  ).toBeDefined();
  // Nothing more to put back.
  expect(screen.queryByRole('button', { name: 'Put it back' })).toBeNull();
  const [undone] = sent(app, 'DELETE', '/v1/pack-check/orders/sale-1/pulls/item-1');
  expect(undone).toBeDefined();
  expect(new URL(undone?.url ?? '').searchParams.get('timeZone')).toBe(ZONE);
});

test('the items already pulled are listed under the ones to pull, and any of them is put back with one press', async () => {
  const user = userEvent.setup();
  const dress = entry({ id: '5', code: 'JR021', title: 'Invented Slip Dress' });
  const boots = entry({
    id: '6',
    code: 'MK040',
    title: 'Invented Ankle Boots',
    orderItems: 3,
    orderPulled: 2,
  });
  let list = pullList({
    pulled: 2,
    pulledItems: [boots, dress],
    // A count and words the page could not have worked out from its two rows.
    pulledSummary: 'Invented: 7 items are off the shelf. Put one back if it should stay.',
  });
  const app = await signedIn(
    api(
      () => list,
      (request) => {
        if (request.method !== 'DELETE') return undefined;
        list = pullList({ pulled: 1, pulledItems: [boots] });
        return Response.json(putBack);
      },
    ),
  );

  const section = within(await screen.findByRole('list', { name: 'Pulled' }));
  expect(
    screen.getByText('Invented: 7 items are off the shelf. Put one back if it should stay.'),
  ).toBeDefined();
  // In the server's order, with the server's words for the day and the order.
  expect(section.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
    expect.stringContaining('Invented Ankle Boots'),
    expect.stringContaining('Invented Slip Dress'),
  ]);
  expect(
    section.getByText('Sold on Depop on Dec 15. 2 of 3 items of its order pulled.'),
  ).toBeDefined();
  // Nothing is sent until she presses.
  expect(app.requests.filter((request) => request.method === 'DELETE')).toEqual([]);

  // Not the pull made last: the one she picks.
  await user.click(section.getByRole('button', { name: 'Put it back: Invented Slip Dress' }));

  expect(await screen.findByText('Put back. It is to pull again.')).toBeDefined();
  expect(sent(app, 'DELETE', '/v1/pack-check/orders/sale-5/pulls/item-5')).toHaveLength(1);
  // The list is read again: the dress left it, the boots stay.
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Put it back: Invented Slip Dress' })).toBeNull();
  });
  expect(screen.getByRole('button', { name: 'Put it back: Invented Ankle Boots' })).toBeDefined();
});

test('with nothing pulled the page has no Pulled list', async () => {
  await signedIn(api(() => pullList()));
  expect(await screen.findByRole('heading', { level: 1, name: 'To pull' })).toBeDefined();
  expect(screen.queryByRole('list', { name: 'Pulled' })).toBeNull();
  expect(screen.queryByText('Nothing is pulled yet.')).toBeNull();
});

test('an item that has not sold is said so, as a stop, and offers nothing to put back', async () => {
  const user = userEvent.setup();
  await signedIn(
    api(
      () => pullList(),
      (request) =>
        request.method === 'POST' && new URL(request.url).pathname === '/v1/pack-check/pulls'
          ? Response.json(notSold)
          : undefined,
    ),
  );

  await user.type(await screen.findByLabelText('Code on the sticker'), 'JR020');
  await user.click(screen.getByRole('button', { name: 'Mark as pulled' }));

  const line = await screen.findByText('This one has not sold. Leave it on the shelf.');
  expect(line.closest('[data-tone]')?.getAttribute('data-tone')).toBe('danger');
  expect(screen.queryByRole('button', { name: 'Put it back' })).toBeNull();
});

test('a row’s own button marks that item pulled, by its sticker’s code', async () => {
  const user = userEvent.setup();
  const bodies: unknown[] = [];
  await signedIn(
    api(
      () => pullList(),
      async (request) => {
        if (request.method === 'POST' && new URL(request.url).pathname === '/v1/pack-check/pulls') {
          bodies.push(await request.json());
          return Response.json(pulled);
        }
        return undefined;
      },
    ),
  );

  await user.click(await screen.findByRole('button', { name: 'I pulled it: Invented Enamel Mug' }));
  expect(await screen.findByText('Sold on Depop on Dec 15. Ready to pack.')).toBeDefined();
  expect(bodies).toEqual([{ code: 'LISTORA:LS-000004' }]);
});

test('a scan that did not go through says why in the API’s words, and trying again sends the same key', async () => {
  const user = userEvent.setup();
  let fail = true;
  const app = await signedIn(
    api(
      () => pullList(),
      (request) => {
        if (request.method !== 'POST') return undefined;
        if (new URL(request.url).pathname !== '/v1/pack-check/pulls') return undefined;
        if (!fail) return Response.json(pulled);
        fail = false;
        return errorResponse(503, 'service_unavailable', 'Listora is busy right now.');
      },
    ),
  );

  await user.type(await screen.findByLabelText('Code on the sticker'), 'JR014');
  await user.click(screen.getByRole('button', { name: 'Mark as pulled' }));
  expect(await screen.findByText('That did not go through')).toBeDefined();
  // The code stays in the field, to send again.
  expect(screen.getByLabelText<HTMLInputElement>('Code on the sticker').value).toBe('JR014');

  await user.click(screen.getByRole('button', { name: 'Mark as pulled' }));
  expect(await screen.findByText('Sold on Depop on Dec 15. Ready to pack.')).toBeDefined();
  expect(screen.queryByText('That did not go through')).toBeNull();
  const keys = sent(app, 'POST', '/v1/pack-check/pulls').map((request) =>
    request.headers.get('idempotency-key'),
  );
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test('with Pack check off, the page says so in the server’s words and turns it on with one press', async () => {
  const user = userEvent.setup();
  let enabled = false;
  const off = pullList({
    enabled: false,
    bins: [],
    toPull: 0,
    pulled: 0,
    summary:
      'Pack check is off. Turn it on in Settings, under Pack check, to pull your sold items.',
  });
  const bodies: unknown[] = [];
  await signedIn(
    api(
      () => (enabled ? pullList() : off),
      async (request) => {
        if (
          request.method === 'PUT' &&
          new URL(request.url).pathname === '/v1/pack-check/settings'
        ) {
          bodies.push(await request.json());
          enabled = true;
          return Response.json({ enabled: true });
        }
        return undefined;
      },
    ),
  );

  expect(await screen.findByRole('heading', { name: 'Pack check is off' })).toBeDefined();
  expect(
    screen.getByText(
      'Pack check is off. Turn it on in Settings, under Pack check, to pull your sold items.',
    ),
  ).toBeDefined();
  expect(screen.queryByLabelText('Code on the sticker')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Turn Pack check on' }));
  expect(await screen.findByLabelText('Code on the sticker')).toBeDefined();
  expect(bodies).toEqual([{ enabled: true }]);
  expect(screen.getByRole('list', { name: 'Bin B-12' })).toBeDefined();
});

test('nothing to pull, and everything pulled, each in the server’s words', async () => {
  let list = pullList({
    bins: [],
    toPull: 0,
    pulled: 0,
    summary: 'Nothing to pull. When an item sells, it shows up here.',
  });
  const app = await signedIn(api(() => list));
  expect(await screen.findByRole('heading', { name: 'Nothing to pull' })).toBeDefined();
  expect(
    screen.getAllByText('Nothing to pull. When an item sells, it shows up here.').length,
  ).toBeGreaterThan(0);

  list = pullList({
    bins: [],
    toPull: 0,
    pulled: 3,
    readyOrders: 2,
    summary: 'Everything is pulled. 2 orders are ready to pack.',
  });
  await app.services.queryClient.invalidateQueries();
  expect(await screen.findByRole('heading', { name: 'Everything is pulled' })).toBeDefined();
});
