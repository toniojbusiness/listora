/**
 * An item given back to its client is not stock (docs/features/pickups.md), against a real
 * Postgres: it leaves Inventory's draft, ready, and listed lists, the oldest-first order's
 * for-sale group, dead stock, sell-through's unsold side, and Today's drafts card, and the
 * inventory export says "Returned" and the day in place of its status, while every list that is
 * not about stock still shows it, with the day it went back. Undoing the return puts every one
 * of those reads back exactly as it was.
 */
import type { ItemStatus, Marketplace } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { listedItemCount } from '../profit/repository.ts';
import type { Tenant } from '../tenancy.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'returned-stock.owner@example.com';
const NEW_YORK = 'America/New_York';

/** 10:00 in New York on 2027-03-05: day 94 of a pickup made on 2026-12-01. */
const NOW = new Date('2027-03-05T15:00:00.000Z');
const PICKED_UP_ON = '2026-12-01';
const PERIOD = { from: '2027-03-01', to: '2027-03-05', timeZone: NEW_YORK } as const;

describe('a returned item is not stock (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  /** The items by the name the tests call them. */
  const ids = new Map<string, string>();
  const idOf = (name: string): string => {
    const id = ids.get(name);
    if (id === undefined) throw new Error(`no item named ${name}`);
    return id;
  };
  const nameOf = (id: string): string =>
    [...ids].find(([, value]) => value === id)?.[0] ?? `unknown ${id}`;

  beforeAll(async () => {
    api = await createTestApi('returned_stock');
    api.clock.now = NOW.getTime();
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);

    const client = await api.call('createClient', {
      token,
      body: { name: 'Jane Roe', codeLetters: 'JR' },
    });
    expect(client.status).toBe(201);
    const pickup = await api.call('createClientPickup', {
      token,
      params: { clientId: client.body.id },
      body: { pickedUpOn: PICKED_UP_ON },
    });
    expect(pickup.status).toBe(201);
    const janes = {
      ownership: 'client',
      clientId: client.body.id,
      pickupId: pickup.body.id,
    } as const;

    // Each was added a day after the one before, the first 94 days ago.
    await item('shirt', 'ready', janes); // JR001, reviewed and never listed
    await item('jacket', 'listed', janes, 'poshmark'); // JR002, live on Poshmark
    await item('hat', 'draft', janes); // JR003, not reviewed yet
    await item('skirt', 'ready', janes); // JR004, stays with the seller
    await item('boots', 'sold', janes); // JR005
    await item('scarf', 'ready', { ownership: 'own' }); // the seller's own
  });

  afterAll(async () => {
    await api.close();
  });

  async function item(
    name: string,
    status: ItemStatus,
    owner: { ownership: 'own' } | { ownership: 'client'; clientId: string; pickupId: string },
    liveOn?: Marketplace,
  ): Promise<void> {
    const created = await api.call('createItem', {
      token,
      body: { details: { title: name, listPrice: { amountCents: 2800, currency: 'USD' } }, owner },
    });
    expect(created.status).toBe(201);
    const { id } = created.body;
    const addedAt = new Date(NOW.getTime() - (94 - ids.size) * 86_400_000);
    // `created_at` is the database's to write, so it is moved back in plain SQL.
    await sql`
      update inventory_item set status = ${status}, created_at = ${addedAt}
      where account_id = ${tenant.accountId} and id = ${id}
    `.execute(api.db);
    if (liveOn !== undefined) {
      await api.db
        .insertInto('marketplace_listing')
        .values({
          account_id: tenant.accountId,
          item_id: id,
          marketplace: liveOn,
          status: 'active',
          connection_id: null,
          external_listing_id: `ext-${name}`,
          listed_at: addedAt,
        })
        .execute();
    }
    ids.set(name, id);
  }

  /** The names of the items a list answers, in its order; every page. */
  async function listed(
    query: {
      status?: ItemStatus[];
      marketplace?: Marketplace;
      sort?: 'stale_first' | 'added_newest';
    } = {},
  ): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await api.call('listItems', {
        token,
        query: { ...query, limit: 2, ...(cursor === undefined ? {} : { cursor }) },
      });
      expect(page.status).toBe(200);
      names.push(...page.body.data.map((row) => nameOf(row.id)));
      cursor = page.body.nextCursor;
    } while (cursor !== undefined);
    return names;
  }

  /**
   * The inventory export's Status and "Returned on" cells, by the item's name. The titles here
   * hold no comma or quote, so a row's cells are what its commas part.
   */
  async function exported(): Promise<Record<string, string>> {
    const file = await api.call('exportInventory', { token, query: { timeZone: NEW_YORK } });
    expect(file.status).toBe(200);
    const [header = [], ...rows] = file.body.content
      .slice(1)
      .trimEnd()
      .split('\r\n')
      .map((line) => line.split(','));
    const cell = (row: string[], column: string): string => row[header.indexOf(column)] ?? '';
    return Object.fromEntries(
      rows.map((row) => [
        cell(row, 'Title'),
        [cell(row, 'Status'), cell(row, 'Returned on')].filter((text) => text !== '').join(' '),
      ]),
    );
  }

  /** Every read that counts or offers stock, as one value to compare. */
  async function stock() {
    const [draft, ready, live, forSale, staleFirst, profit, today, unsold, csv] = await Promise.all(
      [
        listed({ status: ['draft'] }),
        listed({ status: ['ready'] }),
        listed({ status: ['listed'] }),
        listed({ status: ['draft', 'ready', 'listed'] }),
        listed({ sort: 'stale_first' }),
        api.call('getProfit', { token, query: PERIOD }),
        api.call('getToday', { token, query: { timeZone: NEW_YORK } }),
        listedItemCount(api.db, tenant, PERIOD),
        exported(),
      ],
    );
    expect(profit.status).toBe(200);
    expect(today.status).toBe(200);
    const { deadStock } = profit.body;
    return {
      draft,
      ready,
      live,
      forSale,
      staleFirst,
      over60: deadStock.over60Days.itemCount,
      over90: deadStock.over90Days.itemCount,
      oldest: deadStock.oldest.map((row) => row.title),
      listedUnsold: unsold,
      draftsCard: today.body.cards.find((card) => card.kind === 'review_drafts')?.title,
      csv,
    };
  }

  const giveBack = (name: string) =>
    api.call('returnItem', {
      token,
      params: { itemId: idOf(name) },
      query: { timeZone: NEW_YORK },
      body: {},
    });

  const BEFORE = {
    draft: ['hat'],
    ready: ['scarf', 'skirt', 'shirt'],
    live: ['jacket'],
    forSale: ['scarf', 'skirt', 'hat', 'jacket', 'shirt'],
    // What is for sale first, the oldest first; then the rest (the sold boots).
    staleFirst: ['shirt', 'jacket', 'hat', 'skirt', 'scarf', 'boots'],
    over60: 5,
    over90: 4,
    oldest: ['shirt', 'jacket', 'hat', 'skirt', 'scarf'],
    listedUnsold: 1,
    draftsCard: '1 draft to review',
    csv: {
      shirt: 'Ready',
      jacket: 'Listed',
      hat: 'Draft',
      skirt: 'Ready',
      boots: 'Sold',
      scarf: 'Ready',
    },
  };

  it('counts every unsold item as stock before any goes back', async () => {
    expect(await stock()).toEqual(BEFORE);
  });

  it('takes a returned item out of every read of stock', async () => {
    for (const name of ['shirt', 'jacket', 'hat']) {
      const returned = await giveBack(name);
      expect(returned.status).toBe(200);
      expect(returned.body.returnedOn).toBe('2027-03-05');
    }
    // The jacket's Poshmark listing is the seller's to end, so the jacket is still `listed`.
    expect(await stock()).toEqual({
      draft: [],
      ready: ['scarf', 'skirt'],
      live: [],
      forSale: ['scarf', 'skirt'],
      // The returned ones come after what is for sale, with what sold, the oldest first.
      staleFirst: ['skirt', 'scarf', 'shirt', 'jacket', 'hat', 'boots'],
      over60: 2,
      over90: 1,
      oldest: ['skirt', 'scarf'],
      listedUnsold: 0,
      draftsCard: undefined,
      // The export lists every item, and says what became of the ones that went back.
      csv: {
        shirt: 'Returned 2027-03-05',
        jacket: 'Returned 2027-03-05',
        hat: 'Returned 2027-03-05',
        skirt: 'Ready',
        boots: 'Sold',
        scarf: 'Ready',
      },
    });
  });

  it('still shows a returned item where the list is not about stock, with its day', async () => {
    expect(await listed()).toEqual(['scarf', 'boots', 'skirt', 'hat', 'jacket', 'shirt']);
    // A listing a buyer could still buy from is never out of sight.
    expect(await listed({ marketplace: 'poshmark' })).toEqual(['jacket']);
    // A status that is not stock still answers what it always did.
    expect(await listed({ status: ['ready', 'sold'] })).toEqual(['scarf', 'boots', 'skirt']);
    expect(await listed({ status: ['sold'] })).toEqual(['boots']);

    const everything = await api.call('listItems', { token, query: { limit: 50 } });
    const returnedOn = new Map(
      everything.body.data.map((row) => [nameOf(row.id), row.returnedOn] as const),
    );
    expect(Object.fromEntries(returnedOn)).toEqual({
      shirt: '2027-03-05',
      jacket: '2027-03-05',
      hat: '2027-03-05',
      skirt: undefined,
      boots: undefined,
      scarf: undefined,
    });
    const shirt = await api.call('getItem', { token, params: { itemId: idOf('shirt') } });
    expect(shirt.body).toMatchObject({ status: 'ready', returnedOn: '2027-03-05' });
  });

  it('says Sold for an item that sold all the same, and keeps the day it went back', async () => {
    // A buyer was quicker than the take-down: the sale is what became of the item.
    const setReturnedOn = (day: string | null) =>
      sql`
        update inventory_item set returned_on = ${day}
        where account_id = ${tenant.accountId} and id = ${idOf('boots')}
      `.execute(api.db);
    await setReturnedOn('2027-03-02');
    try {
      expect((await exported())['boots']).toBe('Sold 2027-03-02');
    } finally {
      await setReturnedOn(null);
    }
  });

  it('puts every read back exactly as it was when the return is undone', async () => {
    for (const name of ['shirt', 'jacket', 'hat']) {
      const undone = await api.call('undoItemReturn', { token, params: { itemId: idOf(name) } });
      expect(undone.status).toBe(204);
    }
    expect(await stock()).toEqual(BEFORE);
  });
});
