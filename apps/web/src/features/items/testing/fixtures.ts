// Invented items for the items feature's tests, in the contract's shapes, and an API that
// answers with them. No real person, client, or listing is in here.
import { clientFixture, errorResponse, testApp, type TestApp } from '../../../testing/app.tsx';
import { feature } from '../feature.ts';
import type { ActivityEntry, Item, ItemSummary, Listing } from '../words.ts';

type Photo = Item['photos'][number];

export const AT = '2026-12-01T15:05:00Z';

export function photoFixture(id: string, change: Partial<Photo> = {}): Photo {
  return {
    id,
    itemId: 'item-1',
    position: 0,
    role: 'front',
    status: 'ready',
    width: 1200,
    height: 1500,
    sha256: 'a'.repeat(64),
    urls: {
      thumbnail: `https://photos.listora.test/public/${id}-thumb.jpg`,
      listing: `https://photos.listora.test/public/${id}-listing.jpg`,
    },
    ocrLines: [],
    barcodes: [],
    createdAt: AT,
    ...change,
  };
}

export const JANE: NonNullable<Item['client']> = {
  id: 'client-1',
  number: 1,
  name: 'Invented Name 1',
  codeLetters: 'JR',
  color: 'coral',
};

export function listingFixture(change: Partial<Listing> = {}): Listing {
  return {
    id: 'listing-1',
    itemId: 'item-1',
    marketplace: 'ebay',
    mode: 'api',
    status: 'active',
    statusDisplay: { tone: 'success', label: 'Active (confirmed by eBay)' },
    externalUrl: 'https://www.ebay.test/itm/1',
    variant: {
      title: 'Invented Wool Coat',
      description: 'A coat.',
      price: { amountCents: 5200, currency: 'USD' },
    },
    availableActions: [],
    createdAt: AT,
    updatedAt: AT,
    ...change,
  };
}

export function summaryFixture(id: string, change: Partial<ItemSummary> = {}): ItemSummary {
  return {
    id,
    sku: `AJ-00000${id.slice(-1)}`,
    status: 'ready',
    title: `Invented item ${id}`,
    listPrice: { amountCents: 4800, currency: 'USD' },
    coverPhoto: photoFixture(`photo-${id}`),
    listings: [],
    ownership: 'unsorted',
    createdAt: AT,
    updatedAt: AT,
    ...change,
  };
}

export function itemFixture(change: Partial<Item> = {}): Item {
  return {
    id: 'item-1',
    sku: 'AJ-000001',
    status: 'listed',
    version: 3,
    details: {
      title: 'Invented Wool Coat',
      description: 'A warm coat.\n\nTwo pockets.',
      brand: 'Invented Brand',
      sizeLabel: 'M',
      condition: 'pre_owned_good',
      colors: ['navy_blue'],
      materials: ['wool'],
      keywords: ['coat', 'winter'],
      measurements: [{ name: 'length', value: 30, unit: 'in' }],
      listPrice: { amountCents: 4800, currency: 'USD' },
      cost: { amountCents: 1200, currency: 'USD' },
      quantity: 1,
    },
    ownership: 'client',
    client: JANE,
    clientCode: 'JR044',
    pickup: { id: 'pickup-1', pickedUpOn: '2026-12-03' },
    photos: [photoFixture('photo-1'), photoFixture('photo-2', { position: 1, role: 'back' })],
    listings: [listingFixture()],
    createdAt: AT,
    updatedAt: AT,
    ...change,
  };
}

export function activityFixture(id: string, change: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id,
    at: AT,
    kind: 'operation',
    source: 'listora',
    outcome: 'succeeded',
    title: `Invented step ${id}`,
    ...change,
  };
}

export const CLIENTS = {
  data: [clientFixture(1, 'JR', 'coral'), clientFixture(2, 'SP', 'teal')],
  unsortedItemCount: 0,
  ownItemCount: 0,
};

export type Route = (
  request: Request,
  url: URL,
) => Response | undefined | Promise<Response | undefined>;

/**
 * The app with the items feature, signed in, at `path`, over an API that is `route` (and the
 * clients for the side list). A request `route` does not answer is `404` in the API's words.
 */
export async function itemsApp(path: string, route: Route): Promise<TestApp> {
  window.history.pushState({}, '', path);
  const app = testApp({
    features: [feature],
    handler: async (request) => {
      const url = new URL(request.url);
      const answer = await route(request, url);
      if (answer !== undefined) return answer;
      if (url.pathname === '/v1/clients') return Response.json(CLIENTS);
      return errorResponse(404, 'not_found', 'That item does not exist.');
    },
  });
  const { session } = app.services;
  await session.signIn(await session.requestCode('seller@example.com'), '123456');
  app.draw();
  return app;
}

/** `value` with the properties `keys` left out, as the API leaves out what has no value. */
export function without<Value extends object, Key extends keyof Value>(
  value: Value,
  ...keys: Key[]
): Omit<Value, Key> {
  const left: readonly PropertyKey[] = keys;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !left.includes(key))) as Omit<
    Value,
    Key
  >;
}

/** The requests sent to `pathname`, as their query parameters, in order. */
export function queriesTo(app: TestApp, pathname: string): URLSearchParams[] {
  return app.requests
    .map((request) => new URL(request.url))
    .filter((url) => url.pathname === pathname)
    .map((url) => url.searchParams);
}
