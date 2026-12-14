/**
 * Test-only helpers: a copy in the copy script's own format, made up at test time, so no real
 * seller's record is ever in the repository. Every id is random, so two tests never share a
 * row, and every name and number is invented.
 */
import { randomUUID } from 'node:crypto';

import type { Db } from '@listora/db';
import type { ObjectStorage } from '@listora/storage';
import sharp from 'sharp';

import { photoFile } from './copy.ts';
import { sha256Hex, stagingPrefix } from './source.ts';
import type { CopySource } from './source.ts';

const usd = (amountCents: number): { amountCents: number; currency: 'USD' } => ({
  amountCents,
  currency: 'USD',
});
const json = (value: unknown): Uint8Array => Buffer.from(JSON.stringify(value));

/** A JPEG with some structure (a gradient), of exactly this size. */
async function jpeg(width: number, height: number, seed: number): Promise<Uint8Array> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3;
      pixels[at] = (x * 255) / width;
      pixels[at + 1] = (y * 255) / height;
      pixels[at + 2] = (seed * 37 + ((x >> 5) ^ (y >> 5)) * 16) % 256;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 70 })
    .toBuffer();
}

export interface InventedPhoto {
  id: string;
  itemId: string;
  position: number;
  /** The size the old server recorded, and the size of the file in the copy. */
  recorded: { width: number; height: number };
  file: { width: number; height: number };
}

/** What an invented copy holds, for a test to check the loaded account against. */
export interface InventedCopy {
  files: Map<string, Uint8Array>;
  /** SHA-256 of its manifest. */
  manifestSha256: string;
  itemIds: string[];
  /** The item with every detail, three photos, a bin, and two listings. */
  fullItemId: string;
  /** The items of the haul, in the order their costs put them. */
  haulItemIds: string[];
  haulId: string;
  binId: string;
  listingIds: string[];
  /** A live Depop listing with its text, and the marketplace's id for it. */
  liveListing: { id: string; itemId: string; externalListingId: string };
  saleIds: string[];
  /** The order number of the shipped Depop sale. */
  shippedOrder: { saleId: string; externalOrderId: string };
  photos: InventedPhoto[];
  skuPrefix: string;
  /** The highest code number the copy uses. */
  highestSkuNumber: number;
}

export interface InventOptions {
  /** Rows per page of the copied lists (default 3, so every list has more than one page). */
  pageSize?: number;
  /** Changes the copy before its manifest and checksums are written. */
  alter?: (files: Map<string, Uint8Array>) => void;
}

/**
 * A whole copy: 8 items (listed, ready, sold, shipped), 6 photos, 6 listings on three
 * marketplaces, 4 sales (a shipped one with its real fee, a detected one with an estimated
 * fee, a bundle read from sales history, a canceled one), a haul whose total leaves a cent
 * over, two bins, two expenses, and every setting.
 */
