import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BlobReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js/lib/zip-core-native.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse, type TestApp } from '../../testing/app.tsx';
import { DEFAULT_STICKER_FORMAT, STICKER_FORMATS } from './stickers/label.ts';
import { stickerPdf } from './stickers/pdf.ts';
import { stickerOf } from './stickers/save.ts';
import { JANE, itemFixture, itemsApp, summaryFixture, type Route } from './testing/fixtures.ts';

// A client's item in a bin, and one of the seller's own.
const coat = itemFixture({
  id: 'item-1',
  sku: 'AJ-000001',
  clientCode: 'JR044',
  storageLocation: { id: 'bin-1', code: 'B-12', label: 'Garage shelf 3' },
});
const jeans = itemFixture({ id: 'item-2', sku: 'AJ-000002', ownership: 'own' });
delete (jeans as { clientCode?: string }).clientCode;
delete (jeans as { client?: unknown }).client;
jeans.details = { ...jeans.details, title: 'Invented Jeans' };

const rows = [
  summaryFixture('item-1', {
    title: 'Invented Wool Coat',
    ownership: 'client',
    client: JANE,
    clientCode: 'JR044',
  }),
  summaryFixture('item-2', { title: 'Invented Jeans', ownership: 'own' }),
];

/** The account's sticker size, as the server keeps it. */
let size: { format: string; chosen: boolean };

/** The API's sticker size: read, and chosen. */
const sizes: Route = async (request, url) => {
  if (url.pathname !== '/v1/pack-check/stickers') return undefined;
  if (request.method === 'PUT') {
    size = { format: ((await request.json()) as { format: string }).format, chosen: true };
  }
  return Response.json(size);
};

/** An API with the two items, as the list and one by one, and the sticker size. */
const stock: Route = (request, url) => {
  if (url.pathname === '/v1/pack-check/stickers') return sizes(request, url);
  if (url.pathname === '/v1/items') return Response.json({ data: rows });
  if (url.pathname === '/v1/items/item-1') return Response.json(coat);
  if (url.pathname === '/v1/items/item-2') return Response.json(jeans);
  return undefined;
};

/** What the page handed to the browser's Downloads: each file's name and bytes. */
let saved: { name: string; bytes: Promise<ArrayBuffer> }[];

beforeEach(() => {
  size = { format: 'roll225x125', chosen: false };
  saved = [];
  const files = new Map<string, Blob>();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
    const address = `blob:test/${String(files.size)}`;
    files.set(address, file as Blob);
    return address;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    const file = files.get(this.href);
    if (file !== undefined) saved.push({ name: this.download, bytes: file.arrayBuffer() });
  });
});

afterEach(() => {
  dismissToasts();
  vi.restoreAllMocks();
});

/** The one file saved so far, once there is one. */
async function savedFile(): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }> {
  await waitFor(() => {
    expect(saved).toHaveLength(1);
  });
  const [file] = saved;
  if (file === undefined) throw new Error('nothing was saved');
  return { name: file.name, bytes: new Uint8Array(await file.bytes) };
}

/** Every request the page made that was not a read. */
function writes(app: TestApp): string[] {
  return app.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => `${request.method} ${new URL(request.url).pathname}`);
}

/** A zip's files, by their paths. */
async function unzipped(bytes: Uint8Array<ArrayBuffer>): Promise<Map<string, Uint8Array>> {
  const reader = new ZipReader(new BlobReader(new Blob([bytes])));
  const files = new Map<string, Uint8Array>();
  for (const entry of await reader.getEntries()) {
    if (!entry.directory) files.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
  }
  await reader.close();
  return files;
}

test('Save sticker on a row saves the sticker under the number of its code, and only reads the item', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items?view=list', stock);

  const list = await screen.findByRole('list', { name: 'Items' });
  await user.click(within(list).getByRole('button', { name: 'Save sticker, Invented Wool Coat' }));

  const file = await savedFile();
  expect(file.name).toBe('44.pdf');
  // The sticker of the item as the server has it, bin and all, in the standard size.
  expect(
    Buffer.from(file.bytes).equals(stickerPdf([stickerOf(coat)], DEFAULT_STICKER_FORMAT)),
  ).toBe(true);
  expect(Buffer.from(file.bytes).toString('latin1')).toContain('(Bin B-12)');
  expect(
    await screen.findByText(
      'Saved 44.pdf to your Downloads. In the app it is Listora Stickers/JR/44.pdf.',
    ),
  ).toBeDefined();
  // The row did not open, and nothing was written.
  expect(window.location.pathname).toBe('/items');
  expect(writes(app)).toEqual([]);
});

