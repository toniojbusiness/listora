import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse } from '../../testing/app.tsx';
import { editedDetails, formOf } from './ItemEditDialog.tsx';
import {
  activityFixture,
  itemFixture,
  itemsApp,
  listingFixture,
  photoFixture,
  without,
  type Route,
} from './testing/fixtures.ts';
import type { Item } from './words.ts';

afterEach(dismissToasts);

interface ItemApi {
  readonly route: Route;
  /** The item as the API holds it now. */
  item: Item;
  /** The body of every `replaceItem`, in order. */
  readonly replaced: { expectedVersion: number; details: Item['details'] }[];
  /** How often the item was read. */
  reads: number;
}

/**
 * An API that holds one item, as the real one does: a change with the item's version is
 * saved and moves the version on; one with an older version is refused, in the API's words.
 */
function itemApi(start: Item = itemFixture(), activity = [activityFixture('a1')]): ItemApi {
  const api: ItemApi = {
    item: start,
    replaced: [],
    reads: 0,
    route: async (request, url) => {
      if (url.pathname === `/v1/items/${start.id}/activity`) {
        return Response.json({ data: activity });
      }
      if (url.pathname !== `/v1/items/${start.id}`) return undefined;
      if (request.method === 'GET') {
        api.reads += 1;
        return Response.json(api.item);
      }
      const body = (await request.json()) as ItemApi['replaced'][number];
      api.replaced.push(body);
      if (body.expectedVersion !== api.item.version) {
        return errorResponse(
          409,
          'version_conflict',
          'This item was changed somewhere else. Reload it, then try again.',
        );
      }
      api.item = { ...api.item, version: api.item.version + 1, details: body.details };
      return Response.json(api.item);
    },
  };
  return api;
}

async function openEdit(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
  return screen.findByRole('dialog', { name: 'Edit item' });
}

test('an item shows its photos, standing, listing in the server words, money, and details', async () => {
  const api = itemApi(
    itemFixture({
      listings: [
        listingFixture({
          statusDisplay: {
            tone: 'failed',
            label: 'Delist failed - Retry',
            detail: 'eBay said the listing is locked.',
          },
        }),
      ],
      saleSummary: {
        saleId: 'sale-1',
        soldAt: '2026-12-02T10:00:00Z',
        salePrice: { amountCents: 5000, currency: 'USD' },
        profit: { amountCents: 2950, currency: 'USD' },
        feesEstimated: true,
      },
    }),
    [
      activityFixture('a1', {
        title: 'Listed on eBay',
        detail: 'eBay confirmed the listing.',
        source: 'marketplace',
        marketplace: 'ebay',
      }),
    ],
  );
  await itemsApp('/items/item-1', api.route);

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat' }),
  ).toBeDefined();
  const main = screen.getByRole('main');
  expect(main.textContent).toContain('JR044');
  expect(main.textContent).toContain('Listed');

  // The first photo, large; the second can be chosen.
  expect(screen.getByRole('img', { name: 'Photo 1 of 2, front' }).getAttribute('src')).toBe(
    'https://photos.listora.test/public/photo-1-listing.jpg',
  );

  const marketplaces = screen.getByRole('list', { name: 'Marketplaces' });
  expect(within(marketplaces).getByRole('heading', { name: 'eBay' })).toBeDefined();
  expect(marketplaces.textContent).toContain('Listora does it for you through eBay');
  // The status and its detail are the server's own, in full.
  expect(marketplaces.textContent).toContain('Delist failed - Retry');
  expect(marketplaces.textContent).toContain('eBay said the listing is locked.');
  expect(marketplaces.textContent).toContain('$52.00');
  // A link out of the app opens in a new tab and hands nothing of this page over.
  const out = within(marketplaces).getByRole('link', { name: 'See it on eBay' });
  expect(out.getAttribute('href')).toBe('https://www.ebay.test/itm/1');
  expect(out.getAttribute('rel')).toBe('noopener noreferrer');
  // The web changes no marketplace: there is nothing to list, end, or reprice with.
  expect(screen.queryByRole('button', { name: /list|end|relist|price|retry/i })).toBeNull();

  // Every amount is one the server sent: the price, the cost, and the sale's profit.
  expect(main.textContent).toContain('List price$48.00');
  expect(main.textContent).toContain('Cost$12.00');
  expect(main.textContent).toContain('Sold for$50.00');
  // The sale and the pickup are other screens' pages, at the addresses every piece links by.
  expect(within(main).getByRole('link', { name: 'See the sale' }).getAttribute('href')).toBe(
    '/sales/sale-1',
  );
  expect(within(main).getByRole('link', { name: 'Dec 3' }).getAttribute('href')).toBe(
    '/pickups/pickup-1',
  );
  expect(main.textContent).toContain('Profit$29.50With estimated fees');
  // The profit before a sale is the price less the cost, which the browser does not work out.
  expect(main.textContent).not.toContain('Profit at list price');

  // The measurement stands right under the size, before the condition.
  expect(main.textContent).toContain('SizeMLength30"ConditionPre-owned, good');
  expect(main.textContent).toContain('ColorsNavy blue');
  expect(main.textContent).toContain('Picked upDec 3');
  expect(
    within(main)
      .getByRole('link', { name: /Client 1/ })
      .getAttribute('href'),
  ).toBe('/clients/client-1');
  expect(main.textContent).toContain('A warm coat.\n\nTwo pockets.');

  const activity = await screen.findByRole('list', { name: 'Activity' });
  expect(activity.textContent).toContain('Listed on eBay');
  expect(activity.textContent).toContain('eBay confirmed the listing.');
  expect(activity.textContent).toContain('eBay · Dec 1');
});

