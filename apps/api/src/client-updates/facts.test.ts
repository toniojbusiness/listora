/**
 * What an update counts (docs/features/client-updates.md): a client's items by what became of
 * them, what is due back on the 90-day clock, and the money not paid out yet.
 */
import type { ConsignmentLine } from '@listora/consignment';
import { PICKUP_RULES } from '@listora/today';
import { describe, expect, it } from 'vitest';

import { itemTally, unpaidFacts, type ItemCountRow } from './facts.ts';

const TODAY = '2026-12-13';

function row(over: Partial<ItemCountRow>): ItemCountRow {
  return {
    clientId: 'client',
    status: 'listed',
    preArchiveStatus: null,
    returned: false,
    pickedUpOn: null,
    count: 1,
    ...over,
  };
}

describe("a client's items, counted", () => {
  it('counts what is listed and what is not listed yet, and neither for sold or returned', () => {
    const tally = itemTally(
      [
        row({ status: 'listed', count: 5 }),
        row({ status: 'draft', count: 1 }),
        row({ status: 'ready', count: 2 }),
        row({ status: 'sold', count: 3 }),
        row({ status: 'shipped' }),
        row({ status: 'sold_pending_delist' }),
        row({ status: 'listed', returned: true }),
        row({ status: 'archived', preArchiveStatus: 'sold' }),
        row({ status: 'archived', preArchiveStatus: 'listed' }),
      ],
      TODAY,
    );
    expect(tally).toMatchObject({ items: 16, listed: 5, toList: 3, backNow: 0, backSoon: 0 });
  });

  it('puts an unsold item on its pickup clock: soon from day 75, now from day 90', () => {
    const pickedUp = (daysAgo: number) =>
      new Date(Date.parse(`${TODAY}T00:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10);
    expect(PICKUP_RULES).toMatchObject({ headsUpDay: 75, giveBackDay: 90 });
    const tally = itemTally(
      [
        row({ pickedUpOn: pickedUp(74) }),
        row({ pickedUpOn: pickedUp(75), count: 2 }),
        row({ pickedUpOn: pickedUp(89), status: 'ready' }),
        row({ pickedUpOn: pickedUp(90) }),
        row({ pickedUpOn: pickedUp(120), status: 'archived', preArchiveStatus: 'listed' }),
        // Sold or given back: off the clock.
        row({ pickedUpOn: pickedUp(100), status: 'sold' }),
        row({ pickedUpOn: pickedUp(100), returned: true }),
      ],
      TODAY,
    );
    expect(tally).toMatchObject({
      backNow: 2,
      backSoon: 3,
      // The item picked up 89 days ago goes back tomorrow.
      backSoonFirstOn: '2026-12-14',
      backSoonSameDay: false,
    });
  });

  it('says when everything due back soon goes back the same day', () => {
    const tally = itemTally(
      [row({ pickedUpOn: '2026-09-20', count: 2 }), row({ pickedUpOn: '2026-09-20' })],
      TODAY,
    );
    expect(tally).toMatchObject({
      backSoon: 3,
      backSoonFirstOn: '2026-12-19',
      backSoonSameDay: true,
    });
  });

  it('has no clock for an item with no pickup', () => {
    expect(itemTally([row({ count: 4 })], TODAY)).toMatchObject({ backNow: 0, backSoon: 0 });
  });
});

describe('the money not paid out yet', () => {
  function line(over: Partial<ConsignmentLine>): ConsignmentLine {
    return {
      kind: 'sale',
      clientId: 'client',
      saleId: 'sale',
      saleItemId: 'sale-item',
      itemId: 'item',
      occurredOn: '2026-12-03',
      marketplace: 'depop',
      clientCode: 'JR003',
      title: 'Blue straight-leg jeans',
      salePriceCents: 45_00,
      shippingChargedCents: 0,
      feesCents: 4_50,
      shippingCents: 0,
      netCents: 40_50,
      clientShareBasisPoints: 4000,
      clientShareCents: 16_20,
      sellerShareCents: 24_30,
      basis: 'marketplace',
      ...over,
    };
  }

  it('lists the sales oldest first and adds up the shares, returns taken off', () => {
    const facts = unpaidFacts([
      line({
        occurredOn: '2026-12-09',
        clientCode: 'JR007',
        title: 'Bag',
        clientShareCents: 42_00,
      }),
      line({}),
      line({ kind: 'return', occurredOn: '2026-12-10', clientShareCents: -18_00 }),
    ]);
    expect(facts).toEqual({
      sold: [
        {
          title: 'Blue straight-leg jeans',
          clientCode: 'JR003',
          soldOn: '2026-12-03',
          salePriceCents: 45_00,
        },
        { title: 'Bag', clientCode: 'JR007', soldOn: '2026-12-09', salePriceCents: 45_00 },
      ],
      returnedCount: 1,
      owedCents: 40_20,
      estimated: false,
    });
  });

  it('is estimated while any line rests on estimated fees', () => {
    expect(unpaidFacts([line({}), line({ basis: 'estimated' })]).estimated).toBe(true);
    expect(unpaidFacts([line({ basis: 'entered' })]).estimated).toBe(false);
    expect(unpaidFacts([])).toEqual({ sold: [], returnedCount: 0, owedCents: 0, estimated: false });
  });
});
