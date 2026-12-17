// The pickups screens over an API that lives in the test: what they ask, what they send, and
// that every date, day, and word on the page is the one the server sent.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import type { Client, WebFeature } from '../../frame/feature.ts';
import {
  clientFixture,
  errorResponse,
  testApp,
  type ApiHandler,
  type TestApp,
} from '../../testing/app.tsx';
import { typeRemove } from '../../testing/removal.ts';
import type { PickupClock, PickupDetail } from './clock.ts';
import { feature } from './feature.ts';
import { PickupsSection } from './PickupsSection.tsx';
import type { ClockItem, ClockPickup } from './words.ts';

// A day the computer running the tests is not on: whatever the page shows of it came from here.
const TODAY = '2031-12-14';
const ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

const client1 = {
  id: 'client-1',
  number: 1,
  name: 'Invented Name 1',
  codeLetters: 'JR',
  color: 'coral',
} as const;
const client2 = {
  id: 'client-2',
  number: 2,
  name: 'Invented Name 2',
  codeLetters: 'MK',
  color: 'teal',
} as const;

function pickup(changes: Partial<ClockPickup> = {}): ClockPickup {
  return {
    id: 'pickup-1',
    client: client1,
    pickedUpOn: '2031-09-13',
    finishListingBy: '2031-09-27',
    headsUpOn: '2031-11-27',
    goesBackOn: '2031-12-12',
    day: 92,
    daysLeft: 0,
    daysOver: 2,
    daysLeftLabel: 'Due back 2 days ago',
    stage: 'give_back',
    open: true,
    listingOverdue: true,
    tally: { items: 3, toList: 1, listed: 1, archived: 0, sold: 1, returned: 0, out: 2 },
    ...changes,
  };
}

function item(changes: Partial<ClockItem> = {}): ClockItem {
  return {
    id: 'item-1',
    sku: 'LS-000001',
    clientCode: 'JR001',
    title: 'Invented Denim Jacket',
    listPrice: { amountCents: 4800, currency: 'USD' },
    status: 'listed',
    state: 'listed',
    stage: 'give_back',
    client: client1,
    pickup: { id: 'pickup-1', pickedUpOn: '2031-09-13' },
    goesBackOn: '2031-12-12',
    daysLeft: 0,
    daysOver: 2,
    daysLeftLabel: 'Due back 2 days ago',
    liveOn: ['ebay'],
    ...changes,
  };
}

const fresh = pickup({
  id: 'pickup-2',
  client: client2,
  pickedUpOn: TODAY,
  finishListingBy: '2031-12-28',
  headsUpOn: '2032-02-27',
  goesBackOn: '2032-03-13',
  day: 0,
  daysLeft: 90,
  daysOver: 0,
  daysLeftLabel: '90 days left',
  stage: 'listing',
  listingOverdue: false,
  tally: { items: 0, toList: 0, listed: 0, archived: 0, sold: 0, returned: 0, out: 0 },
});

const finished = pickup({
  id: 'pickup-3',
  pickedUpOn: '2031-03-02',
  open: false,
  listingOverdue: false,
  daysLeftLabel: 'Due back 197 days ago',
  tally: { items: 2, toList: 0, listed: 0, archived: 0, sold: 1, returned: 1, out: 0 },
});

function clock(changes: Partial<PickupClock> = {}): PickupClock {
  return {
    today: TODAY,
    pickups: [pickup(), fresh, finished],
    giveBack: [item()],
    headsUp: [],
    stillListed: [],
    ...changes,
  };
}

const clientsAnswer = (
  clients = [clientFixture(1, 'JR', 'coral'), clientFixture(2, 'MK', 'teal')],
) => Response.json({ data: clients, unsortedItemCount: 0, ownItemCount: 0 });

/** An API that answers the clients and the clock, and whatever `more` answers first. */
function api(answer: () => PickupClock, more?: ApiHandler): ApiHandler {
  return async (request) => {
    const extra = await more?.(request);
    if (extra !== undefined) return extra;
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET') return undefined;
    if (pathname === '/v1/clients') return clientsAnswer();
    if (pathname === '/v1/pickup-clock') return Response.json(answer());
    return undefined;
  };
}

