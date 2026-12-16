import type { DelistResult, DelistRunView } from '@listora/auto-delist';
import { describe, expect, it } from 'vitest';

import {
  delistCard,
  formatMoney,
  orderCards,
  reconnectCard,
  reviewDraftsCard,
  shipCard,
  shipUrgency,
  soldUnrecordedCard,
  TODAY_RULES,
  type ShipFact,
  type TodayCard,
} from './cards.ts';

const NOW = new Date('2026-10-25T15:00:00.000Z');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const later = (ms: number) => new Date(NOW.getTime() + ms);
const item = { id: 'item-1', sku: 'AJ-000001', title: "Levi's 501 jeans" };

describe('ship cards', () => {
  const fact: ShipFact = {
    saleId: 'sale-1',
    saleItemId: 'sale-item-1',
    marketplace: 'ebay',
    soldAt: ago(3 * HOUR),
    shipBy: later(2 * DAY),
    item,
    location: { code: 'B-12', label: 'Garage shelf' },
  };

  it('says what to ship, where it sold, and where it is kept, and opens the item', () => {
    expect(shipCard(fact, NOW)).toEqual({
      kind: 'ship',
      id: 'ship:sale-item-1',
      urgency: 'high',
      title: "Ship Levi's 501 jeans",
      detail: 'Sold on eBay',
      action: {
        label: 'Open sale',
        destination: 'sale',
        itemId: 'item-1',
        saleId: 'sale-1',
        connectionId: null,
        clientId: null,
      },
      item,
      saleId: 'sale-1',
      marketplace: 'ebay',
      soldAt: fact.soldAt,
      shipBy: fact.shipBy,
      location: { code: 'B-12', label: 'Garage shelf' },
    });
  });

  it('names an untitled item by its SKU', () => {
    expect(shipCard({ ...fact, item: { ...item, title: '  ' } }, NOW).title).toBe('Ship AJ-000001');
  });

  it.each([
    ['past its ship-by date', ago(HOUR), 'urgent'],
    ['due within a day', later(TODAY_RULES.shipUrgentWithinMs), 'urgent'],
    ['due within three days', later(TODAY_RULES.shipSoonWithinMs), 'high'],
    ['due later', later(TODAY_RULES.shipSoonWithinMs + 1), 'normal'],
  ] as const)('is %s: %s', (_, shipBy, urgency) => {
    expect(shipUrgency({ shipBy, soldAt: ago(HOUR) }, NOW)).toBe(urgency);
  });

  it('is high once a sale without a ship-by date is two days old', () => {
    expect(shipUrgency({ shipBy: null, soldAt: ago(DAY) }, NOW)).toBe('normal');
    expect(
      shipUrgency({ shipBy: null, soldAt: ago(TODAY_RULES.shipUndatedHighAfterMs) }, NOW),
    ).toBe('high');
  });
});

describe('delist cards', () => {
  const result = (marketplace: DelistResult['marketplace'], state: DelistResult['state']) =>
    ({ marketplace, state }) as DelistResult;
  const run = (overrides: Partial<DelistRunView>): DelistRunView =>
    ({
      id: 'run-1',
      saleId: 'sale-1',
      itemId: 'item-1',
      soldOn: 'ebay',
      saleStatus: 'detected',
      status: 'attention_needed',
      display: { tone: 'action_needed', label: 'Action needed - delist on Poshmark' },
      results: [result('depop', 'delisted'), result('poshmark', 'needs_user_action')],
      ...overrides,
    }) as DelistRunView;

  it('is urgent while the seller has to act, with the run summary and what is left', () => {
    expect(delistCard(run({}), item)).toMatchObject({
      kind: 'delist',
      id: 'delist:run-1',
      urgency: 'urgent',
      title: "Levi's 501 jeans sold on eBay",
      detail: 'Action needed - delist on Poshmark',
      action: { label: 'Finish delisting', destination: 'item', itemId: 'item-1' },
      status: { tone: 'action_needed', label: 'Action needed - delist on Poshmark' },
      remaining: ['poshmark'],
    });
  });

  it('is high while Listora is still delisting', () => {
    const card = delistCard(
      run({
        status: 'in_progress',
        display: { tone: 'in_progress', label: 'Delisting on Depop...' },
        results: [result('depop', 'pending'), result('mercari', 'user_confirmed')],
      }),
      item,
    );
    expect(card).toMatchObject({
      urgency: 'high',
      detail: 'Delisting on Depop...',
      action: { label: 'View delisting' },
      remaining: ['depop'],
    });
  });

  it('is gone once the run is done everywhere, or its sale was undone', () => {
    expect(delistCard(run({ status: 'completed' }), item)).toBeNull();
    expect(delistCard(run({ saleStatus: 'canceled' }), item)).toBeNull();
    expect(delistCard(run({ saleStatus: 'returned' }), item)).toBeNull();
  });
});

