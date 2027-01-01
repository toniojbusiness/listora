import { describe, expect, it } from 'vitest';

import type { AssistedListingPayload, OperationRequest } from '@listora/marketplaces';

import type { PageDriver, StepRunner } from '../runner/types.ts';
import {
  isWriteCall,
  READ_SCRIPTS,
  runScriptCall,
  SELLER_MISMATCH,
  sellerIdentity,
  type AutomationScripts,
  type ScriptCall,
} from './script-call.ts';

const OP = {
  operationId: 'op-1',
  kind: 'price',
  attempt: 1,
} as unknown as OperationRequest<AssistedListingPayload>;

/** Scripts whose health page shows `seen`, recording what ran. */
function scripts(seen: string | null): {
  scripts: AutomationScripts<AssistedListingPayload>;
  ran: string[];
} {
  const ran: string[] = [];
  return {
    ran,
    scripts: {
      read: () => Promise.reject(new Error('not read')),
      health: () => {
        ran.push('health');
        return Promise.resolve(seen);
      },
      price: () => {
        ran.push('price');
        return Promise.resolve({ type: 'applied' });
      },
      answerOffer: () => {
        ran.push('answerOffer');
        return Promise.resolve({ type: 'applied' });
      },
    },
  };
}

const step: StepRunner = (_name, _options, body) =>
  body({} as PageDriver, new AbortController().signal);

const price = (expectedSeller?: string): ScriptCall => ({
  script: 'price',
  op: OP,
  ...(expectedSeller === undefined ? {} : { expectedSeller }),
});

describe('the seller a write expects', () => {
  it('changes nothing when another seller is signed in', async () => {
    const run = scripts('test-shop');
    const result = await runScriptCall(run.scripts, price('live-shop'), step);
    expect(result).toMatchObject({ type: 'rejected', code: SELLER_MISMATCH });
    expect((result as { message: string }).message).toContain('another shop');
    expect(run.ran).toEqual(['health']);

    const answer = await runScriptCall(
      run.scripts,
      {
        script: 'answerOffer',
        request: {} as never,
        expectedSeller: 'live-shop',
      },
      step,
    );
    expect(answer).toMatchObject({ type: 'refused', code: SELLER_MISMATCH });
    expect(run.ran).toEqual(['health', 'health']);
  });

  it('writes when the expected seller is signed in', async () => {
    const run = scripts('live-shop');
    expect(await runScriptCall(run.scripts, price('live-shop'), step)).toEqual({
      type: 'applied',
    });
    expect(run.ran).toEqual(['health', 'price']);
  });

  it("writes as before when Listora doesn't know the seller, or the page doesn't show one", async () => {
    const unknown = scripts('anyone');
    await runScriptCall(unknown.scripts, price(), step);
    expect(unknown.ran).toEqual(['price']);

    const unshown = scripts(null);
    await runScriptCall(unshown.scripts, price('live-shop'), step);
    expect(unshown.ran).toEqual(['health', 'price']);
  });

  it('reads a handle as the id Listora compares', () => {
    expect(sellerIdentity('  Live.Shop ')).toBe('live.shop');
    expect(sellerIdentity('')).toBeNull();
    expect(sellerIdentity('   ')).toBeNull();
    expect(sellerIdentity(null)).toBeNull();
    expect(sellerIdentity('x'.repeat(256))).toBeNull();
  });
});

