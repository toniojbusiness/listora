import { randomUUID } from 'node:crypto';

import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'antonio.jenkins@example.com';
const STRANGER = 'stranger@example.com';

/**
 * `createItem` with a `creationKey` (docs/features/offline.md, "Nothing is sent twice"): an item
 * added with no connection is sent later, perhaps days later and more than once, and must come
 * to one item with one client code.
 */
describe('createItem with a creation key (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let strangerToken: string;

  beforeAll(async () => {
    api = await createTestApi('item_creation_key');
    token = await api.signIn(OWNER);
    strangerToken = await api.signIn(STRANGER);
  });

  afterAll(async () => {
    await api.close();
  });

  /** A key as the app makes one: 64 hex characters. */
  const newKey = () => `${randomUUID()}${randomUUID()}`.replaceAll('-', '');

  async function newClient(name: string, codeLetters: string, as = token) {
    const created = await api.call('createClient', { token: as, body: { name, codeLetters } });
    expect(created.status).toBe(201);
    return created.body;
  }

  type Owner = { ownership: 'own' } | { ownership: 'client'; clientId: string };

  function create(
    creationKey: string | undefined,
    options: { owner?: Owner; title?: string; idempotencyKey?: string; as?: string } = {},
  ) {
    return api.call('createItem', {
      token: options.as ?? token,
      body: {
        details: options.title === undefined ? {} : { title: options.title },
        ...(options.owner === undefined ? {} : { owner: options.owner }),
        ...(creationKey === undefined ? {} : { creationKey }),
      },
      ...(options.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey }),
    });
  }

  /** What the server does after 24 hours: every stored Idempotency-Key answer is forgotten. */
  async function forgetIdempotencyKeys() {
    await sql`
      update idempotency_record
      set created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour'
    `.execute(api.db);
  }

  async function itemCount(as = OWNER) {
    const tenant = await api.tenantOf(as);
    const { count } = await api.db
      .selectFrom('inventory_item')
      .select(sql<number>`count(*)::int`.as('count'))
      .where('account_id', '=', tenant.accountId)
      .executeTakeFirstOrThrow();
    return count;
  }

  const number = (sku: string) => Number(sku.split('-')[1]);

  it('answers the same item and the same code to a replay after the 24-hour window', async () => {
    const jane = await newClient('Jane Roe', 'JR');
    const owner = { ownership: 'client', clientId: jane.id } as const;
    const creationKey = newKey();
    const idempotencyKey = randomUUID();

    const first = await create(creationKey, { owner, title: 'Linen shirt', idempotencyKey });
    expect(first.status).toBe(201);
    expect(first.body.clientCode).toBe('JR001');
    const before = await itemCount();

    // The app's answer was lost, and it is back online more than a day later: the same request,
    // under the same Idempotency-Key, which the server no longer knows.
    await forgetIdempotencyKeys();
    const replay = await create(creationKey, { owner, title: 'Linen shirt', idempotencyKey });

    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    expect(await itemCount()).toBe(before);

    // No code and no SKU was used up by the replay: the next item takes the next of each.
    const next = await create(newKey(), { owner });
    expect(next.body.clientCode).toBe('JR002');
    expect(number(next.body.sku)).toBe(number(first.body.sku) + 1);
    // The item was created once, so it was audited once.
    const audits = await api.db
      .selectFrom('audit_log')
      .select('id')
      .where('item_id', '=', first.body.id)
      .where('action', '=', 'item.created')
      .execute();
    expect(audits).toHaveLength(1);
  });

  it('answers the same item under another Idempotency-Key, inside the window too', async () => {
    const creationKey = newKey();
    const first = await create(creationKey, { owner: { ownership: 'own' } });
    const again = await create(creationKey, { owner: { ownership: 'own' } });

    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.sku).toBe(first.body.sku);
  });

  it('answers the item as it is now, and changes nothing, when the request says something else', async () => {
    const sam = await newClient('Sam Poe', 'SP');
    const kim = await newClient('Kim Lee', 'KL');
    const creationKey = newKey();
    const first = await create(creationKey, {
      owner: { ownership: 'client', clientId: sam.id },
      title: 'Wool coat',
    });
    expect(first.body.clientCode).toBe('SP001');
    // The seller went on working on the item meanwhile.
    const edited = await api.call('replaceItem', {
      token,
      params: { itemId: first.body.id },
      body: { expectedVersion: first.body.version, details: { title: 'Wool coat, camel' } },
    });
    expect(edited.status).toBe(200);

    const reused = await create(creationKey, {
      owner: { ownership: 'client', clientId: kim.id },
      title: 'Something else',
    });

    expect(reused.status).toBe(201);
    expect(reused.body).toEqual(edited.body);
    expect(reused.body.details.title).toBe('Wool coat, camel');
    expect(reused.body.clientCode).toBe('SP001');
    // Kim's codes were not touched: her first item is still her first.
    const kims = await create(newKey(), { owner: { ownership: 'client', clientId: kim.id } });
    expect(kims.body.clientCode).toBe('KL001');
  });

  it('answers an item whose key exists even when the rest of the request is no longer valid', async () => {
    const gone = await newClient('Gone Soon', 'GS');
    const creationKey = newKey();
    const first = await create(creationKey, { owner: { ownership: 'own' } });

    // A client the account does not have would be a 422 for a new item.
    const replay = await create(creationKey, {
      owner: { ownership: 'client', clientId: randomUUID() },
    });
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    expect(gone.codeLetters).toBe('GS');
  });

  it('makes one item of two devices creating with the same key at the same moment', async () => {
    const ray = await newClient('Ray Fox', 'RF');
    const owner = { ownership: 'client', clientId: ray.id } as const;
    const before = await itemCount();

    for (let round = 0; round < 5; round += 1) {
      const creationKey = newKey();
      // Each device sends under its own Idempotency-Key.
      const answers = await Promise.all([
        create(creationKey, { owner, idempotencyKey: randomUUID() }),
        create(creationKey, { owner, idempotencyKey: randomUUID() }),
        create(creationKey, { owner, idempotencyKey: randomUUID() }),
      ]);

      expect(answers.map((answer) => answer.status)).toEqual([201, 201, 201]);
      const ids = new Set(answers.map((answer) => answer.body.id));
      expect(ids.size).toBe(1);
      // One code per round, in order: none was taken by the requests that found the item.
      const code = `RF${String(round + 1).padStart(3, '0')}`;
      expect(answers.map((answer) => answer.body.clientCode)).toEqual([code, code, code]);
    }

    expect(await itemCount()).toBe(before + 5);
  });

  it('keeps a key to its account: another account creates its own item with it', async () => {
    const creationKey = newKey();
    const mine = await create(creationKey, { owner: { ownership: 'own' } });
    const theirs = await create(creationKey, { owner: { ownership: 'own' }, as: strangerToken });

    expect(theirs.status).toBe(201);
    expect(theirs.body.id).not.toBe(mine.body.id);
    expect(await itemCount(STRANGER)).toBe(1);
  });

  it('creates a new item for a key whose item was deleted', async () => {
    const creationKey = newKey();
    const first = await create(creationKey, { owner: { ownership: 'own' } });
    const deleted = await api.call('deleteItem', { token, params: { itemId: first.body.id } });
    expect(deleted.status).toBe(204);

    const again = await create(creationKey, { owner: { ownership: 'own' } });
    expect(again.status).toBe(201);
    expect(again.body.id).not.toBe(first.body.id);
  });

  it('creates an item per request without a key, as before', async () => {
    const before = await itemCount();
    const first = await create(undefined, { owner: { ownership: 'own' } });
    const second = await create(undefined, { owner: { ownership: 'own' } });

    expect(first.body.id).not.toBe(second.body.id);
    expect(await itemCount()).toBe(before + 2);
    // Without a key the Idempotency-Key is all there is, for its 24 hours.
    const idempotencyKey = randomUUID();
    const sent = await create(undefined, { idempotencyKey });
    await forgetIdempotencyKeys();
    const resent = await create(undefined, { idempotencyKey });
    expect(resent.body.id).not.toBe(sent.body.id);
  });

  it('never shows the key, and refuses one that is not a key', async () => {
    const created = await create(newKey(), { owner: { ownership: 'own' } });
    expect(created.body).not.toHaveProperty('creationKey');

    for (const creationKey of ['short', 'has spaces in it, sixteen', 'x'.repeat(129)]) {
      const refused = await create(creationKey);
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual(['creationKey']);
    }
  });

  it('leaves a bag as it was: its item is found by its place in the bag, with no key', async () => {
    const bea = await newClient('Bea Ash', 'BA');
    const owner = { ownership: 'client', clientId: bea.id } as const;
    const batch = await api.call('createItemBatch', { token });
    expect(batch.status).toBe(201);
    const add = (idempotencyKey: string) =>
      api.call('addItemBatchItem', {
        token,
        params: { batchId: batch.body.id },
        body: { position: 0, owner },
        idempotencyKey,
      });

    const idempotencyKey = randomUUID();
    const first = await add(idempotencyKey);
    expect(first.status).toBe(201);
    expect(first.body.item.clientCode).toBe('BA001');

    await forgetIdempotencyKeys();
    const replay = await add(idempotencyKey);
    expect(replay.status).toBe(200);
    expect(replay.body.item.id).toBe(first.body.item.id);
    expect(replay.body.item.clientCode).toBe('BA001');

    const stored = await api.db
      .selectFrom('inventory_item')
      .select('creation_key')
      .where('id', '=', first.body.item.id)
      .executeTakeFirstOrThrow();
    expect(stored.creation_key).toBeNull();
    // The bag's next item takes the next code: the replay took none.
    const second = await api.call('addItemBatchItem', {
      token,
      params: { batchId: batch.body.id },
      body: { position: 1, owner },
    });
    expect(second.body.item.clientCode).toBe('BA002');
  });
});
