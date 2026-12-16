import { expect, test } from 'vitest';

import { cardContent, type TodayCard } from './card-content.ts';
import { calendarDay, momentDay } from './dates.ts';
import { actionPath } from './destinations.ts';
import { GIVE_BACK_CARD, SHIP_CARD } from './testing/app.ts';

const options = { thisYear: 2026, timeZone: 'America/New_York' } as const;

test('a ship card shows the ship-by date and the bin, and opens the sale', () => {
  const content = cardContent(SHIP_CARD, options);
  expect(content).toMatchObject({
    title: 'Ship Lululemon Align pant',
    detail: 'Sold on eBay',
    icon: 'package',
    urgency: { label: 'Urgent', tone: 'warning' },
    action: { label: 'Open sale', to: '/sales/sale-1' },
    primaryAction: true,
  });
  // The date is written out; "today", "tomorrow", and "overdue" would be days counted here.
  expect(content.facts).toEqual([
    { text: 'Ship by Fri, Dec 18', icon: 'calendar' },
    { text: 'B-12 · Garage shelf 3', icon: 'package' },
  ]);
});

test('a ship card with no ship-by date says when it sold', () => {
  const shipment = {
    saleId: 'sale-1',
    marketplace: 'ebay',
    soldAt: '2026-12-12T15:00:00Z',
  } as const;
  const content = cardContent({ ...SHIP_CARD, shipment }, options);
  expect(content.facts[0]).toEqual({ text: 'Sold Dec 12', icon: 'calendar' });
});

test('a give back card names the client by number and the day it was due, and opens their pickups', () => {
  const content = cardContent(GIVE_BACK_CARD, options);
  expect(content).toMatchObject({
    icon: 'undo',
    iconAttention: true,
    urgency: { label: 'Soon', tone: 'neutral' },
    action: { label: 'Open Give back list', to: '/clients/client-1#pickups' },
    primaryAction: false,
  });
  expect(content.facts).toEqual([
    { text: 'Client 1', icon: 'own' },
    { text: 'Due back Dec 13', icon: 'actionNeeded', attention: true },
  ]);
});

test('the other pickup cards show the day their work is due by', () => {
  const pickup = GIVE_BACK_CARD.pickup;
  const headsUp = cardContent(
    { ...GIVE_BACK_CARD, kind: 'pickup_heads_up', urgency: 'normal' },
    options,
  );
  expect(headsUp.icon).toBe('clock');
  expect(headsUp.urgency).toBeUndefined();
  expect(headsUp.facts[1]).toEqual({ text: 'Goes back Dec 13', icon: 'calendar' });

  const finish = cardContent(
    { ...GIVE_BACK_CARD, kind: 'finish_listing', urgency: 'normal' },
    options,
  );
  expect(finish.facts[1]).toEqual({ text: 'Finish by Sep 28', icon: 'calendar', attention: false });
  const late = cardContent({ ...GIVE_BACK_CARD, kind: 'finish_listing' }, options);
  expect(late.facts[1]).toEqual({
    text: 'Finish by Sep 28',
    icon: 'actionNeeded',
    attention: true,
  });

  // A day of another year is written with its year.
  const nextYear = cardContent(
    {
      ...GIVE_BACK_CARD,
      kind: 'pickup_heads_up',
      ...(pickup === undefined ? {} : { pickup: { ...pickup, goesBackOn: '2027-03-01' } }),
    },
    options,
  );
  expect(nextYear.facts[1]?.text).toBe('Goes back Mar 1, 2027');
});

test("a delist card shows the server's status, and no detail that only repeats it", () => {
  const card: TodayCard = {
    id: 'delist:run-1',
    kind: 'delist',
    urgency: 'urgent',
    title: 'Delist Madewell Denim Jacket',
    detail: 'Action needed - delist on Poshmark',
    action: { label: 'Open item', destination: 'item', itemId: 'item-2' },
    delist: {
      saleId: 'sale-2',
      delistRunId: 'run-1',
      soldOn: 'ebay',
      statusDisplay: { tone: 'action_needed', label: 'Action needed - delist on Poshmark' },
      remaining: ['poshmark'],
    },
  };
  const content = cardContent(card, options);
  expect(content.status).toEqual({
    tone: 'action_needed',
    label: 'Action needed - delist on Poshmark',
  });
  expect(content.detail).toBeUndefined();
  expect(content.action?.to).toBe('/items/item-2');
});