async function signedIn(options: {
  readonly at: string;
  readonly handler: ApiHandler;
  readonly features?: readonly WebFeature[];
}): Promise<TestApp> {
  window.history.pushState({}, '', options.at);
  const app = testApp({ handler: options.handler, features: options.features ?? [feature] });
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

beforeEach(() => {
  dismissToasts();
});

test("every client's pickups: the lists and the cards, each saying whose it is", async () => {
  const app = await signedIn({ at: '/pickups', handler: api(() => clock()) });

  expect(await screen.findByRole('heading', { level: 1, name: 'Pickups' })).toBeDefined();
  const side = screen.getByRole('navigation', { name: 'Listora' });
  expect(within(side).getByRole('link', { name: 'Pickups' }).getAttribute('href')).toBe('/pickups');

  // The Give back list, in the server's words, each row a link to its item.
  const giveBack = await screen.findByRole('list', { name: 'Give back' });
  const row = within(giveBack).getByRole('listitem');
  expect(
    within(row).getByRole('link', { name: 'Invented Denim Jacket' }).getAttribute('href'),
  ).toBe('/items/item-1');
  expect(row.textContent).toContain('JR001');
  expect(row.textContent).toContain('Listed · $48.00');
  expect(row.textContent).toContain('Due back 2 days ago');
  expect(row.textContent).toContain('Client 1');
  // A client is named by number in a list, never by name.
  expect(row.textContent).not.toContain('Invented Name');
  // An item still with the seller is meant to be up: nothing says "Still up".
  expect(row.textContent).not.toContain('Still up');

  const open = screen.getByRole('list', { name: 'Pickups on the clock' });
  const cards = within(open).getAllByRole('listitem');
  expect(cards).toHaveLength(2);
  const [first, second] = cards;
  expect(within(open).getAllByRole('link')[0]?.getAttribute('href')).toBe('/pickups/pickup-1');
  expect(first?.textContent).toContain('Picked up Sep 13');
  expect(first?.textContent).toContain('Client 1');
  expect(first?.textContent).toContain('Due back 2 days ago');
  expect(first?.textContent).toContain('Finish listing by Sep 27');
  expect(first?.textContent).toContain('Goes back Dec 12');
  expect(first?.textContent).toContain('1 to list · 1 listed · 1 sold');
  expect(second?.textContent).toContain('Picked up Dec 14');
  expect(second?.textContent).toContain('Client 2');
  expect(second?.textContent).toContain('90 days left');
  expect(second?.textContent).toContain('Goes back Mar 13, 2032');
  expect(second?.textContent).toContain('No items yet');

  // A finished pickup shows its items and no clock.
  const done = within(screen.getByRole('list', { name: 'Finished pickups' })).getByRole('listitem');
  expect(done.textContent).toContain('Picked up Mar 2');
  expect(done.textContent).toContain('1 sold · 1 returned');
  expect(done.textContent).not.toContain('Due back');
  expect(done.textContent).not.toContain('Goes back');

  // Lists that are empty are not drawn.
  expect(screen.queryByRole('heading', { name: 'Going back soon' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Returned, still listed' })).toBeNull();

  const [read] = sent(app, 'GET', '/v1/pickup-clock');
  const query = new URL(read?.url ?? '').searchParams;
  expect(query.get('timeZone')).toBe(ZONE);
  expect(query.has('clientId')).toBe(false);
});

test('no day is counted in the browser: the page shows the days the server sent, whatever the dates', async () => {
  // Words no arithmetic on these dates could give, and numbers that disagree with them.
  const odd = pickup({
    pickedUpOn: '2020-01-01',
    goesBackOn: '2020-03-31',
    day: 5,
    daysLeft: 7,
    daysOver: 0,
    daysLeftLabel: '41 days left, says the server',
    stage: 'selling',
    listingOverdue: false,
  });
  await signedIn({
    at: '/pickups',
    handler: api(() =>
      clock({
        pickups: [odd],
        giveBack: [],
        headsUp: [item({ stage: 'heads_up', daysLeftLabel: 'The server counted 12 days' })],
        stillListed: [
          item({
            id: 'item-2',
            state: 'returned',
            stage: 'done',
            returnedOn: '2031-12-01',
            daysLeftLabel: 'Returned',
            liveOn: ['depop', 'poshmark'],
          }),
        ],
      }),
    ),
  });

  const card = within(await screen.findByRole('list', { name: 'Pickups on the clock' })).getByRole(
    'listitem',
  );
  expect(card.textContent).toContain('41 days left, says the server');
  expect(card.textContent).toContain('Picked up Jan 1, 2020');
  expect(card.textContent).toContain('Goes back Mar 31, 2020');
  const soon = within(screen.getByRole('list', { name: 'Going back soon' })).getByRole('listitem');
  expect(soon.textContent).toContain('The server counted 12 days');
  const still = within(screen.getByRole('list', { name: 'Returned, still listed' })).getByRole(
    'listitem',
  );
  expect(still.textContent).toContain('Returned Dec 1');
  expect(still.textContent).toContain('Still up on Depop and Poshmark');

  // Nothing else on the page speaks of days: no "days left" or "Due back" of the page's own.
  const main = screen.getByRole('main').textContent;
  expect(main.match(/days? left|due back|days? ago/gi)).toEqual(['days left']);
});

test("one client's pickups: New pickup offers the server's today and is made once", async () => {
  let made = 0;
  let refuse = true;
  const app = await signedIn({
    at: '/pickups?clientId=client-1',
    handler: api(
      () =>
        clock({
          pickups: [pickup(), ...(made > 0 ? [pickup({ ...fresh, client: client1 })] : [])],
        }),
      (request) => {
        if (request.method !== 'POST') return undefined;
        if (refuse) {
          refuse = false;
          return errorResponse(503, 'unavailable', 'Listora is busy. Try again in a moment.');
        }
        made += 1;
        return Response.json(
          {
            id: 'pickup-2',
            clientId: 'client-1',
            pickedUpOn: TODAY,
            itemCount: 0,
            createdAt: '2031-12-14T10:00:00Z',
            updatedAt: '2031-12-14T10:00:00Z',
          },
          { status: 201 },
        );
      },
    ),
  });
  const user = userEvent.setup();

  expect(
    await screen.findByRole('heading', { level: 1, name: "Client 1's pickups" }),
  ).toBeDefined();
  const back = within(screen.getByRole('main')).getByRole('link', { name: 'Client 1' });
  expect(back.getAttribute('href')).toBe('/clients/client-1');
  const [read] = sent(app, 'GET', '/v1/pickup-clock');
  expect(new URL(read?.url ?? '').searchParams.get('clientId')).toBe('client-1');
  // One client's own pickups: a card does not repeat whose it is.
  const cards = screen.getByRole('list', { name: 'Pickups on the clock' });
  expect(cards.textContent).not.toContain('Client 1');

  await user.click(await screen.findByRole('button', { name: 'New pickup' }));
  const dialog = screen.getByRole('dialog', { name: 'New pickup' });
  // The client is the page's: there is nobody to choose.
  expect(within(dialog).queryByLabelText('Client')).toBeNull();
  const day = within(dialog).getByLabelText<HTMLInputElement>('Pickup day');
  expect(day.value).toBe(TODAY);
  expect(day.max).toBe(TODAY);

  // The first try fails: the API's words are shown, and the dialog stays.
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringContaining('Listora is busy. Try again in a moment.'),
  );
  // The same action again carries the same key, so the pickup is made once.
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'New pickup' })).toBeNull();
  });

  const posts = sent(app, 'POST', '/v1/clients/client-1/pickups');
  expect(posts).toHaveLength(2);
  const keys = posts.map((request) => request.headers.get('idempotency-key'));
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(await posts[1]?.clone().json()).toEqual({ pickedUpOn: TODAY });

  // The clock is read again, and the new pickup's days are the server's.
  expect(await screen.findByText('90 days left')).toBeDefined();
  expect(sent(app, 'GET', '/v1/pickup-clock').length).toBeGreaterThan(1);
});

