// A long inventory on the website (docs/features/inventory.md, "A long list"): more items load
// as she scrolls, the page says how many there are, what is loaded is read again in place, and
// opening an item and coming back leaves her where she was. The API here pages its list as the
// server does. Every item is invented.
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';

import type { TestApp } from '../../testing/app.tsx';
import {
  itemFixture,
  itemsApp,
  queriesTo,
  summaryFixture,
  type Route,
} from './testing/fixtures.ts';
import type { ItemSummary } from './words.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const named = (number: number): ItemSummary =>
  summaryFixture(`item-${String(number)}`, { title: `Invented item ${String(number)}` });

/**
 * The server's list: rows in an order of their own, read by `cursor`, `until`, and `limit` as
 * `listItems` reads them. A cursor names a place in the order, not a row.
 */
function longInventory(count: number) {
  let rows = Array.from({ length: count }, (_, index) => ({
    place: index + 1,
    item: named(index + 1),
  }));
  const place = (value: string | null, none: number): number =>
    value === null ? none : Number(value);
  const route: Route = (_request, url) => {
    if (url.pathname.startsWith('/v1/items/')) {
      return Response.json(itemFixture({ id: url.pathname.split('/')[3] ?? '' }));
    }
    if (url.pathname !== '/v1/items') return undefined;
    const asked = url.searchParams;
    const after = place(asked.get('cursor'), -Infinity);
    const until = place(asked.get('until'), Infinity);
    const limit = Number(asked.get('limit') ?? '25');
    const between = rows.filter((row) => row.place > after && row.place <= until);
    const page = between.slice(0, limit);
    return Response.json({
      data: page.map((row) => row.item),
      ...(between.length > limit ? { nextCursor: String(page.at(-1)?.place) } : {}),
      ...(asked.get('includeTotal') === 'true' ? { total: rows.length } : {}),
    });
  };
  return {
    route,
    remove(id: string) {
      rows = rows.filter((row) => row.item.id !== id);
    },
    rename(id: string, title: string) {
      rows = rows.map((row) =>
        row.item.id === id ? { ...row, item: { ...row.item, title } } : row,
      );
    },
    addFirst(item: ItemSummary) {
      rows = [{ place: (rows[0]?.place ?? 1) - 1, item }, ...rows];
    },
  };
}

/** What every read of the list asked for, as "cursor..until", a repeated one counted once. */
function parts(app: TestApp, from = 0): string[] {
  return queriesTo(app, '/v1/items')
    .slice(from)
    .map(
      (query) =>
        `${query.get('cursor') ?? ''}..${query.get('until') ?? ''}${query.get('includeTotal') === 'true' ? ' total' : ''}`,
    )
    .filter((part, index, all) => index === 0 || part !== all[index - 1]);
}

const links = () => screen.getAllByRole('link', { name: /^Invented item/ });
const more = () => screen.getByRole('button', { name: 'Show more items' });

/** Puts the cards of these items on screen, and every other card off it. */
function onScreen(...ids: string[]): void {
  const box = (top: number, height: number) =>
    ({
      top,
      bottom: top + height,
      left: 0,
      right: 200,
      width: 200,
      height,
      x: 0,
      y: top,
    }) as DOMRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const link = this.matches('a') ? this : this.querySelector('a[href^="/items/"]');
    const id = link?.getAttribute('href')?.slice('/items/'.length);
    // The wall measures its own width with this too: a card off screen is far below, not flat.
    return id !== undefined && ids.includes(id) ? box(100, 300) : box(50_000, 300);
  });
}

test('the page says how many items are loaded and how many there are in all', async () => {
  const user = userEvent.setup();
  const list = longInventory(120);
  await itemsApp('/items', list.route);
  expect(await screen.findByText('48 of 120 items')).toBeDefined();

  await user.click(more());
  expect(await screen.findByText('96 of 120 items')).toBeDefined();
  await user.click(more());
  // Every one loaded: the count is the count, and there is nothing more to ask for.
  expect(await screen.findByText('120 items')).toBeDefined();
  expect(links()).toHaveLength(120);
  expect(screen.queryByRole('button', { name: 'Show more items' })).toBeNull();
});

test('one item is counted as one item, and a search says how many match', async () => {
  const list = longInventory(1);
  await itemsApp('/items?q=coat', list.route);
  expect(await screen.findByText('1 item')).toBeDefined();
});