test('measurements stand under the size in the order a buyer reads them, as on the iPad', async () => {
  const details = itemFixture().details;
  const api = itemApi(
    itemFixture({
      details: {
        ...details,
        category: 'clothing/tops/t_shirts',
        // Saved length first: a top reads pit to pit, then length.
        measurements: [
          { name: 'length', value: 27.5, unit: 'in' },
          { name: 'sleeve_length', value: 60, unit: 'cm' },
          { name: 'pit_to_pit', value: 21, unit: 'in' },
        ],
      },
    }),
  );
  await itemsApp('/items/item-1', api.route);
  await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat' });
  expect(screen.getByRole('main').textContent).toContain(
    'SizeMPit to pit21"Length27.5"Sleeve length60 cmCondition',
  );
  // Showing them reads the item and sends nothing.
  expect(api.replaced).toEqual([]);
});

test('an item with no measurements has none under its size', async () => {
  const api = itemApi(itemFixture({ details: without(itemFixture().details, 'measurements') }));
  await itemsApp('/items/item-1', api.route);
  await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat' });
  expect(screen.getByRole('main').textContent).toContain('SizeMConditionPre-owned, good');
});

test('a listing whose address is not one a link may open has no link', async () => {
  const api = itemApi(
    itemFixture({ listings: [listingFixture({ externalUrl: 'javascript:alert(1)' })] }),
  );
  await itemsApp('/items/item-1', api.route);
  const marketplaces = await screen.findByRole('list', { name: 'Marketplaces' });
  expect(marketplaces.textContent).toContain('Active (confirmed by eBay)');
  expect(within(marketplaces).queryByRole('link')).toBeNull();
  expect(marketplaces.textContent).not.toContain('See it on');
});

test('another photo is shown when it is chosen, and a photo not ready says so', async () => {
  const user = userEvent.setup();
  const unready = without(
    photoFixture('photo-3', { position: 2, role: 'tag', status: 'processing' }),
    'urls',
  );
  const api = itemApi(
    itemFixture({
      photos: [
        photoFixture('photo-1'),
        photoFixture('photo-2', { position: 1, role: 'back' }),
        unready,
      ],
    }),
  );
  await itemsApp('/items/item-1', api.route);

  const second = await screen.findByRole('button', { name: 'Photo 2 of 3, back' });
  expect(second.getAttribute('aria-pressed')).toBe('false');
  await user.click(second);
  expect(second.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('img', { name: 'Photo 2 of 3, back' }).getAttribute('src')).toBe(
    'https://photos.listora.test/public/photo-2-listing.jpg',
  );

  await user.click(screen.getByRole('button', { name: 'Photo 3 of 3, tag' }));
  expect(screen.getByText('This photo is still being prepared.')).toBeDefined();
});

