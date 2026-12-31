// The web pass's shop and its screens (the web plan's piece W9): one seeded shop on the local
// stack with something on every screen, the address of every screen, and how the pass's tests
// sign in and watch a page.
//
// The stack is shared by every browser and every spec of a run, and each seed adds to what is
// there, so the pass looks at the ids its own seeds gave it and at lists as a whole, never at a
// count.
import {
  expect,
  type APIRequestContext,
  type ConsoleMessage,
  type Locator,
  type Page,
} from '@playwright/test';

import { askForTheCode } from '../support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from '../support/sites.ts';

/** The widths every screen is looked at: a phone, an iPad held upright, and a desk's window. */
export const WIDTHS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 834, height: 1112 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

export const SCHEMES = ['light', 'dark'] as const;

/** One screen of the app: what the pass calls it, and its address in the seeded shop. */
export interface Screen {
  /** A short name with no spaces, which also names the screen's pictures. */
  readonly name: string;
  /** What the screen is, in plain words, for the list of pictures. */
  readonly caption: string;
  readonly path: string;
  /** The row of the side list that is lit on this screen; a client's row is lit by number. */
  readonly lit: string | RegExp;
}

/** The ids the seeds gave back: enough to open every screen that is about one thing. */
export interface World {
  /** The client whose item sold: the sale, its split, and its statement are theirs. */
  readonly client: { readonly id: string; readonly number: number };
  /** The client whose pickup is past its 90 days: Today has a card about them. */
  readonly pickupClient: { readonly id: string; readonly number: number };
  readonly itemId: string;
  readonly saleId: string;
  readonly pickupId: string;
  readonly statementId: string;
  readonly screens: readonly Screen[];
}

async function seed<Answer>(
  request: APIRequestContext,
  path: string,
  data: unknown = {},
): Promise<Answer> {
  const seeded = await request.post(`${STACK_CONTROL_URL}${path}`, { data });
  expect(seeded.ok(), `${path}: ${await seeded.text()}`).toBe(true);
  return (await seeded.json()) as Answer;
}

/**
 * A shop with something on every screen, all of it invented (packages/e2e, seed.ts): two
 * clients; a client's sale with its split and statement; a pickup past its 90 days with a Give
 * back list; a client whose update is due; two sold items to pull from the shelf; an item no
 * one's yet (To sort) and one of her own.
 */
