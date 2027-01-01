/**
 * The questions that keep one garment one item, as the app installed on the seller's iPad
 * meets them over the API (docs/features/imports.md, "One garment, one item"; real Postgres).
 * That app was built before these questions (commit a4e732bd) and cannot be updated for now,
 * so everything here is what that build reads and sends, taken from its source:
 *
 * - Settings > Import your listings shows each marketplace's newest import with the server's
 *   `summary`, and "Answer N questions" when its `counts.needsYou` is above zero
 *   (`ImportsView.swift`, `ImportsModel.swift`);
 * - the questions screen draws each question's title, price, and photo, then each candidate
 *   with its title, its code, and the server's `why` under it, and three buttons: the
 *   candidate ("same item"), "It's a different item", and "Don't import"
 *   (`ImportQuestionsView.swift`);
 * - an answer the server refuses shows the server's message in a banner and keeps the
 *   question; after a 404 or a 409 it also reads the questions again
 *   (`ImportQuestionsModel.swift`);
 * - its generated client decodes exactly the fields below, and takes a reason it does not know
 *   as a plain string (`ImportMatchReason` is "a known reason, or one added after this client
 *   was built").
 *
 * The contract of these routes is the one that build was generated from: nothing was added to
 * a question or an answer. How the questions arise is in @listora/imports
 * (one-garment.int.test.ts) and, through the phone runtime on the fake shops, in the worker
 * (one-garment-shops.int.test.ts). Every listing, code, and client is invented.
 */
import { createInventoryItem, jsonb, type JsonObject } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, type TestApi } from '../test-support.ts';
import type { Tenant } from '../tenancy.ts';

const SELLER = 'one-garment.seller@example.com';

/** What the installed build (a4e732bd) decodes and draws, from its generated client and views. */
const INSTALLED_APP = {
  questionFields: [
    'id',
    'marketplace',
    'externalListingId',
    'externalUrl',
    'title',
    'price',
    'photoUrl',
    'candidates',
  ],
  questionRequired: ['id', 'marketplace', 'externalListingId', 'candidates'],
  candidateFields: ['itemId', 'sku', 'clientCode', 'title', 'coverPhotoUrl', 'reason', 'why'],
  candidateRequired: ['itemId', 'sku', 'reason', 'why'],
  knownReasons: ['sku', 'photo_and_title', 'photo', 'title'],
  importFields: [
    'id',
    'marketplace',
    'status',
    'runsOn',
    'counts',
    'progress',
    'summary',
    'stoppedReason',
    'startedAt',
    'finishedAt',
  ],
  answers: ['same_item', 'new_item', 'skip'],
  /** It offers at most this many candidates' buttons on a card without scrolling past them. */
  maxCandidates: 3,
} as const;

/** Whether every key of `value` is one of `known`. */
const onlyKnown = (value: object, known: readonly string[]) =>
  Object.keys(value).every((key) => known.includes(key));

const cookie = (name: string, domain: string) => ({
  name,
  value: 'signed-in',
  domain,
  path: '/',
  expires: Math.floor(Date.now() / 1000) + 86_400,
  httpOnly: false,
  secure: true,
  sameSite: 'lax' as const,
});

