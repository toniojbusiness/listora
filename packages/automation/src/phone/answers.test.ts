/**
 * The server reads an app's answers whatever its runtime: an app built before sales history (its
 * sale checks send orders without the sold listing, the shipped state, or fees) is read as it was,
 * and a newer app's orders with them are read whole. The server still hands an app on runtime
 * version 2 (the app the owner runs, built before sales history) every marketplace step.
 */
import { describe, expect, it } from 'vitest';

import type { ScriptCall } from '../adapter/script-call.ts';
import { readPhoneAnswer, SEEN_MAX_LENGTH } from './answers.ts';
import { stoppedCheckKind } from './runtime.ts';
import { SUPPORTED_PHONE_RUNTIME_VERSIONS } from './work.ts';

const call = { script: 'orders', since: null } as const;

const ran = (value: unknown) => ({
  type: 'ran',
  result: { ok: true, value, mutated: false, steps: ['read the sold sales'] },
});

describe("the server reads an app's sale-check answers, old and new", () => {
  it('still serves the runtime version apps built before sales history speak', () => {
    expect(SUPPORTED_PHONE_RUNTIME_VERSIONS).toContain(2);
  });

  it("reads an older app's orders as they were: no listing, shipped state, or fees", () => {
    const order = {
      externalOrderId: 'm61000000001',
      soldAt: '2026-10-27T10:00:00.000Z',
      items: [
        {
          externalListingId: 'm61000000001',
          title: 'Wool scarf',
          priceCents: 1100,
          currency: 'USD',
        },
      ],
    };
    expect(readPhoneAnswer(call, ran([order]))).toEqual({
      type: 'ran',
      result: {
        ok: true,
        mutated: false,
        steps: ['read the sold sales'],
        value: [{ ...order, soldAt: new Date(order.soldAt) }],
      },
    });
  });

  it("reads an older app's Depop sale check that stopped at a page it doesn't know", () => {
    const failed = {
      type: 'ran',
      result: {
        ok: false,
        mutated: false,
        steps: ['read the sold items'],
        failure: {
          kind: 'error',
          step: 'read the sold items',
          code: 'element_missing',
          message: "Depop's sold items page lists sales in a way Listora cannot read yet",
          retryAfterMs: null,
        },
      },
    };
    expect(readPhoneAnswer(call, failed)).toMatchObject({
      type: 'ran',
      result: { ok: false, failure: { code: 'element_missing', screenshotKey: null } },
    });
  });

  it("reads a newer app's orders with the sold listing, the shipped state, and fees", () => {
    const listing = {
      found: true,
      externalListingId: 'shop-denim-jacket-1',
      externalUrl: 'https://www.depop.com/products/shop-denim-jacket-1/',
      status: 'sold',
      title: null,
      description: 'Denim jacket',
      priceCents: 4500,
      currency: 'USD',
      revision: 1_761_000_000_000,
      details: {
        photoUrls: ['https://media-photos.depop.com/fake/P0.jpg'],
        brand: null,
        size: 'M',
        condition: null,
        categoryRef: null,
        categoryPath: [],
        sku: null,
      },
    };
    const order = {
      externalOrderId: '7000001',
      soldAt: '2026-10-27T10:00:00.000Z',
      shipped: true,
      fees: [
        { kind: 'marketplace', description: "Depop's fees", amountCents: 380, currency: 'USD' },
      ],
      items: [
        {
          externalListingId: 'shop-denim-jacket-1',
          title: 'Denim jacket',
          priceCents: 3800,
          currency: 'USD',
          listing,
        },
      ],
    };
    const read = readPhoneAnswer(call, ran([order]));
    expect(read).toMatchObject({
      type: 'ran',
      result: { ok: true, value: [{ ...order, soldAt: new Date(order.soldAt) }] },
    });
  });

  it('reads an order the marketplace canceled after payment as canceled, with no items (Vinted M6)', () => {
    const order = {
      externalOrderId: '9802',
      soldAt: '2026-10-31T13:00:00.000Z',
      canceled: true,
      items: [],
    };
    expect(readPhoneAnswer(call, ran([order]))).toMatchObject({
      type: 'ran',
      result: { ok: true, value: [{ ...order, soldAt: new Date(order.soldAt) }] },
    });
  });

  it('reads a part of the orders with where the next part begins, from scripts that read them over several calls', () => {
    const order = {
      externalOrderId: '9301',
      soldAt: '2026-12-01T15:00:00.000Z',
      items: [
        { externalListingId: null, title: 'Invented order', priceCents: 1800, currency: 'USD' },
      ],
    };
    const first = readPhoneAnswer(call, ran({ orders: [order], next: '0.1.4.4' }));
    expect(first).toMatchObject({
      type: 'ran',
      result: {
        ok: true,
        value: { orders: [{ ...order, soldAt: new Date(order.soldAt) }], next: '0.1.4.4' },
      },
    });
    // The call that goes on names where, and its last part says there is no more.
    const resumed = { script: 'orders', since: null, cursor: '0.1.4.4' } as const;
    expect(readPhoneAnswer(resumed, ran({ orders: [], next: null }))).toMatchObject({
      type: 'ran',
      result: { ok: true, value: { orders: [], next: null } },
    });
    // Anything else beside the orders is no answer Listora knows.
    expect(readPhoneAnswer(call, ran({ orders: [order], next: 7 }))).toMatchObject({
      type: 'ran',
      result: { ok: false },
    });
  });

  it('reads back the check a run was stopped for from its words', () => {
    for (const kind of [
      'captcha',
      'bot_check',
      'login_challenge',
      'session_rejected',
      'unexpected_page',
    ]) {
      const words = `the page showed a ${kind.replace('_', ' ')} for the seller to complete`;
      expect(stoppedCheckKind(words)).toBe(kind);
    }
    expect(stoppedCheckKind('the page showed a check for the seller to complete')).toBe('check');
    expect(stoppedCheckKind('the marketplace asked to slow down')).toBeNull();
  });

  it('reads the listings sold with no order with the orders, and the orders alone from scripts older than the question as not read', () => {
    const asked = { script: 'orders', since: null, soldElsewhere: true } as const;
    const listing = {
      found: true,
      externalListingId: 'shop-plaid-skirt-2',
      externalUrl: 'https://www.depop.com/products/shop-plaid-skirt-2/',
      status: 'sold',
      title: null,
      description: 'Plaid skirt',
      priceCents: 2800,
      currency: 'USD',
      revision: 1_761_000_000_000,
      details: {
        photoUrls: ['https://media-photos.depop.com/fake/P1.jpg'],
        brand: null,
        size: 'M',
        condition: null,
        categoryRef: null,
        categoryPath: [],
        sku: null,
      },
    };
    const order = {
      externalOrderId: '7000002',
      soldAt: '2026-10-27T10:00:00.000Z',
      items: [
        { externalListingId: 'shop-scarf-1', title: 'Scarf', priceCents: 1100, currency: 'USD' },
      ],
    };
    const read = readPhoneAnswer(
      asked,
      ran({
        orders: [order],
        soldElsewhere: [{ listing, markedSoldAt: '2026-10-20T09:30:00.000Z' }],
      }),
    );
    expect(read).toMatchObject({
      type: 'ran',
      result: {
        ok: true,
        value: {
          orders: [{ ...order, soldAt: new Date(order.soldAt) }],
          soldElsewhere: [
            {
              markedSoldAt: new Date('2026-10-20T09:30:00.000Z'),
              listing: { externalListingId: 'shop-plaid-skirt-2', priceCents: 2800 },
            },
          ],
        },
      },
    });
    // Asked for the newest of them only, the answer is read the same.
    const newest = { ...asked, soldElsewhere: 'newest' } as const;
    expect(readPhoneAnswer(newest, ran({ orders: [], soldElsewhere: [] }))).toMatchObject({
      type: 'ran',
      result: { ok: true, value: { orders: [], soldElsewhere: [] } },
    });
    // The app's own scripts, from before the question: they ran `orders` and answered a list.
    expect(readPhoneAnswer(asked, ran([order]))).toMatchObject({
      type: 'ran',
      result: {
        ok: true,
        value: { orders: [{ ...order, soldAt: new Date(order.soldAt) }], soldElsewhere: null },
      },
    });
    // A call that did not ask still answers a list, and nothing else.
    expect(readPhoneAnswer(call, ran({ orders: [order], soldElsewhere: [] }))).toMatchObject({
      type: 'ran',
      result: { ok: false },
    });
  });

  it("reads a call the app could not run as the phone's failure, a change only for a write", () => {
    const notRun = { type: 'not_run', message: 'WebKit stopped the page' };
    expect(readPhoneAnswer(call, notRun)).toEqual({
      type: 'ran',
      result: {
        ok: false,
        mutated: false,
        steps: [],
        failure: {
          kind: 'error',
          step: 'phone',
          code: 'browser_unavailable',
          message: 'the phone could not run this: WebKit stopped the page',
          retryAfterMs: null,
          screenshotKey: null,
        },
      },
    });
    const end = { script: 'end', externalListingId: 'shop-denim-jacket-1' } as const;
    expect(readPhoneAnswer(end as never, notRun)).toMatchObject({
      type: 'ran',
      result: { ok: false, mutated: true },
    });
  });
});