test("New pickup on every client's page says whose bag it is; another day is another action", async () => {
  const app = await signedIn({
    at: '/pickups',
    handler: api(
      () => clock(),
      (request) =>
        request.method === 'POST'
          ? errorResponse(422, 'validation_failed', 'That day cannot be a pickup day.')
          : undefined,
    ),
  });
  const user = userEvent.setup();

  await user.click(await screen.findByRole('button', { name: 'New pickup' }));
  const dialog = screen.getByRole('dialog', { name: 'New pickup' });
  const who = within(dialog).getByLabelText<HTMLSelectElement>('Client');
  expect(Array.from(who.options, (option) => option.textContent)).toEqual([
    'Client 1 - Invented Name 1',
    'Client 2 - Invented Name 2',
  ]);
  await user.selectOptions(who, 'client-2');

  const day = within(dialog).getByLabelText('Pickup day');
  // A day after the server's today, and no day at all, are not sent.
  await user.clear(day);
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(within(dialog).getByText('Choose the day you collected the bag.')).toBeDefined();
  await user.type(day, '2031-12-15');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(within(dialog).getByText("A pickup day can't be after today.")).toBeDefined();
  expect(sent(app, 'POST', '/v1/clients/client-2/pickups')).toHaveLength(0);

  await user.clear(day);
  await user.type(day, '2031-12-10');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(await within(dialog).findByText('That day cannot be a pickup day.')).toBeDefined();
  await user.clear(day);
  await user.type(day, '2031-12-09');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(sent(app, 'POST', '/v1/clients/client-2/pickups')).toHaveLength(2);
  });

  const posts = sent(app, 'POST', '/v1/clients/client-2/pickups');
  expect(await posts[0]?.clone().json()).toEqual({ pickedUpOn: '2031-12-10' });
  expect(await posts[1]?.clone().json()).toEqual({ pickedUpOn: '2031-12-09' });
  expect(posts[1]?.headers.get('idempotency-key')).not.toBe(
    posts[0]?.headers.get('idempotency-key'),
  );

  // Cancel closes it, and it opens afresh on the server's today.
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('button', { name: 'New pickup' }));
  const again = screen.getByRole('dialog', { name: 'New pickup' });
  expect(within(again).getByLabelText<HTMLInputElement>('Pickup day').value).toBe(TODAY);
  expect(within(again).queryByRole('alert')).toBeNull();
});

