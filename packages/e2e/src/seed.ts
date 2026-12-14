/**
 * Setting up the stack's signed-in user through the API, exactly as the app would: connecting
 * eBay through the fake eBay's consent page, and creating an item with processed photos. Each
 * step goes through the real endpoints, so a broken flow fails the stack instead of being
 * papered over.
 */
import { createHash, randomUUID } from 'node:crypto';

import type { Db, Marketplace } from '@listora/db';
import type { FakeEbay } from '@listora/marketplaces';
import sharp from 'sharp';

export interface StackApi {
  readonly apiUrl: string;
  readonly accessToken: string;
}

async function call<T>(
  api: StackApi,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${api.apiUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${api.accessToken}`,
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} failed with ${String(response.status)}: ${text}`);
  }
  return (text === '' ? undefined : JSON.parse(text)) as T;
}

/**
 * Connects the user's eBay account as the app does: start the authorization, agree on the fake
 * eBay's consent page, and follow its redirect to the API's callback. Fails unless the server
 * then reports the connection as connected.
 */
export async function connectEbay(api: StackApi, fake: FakeEbay): Promise<void> {
  const attempt = await call<{ id: string; authorizationUrl?: string }>(
    api,
    'POST',
    '/v1/connections/ebay/authorizations',
  );
  if (attempt.authorizationUrl === undefined) {
    throw new Error('eBay cannot be connected: the API has no eBay OAuth client or token vault');
  }
  const callback = new URL(fake.consent(attempt.authorizationUrl));
  const redirected = await fetch(`${api.apiUrl}${callback.pathname}${callback.search}`, {
    redirect: 'manual',
  });
  if (redirected.status !== 302) {
    throw new Error(`the eBay callback answered ${String(redirected.status)}, not a redirect`);
  }
  const result = await call<{ status: string; connection?: { status: string } }>(
    api,
    'GET',
    `/v1/connections/ebay/authorizations/${attempt.id}`,
  );
  if (result.status !== 'completed' || result.connection?.status !== 'connected') {
    throw new Error(`connecting eBay ended ${result.status}`);
  }
}

export interface SeededItem {
  id: string;
  sku: string;
  /** The code a client's item took (docs/features/clients.md). */
  clientCode?: string;
}

/** The details of an item every marketplace adapter can list (eBay maps its category). */
export const READY_ITEM_DETAILS = {
  title: "Levi's Trucker Denim Jacket",
  description: 'Classic trucker jacket in medium wash. Light fading at the cuffs.',
  brand: "Levi's",
  department: 'men',
  category: 'clothing/outerwear/denim_jackets',
  sizeLabel: 'M',
  sizeSystem: 'letter',
  colors: ['blue'],
  condition: 'pre_owned_excellent',
  listPrice: { amountCents: 4500, currency: 'USD' },
  cost: { amountCents: 800, currency: 'USD' },
  purchaseSource: 'Goodwill',
} as const;

/** Whose a seeded item is (the contract's `ItemOwnerChoice`); unsorted when left out. */
export type SeededItemOwner =
  { ownership: 'own' } | { ownership: 'client'; clientId: string; pickupId?: string };

/**
 * Creates a `ready` item with two photos and waits until the worker has processed them, so it
 * can be listed at once. `details` replaces the defaults key by key. With an `owner` that is a
 * client, the item takes the client's next code (`clientCode`).
 */
