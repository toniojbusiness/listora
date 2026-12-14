/**
 * What a copy would load, and every reason one is not loaded
 * (docs/features/account-import.md, Checks). The copy is invented at test time.
 */
import { describe, expect, it } from 'vitest';

import { parseCopy } from './copy.ts';
import { CopyFormatError } from './json.ts';
import { listingImageSize, planImport } from './plan.ts';
import type { ImportPlan } from './plan.ts';
import { jpegSize, sha256Hex, verifyCopy } from './source.ts';
import { inventCopy, memorySource } from './testing.ts';
import type { InventOptions } from './testing.ts';

type Files = Map<string, Uint8Array>;

/** Rewrites one JSON file of the copy before its manifest and checksums are written. */
function edit(files: Files, path: string, change: (value: Record<string, unknown>) => void): void {
  const bytes = files.get(path);
  if (bytes === undefined) throw new Error(`the invented copy has no ${path}`);
  const value = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<string, unknown>;
  change(value);
  files.set(path, Buffer.from(JSON.stringify(value)));
}

const firstPath = (files: Files, prefix: string): string => {
  const path = [...files.keys()].sort().find((candidate) => candidate.startsWith(prefix));
  if (path === undefined) throw new Error(`the invented copy has nothing under ${prefix}`);
  return path;
};

async function plan(options: InventOptions = {}): Promise<ImportPlan> {
  const invented = await inventCopy(options);
  return planImport(parseCopy(await verifyCopy(memorySource(invented.files))));
}

describe('the plan of a copy', () => {
  it('counts every kind next to the manifest, and has no problem for a whole copy', async () => {
    const whole = await plan();
    expect(whole.problems).toEqual([]);
    expect(whole.numbers.counts).toEqual({
      items: 8,
      photos: 6,
      listings: 6,
      sales: 4,
      saleItems: 5,
      feeLines: 2,
      hauls: 1,
      storageLocations: 2,
      expenses: 2,
      priceDropRules: 2,
    });
    expect(whole.countChecks.every((check) => check.manifest === check.copy)).toBe(true);
    expect(whole.countChecks.map((check) => check.kind)).toEqual([
      'items',
      'photos',
      'listings',
      'sales',
      'sale items',
      'fee lines',
      'hauls',
      'storage locations',
      'expenses',
    ]);
  });

  it('adds up the money to the cent, and the sales that stand as the old server did', async () => {
    const { numbers } = await plan();
    expect(numbers.totals).toEqual({
      itemListPriceCents: 48_00 + 7 * 20_00,
      itemFloorPriceCents: 30_00,
      itemCostCents: 6_00 + 2_51 + 2_50 + 2_50,
      listingPriceCents: 48_00 + 30_00 + 12_00,
      salePriceCents: 30_00 + 22_00 + 18_00 + 9_50 + 15_00,
      shippingChargedCents: 5_25 + 7_00 + 3_00,
      shippingCostCents: 4_10,
      feeCents: 3_45 + 4_40,
      haulTotalCents: 10_01,
      expenseCents: 18_40,
      expenseMiles: 14,
    });
    // The canceled sale does not stand.
    expect(numbers.standing).toEqual({
      salesCount: 3,
      itemsSold: 4,
      revenueCents: 30_00 + 22_00 + 18_00 + 9_50 + 5_25 + 7_00,
    });
    expect(numbers.itemsByStatus).toEqual({ listed: 3, ready: 1, sold: 1, shipped: 3 });
    expect(numbers.listingsWithMarketplaceId).toBe(5);
    expect(numbers.itemsWithCost).toBe(4);
    expect(numbers.itemsInHauls).toBe(3);
  });

  it('takes the code prefix and the next free number from the codes', async () => {
    const whole = await plan();
    expect(whole.skuPrefix).toBe('IV');
    expect(whole.nextSkuNumber).toBe(9);
  });

  it('says which automation was on, since it arrives switched off', async () => {
    expect((await plan()).switchedOff).toEqual({
      listingRefresh: true,
      relistToRefresh: true,
      priceDropRules: 1,
      itemRefreshCadences: 1,
    });
  });

  it('says what is not loaded, with how many and why', async () => {
    const { notLoaded } = await plan();
    expect(notLoaded.map((entry) => [entry.kind, entry.count])).toEqual([
      ['item history lines', 12],
      ['marketplace actions', 3],
      ['delist runs', 1],
      ['tasks', 1],
      ['analyses', 1],
    ]);
    expect(notLoaded.every((entry) => entry.why.length > 0)).toBe(true);
  });

  it('reads every page of a list', async () => {
    expect((await plan({ pageSize: 1 })).numbers.counts).toMatchObject({ items: 8, sales: 4 });
    expect((await plan({ pageSize: 100 })).numbers.counts).toMatchObject({ items: 8, sales: 4 });
  });

  describe('is refused', () => {
    it('when a count differs from the manifest', async () => {
      const short = await plan({
        alter: (files) => {
          edit(files, 'api/sales/list/page-0001.json', (page) => {
            (page['data'] as unknown[]).pop();
          });
        },
      });
      expect(short.problems).toContain('sales: the manifest counts 4, the copy holds 3');
      expect(short.problems.some((text) => text.startsWith('sale items:'))).toBe(true);
    });

    it("when the sales do not add up to the old server's own summary", async () => {
      const off = await plan({
        alter: (files) => {
          edit(files, 'api/reports/sales-summary.json', (summary) => {
            (summary['total'] as { revenue: { amountCents: number } }).revenue.amountCents += 1;
          });
        },
      });
      expect(off.problems).toEqual([
        "the sales do not add up to the old server's own sales summary",
      ]);
    });

    it('when the copy says its own checks did not pass', async () => {
      const invented = await inventCopy();
      // The manifest is rewritten here, so its checksum is too.
      edit(invented.files, 'manifest.json', (manifest) => {
        manifest['allChecksPass'] = false;
      });
      const verified = await verifyCopy(memorySource(withSums(invented.files)));
      expect(planImport(parseCopy(verified)).problems).toContain(
        'the copy says its own checks did not all pass',
      );
    });

    it('when an item holds a detail the schema has no place for, naming it', async () => {
      const extra = await plan({
        alter: (files) => {
          edit(files, firstPath(files, 'api/items/detail/'), (item) => {
            (item['details'] as Record<string, unknown>)['season'] = 'an invented value';
          });
        },
      });
      expect(extra.problems).toEqual([
        'the items hold details the schema has no place for: season',
      ]);
    });

    it('when an item is archived, naming the field the copy lacks', async () => {
      const archived = await plan({
        alter: (files) => {
          edit(files, firstPath(files, 'api/items/detail/'), (item) => {
            item['status'] = 'archived';
          });
        },
      });
      expect(archived.problems).toEqual([
        '1 items are archived, and the copy does not hold inventory_item.pre_archive_status',
      ]);
    });

    it('when a listing or a sold item names a record the copy does not hold', async () => {
      const dangling = await plan({
        alter: (files) => {
          edit(files, 'api/listings/list/page-0001.json', (page) => {
            const [listing] = page['data'] as Record<string, unknown>[];
            if (listing) listing['itemId'] = '0190a000-0000-7000-8000-00000000dead';
          });
        },
      });
      expect(dangling.problems).toContain('1 listings name an item the copy does not hold');
    });

    it('when two items share a code, or the codes do not share one prefix', async () => {
      const mixed = await plan({
        alter: (files) => {
          const [first, second] = [...files.keys()]
            .filter((path) => path.startsWith('api/items/detail/'))
            .sort();
          edit(files, first ?? '', (item) => {
            item['sku'] = 'QQ-000042';
          });
          edit(files, second ?? '', (item) => {
            item['sku'] = 'QQ-000042';
          });
        },
      });
      expect(mixed.problems).toContain('1 items share a code with another');
      expect(mixed.problems).toContain('the items do not share one code prefix');
      expect(mixed.skuPrefix).toBeUndefined();
    });

    it('when a photo file is not the size its record says', async () => {
      const resized = await plan({
        alter: (files) => {
          for (const path of [...files.keys()].filter((key) => key.startsWith('api/items/'))) {
            if (!path.startsWith('api/items/detail/')) continue;
            edit(files, path, (item) => {
              for (const photo of item['photos'] as { width: number }[]) photo.width += 40;
            });
          }
        },
      });
      expect(resized.problems).toEqual([
        '6 photo files are not a whole JPEG of the size their record says',
      ]);
    });
  });

  it('never names a value of the copy in a problem', async () => {
    const broken = await plan({
      alter: (files) => {
        for (const path of [...files.keys()].filter((key) => key.startsWith('api/items/detail/'))) {
          edit(files, path, (item) => {
            item['sku'] = 'not a code';
            (item['details'] as Record<string, unknown>)['title'] = 'A SECRET TITLE';
          });
        }
      },
    });
    expect(broken.problems.length).toBeGreaterThan(0);
    expect(broken.problems.join(' ')).not.toMatch(/SECRET|not a code/);
  });
});

