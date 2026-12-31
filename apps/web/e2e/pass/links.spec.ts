// The web pass, part two (the web plan's piece W9): the links between the screens, and the side
// list.
//
// - Every link of the app, followed. Starting from every screen of the seeded shop, each address
//   a link leads to inside the app is opened in turn, and the ones found there too, until no new
//   kind of address turns up. Each must be a screen: not the page for an address no screen has,
//   and not a screen that failed. So a link one feature writes to another's screen (an item's
//   client, a sale's item, a statement's sale, a Today card's client) is checked against where
//   that screen really lives.
// - A link to one section of a page (`#pickups`) shows that section.
// - The side list: Everyone, each client, My own, and To sort under Clients; To sort only while
//   something waits.
import { expect, test, type Page } from '@playwright/test';

import { FakePool, signInOnPoolSite, standInAnswer } from '../support/pool.ts';
import { POOL_ORIGIN, STACK_ORIGIN } from '../support/sites.ts';
import { open, seedWorld, side, signIn, watchPage } from './world.ts';

test.use({ timezoneId: 'UTC' });

/** The addresses of the app that the page's links lead to. */
async function linksOf(page: Page): Promise<string[]> {
  const hrefs = await page
    .locator('a[href]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
  return hrefs.filter((href) => href.startsWith('/') && !href.startsWith('//'));
}

/**
 * The kind of address a link is: ids and what a search holds are left out, so one item's page
 * and another's are the same kind. A few of each kind are followed, not every one.
 */
function kindOf(address: string): string {
  const url = new URL(address, STACK_ORIGIN);
  const path = url.pathname
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ':id')
    .replace(/:id_\d{4}-\d{2}/g, ':id_:month');
  const keys = [...url.searchParams.keys()].sort().join('&');
  return `${path}${keys === '' ? '' : `?${keys}`}${url.hash}`;
}

const OF_EACH_KIND = 2;

test('every link of the app leads to a screen', async ({ page, request, browserName }) => {
  test.setTimeout(15 * 60_000);
  const problems = watchPage(page, browserName);
  const world = await seedWorld(request);
  await signIn(page, request, '/today');

  const followed = new Map<string, number>();
  const cameFrom = new Map<string, string>();
  const queue: string[] = world.screens.map((screen) => screen.path);
  const opened = new Set<string>();
  while (queue.length > 0) {
    const address = queue.shift();
    if (address === undefined || opened.has(address)) continue;
    opened.add(address);
    const from = cameFrom.get(address) ?? 'the list of screens';
    await open(page, address);
    const main = page.getByRole('main');
    await expect
      .soft(page.getByText('This page does not exist'), `${address} (linked from ${from})`)
      .toHaveCount(0);
    await expect
      .soft(main.getByRole('alert'), `${address} (linked from ${from}) failed`)
      .toHaveCount(0);
    // A link to a part of a page names a part that is there.
    const { hash } = new URL(address, STACK_ORIGIN);
    if (hash !== '') {
      await expect.soft(page.locator(`[id="${hash.slice(1)}"]`), address).toBeInViewport();
    }
    for (const link of await linksOf(page)) {
      const kind = kindOf(link);
      const count = followed.get(kind) ?? 0;
      if (count >= OF_EACH_KIND || opened.has(link) || queue.includes(link)) continue;
      followed.set(kind, count + 1);
      cameFrom.set(link, address);
      queue.push(link);
    }
  }

  // The links between features that the route convention names were all met on the way.
  const kinds = [...new Set([...opened].map(kindOf))].sort();
  for (const kind of [
    '/today',
    '/clients',
    '/clients/:id',
    '/clients/:id#pickups',
    '/clients/:id/codes',
    '/clients/my-own',
    '/clients/to-sort',
    '/items',
    '/items/:id',
    '/sales',
    '/sales/:id',
    '/sales/ended-listings',
    '/sales/profit',
    '/reports',
    '/money',
    '/money/statements/:id_:month',
    '/money/statements?client',
    '/money/supplies',
    '/pickups',
    '/pickups/:id',
    '/updates',
    '/updates/:id',
    '/backups',
    '/settings',
    '/settings/profile',
    '/settings/listing-layout',
    '/settings/marketplaces',
  ]) {
    expect.soft(kinds, `no link leads to ${kind}`).toContain(kind);
  }
  test.info().annotations.push({
    type: 'links followed',
    description: `${String(opened.size)} addresses of ${String(kinds.length)} kinds: ${kinds.join(', ')}`,
  });
  expect(problems).toEqual([]);
});

test("a Today card about a pickup opens that client's page at its Pickups", async ({
  page,
  request,
  browserName,
}) => {
  const problems = watchPage(page, browserName);
  const world = await seedWorld(request);
  await signIn(page, request, '/today');
  const card = page
    .getByRole('article')
    .filter({ has: page.locator(`a[href="/clients/${world.pickupClient.id}#pickups"]`) })
    .first();
  await card.getByRole('link').click();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/clients/${world.pickupClient.id}#pickups`);
  const pickups = page.getByRole('region', { name: 'Pickups', exact: true });
  await expect(pickups.getByRole('button', { name: 'New pickup' })).toBeVisible();
  // The section she asked for is what she sees, though it sits under the client's items.
  await expect(pickups.getByRole('heading', { name: 'Pickups', exact: true })).toBeInViewport();
  // The client's row is lit in the side list, and Everyone is not.
  await expect(side(page).locator('a[aria-current="page"]')).toHaveAccessibleName(
    new RegExp(`^Client ${String(world.pickupClient.number)}\\b`),
  );
  expect(problems).toEqual([]);
});

test('the side list: Everyone, the clients, and My own; To sort only while something waits', async ({
  page,
}) => {
  const pool = new FakePool(page);
  await pool.install();
  await signInOnPoolSite(page, '/clients');
  const clients = page
    .getByRole('navigation', { name: 'Listora' })
    .getByRole('region', { name: 'Clients' });
  // Nothing waits to be sorted: no To sort row.
  await expect(clients.getByRole('link')).toHaveText([/^Everyone$/, /Client 1/, /^My own$/]);
  await expect(clients.locator('a[aria-current="page"]')).toHaveText('Everyone');

  // Three items wait: the row is there, with the count in words for a screen reader.
  const answer = standInAnswer('/v1/clients');
  pool.apiAnswer = (path) =>
    path === '/v1/clients'
      ? { status: 200, body: { ...(answer.body as object), unsortedItemCount: 3 } }
      : standInAnswer(path);
  await page.goto(`${POOL_ORIGIN}/clients/client-1`);
  await expect(clients.getByRole('link')).toHaveText([
    /^Everyone$/,
    /Client 1/,
    /^My own$/,
    /To sort/,
  ]);
  await expect(clients.getByRole('link', { name: /To sort/ })).toHaveAccessibleName(/3 to sort/);
  // On a client's page the client's row is lit, and Everyone is not.
  await expect(clients.locator('a[aria-current="page"]')).toHaveText(/Client 1/);
});