export async function createReadyItem(
  api: StackApi,
  details: Record<string, unknown> = {},
  timeoutMs = 30_000,
  owner?: SeededItemOwner,
): Promise<SeededItem> {
  const item = await call<{ id: string; sku: string; version: number; clientCode?: string }>(
    api,
    'POST',
    '/v1/items',
    {
      details: { ...READY_ITEM_DETAILS, ...details },
      ...(owner === undefined ? {} : { owner }),
    },
  );
  const photos = await Promise.all([jpeg(70), jpeg(150)]);
  const session = await call<{
    files: { id: string; upload?: { url: string; headers: { name: string; value: string }[] } }[];
  }>(api, 'POST', '/v1/upload-sessions', {
    files: photos.map((bytes) => ({
      contentType: 'image/jpeg',
      byteSize: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    })),
  });
  for (const [index, file] of session.files.entries()) {
    const bytes = photos[index];
    if (file.upload === undefined || bytes === undefined) throw new Error('no upload target');
    const uploaded = await fetch(file.upload.url, {
      method: 'PUT',
      headers: Object.fromEntries(file.upload.headers.map(({ name, value }) => [name, value])),
      body: bytes,
    });
    if (!uploaded.ok) throw new Error(`uploading a photo failed with ${String(uploaded.status)}`);
    await call(api, 'POST', `/v1/items/${item.id}/photos`, {
      uploadFileId: file.id,
      role: index === 0 ? 'front' : 'back',
      width: 800,
      height: 600,
    });
  }
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const current = await call<{ photos: { status: string }[] }>(
      api,
      'GET',
      `/v1/items/${item.id}`,
    );
    if (
      current.photos.length === photos.length &&
      current.photos.every((p) => p.status === 'ready')
    ) {
      break;
    }
    if (current.photos.some((photo) => photo.status === 'failed')) {
      throw new Error('a seeded photo failed to process');
    }
    if (Date.now() > deadline) throw new Error('the seeded photos were not processed in time');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // Saved as the review flow saves it: ready to list.
  const latest = await call<{ version: number; details: Record<string, unknown> }>(
    api,
    'GET',
    `/v1/items/${item.id}`,
  );
  const ready = await fetch(`${api.apiUrl}/v1/items/${item.id}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${api.accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      expectedVersion: latest.version,
      status: 'ready',
      details: latest.details,
    }),
  });
  if (!ready.ok)
    throw new Error(`marking the seeded item ready failed with ${String(ready.status)}`);
  return {
    id: item.id,
    sku: item.sku,
    ...(item.clientCode === undefined ? {} : { clientCode: item.clientCode }),
  };
}

/**
 * The stack's two clients (docs/features/clients.md): invented people, with invented contact
 * details on reserved example numbers and domains. Jane wants a weekly update and is paid by
 * Venmo; Sam hears before payday.
 */
export const SEED_CLIENTS = [
  {
    name: 'Jane Roe',
    codeLetters: 'JR',
    color: 'coral',
    phone: '+1 (555) 010-0142',
    email: 'jane.roe@example.com',
    updateCadence: 'weekly',
    payoutMethod: { label: 'Venmo', handle: '@jane-roe' },
  },
  {
    name: 'Sam Poe',
    codeLetters: 'SP',
    color: 'teal',
    email: 'sam.poe@example.com',
    updateCadence: 'before_payday',
    payoutMethod: { label: 'Zelle' },
  },
] as const;

export interface SeededClient {
  id: string;
  /** 1 for Jane Roe, 2 for Sam Poe, on a stack that had no clients. */
  number: number;
  name: string;
  codeLetters: string;
  /** The client's pickup, made on `pickedUpOn`. */
  pickupId: string;
  pickedUpOn: string;
}

/**
 * Adds the two invented clients through the API, as the app would, each with one pickup on
 * `pickedUpOn` (today, in UTC, when left out). Called again on the same stack it answers with
 * the clients and pickups already there, so a retried test never trips over its first try.
 */
export async function seedClients(
  api: StackApi,
  pickedUpOn = new Date().toISOString().slice(0, 10),
): Promise<SeededClient[]> {
  const existing = await call<{ data: { id: string; number: number; codeLetters: string }[] }>(
    api,
    'GET',
    '/v1/clients',
  );
  const seeded: SeededClient[] = [];
  for (const client of SEED_CLIENTS) {
    const row =
      existing.data.find((candidate) => candidate.codeLetters === client.codeLetters) ??
      (await call<{ id: string; number: number }>(api, 'POST', '/v1/clients', client));
    const pickups = await call<{ data: { id: string; pickedUpOn: string }[] }>(
      api,
      'GET',
      `/v1/clients/${row.id}/pickups`,
    );
    const pickup =
      pickups.data.find((candidate) => candidate.pickedUpOn === pickedUpOn) ??
      (await call<{ id: string; pickedUpOn: string }>(
        api,
        'POST',
        `/v1/clients/${row.id}/pickups`,
        { pickedUpOn },
      ));
    seeded.push({
      id: row.id,
      number: row.number,
      name: client.name,
      codeLetters: client.codeLetters,
      pickupId: pickup.id,
      pickedUpOn: pickup.pickedUpOn,
    });
  }
  return seeded;
}

export interface SeededListedItem extends SeededItem {
  /** The item's first listing (its eBay listing unless eBay was not asked for). */
  listingId: string;
  /** Each marketplace's listing, confirmed active there. */
  listings: Partial<Record<Marketplace, string>>;
}

/**
 * A ready item (`createReadyItem`) published on each marketplace through the API and the
 * worker, as the listing flow publishes it; unless `wait` is false, waits until every
 * marketplace confirmed it active (by read-back). A marketplace that runs on the phone confirms
 * only once the app has run its publish.
 */
export async function createListedItem(
  api: StackApi,
  details: Record<string, unknown> = {},
  marketplaces: readonly Marketplace[] = ['ebay'],
  options: { wait?: boolean; timeoutMs?: number } = {},
): Promise<SeededListedItem> {
  const timeoutMs = options.timeoutMs ?? 240_000;
  const item = await createReadyItem(api, details);
  const merged = { ...READY_ITEM_DETAILS, ...details };
  const listed = await Promise.all(
    marketplaces.map(async (marketplace) => {
      const listing = await call<{ id: string }>(api, 'POST', `/v1/items/${item.id}/listings`, {
        marketplace,
        variant: {
          title: merged.title,
          description: merged.description,
          price: merged.listPrice,
        },
      });
      await call(api, 'POST', `/v1/listings/${listing.id}/publish`);
      return [marketplace, listing.id] as const;
    }),
  );
  const deadline = Date.now() + timeoutMs;
  for (const [marketplace, listingId] of options.wait === false ? [] : listed) {
    for (;;) {
      const current = await call<{ latestOperation?: { status: string; error?: unknown } }>(
        api,
        'GET',
        `/v1/listings/${listingId}`,
      );
      const status = current.latestOperation?.status;
      if (status === 'succeeded') break;
      if (status === 'failed' || status === 'needs_user_action') {
        throw new Error(
          `publishing the seeded item on ${marketplace} ended ${status}: ${JSON.stringify(current.latestOperation)}`,
        );
      }
      if (Date.now() > deadline) {
        throw new Error(`the seeded item was not published on ${marketplace} in time`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  const listings = Object.fromEntries(listed) as Partial<Record<Marketplace, string>>;
  const first = listed[0];
  if (first === undefined) throw new Error('no marketplace to list on');
  return { ...item, listingId: first[1], listings };
}

/**
 * A ready item with a Depop listing that is being published: the publish is only queued, for
 * the phone that runs Depop to take (docs/features/phone-execution.md), so nothing waits for it.
 */
export async function createQueuedDepopListing(
  api: StackApi,
  details: Record<string, unknown> = {},
  timeoutMs = 30_000,
): Promise<SeededListedItem> {
  const item = await createReadyItem(api, details, timeoutMs);
  const merged = { ...READY_ITEM_DETAILS, ...details };
  const listing = await call<{ id: string }>(api, 'POST', `/v1/items/${item.id}/listings`, {
    marketplace: 'depop',
    variant: {
      title: merged.title,
      description: merged.description,
      price: merged.listPrice,
    },
  });
  await call(api, 'POST', `/v1/listings/${listing.id}/publish`);
  return { ...item, listingId: listing.id, listings: { depop: listing.id } };
}

/** An 800 x 600 JPEG of one color. */
async function jpeg(red: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: red, g: 90, b: 140 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer(),
  );
}

/**
 * Records a sale of `item` on eBay an hour ago, shipping by tomorrow, with the item kept in bin
 * `B-12`: what a Today "ship" card shows. Written to the database directly, standing in for an
 * eBay order notification (a seller's own "Mark as sold" has no ship-by date or bin); the item
 * is `sold`, as it is once a sale's delist run (here: nothing else to delist) completes.
 */
export async function recordSoldItem(
  db: Db,
  item: SeededItem,
): Promise<SeededItem & { saleId: string; saleItemId: string }> {
  return db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom('inventory_item')
      .select(['account_id', 'list_price_cents'])
      .where('id', '=', item.id)
      .executeTakeFirstOrThrow();
    const location = await trx
      .insertInto('storage_location')
      .values({ account_id: row.account_id, code: 'B-12', label: 'Garage shelf 3' })
      .onConflict((conflict) =>
        conflict.columns(['account_id', 'code']).doUpdateSet({ label: 'Garage shelf 3' }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .updateTable('inventory_item')
      .set({ status: 'sold', storage_location_id: location.id })
      .where('id', '=', item.id)
      .execute();
    const now = Date.now();
    const sale = await trx
      .insertInto('sale')
      .values({
        account_id: row.account_id,
        marketplace: 'ebay',
        external_order_id: `e2e-${randomUUID()}`,
        sold_at: new Date(now - 60 * 60_000),
        ship_by: new Date(now + 24 * 60 * 60_000),
        detection_source: 'webhook',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const line = await trx
      .insertInto('sale_item')
      .values({
        account_id: row.account_id,
        sale_id: sale.id,
        marketplace: 'ebay',
        item_id: item.id,
        sale_price_cents: row.list_price_cents ?? 4500,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { ...item, saleId: sale.id, saleItemId: line.id };
  });
}

/**
 * The last pair of pack labels this stack handed out (`packLabels`), from a random start so a
 * stack started again on the same database doesn't hand out the same ones.
 */
let packLabelPairs = Math.floor(Math.random() * 900_000);

/**
 * Two USPS tracking numbers no other seed of this stack has: the double-print fixtures' shape
 * and last four digits (`8490` and `0001`, which the screens show), with a number of their own in
 * the middle. A label packed in one test then never reads as already used in the next one, nor in
 * a retry of the same test.
 */
export function packLabels(): [string, string] {
  packLabelPairs += 1;
  const middle = String(packLabelPairs % 1_000_000).padStart(6, '0');
  return [`940011189922${middle}8490`, `940011189922${middle}0001`];
}

/**
 * Pack check's to-ship list for the UI tests (docs/features/pack-check.md): Pack check on, and
 * two sold items whose labels Listora read from the marketplace, order A's and order B's
 * (`labels`, from `packLabels`), with the buyers' first names. Order A's page names its label's
 * file (an invented URL: the UI tests' scripted printing stands in for the download), so it
 * prints with its sticker; order B's prints on the marketplace.
 */
export async function seedPackOrders(
  db: Db,
  items: readonly [SeededItem, SeededItem],
  labels: readonly [string, string],
): Promise<(SeededItem & { saleId: string; trackingNumber: string })[]> {
  const seeded = [];
  for (const [index, item] of items.entries()) {
    const sold = await recordSoldItem(db, item);
    const tracking = labels[index] ?? '';
    const sale = await db
      .selectFrom('sale')
      .select('account_id')
      .where('id', '=', sold.saleId)
      .executeTakeFirstOrThrow();
    await db
      .insertInto('pack_check_setting')
      .values({ account_id: sale.account_id, enabled: true })
      .onConflict((conflict) => conflict.column('account_id').doUpdateSet({ enabled: true }))
      .execute();
    await db
      .insertInto('sale_label')
      .values({
        account_id: sale.account_id,
        sale_id: sold.saleId,
        tracking_number: tracking,
        carrier: 'usps',
        source: 'marketplace',
        buyer_first_name: index === 0 ? 'Sarah' : 'Maya',
        read_status: 'read',
        read_at: new Date(),
        label_file_url: index === 0 ? `https://labels.listora.invalid/e2e/${tracking}.pdf` : null,
      })
      .execute();
    seeded.push({ ...item, saleId: sold.saleId, trackingNumber: tracking });
  }
  return seeded;
}

