/**
 * When the seller changes an item's code, the code Listora stores for the item's listings
 * follows, against a real Postgres (docs/features/clients.md, "When an item's code changes").
 *
 * This is the sequence that left a client's next code at 21 on a live account on 2026-12-16,
 * read there in kinds, numbers, and times: a client with codes 1 to 14; one more item whose
 * Depop listing was imported with the code line 15; five items created with the next codes 16
 * to 20; all six posted (Poshmark by Listora and read back, Depop for the five by hand and
 * confirmed, so Listora has no id on the shop for those); then she typed 9 to 14 on the six
 * items, the codes on their stickers. The posted listings kept 15 to 20, and the next code
 * passed over them.
 *
 * Every call that makes or changes an item is one the installed iPad app makes. What a shop
 * did (a posting carried out, a listing read) is set down as the engine and the import left it
 * on that account. Every client, item, and listing is invented.
 */
import { clientCodeHolders, jsonb } from '@listora/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'code-change.owner@example.com';
const TEXT = 'An invented garment, worn twice.';

describe("an item's code changes after its listings went up (real Postgres)", () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;
  let clientId: string;
  /** Item ids by the number of the code each has at the end. */
  const items = new Map<number, string>();

  beforeAll(async () => {
    api = await createTestApi('code_change_follows');
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
    const client = await api.call('createClient', {
      token,
      body: { name: 'Invented Client', codeLetters: 'TW' },
    });
    expect(client.status).toBe(201);
    clientId = client.body.id;
  });

  afterAll(async () => {
    await api.close();
  });

  const code = (number: number) => `TW${String(number).padStart(3, '0')}`;

  /** A new item of the client, which takes the client's next code. */
  async function newItem(): Promise<{ id: string; clientCode: string }> {
    const created = await api.call('createItem', {
      token,
      body: {
        details: { title: 'Invented garment', description: TEXT },
        owner: { ownership: 'client', clientId },
      },
    });
    expect(created.status).toBe(201);
    return { id: created.body.id, clientCode: created.body.clientCode ?? '' };
  }

  /**
   * The item's listing on a shop as it stood once its posting was done: with the code the
   * item had then as its stored code, and the posting that put it there.
   */
  async function posted(
    itemId: string,
    marketplace: 'poshmark' | 'depop',
    stored: string,
    how: 'by_listora' | 'by_hand' | 'imported',
  ): Promise<string> {
    const row = await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: itemId,
        marketplace,
        status: 'active',
        external_sku: stored,
        title: 'Invented garment',
        description: TEXT,
        price_cents: 2800,
        ...(how === 'by_hand'
          ? {}
          : {
              // On the shop, with its id there and the read of it Listora keeps. Poshmark's text
              // never shows the code (it is in Poshmark's own SKU field).
              external_listing_id: `invented-${marketplace}-${itemId}`,
              external_url: `https://shop.test/${marketplace}/${itemId}`,
              listed_at: new Date(),
              last_verified_at: new Date(),
              remote_snapshot: jsonb({ title: 'Invented garment', description: TEXT }),
            }),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    if (how !== 'imported') {
      await api.db
        .insertInto('marketplace_operation')
        .values({
          account_id: tenant.accountId,
          listing_id: row.id,
          kind: 'create',
          status: 'succeeded',
          success_evidence: how === 'by_listora' ? 'read_back' : 'user_confirmation',
          origin: 'user',
          idempotency_key: `invented-create-${row.id}`,
          desired: jsonb({}),
          content: jsonb({}),
        })
        .execute();
    }
    return row.id;
  }

  const retype = async (itemId: string, typed: string) => {
    const set = await api.call('setItemClientCode', {
      token,
      params: { itemId },
      body: { code: typed },
    });
    expect(set.status).toBe(200);
    return set.body.clientCode;
  };

  const client = async () => (await api.call('getClient', { token, params: { clientId } })).body;

  const heldByListingsOnly = async () =>
    (await clientCodeHolders(api.db, tenant.accountId, { id: clientId, code_letters: 'TW' }))
      .filter((holder) => holder.held === 'listing')
      .map((holder) => `${String(holder.number)} ${holder.marketplace}`);

  const listings = () =>
    api.db
      .selectFrom('marketplace_listing')
      .selectAll()
      .where('account_id', '=', tenant.accountId)
      .orderBy('id')
      .execute();

  const tasks = async () =>
    (await api.call('listTasks', { token, query: { status: ['open'] } })).body.data;

  it("her sequence ends with the right next code and no operator step: the listings whose code is Listora's own record follow at once, and she gets one task for the shop that still shows the old code", async () => {
    // Fourteen items with 1 to 14, never listed.
    for (let number = 1; number <= 8; number += 1)
      expect((await newItem()).clientCode).toBe(code(number));
    // The six garments come in with 15 to 20: the first with its Depop listing, read from the
    // shop with the code line 15; the other five created with the next codes.
    const six: { id: string; depop: string; poshmark: string }[] = [];
    for (let number = 15; number <= 20; number += 1) {
      const item = await newItem();
      // 9 to 14 are still free here: she gives them their own codes afterwards.
      await retype(item.id, code(number));
      six.push({
        id: item.id,
        depop: await posted(item.id, 'depop', code(number), number === 15 ? 'imported' : 'by_hand'),
        poshmark: await posted(item.id, 'poshmark', code(number), 'by_listora'),
      });
    }
    expect((await client()).nextCode).toBe('TW021');
    const before = {
      items: await api.db.selectFrom('inventory_item').selectAll().orderBy('id').execute(),
      clients: await api.db.selectFrom('client').selectAll().orderBy('id').execute(),
      listings: await listings(),
    };

    // She types the codes on the stickers, 9 to 14, one item after another.
    for (const [index, item] of six.entries()) {
      expect(await retype(item.id, code(index + 9))).toBe(code(index + 9));
      items.set(index + 9, item.id);
    }

    // Every listing whose code is Listora's own record stores its item's code now: the six on
    // Poshmark, and the five on Depop she posted by hand. The Depop listing whose text on the
    // shop shows 15 keeps it.
    const after = await listings();
    const storedBy = new Map(after.map((row) => [row.id, row.external_sku]));
    for (const [index, item] of six.entries()) {
      expect(storedBy.get(item.poshmark), `Poshmark ${String(index + 9)}`).toBe(code(index + 9));
      expect(storedBy.get(item.depop), `Depop ${String(index + 9)}`).toBe(
        index === 0 ? code(15) : code(index + 9),
      );
    }
    // Of the listings only the stored code changed (and each changed row's time).
    expect(after.map((row) => ({ ...row, external_sku: null, updated_at: null }))).toEqual(
      before.listings.map((row) => ({ ...row, external_sku: null, updated_at: null })),
    );
    // Of her items only the six codes she typed changed, and her client is the row it was.
    const now = await api.db.selectFrom('inventory_item').selectAll().orderBy('id').execute();
    const typed = new Set(six.map((item) => item.id));
    expect(now.filter((row) => !typed.has(row.id))).toEqual(
      before.items.filter((row) => !typed.has(row.id)),
    );
    expect(await api.db.selectFrom('client').selectAll().orderBy('id').execute()).toEqual(
      before.clients,
    );

    // 16 to 20 are free again. 15 is still what the Depop listing shows on the shop, so it is
    // passed over, and the page says so.
    expect(await heldByListingsOnly()).toEqual(['15 depop']);
    expect(await client()).toMatchObject({
      nextCode: 'TW016',
      nextCodeNote:
        'TW015 is not on any item, but a listing in your shops still shows it, so the next ' +
        "code is TW016. Change the code on that listing in the shop's app and it is free again.",
    });

    // One task, for that Depop listing, in words that say what to change and where.
    const open = await tasks();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      kind: 'edit_manually',
      marketplace: 'depop',
      title: 'Change the code on Depop',
      instructions:
        "The description of this Depop listing still shows the code TW015. This item's code is " +
        'TW009 now. Open the listing in the Depop app and change TW015 to TW009 in the ' +
        'description. Until then TW015 is not given to another item. Listora changes nothing ' +
        'on Depop, and this task closes by itself once the description shows the change.',
      item: { id: six[0]?.id, clientCode: 'TW009' },
      listingId: six[0]?.depop,
    });

    // The next new item takes the code the page shows.
    expect((await newItem()).clientCode).toBe('TW016');
  });

  it('keeps one task per listing as the code changes again, and closes it when her item has the code the shop shows', async () => {
    const itemId = items.get(9) ?? '';
    // She types another code: the same task now names it.
    await retype(itemId, 'TW030');
    let open = await tasks();
    expect(open).toHaveLength(1);
    expect(open[0]?.instructions).toContain("This item's code is TW030 now.");
    expect(open[0]?.instructions).toContain('still shows the code TW015');
    // She gives the item the code its Depop listing shows: nothing is left to correct.
    await retype(itemId, 'TW015');
    open = await tasks();
    expect(open).toEqual([]);
    expect(await heldByListingsOnly()).toEqual([]);
  });

  it('she can also tap Done on the task; the code stays in use until a read of the shop shows the change', async () => {
    const itemId = items.get(9) ?? '';
    await retype(itemId, 'TW009');
    const [task] = await tasks();
    expect(task?.title).toBe('Change the code on Depop');
    const done = await api.call('completeTask', {
      token,
      params: { taskId: task?.id ?? '' },
      body: {},
    });
    expect(done.status).toBe(200);
    expect(await tasks()).toEqual([]);
    expect(await heldByListingsOnly()).toEqual(['15 depop']);
  });

  it('leaves a listing with a change under way as it is: the scripts find it by the line it was sent with', async () => {
    const item = await newItem();
    const listingId = await posted(item.id, 'poshmark', item.clientCode, 'by_listora');
    await api.db
      .insertInto('marketplace_operation')
      .values({
        account_id: tenant.accountId,
        listing_id: listingId,
        kind: 'revise',
        status: 'queued',
        origin: 'user',
        idempotency_key: `invented-revise-${listingId}`,
        desired: jsonb({}),
        content: jsonb({}),
      })
      .execute();
    await retype(item.id, 'TW040');
    const row = await api.db
      .selectFrom('marketplace_listing')
      .select('external_sku')
      .where('id', '=', listingId)
      .executeTakeFirstOrThrow();
    expect(row.external_sku).toBe(item.clientCode);
  });
});
