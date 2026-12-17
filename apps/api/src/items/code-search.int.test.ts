/**
 * Finding an item by its code however the seller types it, against a real Postgres
 * (docs/features/clients.md, "Searching by a code"). The installed iPad app sends the text she
 * typed as `q` and nothing else, so the server reads it: `TO14`, `to 14`, and `TO-014` all
 * find the item with the code `TO014`. No stored code changes, and words are still searched as
 * words. Every client and item is invented.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'code-search.owner@example.com';

describe('searching Inventory by a code as she types it (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('code_search');
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
    const client = await api.call('createClient', {
      token,
      body: { name: 'Invented Client', codeLetters: 'TO' },
    });
    expect(client.status).toBe(201);
    const item = async (title: string, code?: string) => {
      const created = await api.call('createItem', {
        token,
        body: {
          details: { title },
          ...(code === undefined
            ? { owner: { ownership: 'own' } }
            : { owner: { ownership: 'client', clientId: client.body.id } }),
        },
      });
      expect(created.status).toBe(201);
      if (code === undefined) return;
      const typed = await api.call('setItemClientCode', {
        token,
        params: { itemId: created.body.id },
        body: { code },
      });
      expect(typed.body.clientCode).toBe(code);
    };
    await item('Plaid skirt', 'TO014');
    await item('Linen shirt', 'TO004');
    await item('Wool coat', 'TO140');
    await item('Canvas tote', 'TO1000');
    // Her own, with no code: words that look like a code are only in their titles.
    await item('Stretch jeans, fits size 10 to 14');
    await item('Toga dress');
  });

  afterAll(async () => {
    await api.close();
  });

  const found = async (q: string): Promise<string[]> => {
    const listed = await api.call('listItems', { token, query: { q } });
    expect(listed.status).toBe(200);
    return listed.body.data.map((item) => item.title ?? '').sort();
  };

  const stored = () =>
    api.db
      .selectFrom('inventory_item')
      .selectAll()
      .where('account_id', '=', tenant.accountId)
      .orderBy('id')
      .execute();

  it('finds the item whether she types the zeros, a space, a dash, or small letters', async () => {
    const before = await stored();
    for (const typed of ['TO014', 'to014', 'TO-014', 'to 014', 'TO0014']) {
      expect(await found(typed), typed).toEqual(['Plaid skirt']);
    }
    for (const typed of ['TO-14', 'to  14', 'To - 14']) {
      expect(await found(typed), typed).toEqual(['Plaid skirt']);
    }
    // Typed with nothing between, the text is also part of TO140, which it found before and
    // still finds: reading a code only adds the item it names.
    for (const typed of ['TO14', 'to14']) {
      expect(await found(typed), typed).toEqual(['Plaid skirt', 'Wool coat']);
    }
    expect(await found('to4')).toEqual(['Linen shirt']);
    expect(await found('TO 4')).toEqual(['Linen shirt']);
    expect(await found('to-1000')).toEqual(['Canvas tote']);
    // Nothing she has was rewritten by searching.
    expect(await stored()).toEqual(before);
  });

  it('still searches words as words, and reads a code only when the text is nothing else', async () => {
    // "to 14" is a code and is also in a title: both are found.
    expect(await found('to 14')).toEqual(['Plaid skirt', 'Stretch jeans, fits size 10 to 14']);
    // A sentence is not a code.
    expect(await found('size 10 to 14')).toEqual(['Stretch jeans, fits size 10 to 14']);
    expect(await found('fits to 14')).toEqual([]);
    // A word finds what holds it, and no code by its letters alone.
    expect(await found('toga')).toEqual(['Toga dress']);
    expect(await found('tote')).toEqual(['Canvas tote']);
    // A code no item has finds nothing.
    expect(await found('TO15')).toEqual([]);
    expect(await found('JR14')).toEqual([]);
  });
});