// The consignment build's later pieces each add their seeds inside their own slot below,
// between its two lines (docs/features/clients.md).
// Slot: pickups and the 90-day clock (piece P2)

export interface SeededGiveBack {
  /** Jane Roe, whose pickup of `pickedUpOn` is past its 90 days. */
  client: SeededClient;
  /** An item of that pickup that is live on the marketplaces asked for. */
  listed: SeededListedItem;
  /** An item of that pickup that was never listed. */
  unlisted: SeededItem;
}

/**
 * A Give back list to work through (docs/features/pickups.md): the invented clients, Jane Roe's
 * pickup dated `daysAgo` days back (91 by default, so its 90 days ended whatever the device's
 * time zone), and two of her items that came in it: one published on `marketplaces` through the
 * API and the worker, and one never listed. Each call adds two more items to the same pickup.
 */
export async function seedGiveBack(
  api: StackApi,
  marketplaces: readonly Marketplace[] = ['ebay'],
  daysAgo = 91,
): Promise<SeededGiveBack> {
  const pickedUpOn = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
  const [client] = await seedClients(api, pickedUpOn);
  if (client === undefined) throw new Error('no client was seeded');
  const owner = { ownership: 'client', clientId: client.id, pickupId: client.pickupId } as const;
  // Listed first as the seller's own stock, then moved to the client with the next code: a
  // listing already posted keeps the line it went up with.
  const listed = await createListedItem(api, { title: 'Madewell Denim Jacket' }, marketplaces);
  const moved = await call<{ data: { clientCode?: string }[] }>(api, 'POST', '/v1/item-owners', {
    itemIds: [listed.id],
    owner,
    assignCodes: true,
  });
  const clientCode = moved.data[0]?.clientCode;
  const unlisted = await createReadyItem(api, { title: 'J.Crew Wool Sweater' }, undefined, owner);
  return {
    client,
    listed: { ...listed, ...(clientCode === undefined ? {} : { clientCode }) },
    unlisted,
  };
}

