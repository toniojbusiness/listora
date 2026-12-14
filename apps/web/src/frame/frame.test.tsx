import { render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { tabStore } from '../session/tab-store.ts';
import { ExternalLink, safeExternalUrl } from './ExternalLink.tsx';
import type { WebFeature } from './feature.ts';
import { collectFeatures, discoverFeatures, FeatureError } from './features.ts';
import { NAV_ORDER } from './nav-order.ts';
import { signedOutNotice } from './SignInPage.tsx';
import { sellerTimeZone } from './time-zone.ts';

const Section = () => null;

function modules(...features: WebFeature[]) {
  return Object.fromEntries(
    features.map((feature) => [`../features/${feature.name}/feature.ts`, { feature }]),
  );
}

test('features are put together: routes, rows in the side list order, client sections', () => {
  const set = collectFeatures(
    modules(
      {
        name: 'money',
        routes: [{ path: 'money' }, { path: 'money/statements/:id' }],
        nav: [{ label: 'Money', to: '/money', order: NAV_ORDER.money }],
        clientSections: [{ id: 'money', title: 'Money', order: 20, Component: Section }],
      },
      {
        name: 'today',
        routes: [{ index: true }],
        nav: [{ label: 'Today', to: '/', order: NAV_ORDER.today }],
      },
      {
        name: 'pickups',
        clientSections: [{ id: 'pickups', title: 'Pickups', order: 10, Component: Section }],
      },
    ),
  );
  expect(set.features.map((feature) => feature.name)).toEqual(['money', 'pickups', 'today']);
  expect(set.routes).toEqual([
    { path: 'money' },
    { path: 'money/statements/:id' },
    { index: true },
  ]);
  expect(set.nav.map((row) => row.label)).toEqual(['Today', 'Money']);
  expect(set.clientSections.map((section) => section.id)).toEqual(['pickups', 'money']);
});

test('a build with no feature folders has an empty set', () => {
  expect(collectFeatures({})).toEqual({
    features: [],
    routes: [],
    nav: [],
    clientSections: [],
    saleSections: [],
    everyoneSections: [],
  });
  // The real folders of this build: whatever is there must pass the same checks.
  expect(() => discoverFeatures()).not.toThrow();
});

test.each<[string, Record<string, { feature?: WebFeature }>, string]>([
  [
    'two features with one route',
    modules(
      { name: 'money', routes: [{ path: 'money' }] },
      { name: 'sales', routes: [{ path: 'money' }] },
    ),
    'the sales and money features both have the route money',
  ],
  [
    'two home pages',
    modules(
      { name: 'today', routes: [{ index: true }] },
      { name: 'sales', routes: [{ index: true }] },
    ),
    'the today and sales features both have the home page',
  ],
  [
    'two rows to one address',
    modules(
      { name: 'money', nav: [{ label: 'Money', to: '/money', order: 1 }] },
      { name: 'sales', nav: [{ label: 'Sales', to: '/money', order: 2 }] },
    ),
    'both have the side list row /money',
  ],
  [
    'two sections with one id',
    modules(
      { name: 'money', clientSections: [{ id: 'x', title: 'A', order: 1, Component: Section }] },
      { name: 'sales', clientSections: [{ id: 'x', title: 'B', order: 2, Component: Section }] },
    ),
    'both have the client section x',
  ],
  [
    'a name that is not its folder',
    { '../features/money/feature.ts': { feature: { name: 'cash' } } },
    'names itself cash; its folder is money',
  ],
  ['a file with no feature', { '../features/money/feature.tsx': {} }, 'does not export `feature`'],
  [
    'a route that leaves the frame',
    modules({ name: 'money', routes: [{ path: '/money' }] }),
    'needs a path relative to the app',
  ],
  ['a route with no path', modules({ name: 'money', routes: [{}] }), 'needs a path relative'],
])('%s is refused by name', (_name, found, message) => {
  expect(() => collectFeatures(found)).toThrow(FeatureError);
  expect(() => collectFeatures(found)).toThrow(message);
});

test.each([
  [
    'https://www.depop.com/products/invented-item/',
    'https://www.depop.com/products/invented-item/',
  ],
  ['http://example.com/', undefined],
  ['javascript:alert(1)', undefined],
  ['data:text/html,<script>alert(1)</script>', undefined],
  ['/money', undefined],
  ['', undefined],
])('a link from data may open %s: %s', (address, safe) => {
  expect(safeExternalUrl(address)).toBe(safe);
});

test('an external link opens a new tab and passes nothing of this page along', () => {
  render(
    <ExternalLink href="https://www.depop.com/products/invented-item/">On Depop</ExternalLink>,
  );
  const link = screen.getByRole('link', { name: 'On Depop' });
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});

test('an address that is not https is drawn as words, not as a link', () => {
  render(<ExternalLink href="javascript:alert(1)">On Depop</ExternalLink>);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText('On Depop')).toBeDefined();
});

