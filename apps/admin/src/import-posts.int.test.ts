/**
 * `import-posts` on real Postgres (docs/features/imports.md, "Measuring posts that did not go
 * up"): an account with items whose own post to Depop failed or waits for her by hand, and
 * items an import made of the shop's own listings. The command counts the posts, the listings
 * that came in after one, and for how many the seller would be asked, with how many items
 * offered; it prints counts and times only, reads one account only, and writes nothing.
 * Every item, listing, and time here is invented.
 */
import { createInventoryItem, jsonb, type Db, type OperationStatus } from '@listora/db';
import { createLogger } from '@listora/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseCommand } from './args.ts';
import { runCommand } from './commands.ts';
import type { ImportPosts } from './import-posts.ts';
import { insertAccount, migratedDatabase, type TestDatabase } from './test-support.ts';

const TROUSERS = 'Corduroy trousers in rust, high waist, wide leg, deep pockets';
const SHIRT = 'Linen shirt in sage, boxy cut, shell buttons, barely worn';
const COAT = 'Wool coat in charcoal, double breasted, satin lining, knee length';

/** Words of the invented listings: none may ever be printed. */
const NEVER_PRINTED = ['Corduroy', 'trousers', 'Linen', 'sage', 'coat', 'charcoal', '3400', '$'];