test('no pickups yet: the next step is New pickup, and without a client there is none', async () => {
  const empty = clock({ pickups: [], giveBack: [] });
  await signedIn({ at: '/pickups', handler: api(() => empty) });
  expect(await screen.findByRole('heading', { name: 'No pickups yet' })).toBeDefined();
  expect(screen.getAllByRole('button', { name: 'New pickup' })).toHaveLength(1);
});

test('no pickups and no client: the page says to add a client first', async () => {
  await signedIn({
    at: '/pickups',
    handler: (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === '/v1/clients') return clientsAnswer([]);
      if (pathname === '/v1/pickup-clock')
        return Response.json(clock({ pickups: [], giveBack: [] }));
      return undefined;
    },
  });
  expect(await screen.findByText(/Add a client first/)).toBeDefined();
  expect(screen.queryByRole('button', { name: 'New pickup' })).toBeNull();
});

test('the clock cannot be read: the API says why, and Try again reads it again', async () => {
  let fail = true;
  await signedIn({
    at: '/pickups',
    handler: api(
      () => clock(),
      (request) => {
        if (new URL(request.url).pathname !== '/v1/pickup-clock' || !fail) return undefined;
        return errorResponse(422, 'validation_failed', 'That time zone is not one Listora knows.');
      },
    ),
  });
  const user = userEvent.setup();
  expect(await screen.findByText('That time zone is not one Listora knows.')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'New pickup' })).toBeNull();
  fail = false;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('list', { name: 'Give back' })).toBeDefined();
});

