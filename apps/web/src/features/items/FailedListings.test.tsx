// A listing that did not go through, on the website (docs/features/failed-posts.md): its
// details from the item's page, what opens by itself, Try again, and that nothing is asked of
// the server but reads until she changes something or tries again.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse } from '../../testing/app.tsx';
import { newFailures } from './FailedListings.tsx';
import {
  editorOf,
  FAILED_POSTS_KEY,
  failedListTitle,
  type FailedPost,
  type FailedPostField,
} from './failed-listings.ts';
import {
  activityFixture,
  itemFixture,
  itemsApp,
  listingFixture,
  without,
} from './testing/fixtures.ts';
import type { Item, Listing } from './words.ts';

afterEach(dismissToasts);

const MARKED =
  "Depop didn't take the listing: it marked the brand as needing a fix, without saying why.";

function field(
  change: Partial<FailedPostField> & Pick<FailedPostField, 'key' | 'label'>,
): FailedPostField {
  return { state: 'kept', ...change };
}

/** An invented listing that did not go through; `number` tells one from the next. */
function failedPost(number: number, change: Partial<FailedPost> = {}): FailedPost {
  return {
    id: `operation-${String(number)}`,
    listingId: `listing-${String(number)}`,
    marketplace: 'depop',
    shopName: 'Depop',
    item: { id: 'item-1', sku: `CL-${String(number)}`, title: 'Straight leg jeans' },
    failedAt: '2026-12-21T10:00:00Z',
    title: "Couldn't list it on Depop",
    message: MARKED,
    canChange: true,
    tryAgain: 'retry',
    fields: [
      field({
        key: 'brand',
        label: 'Brand',
        value: 'Levis',
        state: 'refused',
        reason: 'Depop marked it as needing a fix, without saying why.',
        editor: 'item',
        alsoChanges:
          'This changes the item itself, for every shop. Its listing on Poshmark is already for sale and stays as it is there.',
      }),
      field({ key: 'photos', label: 'Photos', value: '1 photo', editor: 'photos', photos: [] }),
      field({ key: 'description', label: 'Description', value: 'Medium wash.', editor: 'listing' }),
      field({ key: 'colors', label: 'Colours', state: 'unknown', editor: 'item' }),
      field({ key: 'price', label: 'Price', value: '$24.00' }),
    ],
    ...change,
  };
}

const FAILED_LISTING: Listing = listingFixture({
  id: 'listing-1',
  marketplace: 'depop',
  status: 'draft',
  statusDisplay: { tone: 'failed', label: "Couldn't list it. Tap Retry.", detail: MARKED },
  latestOperation: {
    id: 'operation-1',
    listingId: 'listing-1',
    itemId: 'item-1',
    marketplace: 'depop',
    kind: 'create',
    status: 'failed',
    statusDisplay: { tone: 'failed', label: "Couldn't list it. Tap Retry.", detail: MARKED },
    attempt: 2,
    maxAttempts: 7,
    origin: { type: 'user' },
    error: { code: 'form_refused', message: MARKED, retryable: true },
    createdAt: '2026-12-21T09:59:00Z',
    updatedAt: '2026-12-21T10:00:00Z',
  },
  availableActions: [],
});

interface Shop {
  /** The failed listings as the API lists them now, newest first. */
  failed: FailedPost[];
  item: Item;
  /** Every request that is not a read, as `METHOD path`. */
  readonly sent: string[];
  /** The Idempotency-Key of each try. */
  readonly keys: (string | null)[];
  /** What a try is answered with; a `202` unless set. */
  refusal: Response | undefined;
}

