import { describe, expect, it } from 'vitest';

import { describeFulfillment, type FulfillmentFacts } from './fulfillment.ts';

const NOW = new Date('2026-12-31T20:00:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

const facts = (overrides: Partial<FulfillmentFacts> = {}): FulfillmentFacts => ({
  status: 'detected',
  toPack: true,
  shippedAt: null,
  shippedByHand: false,
  pack: null,
  items: 1,
  pulled: 0,
  ...overrides,
});

describe('where an order stands', () => {
  it('is to pack until it is packed, scanned or not, and can ship without being packed', () => {
    expect(describeFulfillment(facts(), NOW)).toEqual({
      stage: 'to_pack',
      status: { tone: 'neutral', label: 'To pack' },
      packedAt: null,
      shippedAt: null,
      canPack: true,
      canShip: true,
      canUndoPack: false,
      canUndoShip: false,
    });
  });

  it('says how far its items are pulled from the shelf, which it never waits for', () => {
    const of = (pulled: number) => describeFulfillment(facts({ items: 3, pulled }), NOW);
    expect(of(1)).toMatchObject({ status: { label: '1 of 3 pulled' }, canPack: true });
    expect(of(3)).toMatchObject({ status: { label: 'Ready to pack' }, canPack: true });
  });

  it('is to ship once packed, and can go back unless its package has a photo to lose', () => {
    const packed = (hasPhoto: boolean) =>
      describeFulfillment(facts({ pack: { packedAt: ago(12), hasPhoto } }), NOW);
    expect(packed(false)).toMatchObject({
      stage: 'to_ship',
      status: { tone: 'success', label: 'Packed 12 minutes ago' },
      canPack: false,
      canShip: true,
      canUndoPack: true,
    });
    expect(packed(true)).toMatchObject({ canUndoPack: false });
  });

  it('is completed once shipped, which only her own tap can take back', () => {
    const shipped = (shippedByHand: boolean) =>
      describeFulfillment(facts({ status: 'shipped', shippedAt: ago(60), shippedByHand }), NOW);
    expect(shipped(true)).toMatchObject({
      stage: 'completed',
      status: { label: 'Shipped 1 hour ago' },
      canShip: false,
      canUndoShip: true,
    });
    expect(shipped(false)).toMatchObject({ canUndoShip: false });
  });

  it('has no place when there is nothing to pack or ship', () => {
    for (const status of ['canceled', 'returned', 'detected'] as const) {
      expect(describeFulfillment(facts({ status, toPack: false }), NOW)).toBeNull();
    }
  });
});
