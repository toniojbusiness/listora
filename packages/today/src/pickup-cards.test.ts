import { describe, expect, it } from 'vitest';

import { pickupCards } from './pickup-cards.ts';
import { EMPTY_TALLY, tallied, type PickupItemState, type PickupTally } from './pickup-clock.ts';
import type { PickupFact } from './pickup-facts.ts';

const tally = (counts: Partial<Record<PickupItemState, number>>): PickupTally =>
  Object.entries(counts).reduce(
    (sum, [state, count]) => tallied(sum, state as PickupItemState, count),
    EMPTY_TALLY,
  );

/** A pickup of Client 1 made on 2026-12-01: day 14 is 12-15, day 75 is 02-14, day 90 is 03-01. */
const pickup = (counts: Partial<Record<PickupItemState, number>>): PickupFact => ({
  pickupId: 'pickup-1',
  pickedUpOn: '2026-12-01',
  clientId: 'client-1',
  clientNumber: 1,
  clientColor: 'coral',
  tally: tally(counts),
});

const kinds = (fact: PickupFact, today: string) =>
  pickupCards(fact, today).map((card) => card.kind);

describe('finish listing', () => {
  const fact = pickup({ to_list: 3, listed: 2 });

  it('shows from 3 days before the 2 weeks end, not sooner', () => {
    expect(kinds(fact, '2026-12-01')).toEqual([]);
    expect(kinds(fact, '2026-12-11')).toEqual([]);
    expect(kinds(fact, '2026-12-12')).toEqual(['finish_listing']);
  });

  it('counts the items still to list and says how long is left, in words', () => {
    expect(pickupCards(fact, '2026-12-12')).toEqual([
      {
        kind: 'finish_listing',
        id: 'finish_listing:pickup-1',
        urgency: 'normal',
        title: "3 of Client 1's items still to list",
        detail: 'The 2 weeks to list this pickup end in 3 days.',
        action: {
          label: 'Open pickup',
          destination: 'pickups',
          itemId: null,
          saleId: null,
          connectionId: null,
          clientId: 'client-1',
        },
        pickup: {
          pickupId: 'pickup-1',
          clientId: 'client-1',
          clientNumber: 1,
          clientColor: 'coral',
          pickedUpOn: '2026-12-01',
          finishListingBy: '2026-12-15',
          goesBackOn: '2027-03-01',
          daysLeft: 79,
          itemCount: 3,
        },
      },
    ]);
    const detail = (today: string) => pickupCards(fact, today)[0]?.detail;
    expect(detail('2026-12-14')).toBe('The 2 weeks to list this pickup end tomorrow.');
    expect(detail('2026-12-15')).toBe('The 2 weeks to list this pickup end today.');
    expect(detail('2026-12-16')).toBe('The 2 weeks to list this pickup ended yesterday.');
    expect(detail('2027-01-04')).toBe('The 2 weeks to list this pickup ended 20 days ago.');
  });

  it('is high from day 14 on, and normal before', () => {
    const urgency = (today: string) => pickupCards(fact, today)[0]?.urgency;
    expect(urgency('2026-12-14')).toBe('normal');
    expect(urgency('2026-12-15')).toBe('high');
    expect(urgency('2027-01-20')).toBe('high');
  });

  it('is gone once every item is listed, sold, or given back', () => {
    expect(kinds(pickup({ listed: 4, sold: 1 }), '2026-12-20')).toEqual([]);
    expect(kinds(pickup({ sold: 2, returned: 1 }), '2026-12-20')).toEqual([]);
    // An item put away unsold is not waiting to be listed.
    expect(kinds(pickup({ archived: 1 }), '2026-12-20')).toEqual([]);
  });

  it('gives way to the heads-up at day 75, which says what is not listed yet', () => {
    expect(kinds(fact, '2027-02-13')).toEqual(['finish_listing']);
    expect(kinds(fact, '2027-02-14')).toEqual(['pickup_heads_up']);
  });
});