describe('an orders call that asks for the listings sold with no order', () => {
  const read = {
    read: () => Promise.reject(new Error('not read')),
    health: () => Promise.resolve(null),
  };
  const call: ScriptCall = {
    script: 'orders',
    since: '2026-12-01T00:00:00.000Z',
    soldElsewhere: true,
  };

  it('runs the sold script where the set has one, and the orders script as ever where it has none or the call does not ask', async () => {
    const ran: string[] = [];
    const orders = (since: Date | null) => {
      ran.push(`orders since ${since?.toISOString() ?? 'ever'}`);
      return Promise.resolve([]);
    };
    const sold = (since: Date | null, _step: unknown, which: 'all' | 'newest') => {
      ran.push(`sold since ${since?.toISOString() ?? 'ever'}${which === 'all' ? '' : ', newest'}`);
      return Promise.resolve({ orders: [], soldElsewhere: [] });
    };
    // Depop's set: the answer is the orders and the listings.
    expect(await runScriptCall({ ...read, orders, sold }, call, step)).toEqual({
      orders: [],
      soldElsewhere: [],
    });
    // Only the newest of them.
    await runScriptCall({ ...read, orders, sold }, { ...call, soldElsewhere: 'newest' }, step);
    // A set that reads no such listings answers the orders alone, which the server reads as
    // not read.
    expect(await runScriptCall({ ...read, orders }, call, step)).toEqual([]);
    // A sale check that does not ask is what it always was.
    expect(
      await runScriptCall({ ...read, orders, sold }, { script: 'orders', since: null }, step),
    ).toEqual([]);
    expect(ran).toEqual([
      'sold since 2026-12-01T00:00:00.000Z',
      'sold since 2026-12-01T00:00:00.000Z, newest',
      'orders since 2026-12-01T00:00:00.000Z',
      'orders since ever',
    ]);
    // It is the orders script either way: a read, on a read-only shop too.
    expect(isWriteCall(call)).toBe(false);
  });
});

describe('a listings call that names listings, for their own pages', () => {
  const read = {
    read: () => Promise.reject(new Error('not read')),
    health: () => Promise.resolve(null),
  };
  const call: ScriptCall = { script: 'listings', cursor: null, only: ['a1', 'b2'] };

  it('runs the listing pages script where the set has one, and the listings script as ever where it has none or the call names none', async () => {
    const ran: string[] = [];
    const listings = (cursor: string | null, _step: unknown, held: ReadonlySet<string>) => {
      ran.push(`a page of the list from ${cursor ?? 'the start'}, ${String(held.size)} held`);
      return Promise.resolve({ listings: [], next: null });
    };
    const listingPages = (ids: readonly string[]) => {
      ran.push(`the pages of ${ids.join(' and ')}`);
      return Promise.resolve({ listings: [], next: null, ownPages: [...ids] });
    };
    // Poshmark's set: the answer names the pages it read.
    expect(await runScriptCall({ ...read, listings, listingPages }, call, step)).toEqual({
      listings: [],
      next: null,
      ownPages: ['a1', 'b2'],
    });
    // A set that reads no listing's own page answers a page of the list, which names none:
    // the server reads that as not read.
    expect(await runScriptCall({ ...read, listings }, call, step)).toEqual({
      listings: [],
      next: null,
    });
    // An import's page is what it always was.
    expect(
      await runScriptCall(
        { ...read, listings, listingPages },
        { script: 'listings', cursor: '25', held: ['a1'] },
        step,
      ),
    ).toEqual({ listings: [], next: null });
    expect(ran).toEqual([
      'the pages of a1 and b2',
      'a page of the list from the start, 0 held',
      'a page of the list from 25, 1 held',
    ]);
    // It is the listings script either way: a read, on a read-only shop too.
    expect(isWriteCall(call)).toBe(false);
  });
});

describe('which calls write', () => {
  it('names the reads; every other script, known or not, is a write', () => {
    expect([...READ_SCRIPTS].sort()).toEqual(
      ['health', 'labels', 'listings', 'offer', 'offers', 'orders', 'read'].sort(),
    );
    for (const script of READ_SCRIPTS) expect(isWriteCall({ script }), script).toBe(false);
    for (const script of [
      'create',
      'revise',
      'price',
      'end',
      'relist',
      'markSold',
      'refresh',
      'answerOffer',
    ] as const) {
      expect(isWriteCall({ script }), script).toBe(true);
    }
    // A name no script has (a newer phone's, or a typo) is a write, so read only refuses it.
    expect(isWriteCall({ script: 'share' } as unknown as ScriptCall)).toBe(true);
    expect(isWriteCall({ script: 'Read' } as unknown as ScriptCall)).toBe(true);
  });
});