describe("the server reads an app's session-check answers, old and new", () => {
  const health = { script: 'health' } as const;
  const checked = (value?: unknown) => ({
    type: 'ran',
    result: {
      ok: true,
      ...(value === undefined ? {} : { value }),
      mutated: false,
      steps: ['open the selling hub'],
    },
  });
  const valueOf = (answer: unknown) => {
    const run = readPhoneAnswer(health, answer);
    return run.type === 'ran' && run.result.ok ? run.result.value : 'unreadable';
  };

  it('reads the seller a newer runtime read, as the id Listora compares', () => {
    expect(valueOf(checked('Live.Shop'))).toBe('live.shop');
  });

  it("reads an older runtime's answer, which names no seller, as an unknown seller", () => {
    expect(valueOf(checked())).toBeNull();
    expect(valueOf(checked(null))).toBeNull();
  });

  it('refuses a seller it could never store', () => {
    expect(valueOf(checked('x'.repeat(256)))).toBe('unreadable');
    expect(valueOf(checked(42))).toBe('unreadable');
  });
});

describe("the server reads a read of listings' own pages", () => {
  const asked: ScriptCall = {
    script: 'listings',
    cursor: null,
    only: ['5f0c0a1b2c3d4e5f6a7b8c9d'],
  };
  const listing = {
    found: true,
    externalListingId: '5f0c0a1b2c3d4e5f6a7b8c9d',
    externalUrl: 'https://poshmark.com/listing/5f0c0a1b2c3d4e5f6a7b8c9d',
    status: 'sold',
    title: 'Invented skirt',
    description: 'Lined.',
    priceCents: 2800,
    currency: 'USD',
    revision: 1_761_000_000_000,
    details: {
      photoUrls: ['https://images.example/1.jpg', 'https://images.example/2.jpg'],
      brand: null,
      size: 'M',
      condition: null,
      categoryRef: null,
      categoryPath: [],
      sku: null,
    },
  };

  it('keeps the pages the scripts read, and reads an answer of scripts older than the question as naming none', () => {
    const read = readPhoneAnswer(
      asked,
      ran({ listings: [listing], next: null, ownPages: [listing.externalListingId] }),
    );
    expect(read).toMatchObject({
      type: 'ran',
      result: {
        ok: true,
        value: {
          ownPages: [listing.externalListingId],
          listings: [{ status: 'sold', details: { photoUrls: listing.details.photoUrls } }],
        },
      },
    });
    // Older scripts ran the listings script: a page of the list, which names no page read.
    const older = readPhoneAnswer(asked, ran({ listings: [listing], next: '2' }));
    expect(older).toMatchObject({ type: 'ran', result: { ok: true } });
    expect(
      older.type === 'ran' && older.result.ok
        ? (older.result.value as { ownPages?: string[] }).ownPages
        : 'not read',
    ).toBeUndefined();
  });
});

