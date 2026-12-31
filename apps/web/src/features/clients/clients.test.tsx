// The clients' screens over an in-memory clients API that behaves as the server does
// (testing/fake-server.ts), driven the way she uses them.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import type { Client, ClientSection, EveryoneSection, WebFeature } from '../../frame/feature.ts';
import { testApp } from '../../testing/app.tsx';
import { typeRemove } from '../../testing/removal.ts';
import { feature } from './feature.ts';
import { fakeServer, type FakeServer } from './testing/fake-server.ts';
import { client, clientItem, item } from './testing/fixtures.ts';

// What the other features hand over is theirs to test; here each test says what there is,
// and a feature of the test's own hands it to the frame.
const handed: {
  sections: ClientSection[];
  everyone: EveryoneSection[];
  itemPage: boolean;
} = { sections: [], everyone: [], itemPage: false };

function otherFeature(): WebFeature {
  return {
    name: 'other',
    routes: handed.itemPage ? [{ path: 'items/:itemId', element: null }] : [],
    clientSections: handed.sections,
    everyoneSections: handed.everyone,
  };
}

afterEach(() => {
  dismissToasts();
  handed.sections = [];
  handed.everyone = [];
  handed.itemPage = false;
});

const jane = client(1, 'Jane Roe', 'JR', {
  updateCadence: 'weekly',
  phone: '+1 (555) 010-0142',
  email: 'jane.roe@example.com',
  payoutMethod: { label: 'Venmo', handle: '@jane-roe' },
});
const sam = client(2, 'Sam Poe', 'SP', { color: 'teal' });

/** Jane with three items (one still without a code), Sam with none, and one of the seller's own. */
function seeded(): FakeServer {
  return fakeServer({
    clients: [jane, sam],
    items: [
      clientItem('Striped top', jane, 'JR002', { status: 'sold' }),
      clientItem('Denim jacket', jane, 'JR001'),
      clientItem('Dotted dress', jane, undefined),
      item('Green sweatshirt', { ownership: 'own' }),
    ],
  });
}

/** The app, signed in, at `path`. */
async function open(path: string, server: FakeServer) {
  window.history.pushState({}, '', path);
  const app = testApp({ handler: server.handler, features: [feature, otherFeature()] });
  await app.services.session.restore();
  const challenge = await app.services.session.requestCode('seller@example.com');
  await app.services.session.signIn(challenge, '123456');
  app.draw();
  return app;
}

const valueIn = (field: HTMLElement): string => (field as HTMLInputElement).value;
const isChecked = (field: HTMLElement): boolean => (field as HTMLInputElement).checked;
const isDisabled = (button: HTMLElement): boolean => (button as HTMLButtonElement).disabled;
const hrefOf = (link: HTMLElement): string | null => link.getAttribute('href');

/** The card or row an item's link is in: what is said of the item beside its title. */
function entryOf(list: HTMLElement, title: string, selector: string) {
  const entry = within(list).getByRole('link', { name: title }).closest<HTMLElement>(selector);
  if (entry === null) throw new Error(`${title} is in no ${selector}`);
  return within(entry);
}

const titles = (list: HTMLElement): (string | null)[] =>
  within(list)
    .getAllByRole('link')
    .map((link) => link.textContent);

