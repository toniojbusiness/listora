import type { DelistResult, DelistRunView } from '@listora/auto-delist';
import { DELIST_SLA } from '@listora/auto-delist';
import { describe, expect, it } from 'vitest';

import {
  delistCard,
  formatMoney,
  orderCards,
  reconnectCard,
  reviewDraftsCard,
  salesUncheckedCard,
  shipCard,
  shipUrgency,
  soldUnrecordedCard,
  TODAY_RULES,
  type SaleCheckFact,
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
      startedAt: ago(60_000),
      display: { tone: 'action_needed', label: 'Your turn: end the listing on Poshmark' },
      results: [result('depop', 'delisted'), result('poshmark', 'needs_user_action')],
      ...overrides,
    }) as DelistRunView;

  it('is urgent while the seller has to act, with the run summary and what is left', () => {
    expect(delistCard(run({}), item, NOW)).toMatchObject({
      kind: 'delist',
      id: 'delist:run-1',
      urgency: 'urgent',
      title: "Levi's 501 jeans sold on eBay",
      detail: 'Your turn: end the listing on Poshmark',
      action: { label: 'Open item to finish', destination: 'item', itemId: 'item-1' },
      status: { tone: 'action_needed', label: 'Your turn: end the listing on Poshmark' },
      remaining: ['poshmark'],
    });
  });

  it('is not there while Listora ends the listings by itself, and high once that takes too long', () => {
    const underWay = (startedAt: Date) =>
      delistCard(
        run({
          status: 'in_progress',
          startedAt,
          display: { tone: 'in_progress', label: 'Ending the listing on Depop...' },
          results: [result('depop', 'pending'), result('mercari', 'user_confirmed')],
        }),
        item,
        NOW,
      );
    expect(underWay(ago(DELIST_SLA.realertAfterMs - 1))).toBeNull();
    expect(underWay(ago(DELIST_SLA.realertAfterMs))).toMatchObject({
      urgency: 'high',
      detail: 'Ending the listing on Depop...',
      action: { label: 'Open item' },
      remaining: ['depop'],
    });
  });

  it('is gone once the run is done everywhere, or its sale was undone', () => {
    expect(delistCard(run({ status: 'completed' }), item, NOW)).toBeNull();
    expect(delistCard(run({ saleStatus: 'canceled' }), item, NOW)).toBeNull();
    expect(delistCard(run({ saleStatus: 'returned' }), item, NOW)).toBeNull();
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
        "Depop shows this listing as sold, but Listora has no sale for it. Open the item and tap Mark as sold to say where it sold. If it didn't sell, put it back for sale on Depop.",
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
    expect(card.detail).toContain('Mercari shows this listing as sold');
    expect(card.detail).toContain('put it back for sale on Mercari');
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
      title: 'Link eBay again',
      detail:
        "eBay signed Listora out, so it can't check your sales or update your listings there. Open Marketplaces and link eBay again.",
      action: {
        label: 'Open Marketplaces',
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
      "Listora is signed out of Depop, so it can't check your sales or update your listings there. Open Marketplaces and link Depop again.",
    );
  });
});

