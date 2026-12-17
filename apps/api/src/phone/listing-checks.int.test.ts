/**
 * A listing that left the shop, as the app installed on the seller's iPad meets it over the API
 * (docs/features/imports.md, "Listings that left the shop"; real Postgres). That app was built
 * before the checks (commit a4e732bd) and cannot be updated for now, so everything here is what
 * that build sends and can read, taken from its source:
 *
 * - it claims with `installationId`, `runtimeVersion` 3, and `appOpen`, keeps a run's `purpose`
 *   as a plain string, and hands each call to the runtime by the call's own script name
 *   (`PhoneWorkService.swift`); its read-only guard lets only the read scripts through
 *   (`PhoneReadOnlyGuard.readScripts`);
 * - it shows a Today card of a kind it does not know with the server's title and detail and a
 *   button for the action, which opens the item when the destination is `item`
 *   (`TodayCardContent.swift`);
 * - "Mark as sold" on the item is `createSale`.
 *
 * The phone runtime's own run of the checks on the fake Depop is in @listora/automation
 * (imports/reconcile.int.test.ts).
 */
import { randomUUID } from 'node:crypto';

import { createInventoryItem, jsonb } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';

const SELLER = 'listing-checks-seller@example.com';
const NOW_SECONDS = Math.floor(Date.now() / 1000);

/** What the installed build knows (a4e732bd), from its source. */
const INSTALLED_APP = {
  runtimeVersion: 3,
  purposes: [
    'operation',
    'session_check',
    'sale_check',
    'sale_history',
    'listing_import',
    'label_read',
    'offer_check',
    'offer_response',
  ],
  readScripts: ['read', 'health', 'orders', 'listings', 'labels', 'offers', 'offer'],
  cardKinds: [
    'delist',
    'ship',
    'reconnect',
    'review_drafts',
    'give_back',
    'finish_listing',
    'pickup_heads_up',
  ],
  cardFields: [
    'id',
    'kind',
    'urgency',
    'title',
    'detail',
    'action',
    'item',
    'shipment',
    'delist',
    'connection',
    'drafts',
    'pickup',
  ],
  destinations: ['item', 'sale', 'marketplaces', 'drafts', 'pickups'],
} as const;

const depopCookie = {
  name: 'access_token',
  value: 'depop-session-secret',
  domain: '.depop.com',
  path: '/',
  expires: NOW_SECONDS + 86_400,
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
} as const;