test('reconnect and drafts cards', () => {
  const reconnect = cardContent(
    {
      id: 'reconnect:c1',
      kind: 'reconnect',
      urgency: 'high',
      title: 'Reconnect eBay',
      action: { label: 'Reconnect', destination: 'marketplaces', connectionId: 'c1' },
      connection: {
        connectionId: 'c1',
        marketplace: 'ebay',
        displayName: 'listora_seller',
        status: 'reauth_required',
      },
    },
    options,
  );
  expect(reconnect.facts).toEqual([{ text: 'listora_seller', icon: 'own' }]);
  expect(reconnect.action?.to).toBe('/settings/marketplaces');

  const drafts = cardContent(
    {
      id: 'review_drafts',
      kind: 'review_drafts',
      urgency: 'normal',
      title: '2 drafts to review',
      action: { label: 'Review drafts', destination: 'drafts' },
      drafts: { count: 2, oldestCreatedAt: '2026-12-12T18:00:00Z' },
    },
    options,
  );
  expect(drafts.facts).toEqual([{ text: 'Oldest from Dec 12', icon: 'calendar' }]);
  expect(drafts.action?.to).toBe('/items?status=draft');
});

test('a listing that shows as sold with no sale asks where it sold, and opens the item', () => {
  const content = cardContent(
    {
      id: 'sold_unrecorded:listing-1',
      kind: 'sold_unrecorded',
      urgency: 'high',
      title: 'Where did Plaid skirt sell?',
      detail: 'Depop shows its listing as sold, but Listora has no sale for it.',
      action: { label: 'Open item', destination: 'item', itemId: 'item-1' },
      item: { id: 'item-1', sku: 'AJ-000001', title: 'Plaid skirt' },
    },
    options,
  );
  expect(content).toMatchObject({
    title: 'Where did Plaid skirt sell?',
    detail: 'Depop shows its listing as sold, but Listora has no sale for it.',
    icon: 'info',
    iconAttention: true,
    facts: [],
  });
  expect(content.action).toMatchObject({ label: 'Open item', to: '/items/item-1' });
});

test("a shop last checked days ago says so in the server's words, and opens the marketplaces", () => {
  const content = cardContent(
    {
      id: 'sales_unchecked:connection-1',
      kind: 'sales_unchecked',
      urgency: 'high',
      title: 'Depop sales were last checked 2 days ago',
      detail: "A sale on Depop since then isn't in Listora yet.",
      action: {
        label: 'Open Marketplaces',
        destination: 'marketplaces',
        connectionId: 'connection-1',
      },
    },
    options,
  );
  expect(content).toMatchObject({
    title: 'Depop sales were last checked 2 days ago',
    detail: "A sale on Depop since then isn't in Listora yet.",
    icon: 'clock',
    iconAttention: true,
    urgency: { label: 'Soon', tone: 'neutral' },
    facts: [],
  });
  expect(content.action).toMatchObject({
    label: 'Open Marketplaces',
    to: '/settings/marketplaces',
  });
});

test('a card of a kind added later shows generically, with its level shown like normal', () => {
  const content = cardContent(
    {
      id: 'new:1',
      // The contract's sets are open; the generated types name only what this build knows.
      kind: 'restock' as TodayCard['kind'],
      urgency: 'whenever' as TodayCard['urgency'],
      title: 'Something new',
      detail: 'From a newer server.',
      action: { label: 'Open', destination: 'somewhere_new' as TodayCard['action']['destination'] },
    },
    options,
  );
  expect(content).toMatchObject({
    title: 'Something new',
    detail: 'From a newer server.',
    icon: 'info',
    urgency: undefined,
    facts: [],
    // No screen this build knows and no item named: the card shows with no button.
    action: undefined,
  });
});

test('where an action goes', () => {
  expect(actionPath({ label: 'x', destination: 'item', itemId: 'a/b' })).toBe('/items/a%2Fb');
  // A sale card with no sale named opens the item.
  expect(actionPath({ label: 'x', destination: 'sale', itemId: 'i1' })).toBe('/items/i1');
  expect(actionPath({ label: 'x', destination: 'pickups' })).toBeUndefined();
  // A destination added later opens the item when the action names one.
  expect(
    actionPath({
      label: 'x',
      destination: 'later' as TodayCard['action']['destination'],
      itemId: 'i1',
    }),
  ).toBe('/items/i1');
});

test('dates are written out, and never moved by a time zone when they are calendar days', () => {
  expect(calendarDay('2026-03-01', 2026)).toBe('Mar 1');
  expect(calendarDay('2027-03-01', 2026)).toBe('Mar 1, 2027');
  // Not a day: shown as sent.
  expect(calendarDay('2026-02-30', 2026)).toBe('2026-02-30');
  expect(calendarDay('soon', 2026)).toBe('soon');
  expect(momentDay('2026-12-15T03:00:00Z', { timeZone: 'America/Los_Angeles' })).toBe('Dec 14');
  expect(momentDay('2026-12-15T03:00:00Z', { weekday: true, timeZone: 'UTC' })).toBe('Tue, Dec 15');
  expect(momentDay('not a time')).toBe('not a time');
});