/** The item's page over an API that holds one item and its failed listings. */
async function open(start: Partial<Shop> = {}) {
  const shop: Shop = {
    failed: [failedPost(1)],
    item: itemFixture({ listings: [FAILED_LISTING] }),
    sent: [],
    keys: [],
    refusal: undefined,
    ...start,
  };
  const app = await itemsApp('/items/item-1', async (request, url) => {
    if (request.method !== 'GET') {
      shop.sent.push(`${request.method} ${url.pathname}`);
      shop.keys.push(request.headers.get('idempotency-key'));
    }
    if (url.pathname === '/v1/failed-posts') {
      const listingId = url.searchParams.get('listingId');
      return Response.json({
        data: shop.failed.filter((post) => listingId === null || post.listingId === listingId),
      });
    }
    if (url.pathname === '/v1/items/item-1/activity') {
      return Response.json({ data: [activityFixture('a1')] });
    }
    if (url.pathname === '/v1/items/item-1') {
      if (request.method === 'GET') return Response.json(shop.item);
      const body = (await request.json()) as { details: Item['details'] };
      shop.item = { ...shop.item, version: shop.item.version + 1, details: body.details };
      return Response.json(shop.item);
    }
    if (request.method === 'POST') {
      if (shop.refusal !== undefined) {
        const refusal = shop.refusal;
        shop.refusal = undefined;
        return refusal;
      }
      shop.failed = [];
      return Response.json(FAILED_LISTING.latestOperation, { status: 202 });
    }
    return undefined;
  });
  /** The next look of the page at what failed, as its timer would ask, once its first is in. */
  const look = async (): Promise<void> => {
    const { queryClient } = app.services;
    await waitFor(() => {
      expect(queryClient.getQueryData([...FAILED_POSTS_KEY, 'all'])).toBeDefined();
    });
    await queryClient.invalidateQueries({ queryKey: FAILED_POSTS_KEY });
  };
  return { shop, app, look, user: userEvent.setup() };
}

/** The element at `index`, which the test expects to be there. */
function nth(elements: readonly HTMLElement[], index: number): HTMLElement {
  const found = elements[index];
  if (found === undefined) throw new Error(`there is no element ${String(index)}`);
  return found;
}

async function openDetails(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole('button', { name: 'Check details' }));
  return screen.findByRole('dialog', { name: 'Depop listing' });
}

test("an item's failed listing opens its details: the refused field first with why, the rest as the shop's form has them", async () => {
  const { user, shop } = await open();
  const dialog = await openDetails(user);
  expect(within(dialog).getByRole('alert').textContent).toContain("Couldn't list it on Depop");
  expect(within(dialog).getByRole('alert').textContent).toContain(MARKED);

  const rows = within(within(dialog).getByRole('list', { name: 'What Depop gets' })).getAllByRole(
    'listitem',
  );
  expect(rows.map((row) => within(row).getByRole('heading').textContent)).toEqual([
    'Brand',
    'Photos',
    'Description',
    'Colours',
    'Price',
  ]);
  const brand = nth(rows, 0);
  const photos = nth(rows, 1);
  const description = nth(rows, 2);
  const colours = nth(rows, 3);
  const price = nth(rows, 4);
  expect(brand.textContent).toContain('Depop refused it');
  expect(brand.textContent).toContain('Levis');
  expect(brand.textContent).toContain('Depop marked it as needing a fix, without saying why.');
  // Before she changes the item's own brand: what it means for her other shop.
  expect(brand.textContent).toContain('Its listing on Poshmark is already for sale');
  expect(within(brand).getByRole('button', { name: 'Change brand' })).toBeDefined();
  expect(within(photos).getByRole('button', { name: 'Change photos' })).toBeDefined();
  expect(photos.textContent).toContain('Fine');
  // The listing's own text, and the item's colours, have no screen on the website.
  for (const row of [description, colours]) {
    expect(within(row).queryByRole('button')).toBeNull();
    expect(row.textContent).toContain('You can change it in the Listora app.');
  }
  expect(colours.textContent).toContain('Nothing filled in');
  // A field that cannot be changed says nothing of changing it.
  expect(within(price).queryByRole('button')).toBeNull();
  expect(price.textContent).not.toContain('Listora app');
  // Opening it only read.
  expect(shop.sent).toEqual([]);
});