describe('the questions that keep one garment one item, for the installed app (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;

  beforeAll(async () => {
    api = await createTestApi('imports_one_garment');
    token = await api.signIn(SELLER);
    tenant = await api.tenantOf(SELLER);
  });

  afterAll(async () => {
    await api.close();
  });

  /** Links a shop, and settles the import linking starts, as the worker leaves an empty one. */
  async function link(marketplace: 'depop' | 'poshmark', session: ReturnType<typeof cookie>) {
    const linked = await api.call('linkMarketplaceSession', {
      token,
      params: { marketplace },
      body: { cookies: [session] },
    });
    expect(linked.status).toBeLessThan(300);
    await sql`
      update listing_import set status = 'finished', read_at = now(), finished_at = now()
      where account_id = ${tenant.accountId} and status <> 'finished'
    `.execute(api.db);
    await sql`delete from graphile_worker._private_jobs`.execute(api.db);
    await sql`delete from phone_work where account_id = ${tenant.accountId}`.execute(api.db);
    const connection = await api.db
      .selectFrom('marketplace_connection')
      .select('id')
      .where('account_id', '=', tenant.accountId)
      .where('marketplace', '=', marketplace)
      .executeTakeFirstOrThrow();
    return connection.id;
  }

  /** An item she has, with a listing as Listora holds it. */
  async function held(
    title: string,
    code: string | null,
    status: 'listed' | 'sold',
    listing: { marketplace: 'depop' | 'poshmark'; id: string; connectionId: string },
  ) {
    const item = await createInventoryItem(api.db, tenant.accountId, { title, status });
    if (code !== null) {
      const client = await api.db
        .selectFrom('client')
        .select('id')
        .where('account_id', '=', tenant.accountId)
        .executeTakeFirstOrThrow();
      await api.db
        .updateTable('inventory_item')
        .set({ ownership: 'client', client_id: client.id, client_code: code })
        .where('id', '=', item.id)
        .execute();
    }
    await api.db
      .insertInto('marketplace_listing')
      .values({
        account_id: tenant.accountId,
        item_id: item.id,
        marketplace: listing.marketplace,
        connection_id: listing.connectionId,
        status: status === 'sold' ? 'sold' : 'active',
        external_listing_id: listing.id,
        title,
        description: `${title}.${code === null ? '' : `\n\n${code}`}`,
        price_cents: 3000,
        created_at: sql<Date>`now() - interval '2 days'`,
      })
      .execute();
    return item;
  }

  /** A listing as the import read it on Poshmark. */
  const read = (
    id: string,
    title: string,
    status: 'active' | 'sold' = 'active',
    description = 'Barely used.',
  ): JsonObject => ({
    found: true,
    externalListingId: id,
    externalUrl: `https://poshmark.com/listing/${id}`,
    status,
    title,
    description,
    priceCents: 3100,
    currency: 'USD',
    revision: 1_761_000_000_000,
    details: {
      photoUrls: [`https://di2ponv0v5otw.cloudfront.net/posts/${id}.jpg`],
      brand: null,
      size: 'M',
      condition: 'pre_owned_good',
      categoryRef: null,
      categoryPath: [],
      colors: [],
      originalPriceCents: null,
      sku: null,
    },
  });

  /** Time passes between two of her answers: long enough to read the next question. */
  const afterAPause = () =>
    api.db
      .updateTable('listing_import_entry')
      .set({ settled_at: sql<Date>`settled_at - interval '1 minute'` })
      .where('account_id', '=', tenant.accountId)
      .where('match', '=', 'seller')
      .execute();

  it('lists each question with words that say where the item stands and what choosing it does, and takes her answers', async () => {
    await api.call('createClient', { token, body: { name: 'Jane Roe', codeLetters: 'JR' } });
    const depop = await link('depop', cookie('access_token', '.depop.com'));
    const poshmark = await link('poshmark', cookie('_web_session', '.poshmark.com'));

    // What she has: a scarf on Depop whose listing carries a code she never typed on it, a
    // coat that sold on Depop, a bag listed on Poshmark, a tee whose Poshmark
    // listing she since deleted, and a vase for sale on Depop.
    const coat = await held('Rain coat', 'JR301', 'sold', {
      marketplace: 'depop',
      id: 'd-coat',
      connectionId: depop,
    });
    const bag = await held('Tan leather bag', 'JR401', 'listed', {
      marketplace: 'poshmark',
      id: 'p-bag',
      connectionId: poshmark,
    });
    const tee = await held('Band tee', null, 'listed', {
      marketplace: 'poshmark',
      id: 'p-tee-old',
      connectionId: poshmark,
    });
    const vase = await held('Tall ceramic vase', 'JR501', 'listed', {
      marketplace: 'depop',
      id: 'd-vase',
      connectionId: depop,
    });
    const scarf = await held('Wool scarf', 'JR601', 'listed', {
      marketplace: 'depop',
      id: 'd-scarf',
      connectionId: depop,
    });
    // The code is in her Depop listing's text only: she moved the scarf by hand and typed none.
    await api.db
      .updateTable('inventory_item')
      .set({ client_code: null })
      .where('id', '=', scarf.id)
      .execute();

    // A read of her whole closet, settled: the bag's own listing, and five questions.
    const importRow = await api.db
      .insertInto('listing_import')
      .values({
        account_id: tenant.accountId,
        connection_id: poshmark,
        marketplace: 'poshmark',
        host: 'phone',
        status: 'finished',
        read_at: new Date(),
        finished_at: new Date(),
        pages_read: 1,
        listings_read: 5,
        already_listed: 1,
        needs_you: 5,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // The order a sale check found: the vase's Poshmark listing sold there.
    const saleEvent = await api.db
      .insertInto('inbound_event')
      .values({
        account_id: tenant.accountId,
        source: 'poll',
        marketplace: 'poshmark',
        provider_event_id: 'history:order:P-7001',
        signature_ok: null,
        payload: jsonb({ connectionId: poshmark, externalOrderId: 'P-7001' }),
        external_user_id: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const entry = (
      id: string,
      listing: JsonObject,
      outcome: 'needs_you' | 'already_listed',
      candidates: { itemId: string; reason: string }[],
      saleEventId: string | null = null,
    ) =>
      api.db
        .insertInto('listing_import_entry')
        .values({
          account_id: tenant.accountId,
          import_id: importRow.id,
          marketplace: 'poshmark',
          external_listing_id: id,
          outcome,
          settled_at: new Date(),
          candidates: jsonb(candidates),
          listing: jsonb(listing),
          sale_event_id: saleEventId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    await entry('p-bag', read('p-bag', 'Tan leather bag'), 'already_listed', []);
    const aboutCoat = await entry('p-coat', read('p-coat', 'Slicker'), 'needs_you', [
      { itemId: coat.id, reason: 'sku' },
    ]);
    const aboutBag = await entry('p-bag-twice', read('p-bag-twice', 'Leather tote'), 'needs_you', [
      { itemId: bag.id, reason: 'sku' },
    ]);
    const aboutTee = await entry('p-tee-new', read('p-tee-new', 'Band tee'), 'needs_you', [
      { itemId: tee.id, reason: 'title' },
    ]);
    const aboutVase = await entry(
      'p-vase-sold',
      read('p-vase-sold', 'Ivory vase', 'sold'),
      'needs_you',
      [{ itemId: vase.id, reason: 'sku' }],
      saleEvent.id,
    );
    // It looks like her scarf, and carries another client's code.
    const aboutScarf = await entry(
      'p-scarf',
      read('p-scarf', 'Wool scarf', 'active', 'Barely used.\n\nTW601'),
      'needs_you',
      [{ itemId: scarf.id, reason: 'photo_and_title' }],
    );

    // Settings > Import your listings: the newest import of her closet needs her, in a
    // sentence the server writes, so the installed app shows "Answer 5 questions".
    const imports = await api.call('listListingImports', { token });
    const latest = imports.body.marketplaces.find(
      (entry) => entry.marketplace === 'poshmark',
    )?.latest;
    expect(latest).toMatchObject({
      id: importRow.id,
      status: 'finished',
      counts: { needsYou: 5, alreadyListed: 1 },
      summary: 'From Poshmark: 5 need your answer, 1 already in Listora',
    });
    expect(onlyKnown(latest ?? {}, INSTALLED_APP.importFields)).toBe(true);

    const questions = async () =>
      (await api.call('listListingImportQuestions', { token, params: { importId: importRow.id } }))
        .body.questions;
    const asked = await questions();
    // Exactly what that build decodes: every field it requires, and none it does not know.
    for (const question of asked) {
      expect(onlyKnown(question, INSTALLED_APP.questionFields)).toBe(true);
      expect(INSTALLED_APP.questionRequired.every((key) => key in question)).toBe(true);
      expect(question.candidates.length).toBeGreaterThan(0);
      expect(question.candidates.length).toBeLessThanOrEqual(INSTALLED_APP.maxCandidates);
      for (const candidate of question.candidates) {
        expect(onlyKnown(candidate, INSTALLED_APP.candidateFields)).toBe(true);
        expect(INSTALLED_APP.candidateRequired.every((key) => key in candidate)).toBe(true);
        expect(INSTALLED_APP.knownReasons).toContain(candidate.reason);
        // The device may be an iPad.
        expect(candidate.why).not.toMatch(/iphone/i);
      }
    }
    // The card: the listing on Poshmark, then the item it may be with the server's words.
    expect(
      asked.map((question) => [
        question.id,
        question.title,
        question.price,
        question.candidates.map((candidate) => [
          candidate.title,
          candidate.clientCode,
          candidate.why,
        ]),
      ]),
    ).toEqual([
      [
        aboutCoat.id,
        'Slicker',
        { amountCents: 3100, currency: 'USD' },
        [
          [
            'Rain coat',
            'JR301',
            "This listing has this item's code. This item already sold. Tap it if it's the same garment. The listing stays for sale: a task asks whether to end it.",
          ],
        ],
      ],
      [
        aboutBag.id,
        'Leather tote',
        { amountCents: 3100, currency: 'USD' },
        [
          [
            'Tan leather bag',
            'JR401',
            "This listing has this item's code. But this item already has a Poshmark listing for sale. If this is a second listing of it, tap Don't import.",
          ],
        ],
      ],
      [
        aboutTee.id,
        'Band tee',
        { amountCents: 3100, currency: 'USD' },
        [
          [
            'Band tee',
            undefined,
            "The title is the same or nearly. Listora is still checking whether this item's earlier Poshmark listing is gone. Answer this a little later.",
          ],
        ],
      ],
      [
        aboutVase.id,
        'Ivory vase',
        { amountCents: 3100, currency: 'USD' },
        [
          [
            'Tall ceramic vase',
            'JR501',
            "This listing has this item's code. This Poshmark listing sold. Tap it to record the sale on this item. No other listing is ended: a task asks you first.",
          ],
        ],
      ],
      [
        aboutScarf.id,
        'Wool scarf',
        { amountCents: 3100, currency: 'USD' },
        [
          [
            'Wool scarf',
            undefined,
            "It looks the same, but this item's listing says JR601 and this one TW601. Tap it if this is the same garment. Nothing changes on Poshmark.",
          ],
        ],
      ],
    ]);

    // While her closet is read only, the words say what Listora will not do.
    await api.db
      .updateTable('marketplace_connection')
      .set({ read_only: true })
      .where('id', '=', poshmark)
      .execute();
    const readOnly = await questions();
    expect(readOnly.map((question) => question.candidates[0]?.why)).toEqual([
      "This listing has this item's code. This item already sold. Tap it if it's the same garment, then end this listing yourself: Poshmark is on Read only.",
      "This listing has this item's code. But this item already has a Poshmark listing for sale. If this is a second listing of it, tap Don't import.",
      "The title is the same or nearly. Listora is still checking whether this item's earlier Poshmark listing is gone. Answer this a little later.",
      "This listing has this item's code. This Poshmark listing sold. Tap it to record the sale on this item. Poshmark is set to Read only, so end its other listings yourself.",
      "It looks the same, but this item's listing says JR601 and this one TW601. Tap it if this is the same garment. Nothing changes on Poshmark.",
    ]);
    await api.db
      .updateTable('marketplace_connection')
      .set({ read_only: false })
      .where('id', '=', poshmark)
      .execute();

    const answer = (questionId: string, body: unknown) =>
      api.call('answerListingImportQuestion', {
        token,
        params: { importId: importRow.id, questionId },
        body,
      });
    const count = async () =>
      Number(
        (
          await api.db
            .selectFrom('inventory_item')
            .select((eb) => eb.fn.countAll<string>().as('count'))
            .where('account_id', '=', tenant.accountId)
            .executeTakeFirstOrThrow()
        ).count,
      );
    expect(await count()).toBe(5);

    // The bag: an item has one listing per shop. Refused in words the app shows in its
    // banner (it then reads the questions again), and the question stays.
    const refused = await answer(aboutBag.id, { answer: 'same_item', itemId: bag.id });
    expect(refused).toMatchObject({
      status: 409,
      error: {
        code: 'marketplace_action_unavailable',
        message:
          "That item already has a Poshmark listing that is still for sale, and an item can have only one Poshmark listing. If this is a second listing of the same garment, tap Don't import. If it is another garment, tap It's a different item.",
      },
    });
    expect((await questions()).map((question) => question.id)).toContain(aboutBag.id);
    // "Don't import".
    expect(await answer(aboutBag.id, { answer: 'skip' })).toMatchObject({
      status: 200,
      body: { counts: { needsYou: 4 } },
    });

    // The tee: its old Poshmark listing is missing from the list, which alone decides nothing.
    // Her answer waits until that listing's own page was read as gone.
    expect(await answer(aboutTee.id, { answer: 'same_item', itemId: tee.id })).toMatchObject({
      status: 409,
      error: {
        code: 'marketplace_action_unavailable',
        message:
          "Listora is still checking whether that item's earlier Poshmark listing is gone. Tap Sync now in a few minutes, then answer again.",
      },
    });
    // The listing check read the old listing's page: gone. Now the words are plain, and the
    // new listing joins her item.
    await api.db
      .updateTable('marketplace_listing')
      .set({ status: 'ended', ended_at: new Date() })
      .where('account_id', '=', tenant.accountId)
      .where('external_listing_id', '=', 'p-tee-old')
      .execute();
    expect(
      (await questions()).find((question) => question.id === aboutTee.id)?.candidates[0]?.why,
    ).toBe(
      'The title is the same or nearly. Tap it if this is the same garment. Nothing changes on Poshmark.',
    );
    expect(await answer(aboutTee.id, { answer: 'same_item', itemId: tee.id })).toMatchObject({
      status: 200,
      body: {
        counts: { merged: 1, needsYou: 3 },
        summary:
          'From Poshmark: 1 matched to items you already have, 3 need your answer, 1 already in Listora',
      },
    });
    const teeShown = await api.call('getItem', { token, params: { itemId: tee.id } });
    expect(
      teeShown.body.listings
        .filter((listing) => listing.marketplace === 'poshmark')
        .map((listing) => [listing.externalUrl ?? null, listing.status]),
    ).toEqual(expect.arrayContaining([['https://poshmark.com/listing/p-tee-new', 'active']]));
    expect(teeShown.body.status).toBe('listed');

    // One at a time: an answer that comes right after the last one is not taken, in words the
    // app shows as they are, and not as one to send again by itself.
    const tooFast = await answer(aboutCoat.id, { answer: 'same_item', itemId: coat.id });
    expect(tooFast).toMatchObject({
      status: 409,
      error: {
        code: 'invalid_state_transition',
        retryable: false,
        message:
          'One at a time. Listora kept your last answer and did not take this one. Read what choosing an item does, then answer again.',
      },
    });
    const ending = () =>
      api.db
        .selectFrom('marketplace_operation as operation')
        .innerJoin('marketplace_listing as listing', 'listing.id', 'operation.listing_id')
        .select([
          'operation.kind',
          'operation.origin',
          'listing.external_listing_id',
          'listing.item_id',
        ])
        .where('operation.account_id', '=', tenant.accountId)
        .execute();
    expect(await ending()).toEqual([]);

    // The coat: it sold, so the listing joins it. Her answer ends nothing on Poshmark: the
    // listing stays for sale, and a task asks her whether to end it.
    await afterAPause();
    expect(await answer(aboutCoat.id, { answer: 'same_item', itemId: coat.id })).toMatchObject({
      status: 200,
      body: { counts: { merged: 2, needsYou: 2 } },
    });
    expect(await ending()).toEqual([]);
    expect((await api.call('getItem', { token, params: { itemId: coat.id } })).body.status).toBe(
      'sold',
    );
    const tasks = await api.call('listTasks', { token, query: { status: ['open'] } });
    const [stillForSale, ...otherTasks] = tasks.body.data.filter((task) => task.itemId === coat.id);
    expect(otherTasks).toEqual([]);
    expect(stillForSale).toMatchObject({
      kind: 'delist_manually',
      marketplace: 'poshmark',
      title: 'Still for sale on Poshmark: end the listing?',
    });
    // The words name both shops, both buttons of the installed app, and what each one does.
    expect(stillForSale?.instructions).toBe(
      'This listing is still for sale on Poshmark. Listora has the same garment as sold on Depop. If it is the same garment, tap Done: Listora ends the listing on Poshmark, and does nothing more if you ended it already. If it is another garment, tap Dismiss task: the listing stays for sale. Nothing changes until you tap.',
    );
    expect(stillForSale?.instructions).not.toMatch(/iphone|delist|marketplace/i);

    // Her tap on Done, from the app installed before the typed box: the first tap changes
    // nothing and says what ending does; the same tap again, a moment later, ends it.
    const done = () =>
      api.call('completeTask', {
        token,
        params: { taskId: stillForSale?.id ?? '' },
        body: {},
        confirm: false,
      });
    const firstTap = await done();
    expect(firstTap).toMatchObject({
      status: 409,
      error: {
        code: 'confirmation_required',
        retryable: false,
        message:
          'This ends the listing on Poshmark: buyers can no longer buy it there. The item stays in Listora, and you can put it back for sale later. Nothing has changed yet. To go ahead, tap the same button again within 2 minutes.',
      },
    });
    expect(await ending()).toEqual([]);
    // A double tap is a slip of the finger, not an answer.
    expect((await done()).status).toBe(409);
    expect(await ending()).toEqual([]);
    await api.db
      .updateTable('removal_confirmation')
      .set({ asked_at: sql<Date>`asked_at - interval '5 seconds'` })
      .where('account_id', '=', tenant.accountId)
      .execute();
    const secondTap = await done();
    expect([secondTap.status, secondTap.body.status]).toEqual([200, 'completed']);
    expect(await ending()).toEqual([
      { kind: 'end', origin: 'user', external_listing_id: 'p-coat', item_id: coat.id },
    ]);

    // The vase's past sale: her answer is taken, and the worker is asked to record the sale.
    await afterAPause();
    expect(await answer(aboutVase.id, { answer: 'same_item', itemId: vase.id })).toMatchObject({
      status: 200,
      body: { counts: { merged: 3, needsYou: 1 } },
    });
    const { rows: saleJobs } = await sql<{ payload: { inboundEventId: string } }>`
      select payload from graphile_worker._private_jobs where task_id =
        (select id from graphile_worker._private_tasks where identifier = 'automation_sale_order')
    `.execute(api.db);
    expect(saleJobs.map((job) => job.payload.inboundEventId)).toEqual([saleEvent.id]);
    // Answered twice: the app reads the questions again.
    expect(await answer(aboutVase.id, { answer: 'skip' })).toMatchObject({
      status: 409,
      error: { code: 'invalid_state_transition' },
    });
    // The scarf: she says it is that item after all (a typing slip on Poshmark). It joins, and
    // her item keeps its client and stays without a typed code.
    await afterAPause();
    expect(await answer(aboutScarf.id, { answer: 'same_item', itemId: scarf.id })).toMatchObject({
      status: 200,
      body: { counts: { merged: 4, needsYou: 0 } },
    });
    const scarfShown = await api.call('getItem', { token, params: { itemId: scarf.id } });
    expect(scarfShown.body.clientCode).toBeUndefined();
    expect(scarfShown.body.listings.map((listing) => listing.marketplace).sort()).toEqual([
      'depop',
      'poshmark',
    ]);
    // Every answer the app can send is one the server takes.
    expect(INSTALLED_APP.answers).toEqual(['same_item', 'new_item', 'skip']);
    expect(await questions()).toEqual([]);
    // No answer made an item, and none of hers is gone.
    expect(await count()).toBe(5);
  });

  it('asks about a second copy with the same question, says both are in Listora, and makes them one on her answer', async () => {
    const connectionOf = async (marketplace: 'depop' | 'poshmark') =>
      (
        await api.db
          .selectFrom('marketplace_connection')
          .select('id')
          .where('account_id', '=', tenant.accountId)
          .where('marketplace', '=', marketplace)
          .executeTakeFirstOrThrow()
      ).id;
    const depop = await connectionOf('depop');
    const poshmark = await connectionOf('poshmark');
    // A skirt she had on Depop, and the item an import made of its Poshmark listing; a coat
    // that sold on Poshmark, and the sold item made of the Depop listing she marked as sold.
    const skirt = await held('Plaid wool skirt', null, 'listed', {
      marketplace: 'depop',
      id: 'd-skirt',
      connectionId: depop,
    });
    const skirtCopy = await held('Plaid wool skirt lined', null, 'listed', {
      marketplace: 'poshmark',
      id: 'p-skirt',
      connectionId: poshmark,
    });
    const camel = await held('Camel wool coat', null, 'sold', {
      marketplace: 'poshmark',
      id: 'p-camel',
      connectionId: poshmark,
    });
    const camelCopy = await held('Camel wool coat belted', null, 'sold', {
      marketplace: 'depop',
      id: 'd-camel',
      connectionId: depop,
    });
    // The sold copy's own cover, processed: its question has no photo of the listing's own.
    const stored = (kind: string) => ({
      key: `public/0123456789abcdef0123456789abcdef/${kind}.jpg`,
      width: 640,
      height: 640,
      byteSize: 1000,
      sha256: 'a'.repeat(64),
    });
    await api.db
      .insertInto('photo')
      .values({
        account_id: tenant.accountId,
        item_id: camelCopy.id,
        position: 0,
        role: 'front',
        storage_key: 'uploads/invented/camel',
        status: 'ready',
        processed_at: new Date(),
        width: 640,
        height: 640,
        sha256: 'a'.repeat(64),
        phash: '0000000000000000',
        derivatives: jsonb({
          original: stored('original'),
          ai: stored('ai'),
          thumbnail: stored('thumbnail'),
          listing: stored('listing'),
        }),
      })
      .execute();
    await api.db
      .insertInto('import_double')
      .values([
        {
          account_id: tenant.accountId,
          item_id: skirtCopy.id,
          candidate_item_id: skirt.id,
          reason: 'near',
          position: 0,
        },
        {
          account_id: tenant.accountId,
          item_id: camelCopy.id,
          candidate_item_id: camel.id,
          reason: 'near',
          position: 0,
        },
      ])
      .execute();
    const importOf = (marketplace: 'depop' | 'poshmark', connectionId: string) =>
      api.db
        .insertInto('listing_import')
        .values({
          account_id: tenant.accountId,
          connection_id: connectionId,
          marketplace,
          host: 'phone',
          status: 'finished',
          read_at: new Date(),
          finished_at: new Date(),
          pages_read: 1,
          listings_read: 1,
          needs_you: 1,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    const closet = await importOf('poshmark', poshmark);
    const shop = await importOf('depop', depop);
    const question = (
      importId: string,
      marketplace: 'depop' | 'poshmark',
      id: string,
      listing: JsonObject,
      second: string,
      first: string,
    ) =>
      api.db
        .insertInto('listing_import_entry')
        .values({
          account_id: tenant.accountId,
          import_id: importId,
          marketplace,
          external_listing_id: id,
          outcome: 'needs_you',
          settled_at: new Date(),
          item_id: second,
          candidates: jsonb([{ itemId: first, reason: 'near' }]),
          listing: jsonb(listing),
          double_item_id: second,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    // The closet's read showed the skirt's listing, which Listora already has.
    const aboutSkirt = await question(
      closet.id,
      'poshmark',
      'p-skirt',
      read('p-skirt', 'Plaid wool skirt lined'),
      skirtCopy.id,
      skirt.id,
    );
    // No page shows a sold listing: its question carries what Listora holds of it.
    const aboutCamel = await question(
      shop.id,
      'depop',
      'd-camel',
      {
        externalListingId: 'd-camel',
        status: 'sold',
        title: 'Camel wool coat belted',
        priceCents: 3000,
        currency: 'USD',
      },
      camelCopy.id,
      camel.id,
    );

    const questionsOf = async (importId: string) =>
      (await api.call('listListingImportQuestions', { token, params: { importId } })).body
        .questions;
    const [skirtQuestion] = await questionsOf(closet.id);
    const [camelQuestion] = await questionsOf(shop.id);
    for (const asked of [skirtQuestion, camelQuestion]) {
      expect(asked).toBeDefined();
      if (asked === undefined) continue;
      // Exactly what the installed build decodes, with a reason it knows.
      expect(onlyKnown(asked, INSTALLED_APP.questionFields)).toBe(true);
      expect(INSTALLED_APP.questionRequired.every((key) => key in asked)).toBe(true);
      for (const candidate of asked.candidates) {
        expect(onlyKnown(candidate, INSTALLED_APP.candidateFields)).toBe(true);
        expect(INSTALLED_APP.knownReasons).toContain(candidate.reason);
        expect(candidate.why.length).toBeLessThanOrEqual(200);
      }
    }
    expect(skirtQuestion).toMatchObject({
      id: aboutSkirt.id,
      title: 'Plaid wool skirt lined',
      price: { amountCents: 3100, currency: 'USD' },
      photoUrl: 'https://di2ponv0v5otw.cloudfront.net/posts/p-skirt.jpg',
      candidates: [
        {
          itemId: skirt.id,
          title: 'Plaid wool skirt',
          reason: 'photo_and_title',
          why: 'The title and a photo are close. Listora has this Poshmark listing as a separate item. Tap this one if they are one garment, and Listora makes them one item. Nothing changes on Poshmark.',
        },
      ],
    });
    expect(camelQuestion).toMatchObject({
      id: aboutCamel.id,
      title: 'Camel wool coat belted',
      price: { amountCents: 3000, currency: 'USD' },
      candidates: [
        {
          itemId: camel.id,
          why: 'The title and a photo are close. You marked this Depop listing as sold. This item sold too. Tap it if they are one garment, and Listora counts the sale once. Nothing changes on your shops.',
        },
      ],
    });
    // The sold copy's own cover stands in for the listing's photo.
    expect(camelQuestion?.photoUrl).toContain(
      'public/0123456789abcdef0123456789abcdef/thumbnail.jpg',
    );

    // "It is that item": one skirt, on both shops, and the copy out of her stock.
    await afterAPause();
    const joined = await api.call('answerListingImportQuestion', {
      token,
      params: { importId: closet.id, questionId: aboutSkirt.id },
      body: { answer: 'same_item', itemId: skirt.id },
    });
    expect(joined).toMatchObject({ status: 200, body: { counts: { needsYou: 0 } } });
    const shown = await api.call('getItem', { token, params: { itemId: skirt.id } });
    expect(shown.body.status).toBe('listed');
    expect(shown.body.listings.map((listing) => listing.marketplace).sort()).toEqual([
      'depop',
      'poshmark',
    ]);
    // The second copy is hidden in Listora, and says where its listing is now instead of
    // "Archived", which read as "taken down": on its own page, and in the list of items.
    const hiddenCopy = 'Second copy. Its Poshmark listing is still for sale.';
    expect(
      (await api.call('getItem', { token, params: { itemId: skirtCopy.id } })).body.status,
    ).toBe(hiddenCopy);
    const listed = await api.call('listItems', { token, query: { status: ['archived'] } });
    expect(
      listed.body.data.filter((item) => item.id === skirtCopy.id).map((item) => item.status),
    ).toEqual([hiddenCopy]);

    // "It's a different item": both sold items stay, and the question is gone.
    const kept = await api.call('answerListingImportQuestion', {
      token,
      params: { importId: shop.id, questionId: aboutCamel.id },
      body: { answer: 'new_item' },
    });
    expect(kept).toMatchObject({ status: 200, body: { counts: { needsYou: 0 } } });
    expect(await questionsOf(shop.id)).toEqual([]);
    expect(
      (await api.call('getItem', { token, params: { itemId: camelCopy.id } })).body.status,
    ).toBe('sold');
  });
});