test("Everyone lines up every client's items by code, a client with none, then My own", async () => {
  const server = seeded();
  const app = await open('/clients', server);

  expect(await screen.findByRole('heading', { level: 1, name: 'Everyone' })).toBeTruthy();
  expect(await screen.findByText('2 clients · 4 items')).toBeTruthy();
  expect(await screen.findByRole('heading', { name: 'Client 1 - Jane Roe' })).toBeTruthy();
  // The server sorts: by client, each client's for sale by code with the ones without a code
  // after them, then what sold.
  expect(titles(screen.getByRole('list', { name: "Client 1's items" }))).toEqual([
    'Denim jacket',
    'Dotted dress',
    'Striped top',
  ]);
  // Each client's group says its two numbers as the API sends them; My own counts its items.
  expect(screen.getByText('2 for sale, 1 sold')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Client 2 - Sam Poe' })).toBeTruthy();
  expect(screen.getByText('0 for sale, 0 sold')).toBeTruthy();
  expect(screen.getByText('No items yet.')).toBeTruthy();
  expect(titles(screen.getByRole('list', { name: 'My own items' }))).toEqual(['Green sweatshirt']);
  // A row shows the code, the price, and the status; an item without a code says so.
  const list = screen.getByRole('list', { name: "Client 1's items" });
  expect(within(list).getByText('JR001')).toBeTruthy();
  expect(within(list).getByText('No code')).toBeTruthy();
  expect(within(list).getAllByText('$48.00')).toHaveLength(3);
  expect(within(list).getByText('Sold')).toBeTruthy();

  // Two lists however many clients there are.
  const lists = app.requests
    .map((request) => new URL(request.url))
    .filter((url) => url.pathname === '/v1/items')
    .map((url) => url.search);
  // (Strict mode draws twice, so each list is asked for twice.)
  expect([...new Set(lists)].toSorted()).toEqual([
    '?ownership=client&sort=client&limit=100',
    '?ownership=own&limit=100',
  ]);
});

test('before the first client, Everyone says what a client is and offers to add one', async () => {
  await open('/clients', fakeServer({}));
  expect(await screen.findByRole('heading', { name: 'No clients yet' })).toBeTruthy();
  expect(screen.getByText(/A client is someone whose items you sell for them/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Add your first client' }));
  expect(await screen.findByRole('dialog', { name: 'New client' })).toBeTruthy();
});

test('adding a client: letters suggested from the name, the warning when taken, then saved', async () => {
  const user = userEvent.setup();
  const server = seeded();
  await open('/clients', server);
  await user.click(await screen.findByRole('button', { name: 'Add client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'New client' }));

  // The letters follow the name: Jane Roe has JR, so one more letter is offered.
  await user.type(dialog.getByLabelText('Name'), 'Jane Rowan');
  await waitFor(() => {
    expect(valueIn(dialog.getByLabelText('Code letters'))).toBe('JRO');
  });
  expect(
    dialog.getByText('Another client has JR, so JRO is suggested. Codes will read JRO001.'),
  ).toBeTruthy();

  // Letters of her own that another client has are warned about as they are typed.
  await user.clear(dialog.getByLabelText('Code letters'));
  await user.type(dialog.getByLabelText('Code letters'), 'jr');
  expect(valueIn(dialog.getByLabelText('Code letters'))).toBe('JR');
  expect(dialog.getByText('Those letters are taken')).toBeTruthy();
  expect(
    dialog.getByText('Client 1 already has the letters JR. Add a letter to tell them apart.'),
  ).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(server.changes).toEqual([]);

  await user.type(dialog.getByLabelText('Code letters'), 'w');
  expect(dialog.getByText('Codes will read JRW001, JRW002, and so on.')).toBeTruthy();
  expect(dialog.queryByText('Those letters are taken')).toBeNull();
  // The color starts as the one the fewest clients have; she picks her own.
  expect(isChecked(dialog.getByRole('radio', { name: 'Magenta' }))).toBe(true);
  await user.click(dialog.getByRole('radio', { name: 'Lime' }));
  await user.click(dialog.getByRole('radio', { name: 'Every week' }));
  await user.type(dialog.getByLabelText('Phone'), '555 010 0199');
  await user.type(dialog.getByLabelText('Email'), 'rowan@example.com');
  await user.type(dialog.getByLabelText('Paid by'), 'Zelle');
  await user.click(dialog.getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'New client' })).toBeNull();
  });
  expect(server.changes).toEqual([
    {
      method: 'POST',
      path: '/v1/clients',
      body: {
        name: 'Jane Rowan',
        codeLetters: 'JRW',
        color: 'lime',
        updateCadence: 'weekly',
        phone: '555 010 0199',
        email: 'rowan@example.com',
        payoutMethod: { label: 'Zelle' },
      },
    },
  ]);
  // The new client keeps the next number, and shows on Everyone and in the side list.
  expect(await screen.findByRole('heading', { name: 'Client 3 - Jane Rowan' })).toBeTruthy();
  expect(hrefOf(screen.getByRole('link', { name: 'Client 3' }))).toBe('/clients/client-3');
  expect(screen.getByText('3 clients · 4 items')).toBeTruthy();
});

test('Save pressed before the suggested letters arrive saves with them: the press is not lost', async () => {
  const user = userEvent.setup();
  const server = seeded();
  await open('/clients', server);
  await user.click(await screen.findByRole('button', { name: 'Add client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'New client' }));
  // The name, then Save at once, as with a keyboard: the letters field is still empty.
  await user.type(dialog.getByLabelText('Name'), 'Jane Rowan');
  expect(valueIn(dialog.getByLabelText('Code letters'))).toBe('');
  await user.click(dialog.getByRole('button', { name: 'Save' }));

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'New client' })).toBeNull();
  });
  expect(server.changes).toMatchObject([
    { method: 'POST', path: '/v1/clients', body: { name: 'Jane Rowan', codeLetters: 'JRO' } },
  ]);
});

