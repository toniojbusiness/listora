/**
 * The one read of a connection's listings sold with no order, as a sale check carries it
 * (docs/features/sales.md, "Sold outside the marketplace"; real Postgres, an adapter that
 * answers from memory): which check asks for it, what it hands over, and that it is recorded
 * so it runs once. What becomes of each listing is @listora/imports' (sold-elsewhere.int.test.ts
 * there); the read on the fake Depop through the phone runtime is the worker's
 * (sold-outside.int.test.ts).
 */
import { randomBytes } from 'node:crypto';

import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { LocalTokenVault, SessionVault } from '@listora/connections';
import { createMigratedDatabase, insertAccount, type MigratedDatabase } from '@listora/db/testing';
import type {
  AdapterLookup,
  ListedListing,
  MarketplaceAdapter,
  RemoteOrder,
  SoldElsewhereListing,
  SoldRead,
} from '@listora/marketplaces';

import { AutomationReadError } from '../adapter/automation-adapter.ts';
import { linkAutomationSession } from '../link.ts';
import { automationProfile } from '../profiles.ts';
import { loadAutomationSettings } from '../settings.ts';
import { silentLogger } from '../test-support.ts';
import { runSaleCheck, SOLD_ELSEWHERE_MAX_ATTEMPTS, type BackgroundRoom } from './job.ts';
import { SALE_ORDER_TASK } from './orders.ts';

const SETTINGS = loadAutomationSettings({}).saleChecks;
const DAY = 86_400_000;

/** A Depop listing she marked as sold, as a check's read of her sold listings shows it. */
function marked(id: string): SoldElsewhereListing {
  const listing: ListedListing = {
    found: true,
    externalListingId: id,
    externalUrl: `https://www.depop.com/products/${id}/`,
    status: 'sold',
    title: null,
    description: `Invented ${id}\n\nJR001`,
    priceCents: 2800,
    currency: 'USD',
    revision: 1_761_000_000_000,
    refreshedAt: null,
    details: {
      photoUrls: [],
      brand: null,
      size: 'M',
      condition: 'pre_owned_good',
      categoryRef: null,
      categoryPath: [],
      colors: [],
      originalPriceCents: null,
      sku: null,
    },
  };
  return { listing, markedSoldAt: new Date(1_761_000_000_000) };
}