export async function seedWorld(request: APIRequestContext): Promise<World> {
  requireStack();
  await seed(request, '/clients');
  const sale = await seed<{
    client: { id: string; number: number };
    item: { id: string };
    saleId: string;
  }>(request, '/consignment/sale');
  const giveBack = await seed<{ client: { id: string; number: number; pickupId: string } }>(
    request,
    '/pickups/give-back',
  );
  await seed(request, '/client-updates/client');
  // Pack check on, and two orders whose items are still on the shelf (To pull).
  await seed(request, '/pack/orders');
  await seed(request, '/items', { details: { title: 'Pass Unsorted Linen Shirt Size M' } });
  await seed(request, '/items', {
    details: { title: 'Pass Own Denim Jacket Size L' },
    owner: { ownership: 'own' },
  });

  const { client } = sale;
  // The sale was made a moment ago, so its statement is this month's (the tests run in UTC).
  const month = new Date().toISOString().slice(0, 7);
  const world = {
    client,
    pickupClient: { id: giveBack.client.id, number: giveBack.client.number },
    itemId: sale.item.id,
    saleId: sale.saleId,
    pickupId: giveBack.client.pickupId,
    statementId: `${client.id}_${month}`,
  };
  const clientRow = new RegExp(`^Client ${String(client.number)}\\b`);
  return {
    ...world,
    screens: [
      {
        name: 'today',
        caption: 'Today: what needs her, and the week',
        path: '/today',
        lit: 'Today',
      },
      {
        name: 'inventory-wall',
        caption: 'Inventory as a photo wall',
        path: '/items',
        lit: 'Inventory',
      },
      {
        name: 'inventory-list',
        caption: 'Inventory as a list',
        path: '/items?view=list',
        lit: 'Inventory',
      },
      {
        name: 'item',
        caption: 'One item: photos, code, listings, activity',
        path: `/items/${world.itemId}`,
        lit: 'Inventory',
      },
      { name: 'sales', caption: 'Sales: her totals and every sale', path: '/sales', lit: 'Sales' },
      {
        name: 'sale',
        caption: "One sale of a client's item, ending with the split",
        path: `/sales/${world.saleId}`,
        lit: 'Sales',
      },
      { name: 'profit', caption: 'Profit by month or year', path: '/sales/profit', lit: 'Sales' },
      {
        name: 'ended-listings',
        caption: 'The listings Listora ended after a sale',
        path: '/sales/ended-listings',
        lit: 'Sales',
      },
      {
        name: 'to-pull',
        caption: 'To pull: the sold items still on the shelf, by bin',
        path: '/to-pull',
        lit: 'To pull',
      },
      { name: 'money', caption: 'Money: take-home and payday', path: '/money', lit: 'Money' },
      {
        name: 'statement',
        caption: "One client's statement for a month",
        path: `/money/statements/${world.statementId}`,
        lit: 'Money',
      },
      {
        name: 'statements',
        caption: "Every statement of one client's",
        path: `/money/statements?client=${client.id}`,
        lit: 'Money',
      },
      { name: 'supplies', caption: 'The supplies log', path: '/money/supplies', lit: 'Money' },
      {
        name: 'everyone',
        caption: 'Everyone: every client side by side',
        path: '/clients',
        lit: 'Everyone',
      },
      {
        name: 'client',
        caption: "One client's page: details, items, pickups, money, update",
        path: `/clients/${client.id}`,
        lit: clientRow,
      },
      {
        name: 'client-codes',
        caption: "Check codes: one client's items lined up by code",
        path: `/clients/${client.id}/codes`,
        lit: clientRow,
      },
      { name: 'my-own', caption: 'My own: her own items', path: '/clients/my-own', lit: 'My own' },
      {
        name: 'to-sort',
        caption: "To sort: items that are no one's yet",
        path: '/clients/to-sort',
        lit: /^To sort\b/,
      },
      {
        name: 'updates',
        caption: 'Client updates: who is due',
        path: '/updates',
        lit: 'Client updates',
      },
      {
        name: 'update',
        caption: "One client's update, as a text or an email",
        path: `/updates/${client.id}`,
        lit: 'Client updates',
      },
      {
        name: 'pickups',
        caption: "Pickups: every bag's 90 days",
        path: '/pickups',
        lit: 'Pickups',
      },
      {
        name: 'pickup',
        caption: 'One pickup: its dates and items',
        path: `/pickups/${world.pickupId}`,
        lit: 'Pickups',
      },
      {
        name: 'reports',
        caption: 'Reports: the year and the spreadsheets',
        path: '/reports',
        lit: 'Reports',
      },
      {
        name: 'backup',
        caption: 'Backup: the small file and the full locked one',
        path: '/backups',
        lit: 'Backup',
      },
      { name: 'settings', caption: 'Settings', path: '/settings', lit: 'Settings' },
      {
        name: 'settings-profile',
        caption: 'Settings: her profile',
        path: '/settings/profile',
        lit: 'Settings',
      },
      {
        name: 'settings-listing-layout',
        caption: 'Settings: the listing layout',
        path: '/settings/listing-layout',
        lit: 'Settings',
      },
      {
        name: 'settings-marketplaces',
        caption: 'Settings: the marketplaces, to read',
        path: '/settings/marketplaces',
        lit: 'Settings',
      },
    ],
  };
}

/** Signs in through the screen, as she does: the code is read from where the stack "emailed" it. */
export async function signIn(page: Page, request: APIRequestContext, path: string): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await askForTheCode(page);
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(side(page)).toBeVisible();
}

/** The side list. */
export function side(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Listora' });
}

/**
 * Opens a screen of the signed-in app and waits until it has drawn what it read: its heading is
 * there, and no placeholder is left anywhere on the page.
 */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  await settled(page);
}

/** Waits until the page has drawn what it read. */
export async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('.ds-loading, .ds-skeleton')).toHaveCount(0);
}

/**
 * WebKit reports its own `<select>` against the page's policy (one "Refused to apply a
 * stylesheet" line when a menu is made); the menu draws and works. Nothing of the app's.
 */
function isWebKitsOwnSelect(message: ConsoleMessage, browserName: string): boolean {
  return browserName === 'webkit' && /Refused to apply a stylesheet/i.test(message.text());
}

/**
 * Everything a page may not do while the pass looks at it: log an error, throw, or be refused
 * something by its own content security policy. The list must stay empty.
 */
export function watchPage(page: Page, browserName: string): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (isWebKitsOwnSelect(message, browserName)) return;
    const text = message.text();
    if (message.type() === 'error' || /content security policy|trusted ?types/i.test(text)) {
      problems.push(text);
    }
  });
  page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
  return problems;
}

/** Every request the page sent to the stack's API under `/v1`, with the answer's headers. */
export interface ApiCall {
  readonly what: string;
  readonly status: number;
  readonly headers: Record<string, string>;
}

export function watchApi(page: Page): ApiCall[] {
  const calls: ApiCall[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== STACK_API_URL || !url.pathname.startsWith('/v1/')) return;
    if (response.request().method() === 'OPTIONS') return;
    calls.push({
      what: `${response.request().method()} ${url.pathname}`,
      status: response.status(),
      headers: response.headers(),
    });
  });
  return calls;
}