test('what is wrong shows under its field at Save, and nothing is sent', async () => {
  const user = userEvent.setup();
  const server = seeded();
  await open('/clients', server);
  await user.click(await screen.findByRole('button', { name: 'Add client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'New client' }));
  await user.type(dialog.getByLabelText('Email'), 'rowan');
  await user.type(dialog.getByLabelText('Their name there'), '@rowan');
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(dialog.getByText("Type the client's name.")).toBeTruthy();
  expect(dialog.getByText('Use 2 to 4 letters, such as JR.')).toBeTruthy();
  expect(dialog.getByText('Type an email address, such as jane@example.com.')).toBeTruthy();
  expect(dialog.getByText('Say how they are paid, such as Venmo, before the handle.')).toBeTruthy();
  expect(server.changes).toEqual([]);
});

test('letters taken on the iPad meanwhile are refused at Save in the server words', async () => {
  const user = userEvent.setup();
  const server = seeded();
  await open('/clients', server);
  await user.click(await screen.findByRole('button', { name: 'Add client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'New client' }));
  // Added elsewhere after this page read the clients.
  server.clients.push(client(3, 'Mo Vance', 'MV'));
  await user.type(dialog.getByLabelText('Code letters'), 'mv');
  await user.type(dialog.getByLabelText('Name'), 'Mia Vale');
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(await dialog.findByText('Those letters are taken')).toBeTruthy();
  expect(dialog.getByText('Client 3 already has the letters MV.')).toBeTruthy();
  // The dialog stays, with what she typed.
  expect(valueIn(dialog.getByLabelText('Name'))).toBe('Mia Vale');
});

test("a client's page: the heading, what she keeps about them, and their items", async () => {
  const user = userEvent.setup();
  await open('/clients/client-1', seeded());
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 1 - Jane Roe - JR' }),
  ).toBeTruthy();
  // Not one count of every item: the two numbers the API sends, in its words.
  expect(screen.getByText('2 for sale, 1 sold')).toBeTruthy();
  expect(screen.queryByText('3 items')).toBeNull();
  for (const fact of [
    'Every week',
    'Venmo @jane-roe',
    '+1 (555) 010-0142',
    'jane.roe@example.com',
    'JR003',
  ]) {
    expect(screen.getByText(fact)).toBeTruthy();
  }
  expect(hrefOf(screen.getByRole('link', { name: 'Check codes' }))).toBe('/clients/client-1/codes');
  // Her items as photo cards, a plain list a click away, the ones without a code first.
  const wall = await screen.findByRole('list', { name: "Client 1's items" });
  expect(titles(wall)).toEqual(['Dotted dress', 'Denim jacket', 'Striped top']);
  await user.click(screen.getByRole('radio', { name: 'List' }));
  expect(titles(screen.getByRole('list', { name: "Client 1's items" }))).toEqual([
    'Dotted dress',
    'Denim jacket',
    'Striped top',
  ]);
  // A client with no payout or contact says so, and shows no empty line.
  await user.click(screen.getByRole('link', { name: 'Client 2' }));
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 2 - Sam Poe - SP' }),
  ).toBeTruthy();
  expect(screen.getByText('Not set')).toBeTruthy();
  expect(screen.getByText('Before payday')).toBeTruthy();
  expect(screen.queryByText('Phone')).toBeNull();
  expect(await screen.findByText('No items yet.')).toBeTruthy();
});

/** Jane with items for sale, sold on three days, given back, and archived; two of the seller's own. */
function withSales(): FakeServer {
  const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });
  const sold = (soldAt: string, amountCents: number) => ({
    sale: { soldAt, salePrice: usd(amountCents), soldOn: 'depop' as const },
  });
  return fakeServer({
    clients: [jane, sam],
    // As added, the newest first.
    items: [
      clientItem('Wool coat', jane, 'JR007', { status: 'archived' }),
      clientItem('Dotted dress', jane, undefined),
      clientItem('Silk scarf', jane, 'JR006', { status: 'listed' }),
      clientItem('Linen shirt', jane, 'JR005', { status: 'listed', returnedOn: '2026-12-02' }),
      clientItem('Corduroy skirt', jane, 'JR004', {
        status: 'shipped',
        ...sold('2026-12-05T15:00:00.000Z', 6500),
      }),
      clientItem('Plaid scarf', jane, 'JR003', { status: 'sold' }),
      clientItem('Striped top', jane, 'JR002', {
        status: 'sold',
        ...sold('2026-12-07T15:00:00.000Z', 4200),
      }),
      clientItem('Denim jacket', jane, 'JR001'),
      item('Green sweatshirt', { ownership: 'own' }),
      item('Grey hoodie', {
        ownership: 'own',
        status: 'sold',
        ...sold('2026-12-06T15:00:00.000Z', 1900),
      }),
      item('Black boots', { ownership: 'own' }),
      item('Canvas tote', { status: 'sold', ...sold('2026-12-04T15:00:00.000Z', 800) }),
      item('Leather belt'),
    ],
  });
}

test("a client's page says the day their sales count from, in the server's words, when one was set", async () => {
  const note = "This client's sales count from December 1, 2026. Earlier sales stay yours.";
  const moved = client(3, 'Mara Voss', 'MV', { salesCountFrom: '2026-12-01', salesNote: note });
  await open('/clients/client-3', fakeServer({ clients: [jane, moved], items: [] }));
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 3 - Mara Voss - MV' }),
  ).toBeTruthy();
  expect(screen.getByText(note)).toBeTruthy();
  // A client she added herself has no such day, and no line for it.
  await userEvent.setup().click(screen.getByRole('link', { name: 'Client 1' }));
  expect(
    await screen.findByRole('heading', { level: 1, name: 'Client 1 - Jane Roe - JR' }),
  ).toBeTruthy();
  expect(screen.queryByText(/sales count from/)).toBeNull();
});

test("a client's page keeps what is for sale on top, then what sold, the newest sale first, then what was given back", async () => {
  const user = userEvent.setup();
  await open('/clients/client-1', withSales());
  const expected = [
    // For sale: the one that waits for a code, then by code.
    'Dotted dress',
    'Denim jacket',
    'Silk scarf',
    // Sold: Dec 7, Dec 5, then the one with no sale recorded.
    'Striped top',
    'Corduroy skirt',
    'Plaid scarf',
    // Given back, and archived.
    'Linen shirt',
    'Wool coat',
  ];
  const wall = await screen.findByRole('list', { name: "Client 1's items" });
  expect(titles(wall)).toEqual(expected);

  // A sold item's card still has its code, and says what it sold for and the day it sold.
  const card = (title: string) => entryOf(wall, title, 'article');
  expect(card('Striped top').getByText('JR002')).toBeTruthy();
  expect(card('Striped top').getByText('$42.00')).toBeTruthy();
  expect(card('Striped top').getByText('Sold Dec 7')).toBeTruthy();
  expect(card('Striped top').queryByText('$48.00')).toBeNull();
  expect(card('Corduroy skirt').getByText('$65.00')).toBeTruthy();
  expect(card('Corduroy skirt').getByText('Sold Dec 5')).toBeTruthy();
  // With no sale recorded it is sold all the same, at the price it was listed for.
  expect(card('Plaid scarf').getByText('Sold')).toBeTruthy();
  expect(card('Plaid scarf').getByText('$48.00')).toBeTruthy();
  expect(card('Linen shirt').getByText('Returned Dec 2')).toBeTruthy();

  // The plain list is in the same order, and says the same of a sold item.
  await user.click(screen.getByRole('radio', { name: 'List' }));
  const list = screen.getByRole('list', { name: "Client 1's items" });
  expect(titles(list)).toEqual(expected);
  const row = (title: string) => entryOf(list, title, 'li');
  expect(row('Striped top').getByText('JR002')).toBeTruthy();
  expect(row('Striped top').getByText('$42.00')).toBeTruthy();
  expect(row('Striped top').getByText('Sold Dec 7')).toBeTruthy();
  expect(row('Corduroy skirt').getByText('Shipped, sold Dec 5')).toBeTruthy();
});

test("a client's page counts its items and saves the stickers of what is for sale, changing nothing", async () => {
  const user = userEvent.setup();
  const server = withSales();
  await open('/clients/client-1', server);
  expect(await screen.findByText('8 items')).toBeTruthy();
  const before = structuredClone(server.items);

  // Three of the eight are for sale: what sold, went back, or is archived needs no sticker.
  await user.click(screen.getByRole('button', { name: "Save stickers for what's for sale" }));
  const dialog = await screen.findByRole('dialog', { name: 'Save 3 stickers' });
  expect(within(dialog).getByRole('button', { name: 'Save 3 stickers' })).toBeTruthy();
  expect(within(dialog).getByLabelText('Sticker size')).toBeTruthy();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(server.changes).toEqual([]);
  expect(server.items).toEqual(before);
});

test('My own, To sort, and Everyone keep what sold under what is for sale', async () => {
  const server = withSales();
  await open('/clients/my-own', server);
  expect(titles(await screen.findByRole('list', { name: 'My own items' }))).toEqual([
    'Green sweatshirt',
    'Black boots',
    'Grey hoodie',
  ]);

  await userEvent.setup().click(screen.getByRole('link', { name: /To sort/u }));
  expect(await screen.findByRole('heading', { level: 1, name: 'To sort' })).toBeTruthy();
  const toSort = await screen.findByRole('list', { name: 'Items to sort' });
  const [belt, tote, ...rest] = within(toSort).getAllByRole('listitem');
  if (belt === undefined || tote === undefined) throw new Error('To sort lists fewer than two');
  expect(rest).toEqual([]);
  expect(within(belt).getByText('Leather belt')).toBeTruthy();
  expect(within(tote).getByText('Canvas tote')).toBeTruthy();
  // The sold one says what it sold for and the day it sold.
  expect(within(tote).getByText('$8.00')).toBeTruthy();
  expect(within(tote).getByText('Sold Dec 4')).toBeTruthy();

  await userEvent.setup().click(screen.getByRole('link', { name: 'Everyone' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Everyone' })).toBeTruthy();
  // Each client's items as the server sends them: for sale by code, then sold, then given back.
  expect(titles(await screen.findByRole('list', { name: "Client 1's items" }))).toEqual([
    'Denim jacket',
    'Silk scarf',
    'Dotted dress',
    'Striped top',
    'Corduroy skirt',
    'Plaid scarf',
    'Linen shirt',
    'Wool coat',
  ]);
  expect(titles(screen.getByRole('list', { name: 'My own items' }))).toEqual([
    'Green sweatshirt',
    'Black boots',
    'Grey hoodie',
  ]);
});

test('Check codes keeps every code in its place, sold or not', async () => {
  await open('/clients/client-1/codes', withSales());
  expect(titles(await screen.findByRole('list', { name: "Client 1's items by code" }))).toEqual([
    'Dotted dress',
    'Denim jacket',
    'Striped top',
    'Plaid scarf',
    'Corduroy skirt',
    'Linen shirt',
    'Silk scarf',
    'Wool coat',
  ]);
});

test('changing the color saves the client whole, and the page follows', async () => {
  const user = userEvent.setup();
  const server = seeded();
  await open('/clients/client-1', server);
  await user.click(await screen.findByRole('button', { name: 'Edit client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Client 1' }));
  expect(isChecked(dialog.getByRole('radio', { name: 'Coral' }))).toBe(true);
  // Nothing changed yet, so there is nothing to save.
  expect(isDisabled(dialog.getByRole('button', { name: 'Save' }))).toBe(true);
  // A client with items cannot be deleted, and the page says what to do first.
  expect(
    dialog.getByText('Client 1 still has 3 items. Move them to another client or to My own first.'),
  ).toBeTruthy();
  expect(dialog.queryByRole('button', { name: 'Delete client' })).toBeNull();

  await user.click(dialog.getByRole('radio', { name: 'Violet' }));
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Client 1' })).toBeNull();
  });
  expect(server.changes).toEqual([
    {
      method: 'PUT',
      path: '/v1/clients/client-1',
      body: {
        name: 'Jane Roe',
        codeLetters: 'JR',
        color: 'violet',
        updateCadence: 'weekly',
        phone: '+1 (555) 010-0142',
        email: 'jane.roe@example.com',
        payoutMethod: { label: 'Venmo', handle: '@jane-roe' },
      },
    },
  ]);
  expect(server.clients[0]?.color).toBe('violet');
});

test('Edit client sets the next code in a call of its own, and clearing it follows the items again', async () => {
  const user = userEvent.setup();
  const server = seeded();
  await open('/clients/client-1', server);
  await user.click(await screen.findByRole('button', { name: 'Edit client' }));
  let dialog = within(await screen.findByRole('dialog', { name: 'Client 1' }));
  const field = dialog.getByLabelText('Next code');
  // Nothing set: the field is empty, and says which code the next item takes.
  expect(valueIn(field)).toBe('');
  expect(field.getAttribute('placeholder')).toBe('JR003');
  expect(
    dialog.getByText('The next item takes JR003. Type a code to go on from it instead.'),
  ).toBeTruthy();

  // A code of another client is said under the field at Save, and nothing is sent.
  await user.type(field, 'SP010');
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  expect(dialog.getByText("This client's codes start with JR, such as JR044.")).toBeTruthy();
  expect(server.changes).toEqual([]);

  // The number alone is the code in the client's letters.
  await user.clear(field);
  await user.type(field, '10');
  expect(
    dialog.getByText('The next item takes JR010, or the first code after it that is not in use.'),
  ).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Client 1' })).toBeNull();
  });
  // Only the next code was sent: her details were not saved again.
  expect(server.changes).toEqual([
    { method: 'PUT', path: '/v1/clients/client-1/next-code', body: { code: 'JR010' } },
  ]);
  expect(await screen.findByText('JR010')).toBeTruthy();

  // Cleared, the next code follows the highest code on the client's items again.
  await user.click(screen.getByRole('button', { name: 'Edit client' }));
  dialog = within(await screen.findByRole('dialog', { name: 'Client 1' }));
  expect(valueIn(dialog.getByLabelText('Next code'))).toBe('JR010');
  await user.clear(dialog.getByLabelText('Next code'));
  await user.click(dialog.getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Client 1' })).toBeNull();
  });
  expect(server.changes.at(-1)).toEqual({
    method: 'PUT',
    path: '/v1/clients/client-1/next-code',
    body: {},
  });
  expect(await screen.findByText('JR003')).toBeTruthy();
});