describe('sold with no sale', () => {
  it('asks where the item sold in plain words, soon, and opens the item', () => {
    expect(soldUnrecordedCard({ listingId: 'listing-1', marketplace: 'depop', item })).toEqual({
      kind: 'sold_unrecorded',
      id: 'sold_unrecorded:listing-1',
      urgency: 'high',
      title: "Where did Levi's 501 jeans sell?",
      detail:
        "Depop shows its listing as sold, but Listora has no sale for it. Open it and tap Mark as sold to say where it sold. If it didn't sell, relist it on Depop.",
      action: {
        label: 'Open item',
        destination: 'item',
        itemId: 'item-1',
        saleId: null,
        connectionId: null,
        clientId: null,
      },
      item,
      listingId: 'listing-1',
      marketplace: 'depop',
    });
  });

  it('names the marketplace that shows it sold, and an untitled item by its SKU', () => {
    const card = soldUnrecordedCard({
      listingId: 'listing-2',
      marketplace: 'mercari',
      item: { ...item, title: null },
    });
    expect(card.title).toBe('Where did AJ-000001 sell?');
    expect(card.detail).toContain('Mercari shows its listing as sold');
    expect(card.detail).toContain('relist it on Mercari');
  });
});

describe('reconnect cards', () => {
  it('asks to reconnect a connection the marketplace stopped accepting, on the connections screen', () => {
    expect(
      reconnectCard({
        id: 'conn-1',
        marketplace: 'ebay',
        displayName: 'seller1',
        status: 'reauth_required',
      }),
    ).toEqual({
      kind: 'reconnect',
      id: 'reconnect:conn-1',
      urgency: 'high',
      title: 'Reconnect eBay',
      detail:
        "eBay stopped accepting Listora's access. Reconnect so Listora can keep your listings there in sync.",
      action: {
        label: 'Reconnect',
        destination: 'marketplaces',
        itemId: null,
        saleId: null,
        connectionId: 'conn-1',
        clientId: null,
      },
      connectionId: 'conn-1',
      marketplace: 'ebay',
      displayName: 'seller1',
      status: 'reauth_required',
    });
  });

  it('says when access was removed', () => {
    const card = reconnectCard({
      id: 'c',
      marketplace: 'depop',
      displayName: null,
      status: 'revoked',
    });
    expect(card.detail).toBe(
      "Listora's access to Depop was removed. Reconnect so Listora can keep your listings there in sync.",
    );
  });
});

describe('drafts', () => {
  it('is one card for every draft, which opens the drafts', () => {
    expect(reviewDraftsCard({ count: 3, oldestCreatedAt: ago(DAY) })).toEqual({
      kind: 'review_drafts',
      id: 'review_drafts',
      urgency: 'normal',
      title: '3 drafts to review',
      detail: "Check their details and prices, and they're ready to list everywhere.",
      action: {
        label: 'Review drafts',
        destination: 'drafts',
        itemId: null,
        saleId: null,
        connectionId: null,
        clientId: null,
      },
      count: 3,
      oldestCreatedAt: ago(DAY),
    });
    expect(reviewDraftsCard({ count: 1, oldestCreatedAt: ago(DAY) })?.title).toBe(
      '1 draft to review',
    );
    expect(reviewDraftsCard({ count: 0, oldestCreatedAt: null })).toBeNull();
  });
});

describe('order', () => {
  it('puts the most urgent first, then by kind, keeping each kind in its own order', () => {
    const card = (id: string, kind: TodayCard['kind'], urgency: TodayCard['urgency']) =>
      ({ id, kind, urgency }) as TodayCard;
    const ordered = orderCards([
      card('ship-later', 'ship', 'normal'),
      card('drafts', 'review_drafts', 'normal'),
      card('heads-up', 'pickup_heads_up', 'normal'),
      card('list-soon', 'finish_listing', 'normal'),
      card('list-late', 'finish_listing', 'high'),
      card('give-back', 'give_back', 'high'),
      card('reconnect', 'reconnect', 'high'),
      card('where-sold', 'sold_unrecorded', 'high'),
      card('ship-first', 'ship', 'urgent'),
      card('ship-second', 'ship', 'urgent'),
      card('delist', 'delist', 'urgent'),
    ]);
    expect(ordered.map((c) => c.id)).toEqual([
      'delist',
      'ship-first',
      'ship-second',
      'where-sold',
      'reconnect',
      'give-back',
      'list-late',
      'ship-later',
      'list-soon',
      'heads-up',
      'drafts',
    ]);
  });
});

describe('formatMoney', () => {
  it('drops the cents of whole dollars', () => {
    expect(formatMoney(4000)).toBe('$40');
    expect(formatMoney(4050)).toBe('$40.50');
    expect(formatMoney(123_400)).toBe('$1,234');
  });
});