test('an item on no marketplace says so, and that listing is done in the app', async () => {
  const api = itemApi(itemFixture({ status: 'ready', listings: [], photos: [] }), []);
  await itemsApp('/items/item-1', api.route);
  await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat' });
  const main = screen.getByRole('main');
  expect(main.textContent).toContain('Not listed');
  expect(main.textContent).toContain('Not listed anywhere yet');
  expect(main.textContent).toContain('No photos yet');
  expect(await screen.findByRole('heading', { name: 'Nothing yet' })).toBeDefined();
});

test('an item given back to its client says so in place of its status', async () => {
  const api = itemApi(itemFixture({ status: 'ready', listings: [], returnedOn: '2026-12-10' }));
  await itemsApp('/items/item-1', api.route);
  await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat' });
  const main = screen.getByRole('main');
  expect(main.textContent).toContain('Returned Dec 10');
  expect(main.textContent).not.toContain('Ready to list');
  expect(main.textContent).toContain("Returned to its client, so it isn't listed.");
});

test('a title and a price are changed, and every other detail is sent back as it was', async () => {
  const user = userEvent.setup();
  const api = itemApi();
  await itemsApp('/items/item-1', api.route);
  const dialog = await openEdit(user);

  const title = within(dialog).getByRole('textbox', { name: 'Title' });
  await user.clear(title);
  await user.type(title, 'Invented Wool Coat, navy');
  const price = within(dialog).getByRole('textbox', { name: 'List price' });
  await user.clear(price);
  await user.type(price, '52.50');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));

  expect(
    await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat, navy' }),
  ).toBeDefined();
  expect(screen.queryByRole('dialog', { name: 'Edit item' })).toBeNull();
  expect(screen.getByRole('main').textContent).toContain('List price$52.50');
  expect(await screen.findByText('Saved')).toBeDefined();

  const start = itemFixture();
  expect(api.replaced).toEqual([
    {
      // The version she read: the server refuses the change if the item moved on since.
      expectedVersion: 3,
      details: {
        ...start.details,
        title: 'Invented Wool Coat, navy',
        // Whole cents, read from what she typed as text.
        listPrice: { amountCents: 5250, currency: 'USD' },
      },
    },
  ]);
  // The saved item is the API's answer: it was not read a second time to show it.
  expect(api.item.version).toBe(4);
});

test('a change to an item someone changed first is refused in the API words, and reloaded', async () => {
  const user = userEvent.setup();
  const api = itemApi();
  await itemsApp('/items/item-1', api.route);
  const dialog = await openEdit(user);

  // Meanwhile the iPad, or another tab, changes the item.
  api.item = {
    ...api.item,
    version: 4,
    details: { ...api.item.details, title: 'Changed on the iPad' },
  };

  const title = within(dialog).getByRole('textbox', { name: 'Title' });
  await user.clear(title);
  await user.type(title, 'Changed at the desk');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));

  const alert = await within(dialog).findByRole('alert');
  expect(alert.textContent).toContain(
    'This item was changed somewhere else. Reload it, then try again.',
  );
  expect(alert.textContent).toContain('Nothing was saved.');
  // Nothing was written over: the item is still the other change.
  expect(api.item.details.title).toBe('Changed on the iPad');
  // Save does nothing until the item was reloaded.
  expect(within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);

  // The item was read again, so the page behind and the form can show what is true.
  await screen.findByRole('heading', { level: 1, name: 'Changed on the iPad', hidden: true });
  const reload = within(dialog).getByRole('button', { name: 'Reload the item' });
  await waitFor(() => {
    expect(reload.getAttribute('aria-busy')).toBeNull();
  });
  await user.click(reload);
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(
    'Changed on the iPad',
  );
  expect(within(dialog).queryByRole('alert')).toBeNull();

  // The change made again, on the item as it is now, is saved.
  await user.type(within(dialog).getByRole('textbox', { name: 'Title' }), ', desk');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await screen.findByRole('heading', { level: 1, name: 'Changed on the iPad, desk' });
  expect(api.replaced.map((body) => body.expectedVersion)).toEqual([3, 4]);
});