describe('the server reads Vinted listing answers', () => {
  const read = {
    script: 'read',
    ref: {
      listingId: 'listing-1',
      externalListingId: '7400000001',
      externalSku: null,
      externalUrl: null,
    },
  } as const;

  it('keeps that a listing is in the marketplace’s review', () => {
    const answer = readPhoneAnswer(
      read,
      ran({ found: false, authoritative: false, inReview: true }),
    );
    expect(answer).toMatchObject({
      type: 'ran',
      result: { ok: true, value: { found: false, authoritative: false, inReview: true } },
    });
  });

  it('reads a change the marketplace can’t take yet, with its wait', () => {
    const end = {
      script: 'end',
      op: {
        operationId: 'op-1',
        kind: 'end',
        idempotencyKey: 'key-1',
        attempt: 1,
        desired: { status: 'ended' },
        listing: read.ref,
        payload: null,
      },
    } as const;
    const waiting = {
      type: 'not_yet',
      code: 'in_review',
      message: "Vinted is reviewing this listing and won't let it be hidden until the review ends.",
      retryAfterMs: 60_000,
    };
    expect(readPhoneAnswer(end, ran(waiting))).toMatchObject({
      type: 'ran',
      result: { ok: true, value: waiting },
    });
  });
});

describe('the server reads what a script saw when it gave up, for the run only', () => {
  const create = {
    script: 'create',
    op: {
      operationId: 'op-1',
      kind: 'create',
      idempotencyKey: 'key-1',
      attempt: 1,
      desired: { status: 'active' },
      listing: {
        listingId: 'listing-1',
        externalListingId: null,
        externalSku: 'TO1',
        externalUrl: null,
      },
      payload: null,
    },
  } as const;
  const refused = {
    type: 'rejected',
    code: 'form_not_kept',
    message: 'Depop kept changing the category after Listora filled it in.',
    fixHint: 'Tap Retry to try again.',
  };
  const seen = {
    category: ['Women', 'Bottoms', 'Jeans'],
    looks: [{ fill: 1, changed: ['category'], box: 'Trousers', set: true, menu: 'No option' }],
  };

  it('keeps the notes of a refused change', () => {
    expect(readPhoneAnswer(create, ran({ ...refused, seen }))).toMatchObject({
      type: 'ran',
      result: { ok: true, value: { ...refused, seen } },
    });
  });

  it('reads the refusal all the same when the notes are too long or not notes', () => {
    for (const notes of [{ box: 'x'.repeat(SEEN_MAX_LENGTH) }, 'Trousers', ['Trousers'], 7]) {
      const answer = readPhoneAnswer(create, ran({ ...refused, seen: notes }));
      expect(answer).toMatchObject({ type: 'ran', result: { ok: true, value: refused } });
      expect(answer).toHaveProperty('result.value.seen', undefined);
    }
  });

  it('keeps no notes with a change the marketplace took', () => {
    const answer = readPhoneAnswer(create, ran({ type: 'applied', seen }));
    expect(answer).toMatchObject({ type: 'ran', result: { ok: true, value: { type: 'applied' } } });
    expect(answer).not.toHaveProperty('result.value.seen');
  });
});