test("the seller's own item is saved under its own Listora code, from a photo card too", async () => {
  const user = userEvent.setup();
  await itemsApp('/items', stock);

  const wall = await screen.findByRole('list', { name: 'Items' });
  // Each card keeps its link and has its own button.
  expect(within(wall).getByRole('link', { name: 'Invented Jeans' })).toBeDefined();
  await user.click(within(wall).getByRole('button', { name: 'Save sticker, Invented Jeans' }));

  const file = await savedFile();
  expect(file.name).toBe('AJ-000002.pdf');
  expect(
    await screen.findByText(
      'Saved AJ-000002.pdf to your Downloads. In the app it is Listora Stickers/My stock/AJ-000002.pdf.',
    ),
  ).toBeDefined();
  expect(window.location.pathname).toBe('/items');
});

test('the sticker size is the one chosen on the iPad, and every sticker is made in it', async () => {
  size = { format: 'sheet30', chosen: true };
  const user = userEvent.setup();
  const app = await itemsApp('/items?view=list', stock);

  await waitFor(() => {
    expect(screen.getByLabelText<HTMLSelectElement>('Sticker size').value).toBe('sheet30');
  });
  const list = await screen.findByRole('list', { name: 'Items' });
  await user.click(within(list).getByRole('button', { name: 'Save sticker, Invented Wool Coat' }));
  const file = await savedFile();
  expect(Buffer.from(file.bytes).toString('latin1')).toContain('/MediaBox [0 0 612 792]');
  expect(writes(app)).toEqual([]);
});

test('a size chosen here is kept for the iPad too, and is all that is written', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items?view=list', stock);

  await waitFor(() => {
    expect(screen.getByLabelText<HTMLSelectElement>('Sticker size').value).toBe('roll225x125');
  });
  await user.selectOptions(screen.getByLabelText('Sticker size'), 'Letter sheet, 30 per page');
  await waitFor(() => {
    expect(size).toEqual({ format: 'sheet30', chosen: true });
  });
  const list = await screen.findByRole('list', { name: 'Items' });
  await user.click(within(list).getByRole('button', { name: 'Save sticker, Invented Wool Coat' }));
  const file = await savedFile();
  expect(Buffer.from(file.bytes).toString('latin1')).toContain('/MediaBox [0 0 612 792]');
  expect(writes(app)).toEqual(['PUT /v1/pack-check/stickers']);
});

test('a size that could not be kept says so and goes back; an unread one makes no sticker', async () => {
  const user = userEvent.setup();
  let refuses = 'PUT';
  await itemsApp('/items?view=list', (request, url) =>
    url.pathname === '/v1/pack-check/stickers' && request.method === refuses
      ? errorResponse(409, 'conflict', 'Try that again.')
      : stock(request, url),
  );
  const field = (): HTMLSelectElement => screen.getByLabelText<HTMLSelectElement>('Sticker size');
  await waitFor(() => {
    expect(field().value).toBe('roll225x125');
  });
  await user.selectOptions(field(), 'Letter sheet, 30 per page');
  expect(await screen.findByText('The size was not changed. Try that again.')).toBeDefined();
  expect(field().value).toBe('roll225x125');

  cleanup();
  refuses = 'GET';
  await itemsApp('/items?view=list', (request, url) =>
    url.pathname === '/v1/pack-check/stickers'
      ? errorResponse(409, 'conflict', 'Try that again.')
      : stock(request, url),
  );
  const list = await screen.findByRole('list', { name: 'Items' });
  await user.click(within(list).getByRole('button', { name: 'Save sticker, Invented Wool Coat' }));
  expect(await screen.findByText('The sticker was not saved. Try that again.')).toBeDefined();
  expect(saved).toEqual([]);
});

test('a sticker whose item cannot be read is not saved, and the server says why', async () => {
  const user = userEvent.setup();
  await itemsApp('/items?view=list', (request, url) =>
    url.pathname === '/v1/items' ? Response.json({ data: rows }) : sizes(request, url),
  );

  const list = await screen.findByRole('list', { name: 'Items' });
  await user.click(within(list).getByRole('button', { name: 'Save sticker, Invented Wool Coat' }));
  expect(
    await screen.findByText('The sticker was not saved. That item does not exist.'),
  ).toBeDefined();
  expect(saved).toEqual([]);
});