export async function inventCopy(options: InventOptions = {}): Promise<InventedCopy> {
  const pageSize = options.pageSize ?? 3;
  const files = new Map<string, Uint8Array>();
  const id = (): string => randomUUID();
  const at = (day: number, hour = 12): string =>
    new Date(Date.UTC(2026, 9, day, hour, 0, 0)).toISOString();
  const sku = (n: number): string => `IV-${String(n).padStart(6, '0')}`;

  const itemIds = Array.from({ length: 8 }, id);
  const [
    full = '',
    hauled1 = '',
    hauled2 = '',
    hauled3 = '',
    drafted = '',
    bundle1 = '',
    bundle2 = '',
    relisted = '',
  ] = itemIds;
  const haulId = id();
  const binId = id();
  const otherBinId = id();

  // Photos: one that was larger than the listing size on the old server, the rest as they were.
  const photos: InventedPhoto[] = [];
  const photoRecords = new Map<string, unknown[]>();
  const addPhoto = async (
    itemId: string,
    position: number,
    role: string,
    recorded: { width: number; height: number },
    file: { width: number; height: number },
    ocrLines: unknown[] = [],
  ): Promise<void> => {
    const photoId = id();
    files.set(photoFile(itemId, photoId, position), await jpeg(file.width, file.height, position));
    photos.push({ id: photoId, itemId, position, recorded, file });
    photoRecords.set(itemId, [
      ...(photoRecords.get(itemId) ?? []),
      {
        id: photoId,
        itemId,
        position,
        role,
        status: 'ready',
        width: recorded.width,
        height: recorded.height,
        sha256: sha256Hex(Buffer.from(`as uploaded ${photoId}`)),
        ocrLines,
        barcodes: [],
        urls: {
          listing: `http://127.0.0.1:3000/storage/public/${photoId}/listing.jpg`,
          thumbnail: `http://127.0.0.1:3000/storage/public/${photoId}/thumbnail.jpg`,
        },
        createdAt: at(1),
      },
    ]);
  };
  const small = { width: 320, height: 240 };
  await addPhoto(full, 0, 'front', { width: 2400, height: 1800 }, { width: 1600, height: 1200 });
  await addPhoto(full, 1, 'back', small, small);
  await addPhoto(full, 2, 'tag', small, small, [{ text: 'INVENTED LABEL', confidence: 0.9 }]);
  await addPhoto(hauled1, 0, 'front', small, small);
  await addPhoto(hauled2, 0, 'front', { width: 240, height: 320 }, { width: 240, height: 320 });
  await addPhoto(drafted, 0, 'detail', small, small);

  // Listings.
  const listing = (
    itemId: string,
    marketplace: string,
    status: string,
    more: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id: id(),
    itemId,
    marketplace,
    mode: 'automation',
    status,
    statusDisplay: { tone: 'neutral', label: 'Invented label' },
    availableActions: [],
    createdAt: at(2),
    updatedAt: at(3),
    ...more,
  });
  const externalListingId = `inv-${randomUUID().slice(0, 13)}`;
  const variant = {
    title: 'Invented wool coat, size M',
    description: 'An invented coat for a test.\n\nSKU: IV-000001',
    price: usd(48_00),
    categoryRef: 'invented/coats',
    condition: 'pre_owned_good',
  };
  const live = listing(full, 'depop', 'active', {
    externalListingId,
    externalUrl: `https://depop.example/products/${externalListingId}`,
    variant,
    listedAt: at(2),
    lastVerifiedAt: at(9),
    verification: { method: 'marketplace_api', verifiedAt: at(9) },
  });
  const linked = listing(full, 'poshmark', 'active', {
    externalListingId: `inv-${randomUUID().slice(0, 13)}`,
    externalUrl: 'https://poshmark.example/listing/invented',
    listedAt: at(2),
  });
  const soldListing = listing(hauled1, 'depop', 'sold', {
    externalListingId: `inv-${randomUUID().slice(0, 13)}`,
    variant: { ...variant, price: usd(30_00) },
    listedAt: at(2),
    endedAt: at(5),
  });
  const detectedListing = listing(hauled2, 'poshmark', 'sold', {
    externalListingId: `inv-${randomUUID().slice(0, 13)}`,
    listedAt: at(2),
  });
  const draft = listing(drafted, 'vinted', 'draft', {
    variant: { title: 'Invented scarf', description: 'An invented scarf.', price: usd(12_00) },
  });
  const assisted = listing(relisted, 'depop', 'active', {
    externalListingId: `inv-${randomUUID().slice(0, 13)}`,
    listedAt: at(4),
    verification: { method: 'user_confirmation', verifiedAt: at(4) },
  });
  const listings = [live, linked, soldListing, detectedListing, draft, assisted];
  const listingId = (row: Record<string, unknown>): string => String(row['id']);

  // Sales.
  const shippedOrderId = `INV-ORDER-${randomUUID().slice(0, 8)}`;
  const sale = (
    marketplace: string,
    status: string,
    detectionSource: string,
    items: Record<string, unknown>[],
    more: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id: id(),
    marketplace,
    externalOrderId: `INV-ORDER-${randomUUID().slice(0, 8)}`,
    soldAt: at(5),
    status,
    detectionSource,
    shippingCharged: usd(0),
    salePrice: usd(0),
    items,
    availableActions: [],
    isDoubleSale: false,
    delistRuns: [],
    doubleSales: [],
    createdAt: at(5),
    updatedAt: at(6),
    ...more,
  });
  const sold = (itemId: string, priceCents: number, more: Record<string, unknown> = {}) => ({
    itemId,
    sku: 'IV-000000',
    title: 'Invented item',
    salePrice: usd(priceCents),
    ...more,
  });
  const shipped = sale(
    'depop',
    'shipped',
    'poll',
    [sold(hauled1, 30_00, { listingId: listingId(soldListing) })],
    {
      externalOrderId: shippedOrderId,
      shippingCharged: usd(5_25),
      shippingCost: usd(4_10),
      confirmedAt: at(5, 13),
      shippedAt: at(6),
      fees: [
        {
          type: 'marketplace',
          amount: usd(3_45),
          source: 'actual',
          description: 'Invented marketplace fee',
        },
      ],
      feesEstimated: false,
      delistRuns: [{ id: id(), itemId: hauled1, status: 'completed', startedAt: at(5) }],
    },
  );
  const detected = sale(
    'poshmark',
    'detected',
    'poll',
    [sold(hauled2, 22_00, { listingId: listingId(detectedListing) })],
    {
      shipBy: at(8),
      fees: [
        {
          type: 'marketplace',
          amount: usd(4_40),
          source: 'estimated',
          description: 'Invented estimated fee',
          feeTableVersion: 'invented-2026-10',
        },
      ],
      feesEstimated: true,
    },
  );
  const bundle = sale(
    'poshmark',
    'shipped',
    'history',
    [sold(bundle1, 18_00), sold(bundle2, 9_50)],
    {
      shippingCharged: usd(7_00),
      shippedAt: at(6),
    },
  );
  const canceled = sale(
    'depop',
    'canceled',
    'poll',
    [
      sold(relisted, 15_00, {
        listingId: listingId(assisted),
        relist: { decision: 'relisted', options: [], decidedAt: at(7) },
      }),
    ],
    { canceledAt: at(7), shippingCharged: usd(3_00) },
  );
  const sales = [shipped, detected, bundle, canceled];

  // Items.
  const haulView = {
    id: haulId,
    total: usd(10_01),
    itemCount: 4,
    itemsAdded: 3,
    eachCost: usd(2_50),
    purchaseDate: '2026-09-28',
    purchaseSource: 'Invented thrift store',
    createdAt: at(1),
    updatedAt: at(1),
  };
  const item = (
    itemId: string,
    n: number,
    status: string,
    details: Record<string, unknown>,
    more: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id: itemId,
    sku: sku(n),
    status,
    version: 3,
    details: {
      title: `Invented item ${String(n)}`,
      listPrice: usd(20_00),
      quantity: 1,
      ...details,
    },
    fieldProvenance: { title: 'user', listPrice: 'user' },
    ownership: 'unsorted',
    photos: photoRecords.get(itemId) ?? [],
    listings: listings.filter((row) => row['itemId'] === itemId),
    createdAt: at(1, n),
    updatedAt: at(4, n),
    ...more,
  });
  const items = [
    item(
      full,
      1,
      'listed',
      {
        title: 'Invented wool coat',
        description: 'An invented coat, described for a test.',
        brand: 'Northwind',
        productName: 'Harbor coat',
        styleNumber: 'NW-1042',
        rnNumber: '12345',
        upc: '012345678905',
        department: 'women',
        category: 'clothing/outerwear/coats',
        sizeLabel: 'M',
        sizeSystem: 'letter',
        pattern: 'solid',
        condition: 'pre_owned_good',
        conditionNotes: 'An invented note about wear.',
        purchaseDate: '2026-09-20',
        purchaseSource: 'Invented estate sale',
        colors: ['navy', 'cream'],
        materials: ['wool'],
        flaws: ['loose button'],
        keywords: ['invented', 'coat'],
        measurements: [
          { name: 'chest', value: 21.5, unit: 'in' },
          { name: 'length', value: 30, unit: 'in' },
        ],
        listPrice: usd(48_00),
        floorPrice: usd(30_00),
        cost: usd(6_00),
        quantity: 1,
        acceptedAnalysisId: id(),
      },
      {
        fieldProvenance: { title: 'ai', brand: 'ocr', listPrice: 'user', acceptedAnalysisId: 'ai' },
        storageLocation: { id: binId, code: 'B-1', label: 'Invented shelf' },
      },
    ),
    // The haul's three items: $10.01 over 4 leaves a cent for the first to join.
    item(hauled1, 2, 'shipped', { cost: usd(2_51) }, { haul: haulView }),
    item(hauled2, 3, 'sold', { cost: usd(2_50) }, { haul: haulView }),
    item(hauled3, 4, 'ready', { cost: usd(2_50) }, { haul: haulView }),
    item(drafted, 5, 'listed', { brand: 'Northwind' }),
    item(bundle1, 6, 'shipped', {}),
    item(bundle2, 7, 'shipped', {}),
    item(relisted, 8, 'listed', {}),
  ];

  // The copy's files.
  const paged = (dir: string, rows: unknown[]): void => {
    const count = Math.max(1, Math.ceil(rows.length / pageSize));
    for (let page = 0; page < count; page += 1) {
      const more = page + 1 < count;
      files.set(
        `${dir}/page-${String(page + 1).padStart(4, '0')}.json`,
        json({
          data: rows.slice(page * pageSize, (page + 1) * pageSize),
          ...(more ? { nextCursor: `invented-${String(page + 1)}` } : {}),
        }),
      );
    }
  };
  paged(
    'api/items/list',
    items.map((row) => ({ id: row['id'], sku: row['sku'], status: row['status'] })),
  );
  for (const row of items) {
    files.set(`api/items/detail/${String(row['id'])}.json`, json(row));
    files.set(
      `api/items/refresh/${String(row['id'])}.json`,
      json({
        accountCadence: 'custom',
        ...(row['id'] === drafted ? { cadence: 'off' } : {}),
        ...(row['id'] === full ? { cadence: 'daily' } : {}),
      }),
    );
  }
  paged('api/listings/list', listings);
  paged('api/sales/list', sales);
  paged('api/hauls/list', [haulView]);
  files.set(
    'api/storage-locations/list.json',
    json({
      data: [
        {
          id: binId,
          code: 'B-1',
          label: 'Invented shelf',
          itemCount: 1,
          createdAt: at(1),
          updatedAt: at(1),
        },
        { id: otherBinId, code: 'B-2', itemCount: 0, createdAt: at(1), updatedAt: at(1) },
      ],
      nextCode: 'B-3',
    }),
  );
  files.set('api/expenses/2025.json', json({ year: 2025, expenses: [] }));
  files.set(
    'api/expenses/2026.json',
    json({
      year: 2026,
      expenses: [
        {
          id: id(),
          incurredOn: '2026-10-02',
          category: 'supplies',
          description: 'Invented poly mailers',
          amount: usd(18_40),
          createdAt: at(2),
        },
        { id: id(), incurredOn: '2026-10-03', category: 'mileage', miles: 14, createdAt: at(3) },
      ],
    }),
  );
  files.set(
    'api/reports/mileage-rate-2025.json',
    json({ year: 2025, setBySeller: false, tenthCentsPerMile: 700, irsTenthCentsPerMile: 700 }),
  );
  files.set(
    'api/reports/mileage-rate-2026.json',
    json({ year: 2026, setBySeller: true, tenthCentsPerMile: 655, irsTenthCentsPerMile: 700 }),
  );
  files.set(
    'api/profile.json',
    json({
      email: 'invented.seller@example.com',
      displayName: 'Invented Seller',
      businessName: 'Invented Closet',
    }),
  );
  files.set(
    'api/description-style.json',
    json({
      depop: 'Write three short invented sentences, then the size.',
      depopIsDefault: false,
      layouts: [],
    }),
  );
  files.set(
    'api/settings/today-settings.json',
    json({ enabled: true, time: '07:30', timeZone: 'America/New_York' }),
  );
  files.set(
    'api/settings/listing-refresh-settings.json',
    json({
      cadence: 'custom',
      customHours: 48,
      quietWindow: { start: '22:00', end: '07:00' },
      timeZone: 'America/New_York',
      relistToRefresh: true,
    }),
  );
  files.set('api/settings/pack-check-settings.json', json({ enabled: true }));
  files.set(
    'api/settings/sourcing-cost.json',
    json({
      mode: 'store',
      binsPricePerPound: usd(1_99),
      storeItemPrice: usd(4_00),
      isDefault: false,
    }),
  );
  files.set(
    'api/settings/price-drops.json',
    json({
      rules: [
        {
          id: id(),
          scope: 'item',
          itemId: full,
          percent: 10,
          afterDays: 14,
          floor: usd(30_00),
          enabled: true,
          armedAt: at(3),
          liveListings: 2,
        },
        {
          id: id(),
          scope: 'brand',
          brand: 'Northwind',
          percent: 15,
          afterDays: 30,
          floor: usd(10_00),
          enabled: false,
          armedAt: at(3),
          liveListings: 1,
        },
      ],
      planned: [],
    }),
  );
  // The old server's own total of the sales that stand: three sales, four items.
  files.set(
    'api/reports/sales-summary.json',
    json({
      firstSoldAt: at(5),
      total: {
        salesCount: 3,
        itemsSold: 4,
        revenue: usd(30_00 + 5_25 + 22_00 + 18_00 + 9_50 + 7_00),
      },
      marketplaces: [],
    }),
  );
  // Working state the import leaves in the copy.
  files.set('api/tasks/list/page-0001.json', json({ data: [{ id: id(), kind: 'list_manually' }] }));

  options.alter?.(files);

  const photoPaths = [...files.keys()].filter((path) => path.startsWith('photos/'));
  const listed = [...files.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, bytes]) => ({ path, bytes: bytes.byteLength, sha256: sha256Hex(bytes) }));
  const manifest = json({
    what: 'An invented copy for tests.',
    counts: {
      items: items.length,
      photos: photoPaths.length,
      sales: sales.length,
      saleItems: 5,
      saleFeeLines: 2,
      listings: listings.length,
      hauls: 1,
      storageLocations: 2,
      expenses: 2,
      tasks: 1,
      operations: 3,
      offers: 0,
      sourcingRuns: 0,
      analyses: 1,
      itemActivityEntries: 12,
      packagePhotos: 0,
    },
    photos: {
      onDisk: photoPaths.length,
      bytes: photoPaths.reduce((total, path) => total + (files.get(path)?.byteLength ?? 0), 0),
    },
    allChecksPass: true,
    files: listed,
  });
  files.set('manifest.json', manifest);
  files.set(
    'SHA256SUMS',
    Buffer.from(
      [...listed, { path: 'manifest.json', sha256: sha256Hex(manifest) }]
        .map((file) => `${file.sha256}  ${file.path}\n`)
        .join(''),
    ),
  );

  return {
    files,
    manifestSha256: sha256Hex(manifest),
    itemIds,
    fullItemId: full,
    haulItemIds: [hauled1, hauled2, hauled3],
    haulId,
    binId,
    listingIds: listings.map(listingId),
    liveListing: { id: listingId(live), itemId: full, externalListingId },
    saleIds: sales.map((row) => String(row['id'])),
    shippedOrder: { saleId: String(shipped['id']), externalOrderId: shippedOrderId },
    photos,
    skuPrefix: 'IV',
    highestSkuNumber: 8,
  };
}