describe('the heads-up', () => {
  it('starts on day 75 and lasts until the day before it goes back', () => {
    const fact = pickup({ listed: 4 });
    expect(kinds(fact, '2027-02-13')).toEqual([]);
    expect(kinds(fact, '2027-02-14')).toEqual(['pickup_heads_up']);
    expect(kinds(fact, '2027-02-28')).toEqual(['pickup_heads_up']);
    expect(kinds(fact, '2027-03-01')).toEqual(['give_back']);
  });

  it('says how soon the items go back and what to do about the ones that have not sold', () => {
    const [card] = pickupCards(pickup({ listed: 3, to_list: 1, sold: 5 }), '2027-02-14');
    expect(card).toMatchObject({
      kind: 'pickup_heads_up',
      id: 'pickup_heads_up:pickup-1',
      urgency: 'normal',
      title: "Client 1's items go back in 15 days",
      detail: "4 haven't sold. Drop their prices or share them once more. 1 is not listed yet.",
      action: { label: "See what's left", destination: 'pickups', clientId: 'client-1' },
      pickup: { daysLeft: 15, itemCount: 4 },
    });
    expect(pickupCards(pickup({ listed: 1 }), '2027-02-28')[0]).toMatchObject({
      title: "Client 1's items go back tomorrow",
      detail: "1 hasn't sold. Drop its price or share it once more.",
    });
    expect(pickupCards(pickup({ to_list: 2, listed: 1 }), '2027-02-20')[0]?.detail).toBe(
      "3 haven't sold. Drop their prices or share them once more. 2 are not listed yet.",
    );
  });

  it('has nothing to say once everything sold', () => {
    expect(kinds(pickup({ sold: 6 }), '2027-02-20')).toEqual([]);
  });
});

describe('give back', () => {
  it('starts on day 90 and stays until every unsold item went back', () => {
    const fact = pickup({ listed: 1, to_list: 1, archived: 1, sold: 2, returned: 1 });
    expect(pickupCards(fact, '2027-03-01')).toEqual([
      {
        kind: 'give_back',
        id: 'give_back:pickup-1',
        urgency: 'high',
        title: 'Give back 3 items to Client 1',
        detail:
          'Their 90 days end today. As you hand each one back, mark it returned, and Listora ends its listings.',
        action: {
          label: 'Open Give back list',
          destination: 'pickups',
          itemId: null,
          saleId: null,
          connectionId: null,
          clientId: 'client-1',
        },
        pickup: {
          pickupId: 'pickup-1',
          clientId: 'client-1',
          clientNumber: 1,
          clientColor: 'coral',
          pickedUpOn: '2026-12-01',
          finishListingBy: '2026-12-15',
          goesBackOn: '2027-03-01',
          daysLeft: 0,
          itemCount: 3,
        },
      },
    ]);
    expect(kinds(pickup({ sold: 2, returned: 4 }), '2027-03-01')).toEqual([]);
  });

  it('says how long ago the 90 days ended', () => {
    const detail = (today: string, counts = { listed: 2 }) =>
      pickupCards(pickup(counts), today)[0]?.detail;
    expect(detail('2027-03-02')).toMatch(/^Their 90 days ended yesterday\./);
    expect(detail('2027-03-11')).toMatch(/^Their 90 days ended 10 days ago\./);
    expect(pickupCards(pickup({ listed: 1 }), '2027-03-03')[0]).toMatchObject({
      title: 'Give back 1 item to Client 1',
      detail:
        'Its 90 days ended 2 days ago. When you hand it back, mark it returned, and Listora ends its listings.',
    });
  });

  it('is the only card of a pickup past day 90, even with items never listed', () => {
    expect(kinds(pickup({ to_list: 5 }), '2027-04-01')).toEqual(['give_back']);
  });
});

describe('a pickup with nothing out', () => {
  it('has no card: an empty bag, or one that all sold or went back', () => {
    expect(kinds(pickup({}), '2026-12-20')).toEqual([]);
    expect(kinds(pickup({}), '2027-03-10')).toEqual([]);
    expect(kinds(pickup({ sold: 3, returned: 2 }), '2027-03-10')).toEqual([]);
  });
});
