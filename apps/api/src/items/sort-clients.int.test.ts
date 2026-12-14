import type { ItemSort } from '@listora/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

/**
 * `listItems` in the two client orders (docs/features/sorting.md): by client, as the "Everyone"
 * view lines items up, and by client code.
 */
describe('listItems sorted by client and by client code (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  const ids: Record<string, string> = {};
  let zedId = '';

  type Owner = { ownership: 'own' } | { ownership: 'client'; clientId: string };

  beforeAll(async () => {
    api = await createTestApi('items_sort_clients');
    token = await api.signIn('client.sort.seller@example.com');

    const client = async (name: string, codeLetters: string) => {
      const created = await api.call('createClient', { token, body: { name, codeLetters } });
      expect(created.status).toBe(201);
      return created.body.id;
    };
    const item = async (name: string, owner?: Owner) => {
      const created = await api.call('createItem', {
        token,
        body: { details: { title: name }, ...(owner === undefined ? {} : { owner }) },
      });
      expect(created.status).toBe(201);
      ids[name] = created.body.id;
      return created.body;
    };

    // Client 1's letters come after Client 2's, so the two orders differ.
    zedId = await client('Zed Able', 'ZA');
    const amyId = await client('Amy Roe', 'AR');
    const zed: Owner = { ownership: 'client', clientId: zedId };
    const amy: Owner = { ownership: 'client', clientId: amyId };

    // Added in this order; each client's new item takes the client's next code.
    await item('own1', { ownership: 'own' });
    expect((await item('za001', zed)).clientCode).toBe('ZA001');
    expect((await item('ar001', amy)).clientCode).toBe('AR001');
    await item('unsorted1');
    // A code typed by hand: the client's counter continues after it.
    await item('za999', zed);
    const typed = await api.call('setItemClientCode', {
      token,
      params: { itemId: ids['za999'] ?? '' },
      body: { code: 'ZA999' },
    });
    expect(typed.status).toBe(200);
    expect((await item('za1000', zed)).clientCode).toBe('ZA1000');
    // Moved to the client and not given a code yet.
    await item('zaNoCode');
    const moved = await api.call('setItemsOwner', {
      token,
      body: { itemIds: [ids['zaNoCode'] ?? ''], owner: zed },
    });
    expect(moved.status).toBe(200);
    expect(moved.body.data[0]?.clientCode).toBeUndefined();
    expect((await item('ar002', amy)).clientCode).toBe('AR002');
    await item('own2', { ownership: 'own' });
  });

  afterAll(async () => {
    await api.close();
  });

  const names = (body: { data: { id: string }[] }) =>
    body.data.map((item) => Object.keys(ids).find((name) => ids[name] === item.id));

  /** Every page of `sort`, two at a time. */
  const allPages = async (sort: ItemSort, filters: Record<string, string> = {}) => {
    const seen: (string | undefined)[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const response = await api.call('listItems', {
        token,
        query: { ...filters, sort, limit: 2, ...(cursor ? { cursor } : {}) },
      });
      expect(response.status).toBe(200);
      seen.push(...names(response.body));
      cursor = response.body.nextCursor;
      if (cursor === undefined) return seen;
    }
    throw new Error('more pages than items');
  };

  const onePage = async (sort: ItemSort, filters: Record<string, string> = {}) => {
    const response = await api.call('listItems', { token, query: { ...filters, sort } });
    expect(response.status).toBe(200);
    return names(response.body);
  };

  it('sorts by client: each client by number, their items by code, then own, then unsorted', async () => {
    const expected = [
      // Client 1: codes as numbers (ZA999 before ZA1000), the item without a code after them.
      'za001',
      'za999',
      'za1000',
      'zaNoCode',
      // Client 2.
      'ar001',
      'ar002',
      // The seller's own, newest added first; then what is not sorted yet.
      'own2',
      'own1',
      'unsorted1',
    ];
    expect(await onePage('client')).toEqual(expected);
    expect(await allPages('client')).toEqual(expected);
  });

  it('sorts by client code: letters A to Z, then the number; items without a code last', async () => {
    const expected = [
      'ar001',
      'ar002',
      'za001',
      'za999',
      'za1000',
      // No code: newest added first.
      'own2',
      'zaNoCode',
      'unsorted1',
      'own1',
    ];
    expect(await onePage('client_code')).toEqual(expected);
    expect(await allPages('client_code')).toEqual(expected);
  });

  it("sorts one client's items, and one kind of owner's, by code", async () => {
    expect(await allPages('client_code', { clientId: zedId })).toEqual([
      'za001',
      'za999',
      'za1000',
      'zaNoCode',
    ]);
    expect(await allPages('client', { ownership: 'client' })).toEqual([
      'za001',
      'za999',
      'za1000',
      'zaNoCode',
      'ar001',
      'ar002',
    ]);
    expect(await allPages('client', { ownership: 'own' })).toEqual(['own2', 'own1']);
  });

  it('keeps a code given under former letters in its own place', async () => {
    // Zed's letters change: codes given from now on start with them; the old ones stay.
    const zed = await api.call('getClient', { token, params: { clientId: zedId } });
    expect(zed.status).toBe(200);
    const replaced = await api.call('replaceClient', {
      token,
      params: { clientId: zedId },
      body: { ...zed.body, codeLetters: 'BZ' },
    });
    expect(replaced.status).toBe(200);
    const created = await api.call('createItem', {
      token,
      body: { details: { title: 'bz1001' }, owner: { ownership: 'client', clientId: zedId } },
    });
    expect(created.status).toBe(201);
    expect(created.body.clientCode).toBe('BZ1001');
    ids['bz1001'] = created.body.id;

    expect((await allPages('client_code')).slice(0, 6)).toEqual([
      'ar001',
      'ar002',
      'bz1001',
      'za001',
      'za999',
      'za1000',
    ]);
    // Still Client 1's, so with the client's other items, in code order.
    expect((await allPages('client')).slice(0, 5)).toEqual([
      'bz1001',
      'za001',
      'za999',
      'za1000',
      'zaNoCode',
    ]);
  });
});