/** A listing as the API shows it now: its status and the label of its honest status. */
export async function listingStatus(
  api: StackApi,
  listingId: string,
): Promise<{ status: string; label: string }> {
  const listing = await call<{ status: string; statusDisplay: { label: string } }>(
    api,
    'GET',
    `/v1/listings/${listingId}`,
  );
  return { status: listing.status, label: listing.statusDisplay.label };
}
// (end of the pickups slot)

//
//

// Slot: money, the split and statements (pieces P5a and P5b)

export interface SeededClientSale {
  client: { id: string; number: number; name: string; codeLetters: string };
  item: SeededItem;
  saleId: string;
  /** What the item sold for, in cents. */
  salePriceCents: number;
}

/**
 * A client's item that sold today, for the money screens (docs/features/consignment.md): a
 * client of its own (an invented person, with letters no other seed uses, so its statement
 * holds this sale alone whatever else the stack has seen), one ready item of theirs with its
 * code, and that item marked as sold on Poshmark for $100.00 through the API, as "Mark as sold"
 * does. Poshmark reports no fees, so the sale's fees are the fee table's estimate: the split is
 * estimated, and the statement cannot be marked paid until the site's payout is typed.
 */
export async function seedClientSale(api: StackApi): Promise<SeededClientSale> {
  const client = await createSeedClient(api);
  const item = await createReadyItem(
    api,
    {
      title: 'Linen Blend Blazer',
      brand: 'Everlane',
      department: 'women',
      category: 'clothing/outerwear/blazers',
      sizeLabel: 'M',
      colors: ['beige'],
      listPrice: { amountCents: CLIENT_SALE_PRICE_CENTS, currency: 'USD' },
      // A client's item cost the seller nothing.
      cost: undefined,
      purchaseSource: undefined,
    },
    undefined,
    { ownership: 'client', clientId: client.id },
  );
  const sale = await call<{ id: string }>(api, 'POST', '/v1/sales', {
    marketplace: 'poshmark',
    items: [
      { itemId: item.id, salePrice: { amountCents: CLIENT_SALE_PRICE_CENTS, currency: 'USD' } },
    ],
  });
  return { client, item, saleId: sale.id, salePriceCents: CLIENT_SALE_PRICE_CENTS };
}

