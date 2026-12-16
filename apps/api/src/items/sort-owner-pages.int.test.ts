import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });
const NEW_YORK = 'America/New_York';

/**
 * The order of an owner's page (docs/features/clients.md, "The order of a page"): a client's
 * page, Everyone, My own, and To sort, each asked for exactly as the apps ask (`listItems` with
 * the owner's filters and the page's order). What is still for sale leads, what sold follows
 * with the newest sale first, and what was given back or archived comes last.
 */
describe("listItems for an owner's page: for sale, then sold, then given back (real Postgres)", () => {
  let api: TestApi;
  let token: string;
  const ids: Record<string, string> = {};
  let janeId = '';
  let samId = '';

  type Owner = { ownership: 'own' } | { ownership: 'client'; clientId: string };
  type Query = Record<string, string | number | readonly string[]>;

  const idOf = (name: string): string => {
    const id = ids[name];
    if (id === undefined) throw new Error(`no item ${name}`);
    return id;
  };

  beforeAll(async () => {
    api = await createTestApi('items_sort_owner_pages');
    token = await api.signIn('owner.pages.seller@example.com');

    const client = async (name: string, codeLetters: string) => {
      const created = await api.call('createClient', { token, body: { name, codeLetters } });
      expect(created.status).toBe(201);
      return created.body.id;
    };
    const item = async (name: string, owner?: Owner) => {
      const created = await api.call('createItem', {
        token,
        body: {
          details: { title: name, listPrice: usd(5000) },
          ...(owner === undefined ? {} : { owner }),
        },
      });
      expect(created.status).toBe(201);
      ids[name] = created.body.id;
      return created.body;
    };
    /** Records the item's sale by hand, as "Mark as sold" does. */
    const sell = async (name: string, soldAt: string, priceCents: number) => {
      const sold = await api.call('createSale', {
        token,
        body: {
          marketplace: 'depop',
          items: [{ itemId: idOf(name), salePrice: usd(priceCents) }],
          soldAt,
        },
      });
      expect(sold.status).toBe(201);
      return sold.body.id;
    };

    janeId = await client('Jane Roe', 'JR');
    samId = await client('Sam Poe', 'SP');
    const jane: Owner = { ownership: 'client', clientId: janeId };
    const sam: Owner = { ownership: 'client', clientId: samId };
    const own: Owner = { ownership: 'own' };

    // Added in this order, so each client's codes run in it and "newest added" is its reverse.
    expect((await item('jr001', jane)).clientCode).toBe('JR001');
    await item('own1', own);
    await item('jr002', jane);
    await item('sort1');
    await item('sp001', sam);
    await item('jr003', jane);
    await item('own2', own);
    await item('jr004', jane);
    await item('sort2');
    await item('jr005', jane);
    await item('sp002', sam);
    await item('own3', own);
    await item('jr006', jane);
    await item('sort3');
    await item('jr007', jane);
    await item('own4', own);
    expect((await item('jr008', jane)).clientCode).toBe('JR008');
    // Moved to the client and not given a code yet: still for sale.
    await item('jrNoCode');
    const moved = await api.call('setItemsOwner', {
      token,
      body: { itemIds: [idOf('jrNoCode')], owner: jane },
    });
    expect(moved.status).toBe(200);

    // Sold, on days that run against the order the items were added in.
    await sell('jr002', '2026-12-01T15:00:00.000Z', 4200);
    await sell('own2', '2026-12-02T15:00:00.000Z', 1900);
    await sell('sp001', '2026-12-03T15:00:00.000Z', 3100);
    await sell('sort2', '2026-12-04T15:00:00.000Z', 800);
    const shipped = await api.call('markSaleShipped', {
      token,
      params: { saleId: await sell('jr006', '2026-12-05T15:00:00.000Z', 6500) },
      body: {},
    });
    expect(shipped.status).toBe(200);
    await sell('own1', '2026-12-06T15:00:00.000Z', 2500);
    await sell('jr004', '2026-12-07T15:00:00.000Z', 1200);
    // A sale that was canceled is no sale: the item is for sale again, in its code's place.
    const canceled = await api.call('cancelSale', {
      token,
      params: { saleId: await sell('jr003', '2026-12-08T15:00:00.000Z', 900) },
    });
    expect(canceled.status).toBe(200);

    // Given back to the client unsold, and archived.
    const returned = await api.call('returnItem', {
      token,
      params: { itemId: idOf('jr005') },
      query: { timeZone: NEW_YORK },
      body: {},
    });
    expect(returned.status).toBe(200);
    const archived = await api.call('replaceItem', {
      token,
      params: { itemId: idOf('jr007') },
      body: { expectedVersion: 1, status: 'archived', details: { title: 'jr007' } },
    });
    expect(archived.status).toBe(200);
  });

  afterAll(async () => {
    await api.close();
  });

  const names = (body: { data: { id: string }[] }) =>
    body.data.map((item) => Object.keys(ids).find((name) => ids[name] === item.id));

  const onePage = async (query: Query) => {
    const response = await api.call('listItems', { token, query });
    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty('nextCursor');
    return names(response.body);
  };

  /** Every page of the list, two items at a time. */
  const allPages = async (query: Query) => {
    const seen: (string | undefined)[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const response = await api.call('listItems', {
        token,
        query: { ...query, limit: 2, ...(cursor ? { cursor } : {}) },
      });
      expect(response.status).toBe(200);
      seen.push(...names(response.body));
      cursor = response.body.nextCursor;
      if (cursor === undefined) return seen;
    }
    throw new Error('more pages than items');
  };

  /** The list as the app reads it, whole and page by page: the same order either way. */
  const expectPage = async (query: Query, expected: string[]) => {
    expect(await onePage(query)).toEqual(expected);
    expect(await allPages(query)).toEqual(expected);
  };

  // What the installed iPad app asks for each page (APIInventoryService and
  // APIClientsService+Items in apps/ios): these requests are the ones that must be answered
  // in the page's order, since that app shows a list as the server sends it.
  const CLIENT_PAGE = (clientId: string): Query => ({
    ownership: 'client',
    clientId,
    sort: 'client_code',
    limit: 50,
  });
  const MY_OWN: Query = { ownership: 'own', sort: 'added_newest', limit: 50 };
  const TO_SORT: Query = { ownership: 'unsorted', limit: 100 };
  const EVERYONE_CLIENTS: Query = { ownership: 'client', sort: 'client', limit: 100 };
  const EVERYONE_OWN: Query = { ownership: 'own', limit: 100 };

  it('goes by the status stored for an item: a shipped one is sold, like one sold and not shipped yet', async () => {
    const stored = await api.db
      .selectFrom('inventory_item')
      .select(['id', 'status'])
      .where('id', 'in', [idOf('jr002'), idOf('jr004'), idOf('jr006'), idOf('jr003')])
      .execute();
    const statusOf = (name: string) => stored.find((row) => row.id === idOf(name))?.status;
    // The seller's shops mostly hold shipped items: those are the ones that must go down.
    expect(statusOf('jr006')).toBe('shipped');
    expect(['sold', 'sold_pending_delist']).toContain(statusOf('jr002'));
    expect(['sold', 'sold_pending_delist']).toContain(statusOf('jr004'));
    expect(['draft', 'ready', 'listed']).toContain(statusOf('jr003'));
  });

  it("a client's page: for sale by code, then sold with the newest sale first, then given back and archived", async () => {
    await expectPage(CLIENT_PAGE(janeId), [
      // Still for sale, by code; the one whose sale was canceled is back among them, and the
      // one without a code ends them, as before.
      'jr001',
      'jr003',
      'jr008',
      'jrNoCode',
      // Sold or shipped: Dec 7, Dec 5, Dec 1.
      'jr004',
      'jr006',
      'jr002',
      // Neither: given back to the client, and archived, by code.
      'jr005',
      'jr007',
    ]);
    await expectPage(CLIENT_PAGE(samId), ['sp002', 'sp001']);
  });

  it('My own: for sale with the newest added first, then sold with the newest sale first', async () => {
    const expected = ['own4', 'own3', 'own1', 'own2'];
    await expectPage(MY_OWN, expected);
    await expectPage(EVERYONE_OWN, expected);
  });

  it('To sort: for sale with the newest added first, then sold', async () => {
    await expectPage(TO_SORT, ['sort3', 'sort1', 'sort2']);
  });

  it("Everyone: each client's items together, the ones for sale before the sold ones", async () => {
    await expectPage(EVERYONE_CLIENTS, [
      'jr001',
      'jr003',
      'jr008',
      'jrNoCode',
      'jr004',
      'jr006',
      'jr002',
      'jr005',
      'jr007',
      'sp002',
      'sp001',
    ]);
  });

  it('keeps the order under a status filter, and for one client without the ownership filter', async () => {
    // "Post all of Client 1's ready items" reads the client's stock by code.
    await expectPage({ ...CLIENT_PAGE(janeId), status: ['draft', 'ready'] }, [
      'jr001',
      'jr003',
      'jr008',
      'jrNoCode',
    ]);
    await expectPage({ clientId: janeId, sort: 'client_code' }, [
      'jr001',
      'jr003',
      'jr008',
      'jrNoCode',
      'jr004',
      'jr006',
      'jr002',
      'jr005',
      'jr007',
    ]);
  });

  it("a sold item's card still has its code, and says what it sold for, when, and where", async () => {
    const page = await api.call('listItems', { token, query: CLIENT_PAGE(janeId) });
    expect(page.status).toBe(200);
    const card = (name: string) => page.body.data.find((item) => item.id === idOf(name));
    expect(card('jr004')).toMatchObject({
      clientCode: 'JR004',
      listPrice: usd(5000),
      sale: { soldAt: '2026-12-07T15:00:00.000Z', salePrice: usd(1200), soldOn: 'depop' },
    });
    expect(card('jr006')).toMatchObject({
      clientCode: 'JR006',
      sale: { soldAt: '2026-12-05T15:00:00.000Z', salePrice: usd(6500), soldOn: 'depop' },
    });
    // An item for sale has no sale, also one whose only sale was canceled.
    expect(card('jr001')).not.toHaveProperty('sale');
    expect(card('jr003')).not.toHaveProperty('sale');
    expect(card('jr005')).not.toHaveProperty('sale');
  });

  it('leaves the orders a seller picks by name, and the whole inventory, as they read', async () => {
    // No owner: the Inventory tab. Newest added first, sold or not.
    expect((await onePage({ limit: 100 })).slice(0, 4)).toEqual([
      'jrNoCode',
      'jr008',
      'own4',
      'jr007',
    ]);
    // By code with no owner: every code in order, the sold ones in their codes' places.
    expect((await onePage({ sort: 'client_code', limit: 100 })).slice(0, 8)).toEqual([
      'jr001',
      'jr002',
      'jr003',
      'jr004',
      'jr005',
      'jr006',
      'jr007',
      'jr008',
    ]);
    // An order picked from the Sort menu stays what its name says, on an owner's items too.
    expect(await onePage({ ownership: 'own', sort: 'name_az' })).toEqual([
      'own1',
      'own2',
      'own3',
      'own4',
    ]);
  });

  it("refuses a page's cursor for the same sort without the owner, and the other way round", async () => {
    const first = await api.call('listItems', { token, query: { ...MY_OWN, limit: 1 } });
    expect(first.status).toBe(200);
    const pageCursor = first.body.nextCursor ?? '';
    expect(pageCursor).not.toBe('');
    const plain = await api.call('listItems', {
      token,
      query: { sort: 'added_newest', limit: 1, cursor: pageCursor },
    });
    expect(plain.status).toBe(400);

    const whole = await api.call('listItems', { token, query: { limit: 1 } });
    expect(whole.status).toBe(200);
    const again = await api.call('listItems', {
      token,
      query: { ...MY_OWN, limit: 1, cursor: whole.body.nextCursor ?? '' },
    });
    expect(again.status).toBe(400);
  });
});
