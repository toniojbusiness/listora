import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse } from '../../testing/app.tsx';
import { typeRemove } from '../../testing/removal.ts';
import {
  canMove,
  canRemove,
  coverFirst,
  moved,
  photosNote,
  removePhotoQuestion,
} from './photo-edits.ts';
import { itemFixture, itemsApp, photoFixture, type Route } from './testing/fixtures.ts';
import type { Item } from './words.ts';

afterEach(dismissToasts);

interface PhotoApi {
  readonly route: Route;
  /** The item's photos as the API holds them now, the cover first. */
  photos: Item['photos'];
  /** Every request that changes something, in order: its method, path, body, and typed word. */
  readonly changes: { method: string; path: string; body: unknown; typed: string | null }[];
  /** What the next change is refused with, once. */
  refusal: Response | undefined;
}

const THREE = [
  photoFixture('photo-1'),
  photoFixture('photo-2', { position: 1, role: 'back' }),
  photoFixture('photo-3', { position: 2, role: 'tag' }),
];

/** An API that holds one item's photos, as the real one does: a new order, or one removed. */
function photoApi(photos: Item['photos'] = THREE): PhotoApi {
  const item = itemFixture({ photos });
  const api: PhotoApi = {
    photos,
    changes: [],
    refusal: undefined,
    route: async (request, url) => {
      if (url.pathname === `/v1/items/${item.id}/activity`) return Response.json({ data: [] });
      if (url.pathname === `/v1/items/${item.id}` && request.method === 'GET') {
        return Response.json({ ...item, photos: api.photos });
      }
      if (!url.pathname.startsWith(`/v1/items/${item.id}/photo`)) return undefined;
      const text = await request.text();
      api.changes.push({
        method: request.method,
        path: url.pathname,
        body: text === '' ? undefined : JSON.parse(text),
        typed: request.headers.get('listora-confirm'),
      });
      if (api.refusal !== undefined) {
        const { refusal } = api;
        api.refusal = undefined;
        return refusal;
      }
      if (request.method === 'PUT') {
        const { photoIds } = JSON.parse(text) as { photoIds: string[] };
        api.photos = photoIds.flatMap((id, position) =>
          api.photos.filter((photo) => photo.id === id).map((photo) => ({ ...photo, position })),
        );
        return Response.json({ data: api.photos });
      }
      const removed = url.pathname.split('/').at(-1);
      api.photos = api.photos.filter((photo) => photo.id !== removed);
      return new Response(null, { status: 204 });
    },
  };
  return api;
}

/** The item's page with Edit photos open: the dialog's rows, one to a photo. */
async function openPhotos(api: PhotoApi) {
  const user = userEvent.setup();
  await itemsApp('/items/item-1', api.route);
  await user.click(await screen.findByRole('button', { name: 'Edit photos' }));
  const dialog = screen.getByRole('dialog', { name: 'Edit photos' });
  const rows = () =>
    within(within(dialog).getByRole('list', { name: 'Photos' })).getAllByRole('listitem');
  const row = (index: number): HTMLElement => {
    const found = rows()[index];
    if (found === undefined) throw new Error(`Edit photos has no row ${String(index)}`);
    return found;
  };
  /** The thumbnails' addresses, in the order the rows stand. */
  const shown = () =>
    rows().map(
      (row) =>
        row
          .querySelector('img')
          ?.getAttribute('src')
          ?.match(/photo-\d/)?.[0],
    );
  return { user, dialog, rows, row, shown };
}