describe('a copy that is not one', () => {
  it('is refused when a record lacks what every record has, without naming a value', async () => {
    const invented = await inventCopy({
      alter: (files) => {
        edit(files, 'api/sales/list/page-0001.json', (page) => {
          const [sale] = page['data'] as Record<string, unknown>[];
          if (sale) sale['soldAt'] = 'A SECRET VALUE';
        });
      },
    });
    const verified = await verifyCopy(memorySource(invented.files));
    expect(() => parseCopy(verified)).toThrow(CopyFormatError);
    expect(() => parseCopy(verified)).toThrow('sale 1: soldAt is missing or not a timestamp');
  });

  it('is refused when money is not in USD', async () => {
    const invented = await inventCopy({
      alter: (files) => {
        edit(files, 'api/hauls/list/page-0001.json', (page) => {
          const [haul] = page['data'] as { total: { currency: string } }[];
          if (haul) haul.total.currency = 'EUR';
        });
      },
    });
    const verified = await verifyCopy(memorySource(invented.files));
    expect(() => parseCopy(verified)).toThrow(
      'haul 1: total is not in USD, the only currency kept',
    );
  });
});

describe('the listing image of a photo', () => {
  it('is the recorded size, 1,600 px on its long edge at most', () => {
    expect(listingImageSize({ width: 2400, height: 1800 })).toEqual({ width: 1600, height: 1200 });
    expect(listingImageSize({ width: 3024, height: 4032 })).toEqual({ width: 1200, height: 1600 });
    expect(listingImageSize({ width: 640, height: 480 })).toEqual({ width: 640, height: 480 });
  });

  it('is measured from the JPEG itself', async () => {
    const invented = await inventCopy();
    for (const photo of invented.photos) {
      const path = [...invented.files.keys()].find((key) => key.includes(photo.id));
      expect(jpegSize(invented.files.get(path ?? '') ?? new Uint8Array())).toEqual(photo.file);
    }
    expect(jpegSize(Buffer.from('not a picture'))).toBeUndefined();
  });
});

/** The copy with its SHA256SUMS written again, after a test changed a file. */
function withSums(files: Files): Files {
  const next = new Map(files);
  next.delete('SHA256SUMS');
  const lines = [...next.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, bytes]) => `${sha256Hex(bytes)}  ${path}\n`);
  next.set('SHA256SUMS', Buffer.from(lines.join('')));
  return next;
}