describe('the read of the listings sold with no order (real Postgres)', () => {
  let database: MigratedDatabase;
  let accountId: string;
  let connectionId: string;
  /** What the marketplace shows, and what the adapter was asked. */
  let shop: {
    orders: RemoteOrder[];
    soldElsewhere: SoldElsewhereListing[] | null | 'fails' | 'unreachable';
    asked: { read: 'orders' | 'sold' | 'newest'; since: Date | null }[];
  };
  const vault = new SessionVault({
    vault: new LocalTokenVault(randomBytes(32)),
    logger: silentLogger,
  });

  /** An adapter that reads orders, and the listings sold with no order when `reads` them. */
  const adapter = (readsSoldElsewhere: boolean): MarketplaceAdapter =>
    ({
      id: 'depop',
      capabilities: () => ({ saleDetection: ['poll'] }),
      listOrdersSince: (since: Date | null) => {
        shop.asked.push({ read: 'orders', since });
        return Promise.resolve(shop.orders);
      },
      ...(readsSoldElsewhere
        ? {
            readsSoldElsewhere: () => true,
            listSoldSince: (
              since: Date | null,
              _ctx: unknown,
              newest?: 'newest',
            ): Promise<SoldRead> => {
              shop.asked.push({ read: newest ?? 'sold', since });
              if (shop.soldElsewhere === 'fails') {
                return Promise.reject(new Error('the sold list could not be read'));
              }
              if (shop.soldElsewhere === 'unreachable') {
                return Promise.reject(
                  new AutomationReadError('unreachable', 'read your sales', 'no network'),
                );
              }
              return Promise.resolve({ orders: shop.orders, soldElsewhere: shop.soldElsewhere });
            },
          }
        : {}),
    }) as unknown as MarketplaceAdapter;

  beforeAll(async () => {
    database = await createMigratedDatabase('sold_elsewhere_read', { jobQueue: true, max: 8 });
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    accountId = await insertAccount(database.db);
    shop = { orders: [], soldElsewhere: [marked('skirt'), marked('lamp')], asked: [] };
    const profile = automationProfile('depop');
    ({ connectionId } = await linkAutomationSession(
      database.db,
      { vault, profile },
      {
        accountId,
        marketplace: 'depop',
        runsOn: 'cloud',
        cookies: [
          {
            name: 'session',
            value: 'signed-in',
            domain: profile.cookieDomains[0] ?? '.depop.com',
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
          },
        ],
      },
    ));
  });

  const check = (
    options: { reads?: boolean; backgroundRoom?: BackgroundRoom; history?: boolean } = {},
  ) => {
    const adapters: AdapterLookup = (marketplace) =>
      marketplace === 'depop' ? adapter(options.reads ?? true) : undefined;
    return runSaleCheck(
      {
        db: database.db,
        adapters,
        settings: SETTINGS,
        logger: silentLogger,
        ...(options.backgroundRoom === undefined ? {} : { backgroundRoom: options.backgroundRoom }),
      },
      { accountId, connectionId, ...(options.history === true ? { history: true } : {}) },
      new AbortController().signal,
    );
  };

  const schedule = () =>
    database.db
      .selectFrom('sale_check_schedule')
      .select([
        'sold_elsewhere_read_at',
        'sold_elsewhere_found',
        'sold_elsewhere_attempts',
        'last_outcome',
        'checked_through',
      ])
      .where('account_id', '=', accountId)
      .where('connection_id', '=', connectionId)
      .executeTakeFirstOrThrow();

  const events = () =>
    database.db
      .selectFrom('inbound_event')
      .select(['provider_event_id', 'source', 'payload', 'result'])
      .where('account_id', '=', accountId)
      .orderBy('provider_event_id')
      .execute();

  const jobs = async () => {
    const { rows } = await sql<{ payload: { inboundEventId: string }; priority: number }>`
      select payload, priority from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = ${SALE_ORDER_TASK})
        and payload->>'accountId' = ${accountId}
    `.execute(database.db);
    return rows;
  };

  it('rides the first check of a shop linked now: each listing handed over once, the read recorded, and never asked for again', async () => {
    await check();
    expect(shop.asked).toEqual([{ read: 'sold', since: null }]);
    const handed = await events();
    expect(handed.map((event) => [event.provider_event_id, event.source, event.result])).toEqual([
      ['sold-elsewhere:lamp', 'poll', null],
      ['sold-elsewhere:skirt', 'poll', null],
    ]);
    // What the worker gets: the listing as read, the price it shows as the listed price, and
    // when she marked it. No order, no buyer, no sale price.
    expect(handed[1]?.payload).toMatchObject({
      purpose: 'sold_elsewhere',
      connectionId,
      externalListingId: 'skirt',
      listedPriceCents: 2800,
      markedSoldAt: new Date(1_761_000_000_000).toISOString(),
      listing: { externalListingId: 'skirt', status: 'sold' },
    });
    expect(handed[1]?.payload).not.toHaveProperty('items');
    // One job each, behind the sales a check found.
    expect((await jobs()).map((job) => job.priority)).toEqual([0, 0]);
    const read = await schedule();
    expect(read).toMatchObject({
      sold_elsewhere_found: 2,
      sold_elsewhere_attempts: 0,
      last_outcome: 'succeeded',
    });
    expect(read.sold_elsewhere_read_at).toBeInstanceOf(Date);

    // The checks after it read her sales alone.
    shop.soldElsewhere = [marked('skirt'), marked('lamp'), marked('later')];
    await check();
    await check();
    expect(shop.asked.slice(1).map((asked) => asked.read)).toEqual(['orders', 'orders']);
    expect(await events()).toHaveLength(2);
    expect(await jobs()).toHaveLength(2);
    expect(await schedule()).toMatchObject({
      sold_elsewhere_read_at: read.sold_elsewhere_read_at,
      sold_elsewhere_found: 2,
    });
  });

  it('rides the next check of a shop linked before, which reads her sales from where it always does, and changes nothing when it runs twice', async () => {
    // Linked before the read existed: its first check read her whole sales history.
    await check({ reads: false });
    const through = (await schedule()).checked_through;
    expect(through).toBeInstanceOf(Date);
    expect(await schedule()).toMatchObject({ sold_elsewhere_read_at: null });

    await check();
    // Not her whole history again: her sales since a little before the last check.
    expect(shop.asked.at(-1)?.read).toBe('sold');
    expect(shop.asked.at(-1)?.since?.getTime()).toBe((through?.getTime() ?? 0) - DAY);
    expect(await events()).toHaveLength(2);
    expect(await schedule()).toMatchObject({ sold_elsewhere_found: 2 });

    // Owed once more (an operator's hand): the same listings are read and none is handed over
    // twice.
    await database.db
      .updateTable('sale_check_schedule')
      .set({ sold_elsewhere_read_at: null, sold_elsewhere_found: null })
      .where('account_id', '=', accountId)
      .execute();
    await check();
    expect(shop.asked.at(-1)?.read).toBe('sold');
    expect(await events()).toHaveLength(2);
    expect(await jobs()).toHaveLength(2);
  });

  it('waits for a check with room for background work, and never rides a read of the sold history', async () => {
    await check({ backgroundRoom: () => Promise.resolve(false) });
    expect(shop.asked).toEqual([{ read: 'orders', since: null }]);
    expect(await schedule()).toMatchObject({
      sold_elsewhere_read_at: null,
      sold_elsewhere_attempts: 0,
      last_outcome: 'succeeded',
    });
    expect(await events()).toEqual([]);

    // The operator's read of the sold history hands nothing over, as always.
    await check({ history: true });
    expect(shop.asked.at(-1)?.read).toBe('orders');
    expect(await events()).toEqual([]);

    await check({ backgroundRoom: () => Promise.resolve(true) });
    expect(shop.asked.at(-1)?.read).toBe('sold');
    expect(await events()).toHaveLength(2);
  });

  it('stays owed, uncounted, when the answer is the orders alone: scripts older than the question', async () => {
    shop.soldElsewhere = null;
    await check();
    expect(shop.asked).toEqual([{ read: 'sold', since: null }]);
    expect(await schedule()).toMatchObject({
      sold_elsewhere_read_at: null,
      sold_elsewhere_found: null,
      sold_elsewhere_attempts: 0,
      last_outcome: 'succeeded',
    });
    // Asked again by the next check, and read then.
    shop.soldElsewhere = [marked('skirt')];
    await check();
    expect(await schedule()).toMatchObject({ sold_elsewhere_found: 1 });
  });

  it('is given up after a few checks that failed with it, so her sale checks work again', async () => {
    // A check that could not reach Depop says nothing of her sold list: it is not counted.
    shop.soldElsewhere = 'unreachable';
    for (let offline = 0; offline < SOLD_ELSEWHERE_MAX_ATTEMPTS + 1; offline += 1) await check();
    expect(await schedule()).toMatchObject({ last_outcome: 'failed', sold_elsewhere_attempts: 0 });
    shop.asked = [];

    shop.soldElsewhere = 'fails';
    for (let attempt = 1; attempt <= SOLD_ELSEWHERE_MAX_ATTEMPTS; attempt += 1) {
      await check();
      expect(await schedule()).toMatchObject({
        last_outcome: 'failed',
        sold_elsewhere_attempts: attempt,
        sold_elsewhere_read_at: null,
      });
    }
    // The next check reads her sales alone, and works.
    await check();
    expect(shop.asked.map((asked) => asked.read)).toEqual(['sold', 'sold', 'sold', 'orders']);
    expect(await schedule()).toMatchObject({
      last_outcome: 'succeeded',
      sold_elsewhere_attempts: SOLD_ELSEWHERE_MAX_ATTEMPTS,
      sold_elsewhere_read_at: null,
    });
    expect(await events()).toEqual([]);
  });

  describe('the look at the newest of them, after that read', () => {
    /** The whole read is done, and the last look was `hours` ago. */
    const lastLooked = (hours: number) =>
      database.db
        .updateTable('sale_check_schedule')
        .set({
          sold_elsewhere_read_at: new Date(Date.now() - 10 * DAY),
          sold_elsewhere_newest_at: new Date(Date.now() - (hours / 24) * DAY),
        })
        .where('account_id', '=', accountId)
        .execute();
    const lookedAt = async () =>
      (
        await database.db
          .selectFrom('sale_check_schedule')
          .select('sold_elsewhere_newest_at')
          .where('account_id', '=', accountId)
          .executeTakeFirstOrThrow()
      ).sold_elsewhere_newest_at?.getTime() ?? 0;
    const later = (id: string): SoldElsewhereListing => ({
      ...marked(id),
      markedSoldAt: new Date(Date.now() - DAY),
    });

    it('picks up a listing she marked as sold later, once, a day apart at the soonest, and never one from before the whole read', async () => {
      await check();
      expect(await events()).toHaveLength(2);
      await lastLooked(23);
      shop.soldElsewhere = [later('cap'), marked('never-handed-over'), marked('skirt')];
      await check();
      expect(shop.asked.at(-1)?.read).toBe('orders');

      await lastLooked(25);
      await check();
      expect(shop.asked.at(-1)?.read).toBe('newest');
      expect((await events()).map((event) => event.provider_event_id)).toEqual([
        'sold-elsewhere:cap',
        'sold-elsewhere:lamp',
        'sold-elsewhere:skirt',
      ]);
      expect(await jobs()).toHaveLength(3);
      expect(await lookedAt()).toBeGreaterThan(Date.now() - 60_000);

      // Not again within the day, and nothing twice the day after.
      await check();
      expect(shop.asked.at(-1)?.read).toBe('orders');
      await lastLooked(25);
      await check();
      expect(shop.asked.at(-1)?.read).toBe('newest');
      expect(await events()).toHaveLength(3);
    });

    it('waits for room, and for the whole read to be done; one given up is never looked at again', async () => {
      await check();
      await lastLooked(25);
      await check({ backgroundRoom: () => Promise.resolve(false) });
      expect(shop.asked.at(-1)?.read).toBe('orders');
      await database.db
        .updateTable('sale_check_schedule')
        .set({
          sold_elsewhere_read_at: null,
          sold_elsewhere_found: null,
          sold_elsewhere_attempts: SOLD_ELSEWHERE_MAX_ATTEMPTS,
        })
        .where('account_id', '=', accountId)
        .execute();
      await check();
      expect(shop.asked.at(-1)?.read).toBe('orders');
    });

    it('that fails never holds up her sales: the next check reads them alone', async () => {
      await check();
      await lastLooked(25);
      shop.soldElsewhere = 'fails';
      await check();
      expect(await schedule()).toMatchObject({ last_outcome: 'failed' });
      await check();
      expect(shop.asked.slice(-2).map((asked) => asked.read)).toEqual(['newest', 'orders']);
      expect(await schedule()).toMatchObject({ last_outcome: 'succeeded' });
    });

    it('is asked again by the next check when scripts older than the question answered the orders alone', async () => {
      await check();
      await lastLooked(25);
      shop.soldElsewhere = null;
      await check();
      await check();
      expect(shop.asked.slice(-2).map((asked) => asked.read)).toEqual(['newest', 'newest']);
      expect(await schedule()).toMatchObject({ last_outcome: 'succeeded' });
    });
  });
});