test('changing the letters of a client with items says the codes given stay', async () => {
  const user = userEvent.setup();
  await open('/clients/client-1', seeded());
  await user.click(await screen.findByRole('button', { name: 'Edit client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Client 1' }));
  await user.type(dialog.getByLabelText('Code letters'), 'o');
  expect(dialog.getByText('Codes already on items stay. New ones start with JRO.')).toBeTruthy();
});

test('a client with no items can be deleted, after a question, and Everyone opens', async () => {
  const user = userEvent.setup();
  const server = seeded();
  const app = await open('/clients/client-2', server);
  await user.click(await screen.findByRole('button', { name: 'Edit client' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Client 2' }));
  expect(dialog.getByText('Their number is never given to another client.')).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Delete client' }));
  const asked = await screen.findByRole('alertdialog', { name: 'Delete Client 2?' });
  const question = within(asked);
  expect(asked.textContent).toContain(
    'Client 2 has no items, so no item changes. Their details and their pickups leave Listora for good',
  );
  expect(asked.textContent).toContain('Nothing changes on your shops.');
  // The button that deletes waits for the word.
  expect(isDisabled(question.getByRole('button', { name: 'Delete client' }))).toBe(true);
  await typeRemove(user, asked);
  await user.click(question.getByRole('button', { name: 'Delete client' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Everyone' })).toBeTruthy();
  expect(window.location.pathname).toBe('/clients');
  expect(server.changes).toEqual([
    { method: 'DELETE', path: '/v1/clients/client-2', body: undefined },
  ]);
  // The delete carries the word she typed: the API deletes a client only with it.
  expect(
    app.requests.find((request) => request.method === 'DELETE')?.headers.get('listora-confirm'),
  ).toBe('remove');
  expect(await screen.findByText('1 client · 4 items')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Client 2' })).toBeNull();
});

test('a client that is not there says so and leads back to Everyone', async () => {
  await open('/clients/client-99', seeded());
  expect(
    await screen.findByRole('heading', { level: 1, name: "This client isn't here" }),
  ).toBeTruthy();
  expect(hrefOf(screen.getByRole('link', { name: 'Go to Everyone' }))).toBe('/clients');
});

function unsorted(): FakeServer {
  return fakeServer({
    clients: [jane, sam],
    items: [
      clientItem('Denim jacket', jane, 'JR001'),
      item('Pocket tee'),
      item('Wide trousers'),
      item('Flare dress'),
    ],
  });
}

test('To sort: ticked items move to a client and take the next codes in order', async () => {
  const user = userEvent.setup();
  const server = unsorted();
  await open('/clients/to-sort', server);
  expect(await screen.findByRole('heading', { level: 1, name: 'To sort' })).toBeTruthy();
  expect(await screen.findByText('3 to sort')).toBeTruthy();
  expect(isDisabled(screen.getByRole('button', { name: 'Move' }))).toBe(true);

  // Ticked out of order: the codes go out in the list's order.
  await user.click(screen.getByRole('checkbox', { name: /Wide trousers/ }));
  await user.click(screen.getByRole('checkbox', { name: /Pocket tee/ }));
  expect(screen.getByText('2 selected')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Move 2 items' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Move 2 items' }));
  expect(isDisabled(dialog.getByRole('button', { name: 'Move' }))).toBe(true);
  expect(dialog.getByRole('radio', { name: /My own/ })).toBeTruthy();
  await user.click(dialog.getByRole('radio', { name: /Client 1/ }));
  expect(isChecked(dialog.getByRole('radio', { name: 'Next codes: JR002 to JR003' }))).toBe(true);
  expect(dialog.getByText('Each item takes the next code, in the order shown.')).toBeTruthy();
  await user.click(dialog.getByRole('button', { name: 'Move' }));

  expect(await screen.findByText('2 items moved to Client 1')).toBeTruthy();
  expect(await screen.findByText('1 to sort')).toBeTruthy();
  expect(server.changes).toEqual([
    {
      method: 'POST',
      path: '/v1/item-owners',
      body: {
        itemIds: [server.item('Pocket tee').id, server.item('Wide trousers').id],
        owner: { ownership: 'client', clientId: 'client-1' },
        assignCodes: true,
      },
    },
  ]);
  expect(server.item('Pocket tee').clientCode).toBe('JR002');
  expect(server.item('Wide trousers').clientCode).toBe('JR003');
  expect(screen.queryByRole('checkbox', { name: /Pocket tee/ })).toBeNull();
});

test('To sort: a typed code that clashes is warned about, and the next code can be taken', async () => {
  const user = userEvent.setup();
  const server = unsorted();
  await open('/clients/to-sort', server);
  await user.click(await screen.findByRole('button', { name: 'Select all' }));
  expect(screen.getByText('3 selected')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Clear' }));
  await user.click(screen.getByRole('checkbox', { name: /Flare dress/ }));
  await user.click(screen.getByRole('button', { name: 'Move 1 item' }));
  const move = within(await screen.findByRole('dialog', { name: 'Move 1 item' }));
  await user.click(move.getByRole('radio', { name: /Client 1/ }));
  expect(isChecked(move.getByRole('radio', { name: 'Next codes: JR002' }))).toBe(true);
  await user.click(move.getByRole('radio', { name: "I'll type the codes I wrote down" }));
  expect(move.getByText('The items move without a code. You type each one next.')).toBeTruthy();
  await user.click(move.getByRole('button', { name: 'Move' }));

  // The item moved without a code, and its code is asked for next.
  const codes = within(await screen.findByRole('dialog', { name: 'Codes for Client 1' }));
  expect(
    codes.getByText(
      "Type the code you wrote down for each item, or give the rest Client 1's next codes.",
    ),
  ).toBeTruthy();
  expect(codes.getByText('No code')).toBeTruthy();
  expect(server.changes[0]?.body).toMatchObject({ assignCodes: false });

  // Typed loosely, it says how it will be stored; a code another item has is the server's no.
  await user.type(codes.getByLabelText('Code'), 'jr 1');
  expect(codes.getByText('Saves as JR001.')).toBeTruthy();
  await user.click(codes.getByRole('button', { name: 'Save code' }));
  expect(await codes.findByText('That code is taken')).toBeTruthy();
  expect(
    codes.getByText(
      'Another item already has the code JR001. Type a different one, or take the next code.',
    ),
  ).toBeTruthy();
  // Typing something else clears the warning; another client's letters are not hers.
  await user.clear(codes.getByLabelText('Code'));
  await user.type(codes.getByLabelText('Code'), 'SP1');
  expect(codes.queryByText('That code is taken')).toBeNull();
  expect(codes.getByText("This client's codes start with JR, such as JR044.")).toBeTruthy();
  expect(isDisabled(codes.getByRole('button', { name: 'Save code' }))).toBe(true);

  await user.click(codes.getByRole('button', { name: 'Give it the next code' }));
  await waitFor(() => {
    expect(valueIn(codes.getByLabelText('Code'))).toBe('JR002');
  });
  expect(codes.queryByRole('button', { name: 'Give it the next code' })).toBeNull();
  expect(server.item('Flare dress').clientCode).toBe('JR002');
  // Done is off until the page has read the items again after the code was given.
  await waitFor(() => {
    expect(isDisabled(codes.getByRole('button', { name: 'Done' }))).toBe(false);
  });
  await user.click(codes.getByRole('button', { name: 'Done' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Codes for Client 1' })).toBeNull();
  });
  expect(screen.getByText('2 to sort')).toBeTruthy();
});

test('To sort says so once every item is sorted', async () => {
  const user = userEvent.setup();
  const server = fakeServer({ clients: [jane], items: [item('Pocket tee')] });
  await open('/clients/to-sort', server);
  await user.click(await screen.findByRole('checkbox', { name: /Pocket tee/ }));
  await user.click(screen.getByRole('button', { name: 'Move 1 item' }));
  const move = within(await screen.findByRole('dialog', { name: 'Move 1 item' }));
  await user.click(move.getByRole('radio', { name: /My own/ }));
  // Her own items have no code, so there is nothing to choose about codes.
  expect(move.queryByText('Codes')).toBeNull();
  await user.click(move.getByRole('button', { name: 'Move' }));
  expect(await screen.findByText('1 item moved to My own')).toBeTruthy();
  expect(await screen.findByText('Everything is sorted')).toBeTruthy();
  expect(screen.getByText("Every item is a client's or your own.")).toBeTruthy();
  expect(server.changes[0]?.body).toEqual({
    itemIds: [server.item('Pocket tee').id],
    owner: { ownership: 'own' },
    assignCodes: false,
  });
});

test('Check codes: the item sheet types a code, and an item moved to My own leaves', async () => {
  const user = userEvent.setup();
  const server = seeded();
  const app = await open('/clients/client-1/codes', server);
  expect(await screen.findByRole('heading', { level: 1, name: "Client 1's codes" })).toBeTruthy();
  expect(
    screen.getByText('Choose an item to change its code. The next new item takes JR003.'),
  ).toBeTruthy();
  // The way back to the client's page.
  const back = within(screen.getByRole('main')).getByRole('link', { name: 'Client 1' });
  expect(hrefOf(back)).toBe('/clients/client-1');
  const list = await screen.findByRole('list', { name: "Client 1's items by code" });
  expect(titles(list)).toEqual(['Dotted dress', 'Denim jacket', 'Striped top']);

  // The item without a code: its sheet is named "Item" until it has one.
  await user.click(within(list).getByRole('link', { name: 'Dotted dress' }));
  const sheet = within(await screen.findByRole('dialog', { name: 'Item' }));
  expect(sheet.getByText('Client 1 - Jane Roe - JR')).toBeTruthy();
  await user.type(sheet.getByRole('textbox', { name: 'Code' }), 'jr-7');
  expect(sheet.getByText('Saves as JR007.')).toBeTruthy();
  await user.click(sheet.getByRole('button', { name: 'Save code' }));
  const coded = within(await screen.findByRole('dialog', { name: 'JR007' }));
  expect(valueIn(coded.getByRole('textbox', { name: 'Code' }))).toBe('JR007');
  // An item that has a code keeps it: only an item without one takes the next.
  expect(coded.queryByRole('button', { name: 'Use next code' })).toBeNull();
  // The client's counter continues after the highest number used.
  expect(
    await screen.findByText('Choose an item to change its code. The next new item takes JR008.'),
  ).toBeTruthy();

  // Moved to My own, it loses its code, and it is no longer on the client's page.
  await user.click(coded.getByRole('button', { name: 'Move to another client or My own' }));
  const move = within(await screen.findByRole('dialog', { name: 'Move 1 item' }));
  // Not where the item already is.
  expect(move.queryByRole('radio', { name: /Client 1/ })).toBeNull();
  expect(move.getByRole('radio', { name: /Client 2/ })).toBeTruthy();
  await user.click(move.getByRole('radio', { name: /My own/ }));
  await user.click(move.getByRole('button', { name: 'Move' }));
  // The move takes its code away, so it asks first, and nothing moved yet.
  const asked = await screen.findByRole('alertdialog', {
    name: 'Take the code JR007 off this item?',
  });
  expect(asked.textContent).toContain(
    'Moving to My own takes the code JR007 away for good, with the pickup the item came in and the day it was given back.',
  );
  expect(asked.textContent).toContain(
    'A listing already on a shop keeps the code it was posted with.',
  );
  expect(server.item('Dotted dress')).toMatchObject({ ownership: 'client', clientCode: 'JR007' });
  const goAhead = within(asked).getByRole('button', { name: 'Move and take the code off' });
  expect(isDisabled(goAhead)).toBe(true);
  await typeRemove(user, asked);
  await user.click(goAhead);
  const moved = within(await screen.findByRole('dialog', { name: 'Item' }));
  // The move carried the word she typed; the code typed before it carried none.
  const sent = app.requests.filter((request) => request.method !== 'GET');
  expect(sent.map((request) => request.headers.get('listora-confirm'))).toEqual([null, 'remove']);
  expect(moved.getByText('My own')).toBeTruthy();
  expect(moved.queryByRole('textbox', { name: 'Code' })).toBeNull();
  await user.click(moved.getByRole('button', { name: 'Done' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  expect(window.location.search).toBe('');
  expect(titles(screen.getByRole('list', { name: "Client 1's items by code" }))).toEqual([
    'Denim jacket',
    'Striped top',
  ]);
  expect(server.item('Dotted dress')).toMatchObject({ ownership: 'own' });
  expect(server.item('Dotted dress').clientCode).toBeUndefined();

  // The client's page and My own follow.
  await user.click(back);
  expect(await screen.findByText('1 for sale, 1 sold')).toBeTruthy();
  await user.click(screen.getByRole('link', { name: 'My own' }));
  expect(await screen.findByText('2 items · Yours alone: no code, no split')).toBeTruthy();
  expect(titles(await screen.findByRole('list', { name: 'My own items' }))).toContain(
    'Dotted dress',
  );
});

test('the item sheet leads to the item page only when a feature has one', async () => {
  const user = userEvent.setup();
  handed.itemPage = true;
  const server = seeded();
  await open(`/clients/my-own?item=${server.item('Green sweatshirt').id}`, server);
  // A link with the item in it opens the sheet.
  const sheet = within(await screen.findByRole('dialog', { name: 'Item' }));
  expect(sheet.getByText('My own')).toBeTruthy();
  expect(hrefOf(sheet.getByRole('link', { name: 'Open item' }))).toBe(
    `/items/${server.item('Green sweatshirt').id}`,
  );
  await user.click(sheet.getByRole('button', { name: 'Done' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

test('an address that names an item the page does not have is put right', async () => {
  const server = seeded();
  await open('/clients/my-own?item=not-here', server);
  expect(await screen.findByRole('list', { name: 'My own items' })).toBeTruthy();
  await waitFor(() => {
    expect(window.location.search).toBe('');
  });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test("a client's page draws the sections the other features hand over, in order", async () => {
  const Pickups = ({ client: of }: { readonly client: Client }) => (
    <p>Pickups of client {of.number}</p>
  );
  handed.sections = [{ id: 'pickups', title: 'Pickups', order: 10, Component: Pickups }];
  await open('/clients/client-1', seeded());
  expect(await screen.findByRole('heading', { name: 'Items' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Pickups' })).toBeTruthy();
  expect(screen.getByText('Pickups of client 1')).toBeTruthy();
});

test('Everyone draws the sections the other features hand over, under the items', async () => {
  const Owed = () => <p>What every client is owed</p>;
  handed.everyone = [{ id: 'money', title: 'Money', order: 10, Component: Owed }];
  await open('/clients', seeded());
  expect(await screen.findByRole('heading', { name: 'Money' })).toBeTruthy();
  expect(screen.getByText('What every client is owed')).toBeTruthy();
});

test("a feature that draws a client's items takes the place of this feature's own", async () => {
  const Inventory = () => <p>The wall of the items feature</p>;
  handed.sections = [{ id: 'items', title: 'Items', order: 0, Component: Inventory }];
  await open('/clients/client-1', seeded());
  expect(await screen.findByText('The wall of the items feature')).toBeTruthy();
  expect(screen.getAllByRole('heading', { name: 'Items' })).toHaveLength(1);
  expect(screen.queryByRole('radio', { name: 'Photos' })).toBeNull();
});

test('a list that cannot be read says why and offers to try again', async () => {
  const user = userEvent.setup();
  const server = seeded();
  server.failItems = true;
  await open('/clients/my-own', server);
  expect(await screen.findByText('Listora could not read these items.')).toBeTruthy();
  server.failItems = false;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('list', { name: 'My own items' })).toBeTruthy();
});

test('a list longer than a page is read to its end', async () => {
  const many = Array.from({ length: 205 }, (_, index) =>
    item(`Own item ${String(index + 1)}`, { ownership: 'own' }),
  );
  const app = await open('/clients/my-own', fakeServer({ items: many }));
  const list = await screen.findByRole('list', { name: 'My own items' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(205);
  const cursors = app.requests
    .map((request) => new URL(request.url))
    .filter((url) => url.pathname === '/v1/items')
    .map((url) => url.searchParams.get('cursor'));
  expect([...new Set(cursors)]).toEqual([null, '100', '200']);
});