const CLIENT_SALE_PRICE_CENTS = 100_00;

/** A client named Mo Vance with letters of their own: `Q` and two more, tried until free. */
async function createSeedClient(api: StackApi): Promise<SeededClientSale['client']> {
  const taken = new Set(
    (await call<{ data: { codeLetters: string }[] }>(api, 'GET', '/v1/clients')).data.map(
      (client) => client.codeLetters,
    ),
  );
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  let codeLetters = `Q${letter()}${letter()}`;
  while (taken.has(codeLetters)) codeLetters = `Q${letter()}${letter()}`;
  const created = await call<{ id: string; number: number }>(api, 'POST', '/v1/clients', {
    name: 'Mo Vance',
    codeLetters,
    color: 'violet',
    email: 'mo.vance@example.com',
    updateCadence: 'before_payday',
    payoutMethod: { label: 'Venmo', handle: '@mo-vance' },
  });
  return { id: created.id, number: created.number, name: 'Mo Vance', codeLetters };
}
// (end of the consignment slot)

//
//

// Slot: backups (piece P6)
// (end of the backups slot)

//
//

// Slot: client updates (piece P7)

export interface SeededClientUpdate {
  client: { id: string; number: number; name: string; codeLetters: string };
  phone: string;
  email: string;
  /** The item that sold, by its title. */
  soldTitle: string;
}

