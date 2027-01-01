import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test } from 'vitest';

import { errorResponse, type TestApp } from '../../testing/app.tsx';
import {
  JANE,
  itemsApp,
  listingFixture,
  queriesTo,
  summaryFixture,
  without,
  type Route,
} from './testing/fixtures.ts';

const coat = summaryFixture('item-1', {
  title: 'Invented Wool Coat',
  status: 'listed',
  ownership: 'client',
  client: JANE,
  clientCode: 'JR044',
  listings: [
    {
      listingId: 'listing-1',
      marketplace: 'ebay',
      mode: 'api',
      status: listingFixture().status,
      statusDisplay: { tone: 'success', label: 'Active (confirmed by eBay)' },
    },
  ],
});
const jeans = summaryFixture('item-2', { title: 'Invented Jeans', ownership: 'own' });
const draft = without(summaryFixture('item-3', { status: 'draft' }), 'title', 'listPrice');

/**
 * What the inventory asked for `name`, in order, a repeated question counted once: the tests
 * draw in strict mode, which mounts a screen twice and so asks its first question twice.
 */
function asked(app: TestApp, name: string): (string | null)[] {
  return queriesTo(app, '/v1/items')
    .map((query) => query.get(name))
    .filter((value, index, all) => index === 0 || value !== all[index - 1]);
}

/** An API whose inventory is `items`, whatever is asked. */
const inventory =
  (...items: object[]): Route =>
  (_request, url) =>
    url.pathname === '/v1/items' ? Response.json({ data: items }) : undefined;

test('the wall shows each item with its code, price, standing, and listing in the server words', async () => {
  await itemsApp('/items', inventory(coat, jeans, draft));

  const wall = await screen.findByRole('list', { name: 'Items' });
  const card = within(wall).getByRole('link', { name: 'Invented Wool Coat' });
  expect(card.getAttribute('href')).toBe('/items/item-1');
  const [first] = within(wall).getAllByRole('listitem');
  expect(first?.textContent).toContain('JR044');
  expect(first?.textContent).toContain('$48.00');
  expect(first?.textContent).toContain('Listed');
  // The listing's status is the server's own label, in full, after the marketplace's name.
  expect(first?.textContent).toContain('eBay: Active (confirmed by eBay)');

  // Her own item says whose it is; one on no marketplace says what comes next.
  expect(wall.textContent).toContain('My own');
  expect(wall.textContent).toContain('Not listed anywhere yet');
  // An item with no title or price still has a name, and says what a draft needs.
  expect(within(wall).getByRole('link', { name: 'Untitled item' })).toBeDefined();
  expect(wall.textContent).toContain('Review it, then list it');
  expect(screen.getByRole('heading', { level: 1, name: 'Inventory' })).toBeDefined();
});

test('the list shows the same items as rows, and the view is kept in the address', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items', inventory(coat, jeans));
  await screen.findByRole('link', { name: 'Invented Wool Coat' });
  const before = queriesTo(app, '/v1/items').length;

  await user.click(screen.getByRole('button', { name: 'Show as list' }));
  expect(window.location.search).toBe('?view=list');
  const list = screen.getByRole('list', { name: 'Items' });
  const rows = within(list)
    .getAllByRole('listitem')
    .filter((row) => row.querySelector('a') !== null);
  expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
    'Invented Wool Coat',
    'Invented Jeans',
  ]);
  expect(rows[0]?.textContent).toContain('JR044');
  expect(rows[0]?.textContent).toContain('eBay: Active (confirmed by eBay)');
  // The view is not a question for the server: nothing was read again.
  expect(queriesTo(app, '/v1/items')).toHaveLength(before);

  await user.click(screen.getByRole('button', { name: 'Show as photo wall' }));
  expect(window.location.search).toBe('');
});

test('a search by code is asked of the server, and stays in the address', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items', (_request, url) =>
    url.pathname !== '/v1/items'
      ? undefined
      : Response.json({ data: url.searchParams.get('q') === 'JR044' ? [coat] : [coat, jeans] }),
  );
  await screen.findByRole('link', { name: 'Invented Jeans' });

  await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'JR044');
  await waitFor(() => {
    expect(screen.queryByRole('link', { name: 'Invented Jeans' })).toBeNull();
  });
  expect(screen.getByRole('link', { name: 'Invented Wool Coat' })).toBeDefined();
  expect(window.location.search).toBe('?q=JR044');
  // One question for the whole word, not one a letter.
  expect(asked(app, 'q')).toEqual([null, 'JR044']);
});

test('the order, the quick filters, whose, and the marketplace are the server to answer', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items', inventory(coat));
  await screen.findByRole('link', { name: 'Invented Wool Coat' });
  const last = () => queriesTo(app, '/v1/items').at(-1) ?? new URLSearchParams();

  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'Client');
  await waitFor(() => {
    expect(last().get('sort')).toBe('client');
  });

  await user.click(screen.getByRole('radio', { name: 'Sold' }));
  await waitFor(() => {
    expect(last().getAll('status')).toEqual(['sold_pending_delist', 'sold', 'shipped']);
  });

  await user.click(screen.getByRole('radio', { name: 'Needs you' }));
  await waitFor(() => {
    expect(last().get('attention')).toBe('true');
  });
  expect(last().getAll('status')).toEqual([]);

  await user.selectOptions(screen.getByRole('combobox', { name: 'Whose' }), 'Client 2');
  await waitFor(() => {
    expect(last().get('clientId')).toBe('client-2');
  });
  expect(last().get('ownership')).toBe('client');

  await user.selectOptions(screen.getByRole('combobox', { name: 'Marketplace' }), 'On Depop');
  await waitFor(() => {
    expect(last().get('marketplace')).toBe('depop');
  });
  expect(last().get('sort')).toBe('client');
  expect(window.location.search).toBe('?status=needs_you&sort=client&client=client-2&on=depop');
});

