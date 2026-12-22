/**
 * The long inventory seed on the real local stack (docs/features/inventory.md, "A long list"):
 * the control endpoint's `POST /items/many` gives an account as many invented items as asked,
 * the API lists them in the answered order with their total, a part of the list reads again
 * between two places, and every item's thumbnail is really served.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startLocalStack, type LocalStack } from './stack.ts';

interface Page {
  data: {
    sku: string;
    status: string;
    listings: { marketplace: string }[];
    coverPhoto?: { urls?: { thumbnail: string } };
  }[];
  nextCursor?: string;
  total?: number;
}

describe('the long inventory seed (local e2e stack)', () => {
  let stack: LocalStack;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'listora-e2e-long-list-'));
    stack = await startLocalStack({ fakeAiFixturesDir: dir, logDir: join(dir, 'logs') });
  }, 60_000);

  afterAll(async () => {
    await stack.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function items(query: string): Promise<Page> {
    const response = await fetch(`${stack.apiUrl}/v1/items?${query}`, {
      headers: { authorization: `Bearer ${stack.accessToken}` },
    });
    expect(response.ok, `GET /v1/items?${query}: ${String(response.status)}`).toBe(true);
    return (await response.json()) as Page;
  }

  const seed = (body: unknown) =>
    fetch(`${stack.controlUrl}/items/many`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('seeds as many items as asked, listed in the answered order, each with a served photo', async () => {
    const seeded = await seed({ email: stack.email, count: 120 });
    const answer = await seeded.text();
    expect(seeded.status, answer).toBe(201);
    const { skus } = JSON.parse(answer) as { skus: string[] };
    expect(skus).toHaveLength(120);
    expect(new Set(skus).size).toBe(120);

    const first = await items('limit=100&includeTotal=true');
    expect(first.total).toBe(120);
    expect(first.data.map((item) => item.sku)).toEqual(skus.slice(0, 100));
    const cursor = encodeURIComponent(first.nextCursor ?? '');
    const rest = await items(`limit=100&cursor=${cursor}`);
    expect(rest.data.map((item) => item.sku)).toEqual(skus.slice(100));
    expect(rest).not.toHaveProperty('nextCursor');
    expect(rest).not.toHaveProperty('total');
    // The first page read again, up to where it ended.
    const again = await items(`limit=100&until=${cursor}`);
    expect(again.data.map((item) => item.sku)).toEqual(skus.slice(0, 100));
    expect(again).not.toHaveProperty('nextCursor');

    // Ready and for sale, on one shop and on two, as a real list mixes them.
    const all = [...first.data, ...rest.data];
    expect(all.filter((item) => item.status === 'ready')).toHaveLength(40);
    expect(all.filter((item) => item.listings.length === 1)).toHaveLength(40);
    expect(all.filter((item) => item.listings.length === 2)).toHaveLength(40);

    for (const item of [all[0], all[59], all[119]]) {
      const url = item?.coverPhoto?.urls?.thumbnail;
      expect(url).toBeDefined();
      const photo = await fetch(url ?? '');
      expect(photo.status).toBe(200);
      expect(photo.headers.get('content-type')).toBe('image/jpeg');
      // About a real thumbnail's bytes, so the list's downloads and cache are measured fairly.
      expect((await photo.arrayBuffer()).byteLength).toBeGreaterThan(20_000);
    }
  }, 60_000);

  it('gives every item a brand when asked, so a shared account finds them by searching', async () => {
    const seeded = await seed({ email: stack.email, count: 7, brand: 'Zestlonglist' });
    expect(seeded.status).toBe(201);
    const { skus } = (await seeded.json()) as { skus: string[] };
    const found = await items('q=Zestlonglist&includeTotal=true');
    expect(found.total).toBe(7);
    expect(found.data.map((item) => item.sku)).toEqual(skus);
    expect((await seed({ email: stack.email, count: 1, brand: 7 })).status).toBe(422);
  });

  it('refuses a count it cannot seed, and an account that does not exist', async () => {
    expect((await seed({ email: stack.email, count: 0 })).status).toBe(422);
    expect((await seed({ email: stack.email, count: 2001 })).status).toBe(422);
    expect((await seed({ count: 5 })).status).toBe(422);
    expect((await seed({ email: 'nobody@listora.test', count: 5 })).status).toBe(500);
  });
});