/**
 * A client who is due their weekly update, for the client updates screens
 * (docs/features/client-updates.md): a client of its own (an invented person, with letters no
 * other seed uses), reachable by text and by email, whose last update went out by text ten
 * days ago, so the next has been due for three; a pickup from 80 days ago with two ready items
 * that go back in ten days; and a third item of that pickup marked as sold on Poshmark for
 * $100.00, whose fees are an estimate, so the update writes the client's share as "about".
 */
export async function seedClientUpdate(api: StackApi, db: Db): Promise<SeededClientUpdate> {
  const taken = new Set(
    (await call<{ data: { codeLetters: string }[] }>(api, 'GET', '/v1/clients')).data.map(
      (client) => client.codeLetters,
    ),
  );
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  let codeLetters = `W${letter()}${letter()}`;
  while (taken.has(codeLetters)) codeLetters = `W${letter()}${letter()}`;
  const created = await call<{ id: string; number: number }>(api, 'POST', '/v1/clients', {
    name: UPDATE_CLIENT.name,
    codeLetters,
    color: 'cobalt',
    phone: UPDATE_CLIENT.phone,
    email: UPDATE_CLIENT.email,
    updateCadence: 'weekly',
    payoutMethod: { label: 'Venmo', handle: '@dana-park' },
  });
  // The last update went out ten days ago, as the sent log keeps it.
  const { account_id: accountId } = await db
    .selectFrom('client')
    .select('account_id')
    .where('id', '=', created.id)
    .executeTakeFirstOrThrow();
  await db
    .insertInto('client_update_sent')
    .values({
      account_id: accountId,
      client_id: created.id,
      sent_on: daysAgo(10),
      via: 'text',
    })
    .execute();
  const pickup = await call<{ id: string }>(api, 'POST', `/v1/clients/${created.id}/pickups`, {
    pickedUpOn: daysAgo(80),
  });
  const owner = { ownership: 'client', clientId: created.id, pickupId: pickup.id } as const;
  // A client's item cost the seller nothing.
  const free = { cost: undefined, purchaseSource: undefined };
  const price = { amountCents: 100_00, currency: 'USD' };
  const sold = await createReadyItem(
    api,
    { ...free, title: UPDATE_CLIENT.soldTitle, listPrice: price },
    undefined,
    owner,
  );
  for (const title of ['Corduroy Overshirt', 'Pleated Midi Skirt']) {
    await createReadyItem(api, { ...free, title }, undefined, owner);
  }
  await call(api, 'POST', '/v1/sales', {
    marketplace: 'poshmark',
    items: [{ itemId: sold.id, salePrice: price }],
  });
  return {
    client: { id: created.id, number: created.number, name: UPDATE_CLIENT.name, codeLetters },
    phone: UPDATE_CLIENT.phone,
    email: UPDATE_CLIENT.email,
    soldTitle: UPDATE_CLIENT.soldTitle,
  };
}

/** The day `days` before today, in UTC. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

const UPDATE_CLIENT = {
  name: 'Dana Park',
  phone: '+1 555 010 0142',
  email: 'dana.park@example.com',
  soldTitle: 'Quilted Chore Jacket',
};
// (end of the client updates slot)