test('an address with a search and an order opens the inventory that way', async () => {
  const app = await itemsApp('/items?q=coat&sort=price_high&view=list', inventory(coat));
  await screen.findByRole('link', { name: 'Invented Wool Coat' });
  expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search' }).value).toBe('coat');
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Sort' }).value).toBe(
    'price_high',
  );
  expect(screen.getByRole('button', { name: 'Show as photo wall' })).toBeDefined();
  const [first] = queriesTo(app, '/v1/items');
  expect(first?.get('q')).toBe('coat');
  expect(first?.get('sort')).toBe('price_high');
});

test('nothing matching says so, and clearing the filters shows everything again', async () => {
  const user = userEvent.setup();
  await itemsApp('/items?q=zzz&sort=client', (_request, url) =>
    url.pathname !== '/v1/items'
      ? undefined
      : Response.json({ data: url.searchParams.has('q') ? [] : [coat] }),
  );
  expect(await screen.findByRole('heading', { name: 'No matching items' })).toBeDefined();

  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(await screen.findByRole('link', { name: 'Invented Wool Coat' })).toBeDefined();
  // The order stays.
  expect(window.location.search).toBe('?sort=client');
  expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search' }).value).toBe('');
});

test('an inventory with nothing in it says how an item gets there', async () => {
  await itemsApp('/items', inventory());
  expect(await screen.findByRole('heading', { name: 'No items yet' })).toBeDefined();
});

test('nothing needing her says so', async () => {
  await itemsApp('/items?status=needs_you', inventory());
  expect(await screen.findByRole('heading', { name: 'Nothing needs you' })).toBeDefined();
});

test('more items are read a page at a time, each shown once', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items', (_request, url) => {
    if (url.pathname !== '/v1/items') return undefined;
    return url.searchParams.get('cursor') === 'page-2'
      ? Response.json({ data: [coat, jeans] })
      : Response.json({ data: [coat], nextCursor: 'page-2' });
  });
  await screen.findByRole('link', { name: 'Invented Wool Coat' });

  await user.click(screen.getByRole('button', { name: 'Show more items' }));
  expect(await screen.findByRole('link', { name: 'Invented Jeans' })).toBeDefined();
  expect(screen.getAllByRole('link', { name: 'Invented Wool Coat' })).toHaveLength(1);
  expect(screen.queryByRole('button', { name: 'Show more items' })).toBeNull();
  expect(asked(app, 'cursor')).toEqual([null, 'page-2']);
});

test('an inventory that cannot be read says so in the API words, and can be tried again', async () => {
  const user = userEvent.setup();
  let refuse = true;
  await itemsApp('/items', (_request, url) => {
    if (url.pathname !== '/v1/items') return undefined;
    return refuse
      ? errorResponse(400, 'bad_request', 'That search cannot be read.')
      : Response.json({ data: [coat] });
  });
  expect((await screen.findByRole('alert')).textContent).toContain('That search cannot be read.');

  refuse = false;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('link', { name: 'Invented Wool Coat' })).toBeDefined();
});

test('the side list has Inventory, which opens it', async () => {
  const user = userEvent.setup();
  await itemsApp('/', inventory(coat));
  const side = await screen.findByRole('navigation', { name: 'Listora' });
  await user.click(within(side).getByRole('link', { name: 'Inventory' }));
  expect(await screen.findByRole('link', { name: 'Invented Wool Coat' })).toBeDefined();
  expect(window.location.pathname).toBe('/items');
});

test('a sold card says what the item sold for and the day it sold, as on the iPad', async () => {
  const soldAt = `${String(new Date().getFullYear())}-06-07T18:00:00Z`;
  await itemsApp('/items', (_request, url) =>
    url.pathname === '/v1/items'
      ? Response.json({
          data: [
            summaryFixture('item-1', {
              title: 'Sold coat',
              status: 'sold',
              sale: { soldAt, salePrice: { amountCents: 4200, currency: 'USD' }, soldOn: 'depop' },
            }),
            summaryFixture('item-2', { title: 'Sold scarf', status: 'sold' }),
          ],
        })
      : undefined,
  );
  const wall = await screen.findByRole('list', { name: 'Items' });
  const card = (title: string) =>
    within(within(wall).getByRole('link', { name: title }).closest<HTMLElement>('article') ?? wall);
  expect(card('Sold coat').getByText('$42.00')).toBeDefined();
  expect(card('Sold coat').getByText('Sold Jun 7')).toBeDefined();
  expect(card('Sold coat').queryByText('$48.00')).toBeNull();
  // No sale is recorded for this one: its list price, and no day.
  expect(card('Sold scarf').getByText('$48.00')).toBeDefined();
  expect(card('Sold scarf').getByText('Sold')).toBeDefined();
});
