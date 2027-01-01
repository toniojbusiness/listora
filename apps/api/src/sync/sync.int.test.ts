/**
 * Sync in the API (docs/features/sync.md), on real Postgres: Sync now asks for read-only checks
 * of every linked marketplace (its sales, its offers, its listings) on the phone or
 * in the cloud where it runs, never twice within minutes; a read-only connection is synced like
 * any other and nothing that could change it is queued; and the status says what each one is
 * doing and what its last sync found, in the seller's words; what a sync could not read is
 * named when the seller can fix it (a shop signed out or to link again, a check to complete),
 * and a fault of Listora's own is not.
 */
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import type { Marketplace } from '@listora/db';
import { useMarketplaceFeatures } from '@listora/marketplaces';

import { createTestApi, type TestApi } from '../test-support.ts';

describe('sync (real Postgres)', () => {
  let api: TestApi;
  let sequence = 0;

  beforeAll(async () => {
    api = await createTestApi('sync');
  });

  afterAll(async () => {
    await api.close();
  });

  const TWO_DAYS_AGO = new Date(Date.now() - 2 * 24 * 60 * 60_000);

  const statusOf = async (token: string, marketplace: Marketplace) =>
    (await api.call('getSyncStatus', { token })).body.data.find(
      (row) => row.marketplace === marketplace,
    );

  /** A signed-in seller with the connections given. */
  async function seller(
    connections: { marketplace: Marketplace; runsOn: 'phone' | 'cloud'; readOnly?: boolean }[],
  ) {
    sequence += 1;
    const email = `sync.${String(sequence)}@example.com`;
    const token = await api.signIn(email);
    const tenant = await api.tenantOf(email);
    const ids: Partial<Record<Marketplace, string>> = {};
    for (const connection of connections) {
      const row = await api.db
        .insertInto('marketplace_connection')
        .values({
          account_id: tenant.accountId,
          marketplace: connection.marketplace,
          mode: 'automation',
          status: 'connected',
          token_ciphertext: Buffer.from('sealed'),
          runs_on: connection.runsOn,
          read_only: connection.readOnly ?? false,
          // Linked by signing in, which asks for its reads.
          reads_asked_at: new Date(),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      ids[connection.marketplace] = row.id;
    }
    const accountId = tenant.accountId;
    const phoneWork = async () =>
      (
        await api.db
          .selectFrom('phone_work')
          .select(['marketplace', 'purpose'])
          .where('account_id', '=', accountId)
          .orderBy('marketplace')
          .orderBy('purpose')
          .execute()
      ).map((row) => `${row.marketplace}:${row.purpose}`);
    return { token, accountId, ids, phoneWork };
  }

  describe('a Vinted connection from before its reads went on for sellers', () => {
    /** Linked while Vinted was hidden, so nobody recorded that the seller asked for its reads. */
    async function before() {
      const shop = await seller([{ marketplace: 'vinted', runsOn: 'phone' }]);
      const connectionId = shop.ids.vinted ?? '';
      await api.db
        .updateTable('marketplace_connection')
        .set({ reads_asked_at: null })
        .where('id', '=', connectionId)
        .execute();
      await api.db
        .insertInto('sale_check_schedule')
        .values({
          account_id: shop.accountId,
          connection_id: connectionId,
          marketplace: 'vinted',
          next_check_at: TWO_DAYS_AGO,
          next_reason: 'linked',
        })
        .execute();
      // As every seller's server runs.
      useMarketplaceFeatures('verified');
      onTestFinished(() => {
        useMarketplaceFeatures('all');
      });
      const imports = () =>
        api.db
          .selectFrom('listing_import')
          .select(['id', 'status'])
          .where('connection_id', '=', connectionId)
          .execute();
      const choice = async () =>
        (await api.call('listListingImports', { token: shop.token })).body.marketplaces.find(
          (entry) => entry.marketplace === 'vinted',
        );
      const start = () =>
        api.call('startListingImport', { token: shop.token, body: { marketplace: 'vinted' } });
      return { ...shop, connectionId, imports, choice, start };
    }
    const waits = [
      {
        marketplace: 'vinted',
        state: 'not_synced',
        statusText:
          'Not read yet. Open Import your listings and start the Vinted import when you want it in Listora.',
        readOnly: false,
      },
    ];

    it('starts no import and no sale check by itself, however often the app syncs, and says how to start', async () => {
      const shop = await before();
      for (let opened = 0; opened < 3; opened += 1) {
        const synced = await api.call('requestSync', { token: shop.token });
        expect(synced.body.data).toEqual(waits);
      }
      expect((await api.call('getSyncStatus', { token: shop.token })).body.data).toEqual(waits);
      expect(await shop.phoneWork()).toEqual([]);
      expect(await shop.imports()).toEqual([]);
    });

    it('is read from the moment she taps to import on, like any shop', async () => {
      const shop = await before();
      expect(await shop.choice()).toEqual({ marketplace: 'vinted', canStart: true });
      expect((await shop.start()).status).toBe(202);
      expect(await shop.phoneWork()).toEqual(['vinted:listing_import']);
      expect(await statusOf(shop.token, 'vinted')).toMatchObject({ state: 'syncing' });
      await api.call('requestSync', { token: shop.token });
      expect(await shop.phoneWork()).toEqual(['vinted:listing_import', 'vinted:sale_check']);
      expect(await shop.imports()).toHaveLength(1);
      // A second tap is the one import, as ever.
      expect((await shop.start()).status).toBe(409);
    });

    it('goes on with an import whose page was dropped while Vinted was hidden, only on her tap', async () => {
      const shop = await before();
      const { id } = await api.db
        .insertInto('listing_import')
        .values({
          account_id: shop.accountId,
          connection_id: shop.connectionId,
          marketplace: 'vinted',
          host: 'phone',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await api.call('requestSync', { token: shop.token });
      expect(await shop.phoneWork()).toEqual([]);
      expect(await shop.choice()).toEqual({ marketplace: 'vinted', canStart: true });
      expect(await shop.start()).toMatchObject({ status: 202, body: { id } });
      expect(await shop.phoneWork()).toEqual(['vinted:listing_import']);
      expect(await shop.imports()).toEqual([{ id, status: 'reading' }]);
      expect(await shop.choice()).toMatchObject({ canStart: false });
    });
  });

  it('asks for read-only checks of every linked marketplace, where each runs, and says what it is doing', async () => {
    const { token, accountId, ids, phoneWork } = await seller([
      { marketplace: 'depop', runsOn: 'phone' },
      { marketplace: 'mercari', runsOn: 'cloud' },
    ]);
    const before = await api.call('getSyncStatus', { token });
    expect(before.body.data).toEqual([
      { marketplace: 'depop', state: 'not_synced', statusText: 'Not checked yet', readOnly: false },
      {
        marketplace: 'mercari',
        state: 'not_synced',
        statusText: 'Not checked yet',
        readOnly: false,
      },
    ]);

    const synced = await api.call('requestSync', { token });
    expect(synced.status).toBe(200);
    expect(synced.body.data).toEqual([
      { marketplace: 'depop', state: 'syncing', statusText: 'Checking sales...', readOnly: false },
      {
        marketplace: 'mercari',
        state: 'syncing',
        statusText: 'Checking sales...',
        readOnly: false,
      },
    ]);
    // Depop runs on the phone: its sale check, offer read, and listings (never imported: the
    // first import) wait there. Mercari runs in the cloud: its sale check is the runner's job
    // (Mercari's offers are not read).
    expect(await phoneWork()).toEqual([
      'depop:listing_import',
      'depop:offer_check',
      'depop:sale_check',
    ]);
    const { rows } = await sql<{ key: string }>`
      select key from graphile_worker.jobs where key = ${`sale-check:${ids.mercari ?? ''}`}
    `.execute(api.db);
    expect(rows).toHaveLength(1);
    const schedule = await api.db
      .selectFrom('sale_check_schedule')
      .select(['marketplace', 'next_reason'])
      .where('account_id', '=', accountId)
      .orderBy('marketplace')
      .execute();
    expect(schedule).toEqual([
      { marketplace: 'depop', next_reason: 'sync' },
      { marketplace: 'mercari', next_reason: 'sync' },
    ]);

    // Synced again while the reads wait: nothing more is queued.
    await api.call('requestSync', { token });
    expect(await phoneWork()).toEqual([
      'depop:listing_import',
      'depop:offer_check',
      'depop:sale_check',
    ]);
  });

  it('does not read a marketplace again within 2 minutes of its last check', async () => {
    const { token, accountId, phoneWork } = await seller([
      { marketplace: 'depop', runsOn: 'phone' },
    ]);
    await api.call('requestSync', { token });
    // The phone ran both reads.
    await api.db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    await api.db
      .updateTable('sale_check_schedule')
      .set({ last_started_at: sql<Date>`now()` })
      .where('account_id', '=', accountId)
      .execute();
    await api.call('requestSync', { token });
    expect(await phoneWork()).toEqual([]);

    await api.db
      .updateTable('sale_check_schedule')
      .set({ last_started_at: sql<Date>`now() - interval '3 minutes'` })
      .where('account_id', '=', accountId)
      .execute();
    await api.db
      .updateTable('offer_check')
      .set({ requested_at: sql<Date>`now() - interval '3 minutes'` })
      .where('account_id', '=', accountId)
      .execute();
    await api.call('requestSync', { token });
    expect(await phoneWork()).toEqual(['depop:offer_check', 'depop:sale_check']);
  });

  it('syncs a read-only account like any other and queues nothing that could change it', async () => {
    const { token, accountId, phoneWork } = await seller([
      { marketplace: 'depop', runsOn: 'phone', readOnly: true },
    ]);
    const synced = await api.call('requestSync', { token });
    expect(synced.body.data).toEqual([
      { marketplace: 'depop', state: 'syncing', statusText: 'Checking sales...', readOnly: true },
    ]);
    expect(await phoneWork()).toEqual([
      'depop:listing_import',
      'depop:offer_check',
      'depop:sale_check',
    ]);
    const operations = await api.db
      .selectFrom('marketplace_operation')
      .select('id')
      .where('account_id', '=', accountId)
      .execute();
    expect(operations).toEqual([]);
  });

  it('reads the listings on every sync: the first import when none ran, then again once the last one finished', async () => {
    const { token, accountId, phoneWork } = await seller([
      { marketplace: 'depop', runsOn: 'phone' },
    ]);
    const imports = () =>
      api.db
        .selectFrom('listing_import')
        .select(['status'])
        .where('account_id', '=', accountId)
        .orderBy('created_at')
        .execute();
    // Never imported (linked before linking imported): the sync imports.
    await api.call('requestSync', { token });
    expect(await imports()).toEqual([{ status: 'reading' }]);

    // While it reads, a sync reads nothing more of the listings.
    await api.db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    await api.db.deleteFrom('sale_check_schedule').where('account_id', '=', accountId).execute();
    await api.db.deleteFrom('offer_check').where('account_id', '=', accountId).execute();
    await api.call('requestSync', { token });
    expect(await imports()).toEqual([{ status: 'reading' }]);
    expect(await phoneWork()).toEqual(['depop:offer_check', 'depop:sale_check']);

    // Finished 3 minutes ago: the next sync reads them again (a read of the listings Listora
    // has takes its list pages only).
    const finish = (ago: string) =>
      sql`
      update listing_import set status = 'finished', read_at = now() - ${ago}::interval,
        created_at = now() - ${ago}::interval, finished_at = now() - ${ago}::interval
      where account_id = ${accountId} and status = 'reading'
    `.execute(api.db);
    await finish('3 minutes');
    await api.db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    await api.db.deleteFrom('sale_check_schedule').where('account_id', '=', accountId).execute();
    await api.db.deleteFrom('offer_check').where('account_id', '=', accountId).execute();
    await api.call('requestSync', { token });
    expect(await imports()).toEqual([{ status: 'finished' }, { status: 'reading' }]);
    expect(await phoneWork()).toEqual([
      'depop:listing_import',
      'depop:offer_check',
      'depop:sale_check',
    ]);

    // One that finished within the last 2 minutes is not read again.
    await finish('0 seconds');
    await api.db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    await api.call('requestSync', { token });
    expect(await imports()).toHaveLength(2);
  });

  it('says what the last sync found, and a failure in words the seller can act on', async () => {
    const { token, accountId, ids } = await seller([
      { marketplace: 'depop', runsOn: 'phone' },
      { marketplace: 'poshmark', runsOn: 'phone' },
    ]);
    const succeededAt = new Date('2026-10-28T12:00:00.000Z');
    await api.db
      .insertInto('sale_check_schedule')
      .values([
        {
          account_id: accountId,
          connection_id: ids.depop ?? '',
          marketplace: 'depop',
          next_check_at: new Date(),
          next_reason: 'scheduled',
          last_succeeded_at: succeededAt,
        },
        {
          account_id: accountId,
          connection_id: ids.poshmark ?? '',
          marketplace: 'poshmark',
          next_check_at: new Date(),
          next_reason: 'scheduled',
        },
      ])
      .execute();
    const run = (marketplace: 'depop' | 'poshmark', fields: Record<string, unknown>) =>
      api.db
        .insertInto('sale_check_run')
        .values({
          account_id: accountId,
          connection_id: ids[marketplace] ?? '',
          marketplace,
          kind: 'scheduled',
          reason: 'sync',
          host: 'phone',
          finished_at: sql<Date>`now()`,
          ...fields,
        })
        .execute();
    // Depop's first check read its whole sales history; Poshmark's failed.
    await run('depop', {
      outcome: 'succeeded',
      since: null,
      orders_seen: 52,
      items_seen: 52,
      new_orders: 52,
    });
    await run('poshmark', {
      outcome: 'failed',
      error_code: 'automation_step_failed',
      error_message: 'Poshmark showed a page Listora does not know.',
    });
    await api.db
      .insertInto('offer_check')
      .values({
        account_id: accountId,
        connection_id: ids.depop ?? '',
        marketplace: 'depop',
        last_outcome: 'succeeded',
        last_succeeded_at: new Date('2026-10-28T11:00:00.000Z'),
        offers_seen: 1,
      })
      .execute();

    const status = await api.call('getSyncStatus', { token });
    expect(status.body.data).toEqual([
      {
        marketplace: 'depop',
        state: 'synced',
        statusText: '52 sales found, 1 offer waiting',
        lastSyncedAt: succeededAt.toISOString(),
        readOnly: false,
      },
      {
        marketplace: 'poshmark',
        state: 'failed',
        // No internal code or diagnostic reaches the seller.
        statusText:
          "Couldn't check your sales. A new sale there isn't in Listora yet. Tap Try again.",
        readOnly: false,
      },
    ]);

    // A later check that found nothing new.
    await run('depop', {
      outcome: 'succeeded',
      since: sql<Date>`now() - interval '1 hour'`,
      orders_seen: 3,
      items_seen: 3,
      new_orders: 0,
      started_at: sql<Date>`now() + interval '1 second'`,
    });
    const later = await api.call('getSyncStatus', { token });
    expect(later.body.data[0]?.statusText).toBe('No new sales, 1 offer waiting');

    // The check of the listings the last import no longer showed is part of reading them.
    const read = await api.db
      .insertInto('listing_import')
      .values({
        account_id: accountId,
        connection_id: ids.depop ?? '',
        marketplace: 'depop',
        host: 'phone',
        status: 'finished',
        read_at: sql<Date>`now()`,
        finished_at: sql<Date>`now()`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('phone_work')
      .values({
        account_id: accountId,
        connection_id: ids.depop ?? '',
        marketplace: 'depop',
        purpose: 'listing_check',
        import_id: read.id,
      })
      .execute();
    const checking = await api.call('getSyncStatus', { token });
    expect(checking.body.data[0]).toMatchObject({
      state: 'syncing',
      statusText: 'Reading your listings...',
    });
  });

  describe('what a sync could not read', () => {
    /** A finished sale check of the connection, the newest so far. */
    async function saleCheck(
      shop: { accountId: string; ids: Partial<Record<Marketplace, string>> },
      marketplace: Marketplace,
      fields: Record<string, unknown>,
    ) {
      sequence += 1;
      await api.db
        .insertInto('sale_check_run')
        .values({
          account_id: shop.accountId,
          connection_id: shop.ids[marketplace] ?? '',
          marketplace,
          kind: 'scheduled',
          reason: 'sync',
          host: 'phone',
          started_at: sql<Date>`now() + make_interval(secs => ${sequence})`,
          finished_at: sql<Date>`now() + make_interval(secs => ${sequence})`,
          ...fields,
        })
        .execute();
    }

    it("names what the seller can fix about a sale check, and nothing of a fault that is Listora's own", async () => {
      const shop = await seller([{ marketplace: 'depop', runsOn: 'phone' }]);
      const line = async (code: string) => {
        await saleCheck(shop, 'depop', {
          outcome: 'failed',
          error_code: code,
          error_message: `internal words for ${code}`,
        });
        return statusOf(shop.token, 'depop');
      };

      // A check the marketplace wants the seller to complete, in the app.
      expect(await line('stopped_for_check')).toEqual({
        marketplace: 'depop',
        state: 'failed',
        statusText:
          "Couldn't check your sales. Depop asked to check it's you. Keep Listora open and tap Try again to finish the check.",
        readOnly: false,
      });
      // A sign-in that ran out, or that this device never held.
      for (const code of ['session_rejected', 'no_session']) {
        expect((await line(code))?.statusText).toBe(
          "Couldn't check your sales. Listora is signed out of Depop. Link Depop again in Link accounts.",
        );
      }
      for (const code of ['captcha', 'bot_check', 'login_challenge']) {
        expect((await line(code))?.statusText).toBe(
          "Couldn't check your sales. Depop asked to check it's you. Link Depop again in Link accounts.",
        );
      }

      // Listora's own faults: the line says the read didn't get through, and never why.
      const own = [
        'element_missing',
        'step_timeout',
        'timeout',
        'rate_limited',
        'server_error',
        'unreachable',
        'browser_unavailable',
        'script_error',
        'interrupted',
        'phone_stopped',
        'unsupported',
        'error',
        'a_code_added_later',
      ];
      for (const code of own) {
        expect(await line(code)).toEqual({
          marketplace: 'depop',
          state: 'failed',
          statusText:
            "Couldn't check your sales. A new sale there isn't in Listora yet. Tap Try again.",
          readOnly: false,
        });
      }

      // The next check that gets through ends it.
      await saleCheck(shop, 'depop', {
        outcome: 'succeeded',
        since: sql<Date>`now() - interval '1 hour'`,
        orders_seen: 0,
        items_seen: 0,
        new_orders: 0,
      });
      expect(await statusOf(shop.token, 'depop')).toMatchObject({
        state: 'synced',
        statusText: 'No new sales',
      });
    });

    it('names what the seller can fix about a read of the offers and of the listings', async () => {
      const shop = await seller([{ marketplace: 'depop', runsOn: 'phone' }]);
      const { accountId, ids, token } = shop;
      await saleCheck(shop, 'depop', {
        outcome: 'succeeded',
        since: sql<Date>`now() - interval '1 hour'`,
        orders_seen: 0,
        items_seen: 0,
        new_orders: 0,
      });
      await api.db
        .insertInto('offer_check')
        .values({
          account_id: accountId,
          connection_id: ids.depop ?? '',
          marketplace: 'depop',
          last_outcome: 'failed',
          last_error_code: 'stopped_for_check',
          last_error_message: 'internal words',
        })
        .execute();
      const offers = (code: string) =>
        api.db
          .updateTable('offer_check')
          .set({ last_error_code: code })
          .where('connection_id', '=', ids.depop ?? '')
          .execute();
      expect((await statusOf(token, 'depop'))?.statusText).toBe(
        "Couldn't check your offers. Depop asked to check it's you. Keep Listora open and tap Try again to finish the check.",
      );
      await offers('no_session');
      expect((await statusOf(token, 'depop'))?.statusText).toBe(
        "Couldn't check your offers. Listora is signed out of Depop. Link Depop again in Link accounts.",
      );
      await offers('element_missing');
      expect((await statusOf(token, 'depop'))?.statusText).toBe(
        "Couldn't check your offers. A new offer there isn't in Listora yet. Tap Try again.",
      );

      // The offers read again; the newest read of the listings stopped partway.
      await api.db
        .updateTable('offer_check')
        .set({ last_outcome: 'succeeded', last_error_code: null, offers_seen: 0 })
        .where('connection_id', '=', ids.depop ?? '')
        .execute();
      const read = await api.db
        .insertInto('listing_import')
        .values({
          account_id: accountId,
          connection_id: ids.depop ?? '',
          marketplace: 'depop',
          host: 'phone',
          status: 'finished',
          imported: 3,
          error_code: 'stopped_for_check',
          error_message: 'internal words',
          read_at: sql<Date>`now()`,
          finished_at: sql<Date>`now()`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      expect(await statusOf(token, 'depop')).toMatchObject({
        state: 'failed',
        statusText:
          "Couldn't read all your listings. Depop asked to check it's you. Keep Listora open and tap Try again to finish the check.",
      });
      // One that stopped at a fault of Listora's own says what it brought, as before.
      await api.db
        .updateTable('listing_import')
        .set({ error_code: 'element_missing' })
        .where('id', '=', read.id)
        .execute();
      expect(await statusOf(token, 'depop')).toMatchObject({
        state: 'synced',
        statusText: 'No new sales, 3 new items',
      });
    });

    it('tells the seller of a shop that is signed out or has to be linked again, and since when, and reads nothing of it', async () => {
      const shop = await seller([
        { marketplace: 'depop', runsOn: 'phone' },
        { marketplace: 'poshmark', runsOn: 'phone', readOnly: true },
        // Vinted's reads are on for every seller: a check that stopped it is told like any.
        { marketplace: 'vinted', runsOn: 'phone' },
        // eBay has no read that is shown: it is no part of a sync, linked or not.
        { marketplace: 'ebay', runsOn: 'phone' },
      ]);
      const { accountId, ids, token, phoneWork } = shop;
      await api.db
        .insertInto('sale_check_schedule')
        .values({
          account_id: accountId,
          connection_id: ids.depop ?? '',
          marketplace: 'depop',
          next_check_at: new Date(),
          next_reason: 'retry',
          last_succeeded_at: TWO_DAYS_AGO,
          last_started_at: sql<Date>`now()`,
          last_finished_at: sql<Date>`now()`,
          last_outcome: 'challenge',
        })
        .execute();
      // The check that met Depop's sign-in page, which left the shop waiting for a new link.
      await saleCheck(shop, 'depop', {
        outcome: 'challenge',
        error_code: 'session_rejected',
        error_message: 'Depop signed Listora out. Link Depop again in Link accounts.',
      });
      const relink = (
        marketplace: Marketplace,
        status: 'reauth_required' | 'revoked',
        code: string,
      ) =>
        api.db
          .updateTable('marketplace_connection')
          .set({
            status,
            last_error_code: code,
            last_error: 'internal words',
            last_error_at: sql<Date>`now()`,
            token_ciphertext: null,
          })
          .where('id', '=', ids[marketplace] ?? '')
          .execute();
      await relink('depop', 'reauth_required', 'session_rejected');
      await relink('poshmark', 'revoked', 'captcha');
      await relink('vinted', 'reauth_required', 'captcha');
      await relink('ebay', 'reauth_required', 'session_rejected');
      // As every seller's server runs: only the reads that are on for sellers are shown.
      useMarketplaceFeatures('verified');
      onTestFinished(() => {
        useMarketplaceFeatures('all');
      });

      const expected = [
        {
          marketplace: 'depop',
          state: 'failed',
          statusText:
            "Listora is signed out, so your sales there aren't being checked. Link Depop again in Link accounts.",
          lastSyncedAt: TWO_DAYS_AGO.toISOString(),
          readOnly: false,
        },
        {
          marketplace: 'poshmark',
          state: 'failed',
          statusText:
            "It has to be linked again, so your sales there aren't being checked. Link Poshmark again in Link accounts.",
          readOnly: true,
        },
        {
          marketplace: 'vinted',
          state: 'failed',
          statusText:
            "It has to be linked again, so your sales there aren't being checked. Link Vinted again in Link accounts.",
          readOnly: false,
        },
      ];
      expect((await api.call('getSyncStatus', { token })).body.data).toEqual(expected);

      // Sync now says the same, and asks for no read of a shop that cannot be read.
      const synced = await api.call('requestSync', { token });
      expect(synced.status).toBe(200);
      expect(synced.body.data).toEqual(expected);
      expect(await phoneWork()).toEqual([]);
      const { rows } = await sql<{ key: string }>`
        select key from graphile_worker.jobs
        where key = any(${Object.values(ids).map((id) => `sale-check:${id}`)}::text[])
      `.execute(api.db);
      expect(rows).toEqual([]);
      const imports = await api.db
        .selectFrom('listing_import')
        .select('id')
        .where('account_id', '=', accountId)
        .execute();
      expect(imports).toEqual([]);

      // Linked again: the line is the shop's own sync once more.
      await api.db
        .updateTable('marketplace_connection')
        .set({
          status: 'connected',
          token_ciphertext: Buffer.from('sealed'),
          last_error_code: null,
          last_error: null,
          last_error_at: null,
        })
        .where('id', '=', ids.depop ?? '')
        .execute();
      await saleCheck(shop, 'depop', {
        outcome: 'succeeded',
        since: sql<Date>`now() - interval '2 days'`,
        orders_seen: 2,
        items_seen: 2,
        new_orders: 2,
      });
      expect(await statusOf(token, 'depop')).toMatchObject({
        state: 'synced',
        statusText: '2 new sales',
      });
    });
  });

  it('shows another account nothing', async () => {
    const owner = await seller([{ marketplace: 'depop', runsOn: 'phone' }]);
    await api.call('requestSync', { token: owner.token });
    const stranger = await seller([]);
    const status = await api.call('getSyncStatus', { token: stranger.token });
    expect(status.body.data).toEqual([]);
    expect(await stranger.phoneWork()).toEqual([]);
  });
});