test('text that is no amount is not saved as "no price"', async () => {
  const user = userEvent.setup();
  const api = itemApi();
  await itemsApp('/items/item-1', api.route);
  const dialog = await openEdit(user);

  const price = within(dialog).getByRole('textbox', { name: 'List price' });
  await user.clear(price);
  await user.type(price, 'forty');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  expect(within(dialog).getByText('Type an amount, such as 12.50.')).toBeDefined();
  expect(api.replaced).toEqual([]);

  // An amount, and it saves.
  await user.clear(price);
  await user.type(price, '40');
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));
  await waitFor(() => {
    expect(api.replaced).toHaveLength(1);
  });
  expect(api.replaced[0]?.details.listPrice).toEqual({ amountCents: 4000, currency: 'USD' });
});

test('what the API says about one field is shown at that field', async () => {
  const user = userEvent.setup();
  const api = itemApi();
  await itemsApp('/items/item-1', (request, url) =>
    request.method === 'PUT'
      ? errorResponse(422, 'validation_failed', 'Some details are not valid.', {
          fieldErrors: [{ field: 'details.title', message: 'A title has at most 200 characters.' }],
        })
      : api.route(request, url),
  );
  const dialog = await openEdit(user);
  await user.click(within(dialog).getByRole('button', { name: 'Save' }));

  expect((await within(dialog).findByRole('alert')).textContent).toContain(
    'Some details are not valid.',
  );
  expect(within(dialog).getByText('A title has at most 200 characters.')).toBeDefined();
  // Not a stale item: she can fix the field and save again.
  expect(within(dialog).getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(false);
});

test('closing the form drops what was typed, and the next opening starts from the item', async () => {
  const user = userEvent.setup();
  const api = itemApi();
  await itemsApp('/items/item-1', api.route);
  let dialog = await openEdit(user);
  await user.type(within(dialog).getByRole('textbox', { name: 'Title' }), ' typed');
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog', { name: 'Edit item' })).toBeNull();
  expect(api.replaced).toEqual([]);

  dialog = await openEdit(user);
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe(
    'Invented Wool Coat',
  );
});

test('a field left empty has no value, and a detail the form does not show is kept', () => {
  const item = itemFixture();
  const form = formOf(item);
  expect(editedDetails(item, form)).toEqual(item.details);

  const cleared = editedDetails(item, {
    ...form,
    title: '   ',
    listPriceCents: null,
    brand: '',
    condition: '',
    description: ' \n ',
    costCents: null,
  });
  expect(cleared).toEqual({
    sizeLabel: 'M',
    colors: ['navy_blue'],
    materials: ['wool'],
    keywords: ['coat', 'winter'],
    measurements: [{ name: 'length', value: 30, unit: 'in' }],
    quantity: 1,
  });
  // The item read is not changed by making the request.
  expect(item.details.title).toBe('Invented Wool Coat');
});

test('an item in a haul keeps its cost, which only the haul changes', async () => {
  const user = userEvent.setup();
  const haul = {
    id: 'haul-1',
    total: { amountCents: 5000, currency: 'USD' },
    itemCount: 30,
    itemsAdded: 30,
    eachCost: { amountCents: 167, currency: 'USD' },
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  } as NonNullable<Item['haul']>;
  const item = itemFixture({ haul });
  expect(editedDetails(item, { ...formOf(item), costCents: 1 }).cost).toEqual({
    amountCents: 1200,
    currency: 'USD',
  });

  const api = itemApi(item);
  await itemsApp('/items/item-1', api.route);
  await screen.findByRole('heading', { level: 1, name: 'Invented Wool Coat' });
  expect(screen.getByRole('main').textContent).toContain('Its share of a $50.00 haul of 30');
  const dialog = await openEdit(user);
  expect(within(dialog).getByRole('textbox', { name: 'Cost' }).hasAttribute('disabled')).toBe(true);
});

test('an item that does not exist says so in the API words, with a way back', async () => {
  await itemsApp('/items/item-9', () => undefined);
  expect((await screen.findByRole('alert')).textContent).toContain('That item does not exist.');
  expect(screen.getByRole('link', { name: 'Back to the inventory' }).getAttribute('href')).toBe(
    '/items',
  );
});