function detail(changes: Partial<PickupDetail> = {}): PickupDetail {
  return {
    today: TODAY,
    pickup: pickup(),
    items: [
      item(),
      item({
        id: 'item-2',
        clientCode: 'JR004',
        title: 'Invented Jeans',
        state: 'to_list',
        liveOn: [],
      }),
      item({
        id: 'item-3',
        clientCode: 'JR002',
        title: 'Invented Striped Top',
        state: 'sold',
        stage: 'done',
        daysLeftLabel: 'Sold',
        liveOn: [],
      }),
    ],
    ...changes,
  };
}

test('one pickup: its dates, its items, and Change the day', async () => {
  let current = detail();
  const app = await signedIn({
    at: '/pickups/pickup-1',
    handler: api(
      () => clock(),
      (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/v1/pickup-clock/pickups/pickup-1') return Response.json(current);
        if (request.method === 'PUT' && pathname === '/v1/clients/client-1/pickups/pickup-1') {
          // What the server answers after the move: every date and the days are its own.
          current = detail({
            items: detail().items.map((before) =>
              before.stage === 'done'
                ? before
                : { ...before, stage: 'heads_up', daysLeftLabel: '16 days left' },
            ),
            pickup: pickup({
              pickedUpOn: '2031-10-01',
              finishListingBy: '2031-10-15',
              goesBackOn: '2031-12-30',
              daysLeftLabel: '16 days left',
              stage: 'heads_up',
            }),
          });
          return Response.json({
            id: 'pickup-1',
            clientId: 'client-1',
            pickedUpOn: '2031-10-01',
            itemCount: 3,
            createdAt: '2031-09-13T10:00:00Z',
            updatedAt: '2031-12-14T10:00:00Z',
          });
        }
        return undefined;
      },
    ),
  });
  const user = userEvent.setup();

  expect(await screen.findByRole('heading', { level: 1, name: 'Picked up Sep 13' })).toBeDefined();
  expect(screen.getByRole('link', { name: "Client 1's pickups" }).getAttribute('href')).toBe(
    '/pickups?clientId=client-1',
  );
  const [read] = sent(app, 'GET', '/v1/pickup-clock/pickups/pickup-1');
  expect(new URL(read?.url ?? '').searchParams.get('timeZone')).toBe(ZONE);

  const main = screen.getByRole('main');
  expect(main.textContent).toContain('Due back 2 days ago');
  expect(main.textContent).toContain('Finish listing by Sep 27');
  expect(main.textContent).toContain('Goes back Dec 12');
  const out = within(screen.getByRole('list', { name: 'Still with you' })).getAllByRole('listitem');
  expect(out.map((row) => within(row).getByRole('link').textContent)).toEqual([
    'Invented Denim Jacket',
    'Invented Jeans',
  ]);
  expect(out[1]?.textContent).toContain('To list · $48.00');
  const done = within(screen.getByRole('list', { name: 'Sold or returned' })).getByRole('listitem');
  expect(done.textContent).toContain('Invented Striped Top');
  expect(done.textContent).toContain('Sold');
  // Items came in it, so it cannot be deleted; handing one back is the app's to do.
  expect(screen.queryByRole('button', { name: 'Delete pickup' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Returned' })).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Change the day' }));
  const dialog = screen.getByRole('dialog', { name: 'Change the day' });
  const day = within(dialog).getByLabelText<HTMLInputElement>('Pickup day');
  expect(day.value).toBe('2031-09-13');
  expect(day.max).toBe(TODAY);
  await user.clear(day);
  await user.type(day, '2031-10-01');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));

  expect(await screen.findByRole('heading', { level: 1, name: 'Picked up Oct 1' })).toBeDefined();
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Change the day' })).toBeNull();
  });
  expect(main.textContent).toContain('16 days left');
  expect(main.textContent).toContain('Goes back Dec 30');
  expect(main.textContent).not.toContain('Due back 2 days ago');
  const [put] = sent(app, 'PUT', '/v1/clients/client-1/pickups/pickup-1');
  expect(await put?.clone().json()).toEqual({ pickedUpOn: '2031-10-01' });
});