describe('sales not checked for a day', () => {
  const MINUTE = 60_000;
  const fact: SaleCheckFact = {
    connectionId: 'connection-1',
    marketplace: 'depop',
    linkedAt: ago(30 * DAY),
    lastCheckedAt: ago(2 * DAY + 3 * HOUR),
  };

  it('says how long ago the shop was last checked, soon, and opens the marketplaces', () => {
    expect(salesUncheckedCard(fact, NOW)).toEqual({
      kind: 'sales_unchecked',
      id: 'sales_unchecked:connection-1',
      urgency: 'high',
      title: 'Depop sales were last checked 2 days ago',
      detail:
        "If something sold on Depop since then, Listora doesn't know yet. Tap Sync now to check again, or open Marketplaces to see if Depop needs you.",
      action: {
        label: 'Open Marketplaces',
        destination: 'marketplaces',
        itemId: null,
        saleId: null,
        connectionId: 'connection-1',
        clientId: null,
      },
      connectionId: 'connection-1',
      marketplace: 'depop',
      lastCheckedAt: fact.lastCheckedAt,
    });
  });

  it('has no card for a shop checked within the day', () => {
    for (const checked of [ago(MINUTE), ago(12 * HOUR), ago(DAY - MINUTE), ago(DAY)]) {
      expect(salesUncheckedCard({ ...fact, lastCheckedAt: checked }, NOW)).toBeNull();
    }
    expect(TODAY_RULES.salesUncheckedAfterMs).toBe(DAY);
  });

  it('counts whole days from the moment a day has passed', () => {
    const title = (checked: Date) =>
      salesUncheckedCard({ ...fact, lastCheckedAt: checked }, NOW)?.title;
    expect(title(ago(DAY + MINUTE))).toBe('Depop sales were last checked 1 day ago');
    expect(title(ago(2 * DAY - MINUTE))).toBe('Depop sales were last checked 1 day ago');
    expect(title(ago(2 * DAY))).toBe('Depop sales were last checked 2 days ago');
    expect(title(ago(9 * DAY + HOUR))).toBe('Depop sales were last checked 9 days ago');
  });

  it('says a shop was never checked only once it has been linked for a day', () => {
    const never = { ...fact, lastCheckedAt: null };
    expect(salesUncheckedCard({ ...never, linkedAt: ago(5 * MINUTE) }, NOW)).toBeNull();
    expect(salesUncheckedCard({ ...never, linkedAt: ago(DAY) }, NOW)).toBeNull();
    expect(salesUncheckedCard({ ...never, linkedAt: ago(DAY + MINUTE) }, NOW)).toMatchObject({
      id: 'sales_unchecked:connection-1',
      urgency: 'high',
      title: "Depop sales haven't been checked yet",
      detail:
        "Your Depop sales aren't in Listora yet. Tap Sync now to check again, or open Marketplaces to see if Depop needs you.",
      action: { label: 'Open Marketplaces', destination: 'marketplaces' },
      lastCheckedAt: null,
    });
  });

  it('is one card per shop, each named and stable while it lasts', () => {
    const poshmark: SaleCheckFact = {
      connectionId: 'connection-2',
      marketplace: 'poshmark',
      linkedAt: ago(30 * DAY),
      lastCheckedAt: ago(4 * DAY),
    };
    const cards = [fact, poshmark].map((shop) => salesUncheckedCard(shop, NOW));
    expect(cards.map((card) => [card?.id, card?.title])).toEqual([
      ['sales_unchecked:connection-1', 'Depop sales were last checked 2 days ago'],
      ['sales_unchecked:connection-2', 'Poshmark sales were last checked 4 days ago'],
    ]);
    // The same card a day later: its id holds while its words move on.
    const tomorrow = salesUncheckedCard(fact, later(DAY));
    expect(tomorrow?.id).toBe('sales_unchecked:connection-1');
    expect(tomorrow?.title).toBe('Depop sales were last checked 3 days ago');
    // One shop checked again leaves the other's card alone.
    expect(salesUncheckedCard({ ...fact, lastCheckedAt: NOW }, NOW)).toBeNull();
    expect(salesUncheckedCard(poshmark, NOW)).not.toBeNull();
  });

  it("never says why: a card's words are the same whatever stopped the checks", () => {
    const card = salesUncheckedCard(fact, NOW);
    const words = `${card?.title ?? ''} ${card?.detail ?? ''} ${card?.action.label ?? ''}`;
    expect(words).not.toMatch(/fail|error|retry|runner|timed? ?out|page|Listora couldn't/i);
    expect(words.length).toBeLessThan(700);
    expect(card?.title.length).toBeLessThanOrEqual(200);
    expect(card?.detail?.length).toBeLessThanOrEqual(500);
    expect(card?.action.label.length).toBeLessThanOrEqual(60);
  });
});

describe('drafts', () => {
  it('is one card for every draft, which opens the drafts', () => {
    expect(reviewDraftsCard({ count: 3, oldestCreatedAt: ago(DAY) })).toEqual({
      kind: 'review_drafts',
      id: 'review_drafts',
      urgency: 'normal',
      title: '3 drafts to review',
      detail: "Check their details and prices, and they're ready to list on your shops.",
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
      card('unchecked', 'sales_unchecked', 'high'),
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
      'unchecked',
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