test('Not now closes the details and asks nothing of the server but what it read', async () => {
  const { user, shop } = await open();
  const dialog = await openDetails(user);
  await user.click(within(dialog).getByRole('button', { name: 'Not now' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Depop listing' })).toBeNull();
  });
  expect(shop.sent).toEqual([]);
  // The listing is as it was, with its details still to hand.
  expect(screen.getByRole('button', { name: 'Check details' })).toBeDefined();
});

test("Try again sends the listing's own retry once, and closes the details", async () => {
  const { user, shop } = await open();
  const dialog = await openDetails(user);
  await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Depop listing' })).toBeNull();
  });
  expect(shop.sent).toEqual(['POST /v1/operations/operation-1/retry']);
  expect(shop.keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(
    await screen.findByText('Trying again on Depop. Its item shows how it is going.'),
  ).toBeDefined();
});

test("a listing Listora's own check refused is tried again as the listing's own List, and a refusal shows in the server's words", async () => {
  const { user, shop } = await open({ failed: [failedPost(1, { tryAgain: 'publish' })] });
  shop.refusal = errorResponse(
    422,
    'validation_failed',
    'Depop needs one of its sizes for this category: 24, 25.',
  );
  const dialog = await openDetails(user);
  await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
  expect(await within(dialog).findByText("Depop won't take it like this yet")).toBeDefined();
  expect(dialog.textContent).toContain('Depop needs one of its sizes for this category: 24, 25.');
  // A refusal is final for its try: the next one is a new try.
  await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Depop listing' })).toBeNull();
  });
  expect(shop.sent).toEqual([
    'POST /v1/listings/listing-1/publish',
    'POST /v1/listings/listing-1/publish',
  ]);
  expect(shop.keys[0]).not.toBe(shop.keys[1]);
});