describe('a listing that left the shop, for the installed app (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  const installationId = randomUUID();
  const SLUG = 'shop-plaid-skirt-41';

  beforeAll(async () => {
    api = await createTestApi('listing_checks_api');
    token = await api.signIn(SELLER);
  });

  afterAll(async () => {
    await api.close();
  });

  /** The app's claim, as that build sends it with the app open. */
  const claim = () =>
    api.call('claimPhoneRun', {
      token,
      body: { installationId, runtimeVersion: INSTALLED_APP.runtimeVersion, appOpen: true },
    });

  /** Claims the next run, checks it is the one expected, and answers its one call. */
  async function run(purpose: string, value?: unknown) {
    const claimed = await claim();
    expect(claimed.status).toBe(200);
    const given = claimed.body.run;
    expect(given).toMatchObject({ purpose, marketplace: 'depop' });
    if (given?.call === undefined) throw new Error(`no call for ${purpose}`);
    const answered = await api.call('answerPhoneCall', {
      token,
      params: { runId: given.id, index: String(given.call.index) },
      body: {
        installationId,
        answer: {
          type: 'ran',
          result: {
            ok: true,
            mutated: false,
            steps: ['a step'],
            ...(value === undefined ? {} : { value }),
          },
        },
      },
    });
    expect(answered.status).toBe(200);
    // One call, and the run is over.
    expect(answered.body).toEqual({});
    return given;
  }

  const askedCards = async () => {
    const today = await api.call('getToday', { token });
    expect(today.status).toBe(200);
    return today.body.cards.filter((card) => card.kind === 'sold_unrecorded');
  };

  it('hands the check to the app, records what it read, asks where it sold, and takes her answer', async () => {
    const tenant = await api.tenantOf(SELLER);
    const registered = await api.call('registerDevice', {
      token,
      params: { installationId },
      body: {
        name: "Sam's iPad",
        platform: 'ios',
        appVersion: '1.0',
        runtimeVersion: INSTALLED_APP.runtimeVersion,
      },
    });
    expect(registered.status).toBe(200);
    const linked = await api.call('linkMarketplaceSession', {
      token,
      params: { marketplace: 'depop' },
      body: { cookies: [depopCookie], installationId },
    });
    expect(linked.status).toBe(201);
    const connection = await api.db
      .selectFrom('marketplace_connection')
      .select('id')
      .where('account_id', '=', tenant.accountId)
      .where('marketplace', '=', 'depop')
      .executeTakeFirstOrThrow();

    // A listing Listora holds as active there, on an item with the seller's code.
    const item = await createInventoryItem(api.db, tenant.accountId, {
      title: 'Plaid skirt',
      status: 'listed',
      list_price_cents: 2400,
    });
    const listing = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: item.id,
        marketplace: 'depop',
        connection_id: connection.id,
        status: 'active',
        external_listing_id: SLUG,
        price_cents: 2400,
        listed_at: sql<Date>`now() - interval '2 days'`,
        last_verified_at: sql<Date>`now() - interval '1 day'`,
        created_at: sql<Date>`now() - interval '2 days'`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    // Linking's own work, each answered as the app answers it: the sign-in check, the first
    // sale check (no sales), and the import, whose one page shows no listing for sale: the
    // seller marked the skirt as sold on Depop by hand.
    await run('session_check');
    await run('sale_check', []);
    const imported = await run('listing_import', { listings: [], next: null });
    expect(imported.call?.input).toMatchObject({ call: { script: 'listings', held: [SLUG] } });

    // The check: a purpose that build has no words for, which it keeps as a string.
    const claimed = await claim();
    expect(claimed.status).toBe(200);
    const check = claimed.body.run;
    expect(check).toMatchObject({ purpose: 'listing_check', marketplace: 'depop' });
    expect(INSTALLED_APP.purposes).not.toContain(check?.purpose);
    expect(check?.purpose.length).toBeLessThanOrEqual(64);
    expect(check).not.toHaveProperty('operationId');
    // What it runs: the read script, by name, in the version of calls it speaks. Its own
    // read-only guard lets that script through.
    const input = check?.call?.input as {
      runtimeVersion: number;
      name: string;
      call: { script: string; ref: Record<string, unknown> };
    };
    expect(input).toMatchObject({
      runtimeVersion: INSTALLED_APP.runtimeVersion,
      name: 'read listing',
      call: { script: 'read', ref: { listingId: listing.id, externalListingId: SLUG } },
    });
    expect(INSTALLED_APP.readScripts).toContain(input.call.script);

    // Its answer: the listing's own page reads sold.
    const answered = await api.call('answerPhoneCall', {
      token,
      params: { runId: check?.id ?? '', index: String(check?.call?.index) },
      body: {
        installationId,
        answer: {
          type: 'ran',
          result: {
            ok: true,
            mutated: false,
            steps: ['read the listing'],
            value: {
              found: true,
              externalListingId: SLUG,
              externalUrl: `https://www.depop.com/products/${SLUG}/`,
              status: 'sold',
              title: null,
              description: 'Plaid skirt.',
              priceCents: 2400,
              currency: 'USD',
              revision: Date.now(),
              refreshedAt: null,
            },
          },
        },
      },
    });
    expect(answered.status).toBe(200);
    expect(answered.body).toEqual({});
    const item$ = await api.call('getItem', { token, params: { itemId: item.id } });
    expect(item$.body).toMatchObject({
      status: 'listed',
      listings: [
        {
          marketplace: 'depop',
          status: 'sold',
          statusDisplay: { label: 'Sold on Depop' },
        },
      ],
    });
    // Not asked yet: Depop's own sales are looked at first, which the read asked for.
    expect(await askedCards()).toEqual([]);
    await run('sale_check', []);
    expect((await claim()).body).not.toHaveProperty('run');

    // Today asks, with nothing that build cannot read: a kind it shows as a generic card, the
    // server's words, and a button that opens the item.
    const cards = await askedCards();
    expect(cards).toEqual([
      {
        id: `sold_unrecorded:${listing.id}`,
        kind: 'sold_unrecorded',
        urgency: 'high',
        title: 'Where did Plaid skirt sell?',
        detail:
          "Depop shows this listing as sold, but Listora has no sale for it. Open the item and tap Mark as sold to say where it sold. If it didn't sell, put it back for sale on Depop.",
        action: { label: 'Open item', destination: 'item', itemId: item.id },
        item: { id: item.id, sku: item.sku, title: 'Plaid skirt' },
      },
    ]);
    const [card] = cards;
    expect(INSTALLED_APP.cardKinds).not.toContain(card?.kind);
    expect(INSTALLED_APP.destinations).toContain(card?.action.destination);
    for (const field of Object.keys(card ?? {})) {
      expect(INSTALLED_APP.cardFields).toContain(field);
    }

    // Until she answers, the item goes on no other marketplace: the server says why.
    const posted = await api.call('createListing', {
      token,
      params: { itemId: item.id },
      body: {
        marketplace: 'poshmark',
        variant: {
          title: 'Plaid skirt',
          description: 'Plaid skirt.',
          price: { amountCents: 2400, currency: 'USD' },
        },
      },
    });
    expect(posted.status).toBe(409);
    expect(posted.error).toMatchObject({
      code: 'invalid_state_transition',
      message:
        "Depop shows this item as sold, so it can't be listed yet. Tap Mark as sold to say where it sold. If it didn't sell, tap Relist to put it back for sale on Depop.",
    });

    // Her answer, Mark as sold: it sold on Poshmark. The sale is recorded and the card is gone.
    const sold = await api.call('createSale', {
      token,
      body: {
        marketplace: 'poshmark',
        items: [{ itemId: item.id, salePrice: { amountCents: 2200, currency: 'USD' } }],
      },
    });
    expect(sold.status).toBe(201);
    expect(await askedCards()).toEqual([]);
    expect((await api.call('getItem', { token, params: { itemId: item.id } })).body).toMatchObject({
      status: 'sold',
    });
  });

  it('takes relisting the listing as her answer that it did not sell', async () => {
    const tenant = await api.tenantOf(SELLER);
    const connection = await api.db
      .selectFrom('marketplace_connection')
      .select('id')
      .where('account_id', '=', tenant.accountId)
      .where('marketplace', '=', 'depop')
      .executeTakeFirstOrThrow();
    const item = await createInventoryItem(api.db, tenant.accountId, {
      title: 'Band tee',
      description: 'Band tee, worn once.',
      status: 'listed',
      list_price_cents: 1800,
    });
    const derivative = (kind: string) => ({
      key: `public/photos/${item.id}/${kind}.jpg`,
      width: 400,
      height: 400,
      byteSize: 1000,
      sha256: 'a'.repeat(64),
    });
    await api.db
      .insertInto('photo')
      .values({
        account_id: tenant.accountId,
        item_id: item.id,
        position: 0,
        role: 'front',
        storage_key: `uploads/${item.id}`,
        width: 1200,
        height: 1200,
        sha256: 'b'.repeat(64),
        phash: '0'.repeat(16),
        status: 'ready',
        processed_at: new Date(),
        derivatives: jsonb({
          original: derivative('original'),
          ai: derivative('ai'),
          thumbnail: derivative('thumbnail'),
          listing: derivative('listing'),
        }),
      })
      .execute();
    // Read as sold with no sale a moment ago, and a listing of it ended on another marketplace.
    const sold = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: item.id,
        marketplace: 'depop',
        connection_id: connection.id,
        status: 'sold',
        external_listing_id: 'shop-band-tee-7',
        title: 'Band tee',
        description: 'Band tee, worn once.',
        price_cents: 1800,
        listed_at: sql<Date>`now() - interval '2 days'`,
        ended_at: sql<Date>`now() - interval '1 minute'`,
        sold_unrecorded_at: sql<Date>`now() - interval '1 minute'`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const elsewhere = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: item.id,
        marketplace: 'mercari',
        status: 'ended',
        external_listing_id: 'm-band-tee-7',
        title: 'Band tee',
        description: 'Band tee, worn once.',
        price_cents: 1800,
        listed_at: sql<Date>`now() - interval '9 days'`,
        ended_at: sql<Date>`now() - interval '3 days'`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const refusal = {
      code: 'invalid_state_transition',
      message:
        "Depop shows this item as sold, so it can't be put back for sale yet. Tap Mark as sold to say where it sold. If it didn't sell, tap Relist to put it back for sale on Depop.",
    };

    // Not on another marketplace while Depop shows it sold.
    const other = await api.call('relistListing', { token, params: { listingId: elsewhere.id } });
    expect(other.status).toBe(409);
    expect(other.error).toMatchObject(refusal);
    // On Depop itself: that is her answer, and it goes ahead.
    const relisted = await api.call('relistListing', { token, params: { listingId: sold.id } });
    expect(relisted.status).toBe(202);
    // Answered: the other marketplace is hers to use again.
    const again = await api.call('relistListing', { token, params: { listingId: elsewhere.id } });
    expect(again.status).toBe(202);
  });
});