test('Change the day refused: the API says why, and the same day again sends nothing', async () => {
  const app = await signedIn({
    at: '/pickups/pickup-1',
    handler: api(
      () => clock(),
      (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/v1/pickup-clock/pickups/pickup-1') return Response.json(detail());
        if (request.method === 'PUT') {
          return errorResponse(404, 'not_found', 'That pickup is no longer there.');
        }
        return undefined;
      },
    ),
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Change the day' }));
  const dialog = screen.getByRole('dialog', { name: 'Change the day' });

  // Saving the day it already has changes nothing and asks nothing.
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Change the day' })).toBeNull();
  });
  expect(app.requests.filter((request) => request.method === 'PUT')).toHaveLength(0);

  await user.click(screen.getByRole('button', { name: 'Change the day' }));
  const again = screen.getByRole('dialog', { name: 'Change the day' });
  const day = within(again).getByLabelText('Pickup day');
  await user.clear(day);
  await user.type(day, '2031-10-01');
  await user.click(within(again).getByRole('button', { name: 'Save' }));
  expect(await within(again).findByText('That pickup is no longer there.')).toBeDefined();
  expect(screen.getByRole('heading', { level: 1, name: 'Picked up Sep 13' })).toBeDefined();
});

test('a pickup nothing came in can be deleted, and a refusal is said in words', async () => {
  let refuse = true;
  const empty = detail({ pickup: fresh, items: [] });
  const app = await signedIn({
    at: '/pickups/pickup-2',
    handler: api(
      () => clock({ pickups: [pickup({ client: client2 })], giveBack: [] }),
      (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/v1/pickup-clock/pickups/pickup-2') return Response.json(empty);
        if (request.method !== 'DELETE') return undefined;
        if (refuse) {
          refuse = false;
          return errorResponse(
            409,
            'invalid_state_transition',
            'An item came in this pickup, so it cannot be deleted.',
          );
        }
        return new Response(null, { status: 204 });
      },
    ),
  });
  const user = userEvent.setup();

  expect(
    await screen.findByText(
      'Nothing came in this pickup yet. Items you add for this client and pickup show here.',
    ),
  ).toBeDefined();
  await user.click(screen.getByRole('button', { name: 'Delete pickup' }));
  const question = screen.getByRole('alertdialog', { name: 'Delete this pickup?' });
  expect(question.textContent).toContain(
    'Nothing came in it, so no item changes. The pickup leaves Listora for good.',
  );
  // The button that deletes waits for the word, and keeping the pickup deletes nothing.
  expect(within(question).getByRole('button', { name: 'Delete pickup' })).toHaveProperty(
    'disabled',
    true,
  );
  await user.click(within(question).getByRole('button', { name: 'Keep the pickup' }));
  expect(app.requests.filter((request) => request.method === 'DELETE')).toHaveLength(0);

  await user.click(screen.getByRole('button', { name: 'Delete pickup' }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete pickup' }),
  );
  expect(
    await screen.findByText('An item came in this pickup, so it cannot be deleted.'),
  ).toBeDefined();
  expect(screen.queryByRole('alertdialog')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Delete pickup' }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete pickup' }),
  );
  // Each delete carried the word she typed.
  expect(
    app.requests
      .filter((request) => request.method === 'DELETE')
      .map((request) => request.headers.get('listora-confirm')),
  ).toEqual(['remove', 'remove']);
  // Back on that client's pickups, where it is gone.
  expect(
    await screen.findByRole('heading', { level: 1, name: "Client 2's pickups" }),
  ).toBeDefined();
  expect(window.location.pathname + window.location.search).toBe('/pickups?clientId=client-2');
  const [deleted] = sent(app, 'DELETE', '/v1/clients/client-2/pickups/pickup-2').slice(-1);
  expect(deleted).toBeDefined();
});