test('a listing that cannot be tried from here offers no Try again, and says why nothing can be changed', async () => {
  const note =
    "Listora isn't sure whether an earlier try reached Depop. Try again checks Depop first and sends the listing as it was, so it can't be changed here yet.";
  const { user } = await open({
    failed: [
      without(
        failedPost(1, {
          canChange: false,
          note,
          fields: [field({ key: 'brand', label: 'Brand', value: 'Levis', state: 'unknown' })],
        }),
        'tryAgain',
      ),
    ],
  });
  const dialog = await openDetails(user);
  expect(dialog.textContent).toContain(note);
  expect(within(dialog).queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(within(dialog).queryByRole('button', { name: /^Change/ })).toBeNull();
  expect(within(dialog).getByRole('button', { name: 'Not now' })).toBeDefined();
});

test("Change brand opens the item's own Edit, and the details then show what the next try sends", async () => {
  const { user, shop } = await open();
  const dialog = await openDetails(user);
  await user.click(within(dialog).getByRole('button', { name: 'Change brand' }));
  const edit = await screen.findByRole('dialog', { name: 'Edit item' });
  const brand = within(edit).getByLabelText('Brand');
  await user.clear(brand);
  await user.type(brand, "Levi's");
  // The server now lists the field as she changed it.
  shop.failed = [
    failedPost(1, {
      fields: [
        field({ key: 'brand', label: 'Brand', value: "Levi's", state: 'changed', editor: 'item' }),
      ],
    }),
  ];
  await user.click(within(edit).getByRole('button', { name: 'Save' }));

  const again = await screen.findByRole('dialog', { name: 'Depop listing' });
  await waitFor(() => {
    expect(again.textContent).toContain('Changed, not sent yet');
  });
  expect(again.textContent).toContain("Levi's");
  expect(again.textContent).not.toContain('Depop refused it');
  // The one change sent is the item's own, as its Edit sends it.
  expect(shop.sent).toEqual(['PUT /v1/items/item-1']);
  expect(shop.item.details.brand).toBe("Levi's");
});

test('what had already failed opens nothing; one that fails while the page is open opens its details, once', async () => {
  const { shop, look, user } = await open();
  await screen.findByRole('button', { name: 'Check details' });
  expect(screen.queryByRole('dialog')).toBeNull();

  await look();
  expect(screen.queryByRole('dialog')).toBeNull();
  shop.failed = [failedPost(2), ...shop.failed];
  await look();
  const dialog = await screen.findByRole('dialog', { name: 'Depop listing' });
  expect(dialog.textContent).toContain('CL-2');
  await user.click(within(dialog).getByRole('button', { name: 'Not now' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  // The same failure is not news at the next look.
  await look();
  await new Promise((done) => setTimeout(done, 20));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(shop.sent).toEqual([]);
});

test('several that fail at once open one short list, and each row opens its own details', async () => {
  const { shop, look, user } = await open({ failed: [] });
  await screen.findByRole('list', { name: 'Marketplaces' });
  await look();
  shop.failed = [failedPost(3), failedPost(2)];
  await look();

  const list = await screen.findByRole('dialog', { name: '2 could not be listed on Depop' });
  const rows = within(list).getAllByRole('button', { name: /^CL-/ });
  // In the order they failed.
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining('CL-2') as string,
    expect.stringContaining('CL-3') as string,
  ]);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);

  await user.click(nth(rows, 1));
  const details = await screen.findByRole('dialog', { name: 'Depop listing' });
  expect(details.textContent).toContain('CL-3');
  // Not now, from one's details: back to the others.
  await user.click(within(details).getByRole('button', { name: 'Not now' }));
  const back = await screen.findByRole('dialog', { name: '2 could not be listed on Depop' });
  expect(shop.sent).toEqual([]);

  // Tried again from its details: it leaves the list, and the other is still there to check.
  await user.click(nth(within(back).getAllByRole('button', { name: /^CL-/ }), 1));
  const again = await screen.findByRole('dialog', { name: 'Depop listing' });
  await user.click(within(again).getByRole('button', { name: 'Try again' }));
  const left = await screen.findByRole('dialog', { name: '1 could not be listed on Depop' });
  expect(within(left).getAllByRole('button', { name: /^CL-/ })).toHaveLength(1);
  expect(left.textContent).toContain('CL-2');
  expect(shop.sent).toEqual(['POST /v1/operations/operation-3/retry']);
  await user.click(within(left).getByRole('button', { name: 'Not now' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

test('a look the server answers wrongly, or not at all, shows nothing and breaks nothing', async () => {
  const app = await itemsApp('/items/item-1', (_request, url) => {
    if (url.pathname === '/v1/failed-posts') return Response.json({ data: [{ id: 7 }, null, 'x'] });
    if (url.pathname === '/v1/items/item-1/activity') return Response.json({ data: [] });
    if (url.pathname === '/v1/items/item-1') return Response.json(itemFixture());
    return undefined;
  });
  await screen.findByRole('list', { name: 'Marketplaces' });
  await app.services.queryClient.invalidateQueries({ queryKey: FAILED_POSTS_KEY });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('the news since the last look, the list title, and which screen changes a field', () => {
  const first = newFailures(undefined, [failedPost(1)]);
  expect(first.fresh).toEqual([]);
  const next = newFailures(first.known, [failedPost(3), failedPost(2), failedPost(1)]);
  expect(next.fresh.map((post) => post.item.sku)).toEqual(['CL-2', 'CL-3']);
  // The same listing failing again after another try is news.
  const later = newFailures(next.known, [failedPost(1, { failedAt: '2026-12-21T11:00:00Z' })]);
  expect(later.fresh.map((post) => post.item.sku)).toEqual(['CL-1']);

  expect(failedListTitle([failedPost(1), failedPost(2)])).toBe('2 could not be listed on Depop');
  expect(
    failedListTitle([
      failedPost(1),
      failedPost(2),
      failedPost(3, { marketplace: 'poshmark', shopName: 'Poshmark' }),
    ]),
  ).toBe('3 could not be listed');

  const editor = (key: FailedPostField['key'], own?: FailedPostField['editor']) =>
    editorOf(field({ key, label: key, ...(own === undefined ? {} : { editor: own }) }));
  expect(editor('brand', 'item')).toBe('item');
  expect(editor('size', 'item')).toBe('item');
  expect(editor('condition', 'item')).toBe('item');
  expect(editor('photos', 'photos')).toBe('photos');
  expect(editor('colors', 'item')).toBe('app');
  expect(editor('description', 'listing')).toBe('app');
  expect(editor('price')).toBe('none');
});