test('edit photos opens with the item’s photos, changes none of them, and sends nothing', async () => {
  const api = photoApi();
  const { user, dialog, rows, row, shown } = await openPhotos(api);

  expect(
    within(dialog).getByText(
      'The first is the cover. Moving or removing a photo is saved at once.',
    ),
  ).toBeDefined();
  expect(shown()).toEqual(['photo-1', 'photo-2', 'photo-3']);
  expect(rows().map((row) => row.textContent.includes('Cover'))).toEqual([true, false, false]);
  // Each photo offers only what can be done with it where it stands.
  const offered = () =>
    rows().map((row) =>
      within(row)
        .getAllByRole('button')
        .map((button) => button.textContent),
    );
  expect(offered()).toEqual([
    ['Move later', 'Remove photo'],
    ['Make cover', 'Move earlier', 'Move later', 'Remove photo'],
    ['Make cover', 'Move earlier', 'Remove photo'],
  ]);
  // A button says which photo it is for.
  const makeCover = within(row(1)).getByRole('button', { name: 'Make cover' });
  expect(makeCover.getAttribute('aria-describedby')).toBe(
    within(row(1)).getByText('Photo 2 of 3').getAttribute('id'),
  );

  await user.click(within(dialog).getByRole('button', { name: 'Done' }));
  expect(api.changes).toEqual([]);
  expect(api.photos).toEqual(THREE);
});

test('a photo is made the cover, and moved one place earlier or later, each saved at once', async () => {
  const api = photoApi();
  const { user, rows, row, shown } = await openPhotos(api);
  const press = async (index: number, name: string) => {
    await user.click(within(row(index)).getByRole('button', { name }));
  };

  await press(2, 'Make cover');
  await waitFor(() => {
    expect(shown()).toEqual(['photo-3', 'photo-1', 'photo-2']);
  });
  expect(rows()[0]?.textContent).toContain('Cover');
  // The page behind shows the new cover too.
  expect(screen.getByRole('img', { name: 'Photo 1 of 3, tag' })).toBeDefined();

  await press(1, 'Move later');
  await waitFor(() => {
    expect(shown()).toEqual(['photo-3', 'photo-2', 'photo-1']);
  });
  await press(2, 'Move earlier');
  await waitFor(() => {
    expect(shown()).toEqual(['photo-3', 'photo-1', 'photo-2']);
  });

  // Each step is one request with every photo once, the cover first, and no typed word.
  expect(api.changes).toEqual([
    {
      method: 'PUT',
      path: '/v1/items/item-1/photo-order',
      body: { photoIds: ['photo-3', 'photo-1', 'photo-2'] },
      typed: null,
    },
    {
      method: 'PUT',
      path: '/v1/items/item-1/photo-order',
      body: { photoIds: ['photo-3', 'photo-2', 'photo-1'] },
      typed: null,
    },
    {
      method: 'PUT',
      path: '/v1/items/item-1/photo-order',
      body: { photoIds: ['photo-3', 'photo-1', 'photo-2'] },
      typed: null,
    },
  ]);
  expect(api.photos.map((photo) => photo.id)).toEqual(['photo-3', 'photo-1', 'photo-2']);
});