/** A copy held in memory, read like one staged anywhere. */
export function memorySource(files: ReadonlyMap<string, Uint8Array>): CopySource {
  return { read: (path) => Promise.resolve(files.get(path)) };
}

/** Puts a copy's files under a run's staging prefix, as `aws s3 sync` does in AWS. */
export async function stageCopy(
  storage: ObjectStorage,
  runId: string,
  files: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  const prefix = stagingPrefix(runId);
  for (const [path, bytes] of files) {
    await storage.put(`${prefix}${path}`, bytes, {
      contentType: path.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream',
    });
  }
}

/** A run id no other test uses. */
export function inventRunId(): string {
  return `test-${randomUUID()}`;
}

/** An account as a person's first sign-in leaves it: an owner and nothing else. */
export async function createEmptyAccount(db: Db): Promise<{ accountId: string; userId: string }> {
  const email = `import.${randomUUID()}@example.com`;
  return db.transaction().execute(async (trx) => {
    const user = await trx
      .insertInto('app_user')
      .values({ auth_provider: 'dev', auth_subject: email, email })
      .returning('id')
      .executeTakeFirstOrThrow();
    const account = await trx
      .insertInto('account')
      .values({ name: email, sku_prefix: 'ZZ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('membership')
      .values({ account_id: account.id, user_id: user.id, role: 'owner' })
      .execute();
    return { accountId: account.id, userId: user.id };
  });
}