test('Save stickers puts the ticked items in one zip with the folders of the app', async () => {
  const user = userEvent.setup();
  const app = await itemsApp('/items', stock);

  await user.click(await screen.findByRole('button', { name: 'Select' }));
  const choices = await screen.findByRole('list', { name: 'Items to choose' });
  expect(screen.getByRole('button', { name: 'Save stickers' })).toHaveProperty('disabled', true);
  await user.click(within(choices).getByRole('checkbox', { name: 'Invented Wool Coat' }));
  await user.click(within(choices).getByRole('checkbox', { name: 'Invented Jeans' }));
  expect(screen.getByText('2 chosen')).toBeDefined();
  await user.click(screen.getByRole('button', { name: 'Save stickers' }));

  // A file for each sticker is the choice already made.
  const dialog = await screen.findByRole('dialog', { name: 'Save 2 stickers' });
  await user.click(within(dialog).getByRole('button', { name: 'Save 2 stickers' }));

  const file = await savedFile();
  expect(file.name).toMatch(/^Listora Stickers \d{4}-\d{2}-\d{2}\.zip$/);
  const files = await unzipped(file.bytes);
  expect([...files.keys()].sort()).toEqual([
    'Listora Stickers/JR/44.pdf',
    'Listora Stickers/My stock/AJ-000002.pdf',
  ]);
  // Each is the sticker Save sticker makes of that item.
  expect(
    Buffer.from(files.get('Listora Stickers/JR/44.pdf') ?? []).equals(
      stickerPdf([stickerOf(coat)], DEFAULT_STICKER_FORMAT),
    ),
  ).toBe(true);
  expect(
    await within(dialog).findByText(
      new RegExp(
        '^Saved 2 stickers: 1 in JR, 1 in My stock, in Listora Stickers .*\\.zip, in your Downloads\\.$',
      ),
    ),
  ).toBeDefined();
  expect(writes(app)).toEqual([]);
});

test('or in one PDF to print, in code order, named for what it holds and the day', async () => {
  const user = userEvent.setup();
  await itemsApp('/items', stock);

  await user.click(await screen.findByRole('button', { name: 'Select' }));
  await user.click(await screen.findByRole('button', { name: 'Choose all shown' }));
  await user.click(screen.getByRole('button', { name: 'Save stickers' }));
  const dialog = await screen.findByRole('dialog', { name: 'Save 2 stickers' });
  await user.click(within(dialog).getByRole('radio', { name: 'One PDF to print' }));
  await user.click(within(dialog).getByRole('button', { name: 'Save 2 stickers' }));

  const file = await savedFile();
  expect(file.name).toMatch(/^2 stickers - JR, My stock - \d{4}-\d{2}-\d{2}\.pdf$/);
  // The client's sticker first, then her own: two pages on a roll.
  const sheet = STICKER_FORMATS.find((format) => format.id === 'roll225x125');
  expect(
    Buffer.from(file.bytes).equals(
      stickerPdf([stickerOf(coat), stickerOf(jeans)], sheet ?? DEFAULT_STICKER_FORMAT),
    ),
  ).toBe(true);
  expect(await within(dialog).findByText(/^Saved 2 stickers in one PDF: /)).toBeDefined();
});

test('an item that cannot be read is named with why, and the others are still saved', async () => {
  const user = userEvent.setup();
  await itemsApp('/items', (request, url) =>
    url.pathname === '/v1/items/item-2'
      ? errorResponse(404, 'not_found', 'That item does not exist.')
      : stock(request, url),
  );

  await user.click(await screen.findByRole('button', { name: 'Select' }));
  await user.click(await screen.findByRole('button', { name: 'Choose all shown' }));
  await user.click(screen.getByRole('button', { name: 'Save stickers' }));
  const dialog = await screen.findByRole('dialog', { name: 'Save 2 stickers' });
  await user.click(within(dialog).getByRole('button', { name: 'Save 2 stickers' }));

  const file = await savedFile();
  expect([...(await unzipped(file.bytes)).keys()]).toEqual(['Listora Stickers/JR/44.pdf']);
  const failures = await within(dialog).findByRole('list', { name: 'Not saved' });
  expect(failures.textContent).toBe('Invented Jeans: That item does not exist.');
});
