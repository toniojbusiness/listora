/**
 * The words the seller reads were rewritten (docs/features/wording.md), and nothing else was:
 * on real Postgres, a seller who added a client, typed a code, set prices and wrote her own
 * text opens every screen whose words changed (Today, Tasks, the sync line, Import listings),
 * and every client, item, code, price, text and listing she has is, column for column, what it
 * was before. The words those screens show her pass the word list.
 *
 * Every client, item and code is invented.
 */
import { jsonb } from '@listora/db';
import { sellerWordProblems } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from './test-support.ts';

const SELLER = 'plain.words@example.com';

describe('plain words change nothing the seller set up (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;

  beforeAll(async () => {
    api = await createTestApi('plain_words');
    token = await api.signIn(SELLER);
    accountId = (await api.tenantOf(SELLER)).accountId;
  });

  afterAll(async () => {
    await api.close();
  });

  /** Everything she set up, row for row and column for column. */
  async function setup() {
    const rows = (table: 'client' | 'inventory_item' | 'marketplace_listing' | 'user_task') =>
      api.db
        .selectFrom(table)
        .selectAll()
        .where('account_id', '=', accountId)
        .orderBy('id')
        .execute();
    return {
      clients: await rows('client'),
      items: await rows('inventory_item'),
      listings: await rows('marketplace_listing'),
      tasks: await rows('user_task'),
    };
  }

  it('leaves every client, item, code, price, text and listing as it was, and speaks plainly', async () => {
    const client = await api.call('createClient', {
      token,
      body: { name: 'Invented Client', codeLetters: 'IC' },
    });
    expect(client.status).toBe(201);
    const theirs = await api.call('createItem', {
      token,
      body: {
        details: {
          title: 'Wool coat, camel',
          description: 'Her own words about the coat.',
          listPrice: { amountCents: 6400, currency: 'USD' },
        },
        owner: { ownership: 'client', clientId: client.body.id },
      },
    });
    const mine = await api.call('createItem', {
      token,
      body: {
        details: { title: 'Denim jacket', listPrice: { amountCents: 3200, currency: 'USD' } },
        owner: { ownership: 'own' },
      },
    });
    expect([theirs.status, mine.status]).toEqual([201, 201]);
    // The code she typed by hand, not the one Listora gave.
    const typed = await api.call('setItemClientCode', {
      token,
      params: { itemId: theirs.body.id },
      body: { code: 'IC014' },
    });
    expect(typed.status).toBe(200);
    // Her Poshmark shop, linked by signing in and signed out since, with a listing for sale.
    const connection = await api.db
      .insertInto('marketplace_connection')
      .values({
        account_id: accountId,
        marketplace: 'poshmark',
        mode: 'automation',
        status: 'reauth_required',
        runs_on: 'phone',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: theirs.body.id,
        marketplace: 'poshmark',
        connection_id: connection.id,
        status: 'active',
        title: 'Wool coat, camel IC014',
        description: 'Her own words on Poshmark.',
        price_cents: 6400,
        external_listing_id: 'invented-listing-1',
        external_url: 'https://poshmark.com/listing/invented-listing-1',
      })
      .execute();
    await api.db
      .insertInto('user_task')
      .values({
        account_id: accountId,
        kind: 'reconnect',
        urgency: 'normal',
        payload: jsonb({ marketplace: 'poshmark' }),
      })
      .execute();

    const before = await setup();
    expect(before.clients).toHaveLength(1);
    expect(before.items.map((item) => item.client_code)).toContain('IC014');

    const today = await api.call('getToday', { token });
    const tasks = await api.call('listTasks', { token });
    const sync = await api.call('getSyncStatus', { token });
    const imports = await api.call('listListingImports', { token });
    expect([today.status, tasks.status, sync.status, imports.status]).toEqual([200, 200, 200, 200]);

    expect(await setup()).toEqual(before);

    const words = [
      ...today.body.cards.flatMap((card) => [card.title, card.detail, card.action.label]),
      ...tasks.body.data.flatMap((task) => [task.title, task.instructions]),
      ...sync.body.data.map((line) => line.statusText),
      ...imports.body.marketplaces.flatMap((row) => [row.unavailableReason]),
    ].filter((sentence): sentence is string => sentence !== undefined && sentence !== '');
    expect(words).toContain('Link Poshmark again');
    expect(
      words.flatMap((sentence) => sellerWordProblems(sentence).map((p) => `${sentence}: ${p}`)),
    ).toEqual([]);
  });
});