test('more items load by themselves as she comes near the end, with no button', async () => {
  const watching: { near: () => void }[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      readonly near: () => void;
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        this.near = () => {
          callback([{ isIntersecting: true }]);
        };
      }
      observe() {
        watching.push(this);
      }
      disconnect() {
        watching.splice(watching.indexOf(this), 1);
      }
    },
  );
  const list = longInventory(120);
  const app = await itemsApp('/items', list.route);
  expect(await screen.findByText('48 of 120 items')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Show more items' })).toBeNull();

  // The end of the loaded items comes near the window: the next page is asked for.
  act(() => {
    watching.at(-1)?.near();
  });
  expect(await screen.findByText('96 of 120 items')).toBeDefined();
  // Still near after that page (a tall window): the newly watched end asks for the next.
  act(() => {
    watching.at(-1)?.near();
  });
  expect(await screen.findByText('120 items')).toBeDefined();
  expect(parts(app)).toEqual(['.. total', '48..', '96..']);
  // Nothing is left to watch for.
  expect(watching).toHaveLength(0);
});

test('a change shows in place: only the top of the list and the part on screen are read again', async () => {
  const user = userEvent.setup();
  const list = longInventory(200);
  const app = await itemsApp('/items', list.route);
  await screen.findByText('48 of 200 items');
  await user.click(more());
  await screen.findByText('96 of 200 items');
  await user.click(more());
  await screen.findByText('144 of 200 items');
  const before = queriesTo(app, '/v1/items').length;

  // She is looking at the second page; meanwhile one of its items is deleted, one renamed,
  // and a new item is added.
  onScreen('item-60', 'item-61', 'item-62');
  list.remove('item-61');
  list.rename('item-62', 'Invented item 62, shortened');
  list.addFirst(summaryFixture('item-new', { title: 'Invented item new' }));
  await act(() => app.services.queryClient.invalidateQueries({ queryKey: ['items', 'list'] }));

  expect(await screen.findByRole('link', { name: 'Invented item 62, shortened' })).toBeDefined();
  expect(screen.queryByRole('link', { name: 'Invented item 61' })).toBeNull();
  expect(links()[0]?.textContent).toBe('Invented item new');
  // One gone and one new: as many loaded as before, none dropped, and the same total.
  expect(links()).toHaveLength(144);
  expect(screen.getByText('144 of 200 items')).toBeDefined();
  // The top with the total, and the page on screen, each between the places it was read
  // between. The third page was not read.
  expect(parts(app, before)).toEqual(['..48 total', '48..96']);

  // She scrolls on to the third page and stops: it is read then.
  onScreen('item-100');
  list.rename('item-100', 'Invented item 100, shortened');
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
  expect(await screen.findByRole('link', { name: 'Invented item 100, shortened' })).toBeDefined();
  expect(parts(app, before).at(-1)).toBe('96..144');
  expect(links()).toHaveLength(144);
});

test('opening an item and coming back leaves her where she was, with everything she had loaded', async () => {
  const user = userEvent.setup();
  const scrollTo = vi.fn();
  vi.stubGlobal('scrollTo', scrollTo);
  const list = longInventory(120);
  const app = await itemsApp('/items?sort=price_low', list.route);
  await screen.findByText('48 of 120 items');
  await user.click(more());
  await screen.findByText('96 of 120 items');

  // She has scrolled down to item 70 and opens it.
  vi.stubGlobal('scrollY', 4200);
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
  await user.click(screen.getByRole('link', { name: 'Invented item 70' }));
  await waitFor(() => {
    expect(window.location.pathname).toBe('/items/item-70');
  });
  await waitFor(() => {
    expect(screen.queryByText('96 of 120 items')).toBeNull();
  });
  vi.stubGlobal('scrollY', 0);
  const before = queriesTo(app, '/v1/items').length;

  act(() => {
    window.history.back();
  });
  // The same 96 are there at once, in the same order, and the window is where it was.
  expect(await screen.findByText('96 of 120 items')).toBeDefined();
  expect(links()).toHaveLength(96);
  expect(window.location.search).toBe('?sort=price_low');
  await waitFor(() => {
    expect(scrollTo).toHaveBeenCalledWith(0, 4200);
  });
  // Coming back reads the top again, in place; the list is never started over.
  await waitFor(() => {
    expect(parts(app, before)).toEqual(['..48 total']);
  });
  expect(queriesTo(app, '/v1/items').at(-1)?.get('sort')).toBe('price_low');
});