test('removing a photo asks first, and removes it only once she typed the word', async () => {
  const api = photoApi();
  const { user, row, shown } = await openPhotos(api);

  await user.click(within(row(1)).getByRole('button', { name: 'Remove photo' }));
  const ask = screen.getByRole('alertdialog', { name: 'Remove this photo?' });
  expect(
    within(ask).getByText(
      'The photo is deleted from this item in Listora, for good. The item and its other photos stay. A listing that is already on a shop keeps the photos it has there.',
    ),
  ).toBeDefined();
  // The button that removes waits for the word, and keeping the photo changes nothing.
  expect(within(ask).getByRole('button', { name: 'Remove photo' })).toHaveProperty(
    'disabled',
    true,
  );
  await user.click(within(ask).getByRole('button', { name: 'Keep the photo' }));
  expect(api.changes).toEqual([]);
  expect(shown()).toEqual(['photo-1', 'photo-2', 'photo-3']);

  await user.click(within(row(1)).getByRole('button', { name: 'Remove photo' }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove photo' }),
  );
  await waitFor(() => {
    expect(shown()).toEqual(['photo-1', 'photo-3']);
  });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  // Only that photo went, with the word she typed.
  expect(api.changes).toEqual([
    {
      method: 'DELETE',
      path: '/v1/items/item-1/photos/photo-2',
      body: undefined,
      typed: 'remove',
    },
  ]);
  expect(api.photos.map((photo) => photo.id)).toEqual(['photo-1', 'photo-3']);
});

test('removing the cover says the next photo becomes it, and the last photo stays', async () => {
  const api = photoApi(THREE.slice(0, 2));
  const { user, dialog, rows, row, shown } = await openPhotos(api);

  await user.click(within(row(0)).getByRole('button', { name: 'Remove photo' }));
  const ask = screen.getByRole('alertdialog', { name: 'Remove this photo?' });
  expect(ask.textContent).toContain(
    'The item and its other photos stay. The next photo becomes the cover. A listing',
  );
  await typeRemove(user);
  await user.click(within(ask).getByRole('button', { name: 'Remove photo' }));
  await waitFor(() => {
    expect(shown()).toEqual(['photo-2']);
  });

  // The item's only photo has nothing to do with it, and the dialog says why.
  expect(within(dialog).getByText("The item's only photo, so it stays.")).toBeDefined();
  expect(rows()[0]?.textContent).toContain('Cover');
  expect(within(row(0)).queryAllByRole('button')).toEqual([]);
});

test('a change the API refuses is said in its words, and the photos stay as they were', async () => {
  const api = photoApi();
  const { user, dialog, row, shown } = await openPhotos(api);

  api.refusal = errorResponse(422, 'validation_failed', 'The photos changed somewhere else.');
  await user.click(within(row(2)).getByRole('button', { name: 'Make cover' }));
  expect(await within(dialog).findByText('Not changed')).toBeDefined();
  expect(within(dialog).getByText('The photos changed somewhere else.')).toBeDefined();
  expect(shown()).toEqual(['photo-1', 'photo-2', 'photo-3']);

  api.refusal = errorResponse(404, 'not_found', 'That photo does not exist.');
  await user.click(within(row(2)).getByRole('button', { name: 'Remove photo' }));
  await typeRemove(user);
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove photo' }),
  );
  expect(await within(dialog).findByText('That photo does not exist.')).toBeDefined();
  // The question is gone, the earlier refusal's words with it, and nothing was removed.
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(within(dialog).queryByText('The photos changed somewhere else.')).toBeNull();
  expect(shown()).toEqual(['photo-1', 'photo-2', 'photo-3']);
  expect(api.photos).toEqual(THREE);

  // The next change goes through and the words go.
  await user.click(within(row(2)).getByRole('button', { name: 'Make cover' }));
  await waitFor(() => {
    expect(shown()).toEqual(['photo-3', 'photo-1', 'photo-2']);
  });
  expect(within(dialog).queryByText('Not changed')).toBeNull();
});

test('an item with no photo has no Edit photos', async () => {
  await itemsApp('/items/item-1', photoApi([]).route);
  expect(await screen.findByText('No photos yet')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Edit photos' })).toBeNull();
});

test('the order is a list of every photo once, and a photo at an end does not move past it', () => {
  const order = ['a', 'b', 'c'];
  expect(coverFirst(order, 'c')).toEqual(['c', 'a', 'b']);
  expect(coverFirst(order, 'a')).toEqual(order);
  expect(coverFirst(order, 'x')).toBe(order);
  expect(moved(order, 'b', -1)).toEqual(['b', 'a', 'c']);
  expect(moved(order, 'b', 1)).toEqual(['a', 'c', 'b']);
  expect(moved(order, 'a', -1)).toBe(order);
  expect(moved(order, 'c', 1)).toBe(order);
  expect(moved(order, 'x', 1)).toBe(order);
  expect([canMove(order, 'a', -1), canMove(order, 'a', 1), canMove(order, 'c', 1)]).toEqual([
    false,
    true,
    false,
  ]);
  // The list given is never changed.
  expect(order).toEqual(['a', 'b', 'c']);
  expect([canRemove(0), canRemove(1), canRemove(2)]).toEqual([false, false, true]);
  expect(photosNote(0)).toBe('This item has no photo yet.');
  expect(removePhotoQuestion(false).message).not.toContain('becomes the cover');
  expect(removePhotoQuestion(true).confirmLabel).toBe('Remove photo');
});