test.each([
  [{ status: 'signed_out', endedEverywhere: true } as const, undefined],
  [{ status: 'signed_in', email: 'seller@example.com' } as const, undefined],
  [
    { status: 'signed_out', reason: 'signed_out', endedEverywhere: true } as const,
    'You are signed out.',
  ],
  [
    { status: 'signed_out', reason: 'idle', endedEverywhere: true } as const,
    'You were signed out because Listora was not used for 30 minutes.',
  ],
  [
    { status: 'signed_out', reason: 'ended', endedEverywhere: true } as const,
    'Your session has ended. Sign in again.',
  ],
  [
    { status: 'signed_out', reason: 'signed_out', endedEverywhere: false } as const,
    'You are signed out. Listora could not reach the sign-in service to end the session there too; it ends by itself soon.',
  ],
])('the sign-in page says why nobody is signed in: %j', (state, notice) => {
  expect(signedOutNotice(state, 30)).toBe(notice);
});

test('the idle time in the notice is the setting, in words', () => {
  const idle = { status: 'signed_out', reason: 'idle', endedEverywhere: true } as const;
  expect(signedOutNotice(idle, 1)).toContain('for 1 minute.');
  expect(signedOutNotice(idle, 10)).toContain('for 10 minutes.');
});

afterEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

test('the tab keeps the refresh token in session storage, and nothing anywhere else', () => {
  expect(tabStore.read()).toBeUndefined();
  tabStore.write({ refreshToken: 'refresh-1', lastActiveAt: 5 });
  expect(tabStore.read()).toEqual({ refreshToken: 'refresh-1', lastActiveAt: 5 });
  expect(window.sessionStorage.length).toBe(1);
  expect(window.localStorage.length).toBe(0);
  expect(document.cookie).toBe('');
  tabStore.clear();
  expect(tabStore.read()).toBeUndefined();
  expect(window.sessionStorage.length).toBe(0);
});

test('what the tab kept is read back only when it is whole', () => {
  window.sessionStorage.setItem('listora.session', '{"refreshToken":7}');
  expect(tabStore.read()).toBeUndefined();
  window.sessionStorage.setItem('listora.session', 'not json');
  expect(tabStore.read()).toBeUndefined();
});

test('a sale’s page and the Everyone page are put together from sections, as a client’s is', () => {
  const set = collectFeatures(
    modules(
      {
        name: 'money',
        saleSections: [{ id: 'split', title: 'The split', order: 20, Component: Section }],
        everyoneSections: [{ id: 'money', title: 'Money', order: 20, Component: Section }],
      },
      {
        name: 'pickups',
        saleSections: [{ id: 'pickup', title: 'Pickup', order: 10, Component: Section }],
        everyoneSections: [{ id: 'pickups', title: 'Pickups', order: 10, Component: Section }],
      },
    ),
  );
  expect(set.saleSections.map((section) => section.id)).toEqual(['pickup', 'split']);
  expect(set.everyoneSections.map((section) => section.id)).toEqual(['pickups', 'money']);
  // One id may be a client section, a sale section, and an Everyone section: each page has its own.
  expect(() =>
    collectFeatures(
      modules({
        name: 'money',
        clientSections: [{ id: 'money', title: 'Money', order: 1, Component: Section }],
        saleSections: [{ id: 'money', title: 'Money', order: 1, Component: Section }],
        everyoneSections: [{ id: 'money', title: 'Money', order: 1, Component: Section }],
      }),
    ),
  ).not.toThrow();
});

test.each([
  ['saleSections', 'the sales and money features both have the sale section x'],
  ['everyoneSections', 'the sales and money features both have the Everyone section x'],
] as const)('two features may not claim one of the %s', (slot, message) => {
  const section = [{ id: 'x', title: 'A', order: 1, Component: Section }];
  expect(() =>
    collectFeatures(
      modules({ name: 'money', [slot]: section }, { name: 'sales', [slot]: section }),
    ),
  ).toThrow(new FeatureError(message));
});

test('the seller’s time zone is the computer’s own, by its name', () => {
  // A name the server can read a calendar day in, such as America/New_York: never an offset.
  expect(sellerTimeZone()).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(sellerTimeZone()).toMatch(/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*$/);
});
