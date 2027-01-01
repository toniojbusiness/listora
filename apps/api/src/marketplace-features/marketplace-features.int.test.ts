/**
 * The marketplace feature gate in the API (docs/features/verified-features.md), on real
 * Postgres, with the features that passed live (every deployment's set): the app is told each
 * marketplace's verified features; a feature not verified (Poshmark's and Vinted's offers, every
 * read of eBay today, offer answers everywhere) queues no check, and shows no row, button, or
 * error anywhere the seller looks (Sync, Tasks, Import listings); and a failed read of a verified
 * feature carries no
 * error for the seller. Revise (editing a live listing's details) is offered nowhere and refused
 * before it is queued, while the item and draft listings stay editable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { knownAppFeatureValues, knownMarketplaceFeatureValues } from '@listora/api-contract';
import type { Marketplace } from '@listora/db';
import { APP_FEATURES, MARKETPLACE_FEATURES, useMarketplaceFeatures } from '@listora/marketplaces';

import { createTestApi, type TestApi } from '../test-support.ts';

describe('marketplace features (real Postgres, verified features)', () => {
  let api: TestApi;
  let sequence = 0;

  beforeAll(async () => {
    useMarketplaceFeatures('verified');
    api = await createTestApi('marketplace_features');
  });

  afterAll(async () => {
    await api.close();
    useMarketplaceFeatures('all');
  });

  /** A signed-in seller whose marketplaces are linked on their iPhone. */
  async function seller(marketplaces: Marketplace[]) {
    sequence += 1;
    const email = `features.${String(sequence)}@example.com`;
    const token = await api.signIn(email);
    const { accountId } = await api.tenantOf(email);
    const ids: Partial<Record<Marketplace, string>> = {};
    for (const marketplace of marketplaces) {
      const row = await api.db
        .insertInto('marketplace_connection')
        .values({
          account_id: accountId,
          marketplace,
          mode: 'automation',
          status: 'connected',
          token_ciphertext: Buffer.from('sealed'),
          runs_on: 'phone',
          // Linked by signing in, which asks for its reads.
          reads_asked_at: new Date(),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      ids[marketplace] = row.id;
    }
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

  /** A pending offer the phone read on the connection, with its open task. */
  async function pendingOffer(
    accountId: string,
    connectionId: string,
    marketplace: 'depop' | 'poshmark',
  ) {
    sequence += 1;
    const offer = await api.db
      .insertInto('marketplace_offer')
      .values({
        account_id: accountId,
        connection_id: connectionId,
        marketplace,
        external_offer_id: `offer-${String(sequence)}`,
        listing_title: 'Wool scarf',
        amount_cents: 3000,
        list_price_cents: 4000,
        buyer_name: 'scarffan',
        offer_url: `https://www.${marketplace}.com/offers/${String(sequence)}/`,
        expires_at: new Date(Date.now() + 3_600_000),
      })
      .returning(['id', 'offer_url'])
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('user_task')
      .values({
        account_id: accountId,
        kind: 'answer_offer',
        offer_id: offer.id,
        deep_link: offer.offer_url,
      })
      .execute();
    return offer;
  }

  it('tells the app each marketplace’s verified features, the same list as the contract’s', async () => {
    expect([...knownMarketplaceFeatureValues]).toEqual([...MARKETPLACE_FEATURES]);
    const token = await api.signIn('features.list@example.com');
    const listed = await api.call('listMarketplaceFeatures', { token });
    expect(listed.status).toBe(200);
    expect(listed.body.data).toEqual([
      { marketplace: 'ebay', features: [] },
      {
        marketplace: 'depop',
        features: [
          'sales_history',
          'sale_checks',
          'offers',
          'listing_import',
          'listing_refresh',
          'price_drops',
        ],
      },
      // Poshmark's three reads, and nothing that writes there by itself.
      { marketplace: 'poshmark', features: ['sales_history', 'sale_checks', 'listing_import'] },
      { marketplace: 'mercari', features: ['sales_history', 'sale_checks', 'listing_import'] },
      // Vinted's three reads, by the owner's decision, and nothing that writes there.
      { marketplace: 'vinted', features: ['sales_history', 'sale_checks', 'listing_import'] },
    ]);
    // Listora's own features that have not passed live, the thrift scan among them, are hidden.
    expect([...knownAppFeatureValues]).toEqual([...APP_FEATURES]);
    expect(listed.body.app).toEqual({ features: [] });
  });

  it('syncs only the verified reads, and leaves a marketplace with none out of the sync', async () => {
    const { token, phoneWork } = await seller(['depop', 'poshmark', 'mercari', 'vinted', 'ebay']);
    const synced = await api.call('requestSync', { token });
    expect(synced.status).toBe(200);
    // Poshmark's and Vinted's sales and listings are read, their offers are not: no offer read
    // of theirs passed live. No read of eBay has, so nothing of it is queued or shown.
    expect(await phoneWork()).toEqual([
      'depop:listing_import',
      'depop:offer_check',
      'depop:sale_check',
      'mercari:listing_import',
      'mercari:sale_check',
      'poshmark:listing_import',
      'poshmark:sale_check',
      'vinted:listing_import',
      'vinted:sale_check',
    ]);
    const read = ['depop', 'mercari', 'poshmark', 'vinted'];
    expect(synced.body.data.map((sync) => sync.marketplace)).toEqual(read);
    const status = await api.call('getSyncStatus', { token });
    expect(status.body.data.map((sync) => sync.marketplace)).toEqual(read);
  });

  it('reads no hidden offers, and a failed read reaches the seller as no error', async () => {
    const { token, accountId, ids, phoneWork } = await seller(['depop', 'poshmark']);
    const asked = await api.call('requestOfferChecks', { token });
    expect(asked.body.data).toEqual([{ marketplace: 'depop', status: 'waiting' }]);
    expect(await phoneWork()).toEqual(['depop:offer_check']);

    // Reads that failed earlier, on both (as Poshmark's did before it was hidden).
    await api.db.deleteFrom('phone_work').where('account_id', '=', accountId).execute();
    for (const marketplace of ['depop', 'poshmark'] as const) {
      await api.db
        .insertInto('offer_check')
        .values({
          account_id: accountId,
          connection_id: ids[marketplace] ?? '',
          marketplace,
          requested_at: new Date(),
          last_outcome: 'failed',
          last_error_code: 'element_missing',
          last_error_message: `Listora couldn't read your offers on ${marketplace}'s offers page.`,
        })
        .onConflict((conflict) =>
          conflict.columns(['account_id', 'connection_id']).doUpdateSet({
            last_outcome: 'failed',
            last_error_code: 'element_missing',
            last_error_message: 'failed',
          }),
        )
        .execute();
    }
    const checks = await api.call('listOfferChecks', { token });
    expect(checks.body.data).toEqual([{ marketplace: 'depop', status: 'failed' }]);
    expect(JSON.stringify(checks.body)).not.toContain("couldn't");
    // Poshmark is in the status for its sales and listings; its hidden offer read's failure is
    // no part of it.
    const status = await api.call('getSyncStatus', { token });
    expect(status.body.data.map((sync) => sync.marketplace)).toEqual(['depop', 'poshmark']);
    expect(JSON.stringify(status.body)).not.toContain("couldn't");
    expect(status.body.data.find((sync) => sync.marketplace === 'poshmark')?.state).toBe(
      'not_synced',
    );
  });

  it('shows no answers where they never passed live, refuses one, and hides a hidden marketplace’s offers', async () => {
    const { token, accountId, ids } = await seller(['depop', 'poshmark']);
    const depop = await pendingOffer(accountId, ids.depop ?? '', 'depop');
    const poshmark = await pendingOffer(accountId, ids.poshmark ?? '', 'poshmark');
    const tasks = await api.call('listTasks', { token, query: { status: ['open'] } });
    const offers = tasks.body.data.flatMap((task) =>
      task.offer === undefined ? [] : [task.offer],
    );
    // The Poshmark offer's task doesn't show; the Depop one shows with no Accept, Decline, or
    // Counter, and says where to answer it.
    expect(offers.map((offer) => offer.id)).toEqual([depop.id]);
    expect(offers[0]).toMatchObject({ actions: [], acceptNote: 'Answer this offer in Depop.' });
    expect(offers[0]?.counterRange).toBeUndefined();

    const refused = await api.call('answerOffer', {
      token,
      params: { offerId: depop.id },
      body: { action: 'accept', offerAmount: { amountCents: 3000, currency: 'USD' } },
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'marketplace_action_unavailable',
      message: 'Answer this offer in Depop.',
    });
    const responses = await api.db
      .selectFrom('offer_response')
      .select('id')
      .where('account_id', '=', accountId)
      .execute();
    expect(responses).toEqual([]);
    const hidden = await api.call('getOffer', { token, params: { offerId: poshmark.id } });
    expect(hidden.status).toBe(404);
  });

  it('offers imports only from marketplaces whose imports passed live', async () => {
    const { token } = await seller(['depop', 'poshmark', 'mercari', 'vinted', 'ebay']);
    const listed = await api.call('listListingImports', { token });
    // Vinted's is offered to every seller by the owner's decision, ahead of its live import.
    expect(listed.body.marketplaces.map((entry) => entry.marketplace)).toEqual([
      'depop',
      'poshmark',
      'mercari',
      'vinted',
    ]);
    // eBay has no import.
    const refused = await api.call('startListingImport', {
      token,
      body: { marketplace: 'ebay' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });

  it('offers no revise of a live listing and refuses one, while the item and drafts stay editable', async () => {
    const { token, accountId, ids } = await seller(['depop']);
    const created = await api.call('createItem', {
      token,
      body: {
        details: { title: 'Wool scarf', listPrice: { amountCents: 4000, currency: 'USD' } },
      },
    });
    expect(created.status).toBe(201);
    const variant = {
      title: 'Wool scarf',
      description: 'Soft and warm.',
      price: { amountCents: 4000, currency: 'USD' },
    } as const;
    const live = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: created.body.id,
        connection_id: ids.depop ?? '',
        marketplace: 'depop',
        status: 'active',
        title: variant.title,
        description: variant.description,
        price_cents: variant.price.amountCents,
        external_url: 'https://www.depop.com/products/scarf/',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const listing = await api.call('getListing', { token, params: { listingId: live.id } });
    expect(listing.status).toBe(200);
    const actions = listing.body.availableActions.map((available) => available.action);
    expect(actions).not.toContain('revise');
    expect(actions).toContain('change_price');

    const refused = await api.call('reviseListing', {
      token,
      params: { listingId: live.id },
      body: { variant: { ...variant, title: 'Wool scarf, red' } },
    });
    expect(refused.status).toBe(409);
    expect(refused.error).toMatchObject({ code: 'marketplace_action_unavailable' });
    const operations = await api.db
      .selectFrom('marketplace_operation')
      .select('kind')
      .where('account_id', '=', accountId)
      .execute();
    expect(operations).toEqual([]);

    // A draft listing (of another item: one listing per marketplace) still edits.
    const other = await api.call('createItem', {
      token,
      body: {
        details: { title: 'Wool hat', listPrice: { amountCents: 2000, currency: 'USD' } },
      },
    });
    const draft = await api.call('createListing', {
      token,
      params: { itemId: other.body.id },
      body: { marketplace: 'depop', variant },
    });
    expect(draft.status).toBe(201);
    const replaced = await api.call('replaceListingDraft', {
      token,
      params: { listingId: draft.body.id },
      body: { variant: { ...variant, title: 'Wool scarf, red' } },
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.variant?.title).toBe('Wool scarf, red');
  });
});