test('a pickup that is not hers: the API says so, and nothing of a pickup is drawn', async () => {
  await signedIn({
    at: '/pickups/someone-elses',
    handler: api(
      () => clock(),
      (request) =>
        new URL(request.url).pathname.startsWith('/v1/pickup-clock/pickups/')
          ? errorResponse(404, 'not_found', 'There is no such pickup.')
          : undefined,
    ),
  });
  expect(await screen.findByText('There is no such pickup.')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Change the day' })).toBeNull();
});

test("the server's text is drawn as text, never as markup", async () => {
  const markup = '<img src=x onerror="window.pwned = true"><b>Jacket</b>';
  await signedIn({
    at: '/pickups',
    handler: api(() =>
      clock({
        pickups: [pickup({ daysLeftLabel: '<script>window.pwned = true</script>' })],
        giveBack: [item({ title: markup, daysLeftLabel: '<i>soon</i>' })],
      }),
    ),
  });
  expect(await screen.findByRole('link', { name: markup })).toBeDefined();
  expect(screen.getByText('<script>window.pwned = true</script>')).toBeDefined();
  expect(screen.getByText('<i>soon</i>')).toBeDefined();
  const main = screen.getByRole('main');
  expect(main.querySelector('script, b, i, img[src="x"]')).toBeNull();
  expect((window as { pwned?: boolean }).pwned).toBeUndefined();
});

test("the Pickups section of a client's page: that client's clock, and New pickup for them", async () => {
  const client = clientFixture(1, 'JR', 'coral') as Client;
  const clients: WebFeature = {
    name: 'clients',
    routes: [{ path: 'clients/:clientId', Component: () => <PickupsSection client={client} /> }],
  };
  let made = false;
  const app = await signedIn({
    at: '/clients/client-1',
    features: [feature, clients],
    handler: api(
      () => clock({ pickups: made ? [pickup({ ...fresh, client: client1 })] : [], giveBack: [] }),
      (request) => {
        if (request.method !== 'POST') return undefined;
        made = true;
        return Response.json(
          {
            id: 'pickup-2',
            clientId: 'client-1',
            pickedUpOn: TODAY,
            itemCount: 0,
            createdAt: '2031-12-14T10:00:00Z',
            updatedAt: '2031-12-14T10:00:00Z',
          },
          { status: 201 },
        );
      },
    ),
  });
  const user = userEvent.setup();

  expect(
    await screen.findByText(
      'No pickups yet. Add one the day you collect a bag: its 90 days start then.',
    ),
  ).toBeDefined();
  const [read] = sent(app, 'GET', '/v1/pickup-clock');
  expect(new URL(read?.url ?? '').searchParams.get('clientId')).toBe('client-1');

  await user.click(screen.getByRole('button', { name: 'New pickup' }));
  const dialog = screen.getByRole('dialog', { name: 'New pickup' });
  expect(within(dialog).queryByLabelText('Client')).toBeNull();
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));

  const card = within(await screen.findByRole('list', { name: 'Pickups on the clock' })).getByRole(
    'listitem',
  );
  expect(card.textContent).toContain('90 days left');
  expect(card.textContent).not.toContain('Client 1');
  expect(sent(app, 'POST', '/v1/clients/client-1/pickups')).toHaveLength(1);
});

test('signed out, a pickups address shows only the sign-in and asks the API nothing', async () => {
  window.history.pushState({}, '', '/pickups/pickup-1');
  const app = testApp({ handler: api(() => clock()), features: [feature] });
  app.draw();
  await app.services.session.restore();
  expect(await screen.findByLabelText('Email')).toBeDefined();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(screen.queryByText(/pickup/i)).toBeNull();
  expect(app.requests).toEqual([]);
});