describe('import-posts (real Postgres)', () => {
  let database: TestDatabase;
  let db: Db;
  let account: string;
  const logger = createLogger({ service: 'admin', level: 'silent' });

  async function run(...argv: string[]): Promise<string> {
    let output = '';
    await runCommand(parseCommand(argv), {
      db,
      write: (text) => {
        output += text;
      },
      logger,
      env: {},
    });
    return output;
  }

  /** An item the seller made, a week before any post. */
  async function hers(accountId: string, text: string, status: 'listed' | 'archived' = 'listed') {
    const item = await createInventoryItem(db, accountId, {
      title: text.split(',')[0] ?? text,
      description: text,
      status,
      ...(status === 'archived' ? { pre_archive_status: 'listed' as const } : {}),
      list_price_cents: 3400,
      created_at: new Date('2026-12-10T09:00:00Z'),
    });
    await db
      .insertInto('audit_log')
      .values({
        account_id: accountId,
        item_id: item.id,
        actor_kind: 'user',
        action: 'item.created',
        changes: jsonb({}),
      })
      .execute();
    return item.id;
  }

  /** The item's record on Depop, and the posts asked of it, oldest first. */
  async function record(
    accountId: string,
    itemId: string,
    listing: { status: 'draft' | 'active'; shopId?: string; confirmedAt?: string },
    posts: { status: OperationStatus; code?: string; askedAt: string; lastAt: string }[],
  ) {
    const row = await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: itemId,
        marketplace: 'depop',
        status: listing.status,
        external_listing_id: listing.shopId ?? null,
        description: TROUSERS,
        price_cents: 3400,
        user_confirmed_at: listing.confirmedAt === undefined ? null : new Date(listing.confirmedAt),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    for (const [index, post] of posts.entries()) {
      const operation = await db
        .insertInto('marketplace_operation')
        .values({
          account_id: accountId,
          listing_id: row.id,
          kind: 'create',
          idempotency_key: `invented-${row.id}-${String(index)}`,
          desired: jsonb({}),
          content: jsonb({}),
          status: post.status,
          origin: 'user',
          error_code: post.code ?? null,
          error_message: post.code === undefined ? null : 'Invented failure.',
          ...(post.status === 'succeeded'
            ? { success_evidence: 'user_confirmation' as const }
            : {}),
          created_at: new Date(post.askedAt),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      // Its history: when it came to stand as it does.
      await db
        .insertInto('operation_event')
        .values({
          account_id: accountId,
          operation_id: operation.id,
          from_status: 'running',
          to_status: post.status,
          attempt: 1,
          error_code: post.code ?? null,
          detail: jsonb({}),
          created_at: new Date(post.lastAt),
        })
        .execute();
    }
    return row.id;
  }

  /** An item an import made of a shop listing that came into Listora then. */
  async function imported(accountId: string, shopId: string, text: string, cameIn: string) {
    const item = await createInventoryItem(db, accountId, {
      title: 'Invented copy',
      status: 'listed',
      created_at: new Date(cameIn),
    });
    await db
      .insertInto('audit_log')
      .values({
        account_id: accountId,
        item_id: item.id,
        actor_kind: 'marketplace',
        action: 'item.imported',
        changes: jsonb({}),
      })
      .execute();
    await db
      .insertInto('marketplace_listing')
      .values({
        account_id: accountId,
        item_id: item.id,
        marketplace: 'depop',
        status: 'active',
        external_listing_id: shopId,
        description: text,
        price_cents: 3400,
        listed_at: new Date(cameIn),
        remote_snapshot: jsonb({ description: text, priceCents: 3400 }),
      })
      .execute();
    return item.id;
  }

  const failed = { status: 'failed' as const, code: 'form_not_kept' };
  let trousers: string;
  let shirt: string;

  beforeAll(async () => {
    database = await migratedDatabase('admin_import_posts');
    db = database.db;
    account = await insertAccount(db, 'Invented Resale');
    const other = await insertAccount(db, 'Another Invented Shop');

    // Two posts that did not go up: the trousers' failed, after a Retry; the shirt's went to
    // her to post by hand, and she has not confirmed it.
    trousers = await hers(account, TROUSERS);
    await record(account, trousers, { status: 'draft' }, [
      { ...failed, askedAt: '2026-12-18T22:28:00Z', lastAt: '2026-12-18T22:43:00Z' },
    ]);
    shirt = await hers(account, SHIRT);
    await record(account, shirt, { status: 'draft' }, [
      {
        status: 'needs_user_action',
        askedAt: '2026-12-18T22:30:00Z',
        lastAt: '2026-12-18T22:31:00Z',
      },
    ]);
    // None of these is one: a post under way; one she asked for again and canceled; an item
    // she no longer has; one whose record got its listing some other way (she linked it); a
    // listing she posted by hand and confirmed, held with no id; and another account's.
    await record(account, await hers(account, COAT), { status: 'draft' }, [
      { status: 'queued', askedAt: '2026-12-18T22:32:00Z', lastAt: '2026-12-18T22:32:00Z' },
    ]);
    await record(account, await hers(account, COAT), { status: 'draft' }, [
      { ...failed, askedAt: '2026-12-18T22:33:00Z', lastAt: '2026-12-18T22:34:00Z' },
      { status: 'canceled', askedAt: '2026-12-18T22:40:00Z', lastAt: '2026-12-18T22:41:00Z' },
    ]);
    await record(account, await hers(account, COAT, 'archived'), { status: 'draft' }, [
      { ...failed, askedAt: '2026-12-18T22:35:00Z', lastAt: '2026-12-18T22:36:00Z' },
    ]);
    await record(account, await hers(account, COAT), { status: 'active', shopId: 'd-linked' }, [
      { ...failed, askedAt: '2026-12-18T22:37:00Z', lastAt: '2026-12-18T22:38:00Z' },
    ]);
    const heldItem = await hers(account, COAT);
    await record(account, heldItem, { status: 'active', confirmedAt: '2026-12-18T23:00:00Z' }, [
      { status: 'succeeded', askedAt: '2026-12-18T22:50:00Z', lastAt: '2026-12-18T23:00:00Z' },
    ]);
    await record(other, await hers(other, TROUSERS), { status: 'draft' }, [
      { ...failed, askedAt: '2026-12-18T22:28:00Z', lastAt: '2026-12-18T22:43:00Z' },
    ]);

    // Listings of the shop that imports made items of. Two came in a day and a half after the
    // posts, in her own words on the shop; one of them has a question open already.
    await imported(account, 'd-one', 'Rust cords, wide leg, so comfy', '2026-12-20T04:15:00Z');
    const asked = await imported(
      account,
      'd-two',
      'Sage boxy shirt, linen, summer staple',
      '2026-12-20T04:16:00Z',
    );
    await db
      .insertInto('import_double')
      .values({
        account_id: account,
        item_id: asked,
        candidate_item_id: heldItem,
        reason: 'near',
        position: 0,
      })
      .execute();
    // One came in before the posts were asked for, one more than a week after their last try.
    await imported(account, 'd-before', 'Rust cords, older pair', '2026-12-18T20:00:00Z');
    await imported(account, 'd-late', 'Rust cords, another pair', '2026-12-27T00:00:00Z');
    // One has the words of the listing she holds without its id: asked about by that.
    await imported(account, 'd-held', TROUSERS, '2026-12-19T10:00:00Z');
    // One she already said is a different item than both.
    const different = await imported(
      account,
      'd-different',
      'Rust cord skirt, short',
      '2026-12-19T11:00:00Z',
    );
    await db
      .insertInto('import_double')
      .values(
        [trousers, shirt].map((candidate, position) => ({
          account_id: account,
          item_id: different,
          candidate_item_id: candidate,
          reason: 'near' as const,
          position,
          answer: 'different' as const,
          answered_at: new Date('2026-12-19T12:00:00Z'),
        })),
      )
      .execute();
    // Another account's listing, in the window of its own post.
    await imported(other, 'd-theirs', 'Rust cords, theirs', '2026-12-20T04:15:00Z');
  });

  afterAll(async () => {
    await database.close();
  });

  it('counts the posts that did not go up, the listings that came in after one, and for how many she would be asked', async () => {
    const report = JSON.parse(
      await run('import-posts', '--account', account, '--json'),
    ) as ImportPosts;
    expect(report.accountId).toBe(account);
    expect(report.shops.map((shop) => shop.marketplace)).toEqual(['depop']);
    const [depop] = report.shops;
    expect(depop?.posts).toEqual({
      items: 2,
      failed: 1,
      byHand: 1,
      askedFrom: '2026-12-18T22:28:00.000Z',
      askedTo: '2026-12-18T22:30:00.000Z',
      lastTriedFrom: '2026-12-18T22:31:00.000Z',
      lastTriedTo: '2026-12-18T22:43:00.000Z',
    });
    expect(depop?.listings).toEqual({
      ofImportedItems: 6,
      // The two of 12-20, the one with the held listing's words, and the one she answered.
      afterAPost: 4,
      tiedToHeld: 1,
      saidDifferent: 1,
      asked: 2,
      askedWithOpenQuestion: 1,
      offeredOne: 0,
      offeredTwo: 2,
      offeredThree: 0,
      moreToChooseFrom: 0,
    });
    expect([depop?.itemsOffered, depop?.itemsNotOffered]).toEqual([2, 0]);
  });

  it('prints kinds, counts, and times only, no word or price of a listing, and writes nothing', async () => {
    const snapshot = async () => ({
      pairs: await db.selectFrom('import_double').selectAll().orderBy('id').execute(),
      listings: await db.selectFrom('marketplace_listing').selectAll().orderBy('id').execute(),
      items: await db.selectFrom('inventory_item').selectAll().orderBy('id').execute(),
      posts: await db.selectFrom('marketplace_operation').selectAll().orderBy('id').execute(),
    });
    const before = await snapshot();
    const text = await run('import-posts', '--account', account);
    const json = await run('import-posts', '--account', account, '--json');
    expect(text).toContain('== Depop ==');
    expect(text).toContain(
      'Items with a post to Depop that did not go up, and no listing there: 2 (the post failed: 1, went to her to post by hand and is not confirmed: 1).',
    );
    expect(text).toContain('Listings on Depop of items an import made: 6.');
    expect(text).toContain(
      'She would be asked whether it is one of those items: 2 (a question about it is open already: 1).',
    );
    expect(text).toContain('The question would offer 1 item: 0, 2 items: 2, 3 items: 0;');
    expect(text).toContain('a question would offer 2, and no listing came in after 0.');
    for (const word of NEVER_PRINTED) {
      expect(text).not.toContain(word);
      expect(json).not.toContain(word);
    }
    expect(await snapshot()).toEqual(before);
  });

  it('needs an account, and takes one shop', async () => {
    expect(() => parseCommand(['import-posts'])).toThrow('--account is required');
    const poshmark = JSON.parse(
      await run('import-posts', '--account', account, '--marketplace', 'poshmark', '--json'),
    ) as ImportPosts;
    expect(poshmark.shops).toEqual([]);
  });
});
