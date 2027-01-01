// An answer a screen does not expect never leaves her with a blank or broken page (the web
// plan's piece W9). On the production build, with the test answering for the API, every address
// of the app is opened while the API answers something else than the contract says: another
// path's data, an empty object, or nothing where a list should be. Each time the page shows the
// frame's error state ("Something went wrong", with a way to try again) or draws what it could,
// the side list stays, and nothing is thrown past the page.
//
// This is how the frame's own tests broke once: their stand-in API answered every path with the
// clients, and Today read cards that were not there.
import { expect, test } from '@playwright/test';

import { FakePool, signInOnPoolSite, standInAnswer, type ApiAnswer } from '../support/pool.ts';
import { POOL_ORIGIN } from '../support/sites.ts';

/** Every address a screen has, with ids that name nothing. */
const ADDRESSES = [
  '/today',
  '/items',
  '/items/item-1',
  '/clients',
  '/clients/client-1',
  '/clients/client-1/codes',
  '/clients/my-own',
  '/clients/to-sort',
  '/sales',
  '/sales/sale-1',
  '/sales/profit',
  '/sales/ended-listings',
  '/reports',
  '/money',
  '/money/statements/client-1_2026-12',
  '/money/statements?client=client-1',
  '/money/supplies',
  '/pickups',
  '/pickups/pickup-1',
  '/updates',
  '/updates/client-1',
  '/backups',
  '/settings',
  '/settings/profile',
  '/settings/listing-layout',
  '/settings/marketplaces',
] as const;

const WRONG_ANSWERS: readonly (readonly [string, (path: string) => ApiAnswer])[] = [
  ["another path's data", () => standInAnswer('/v1/clients')],
  ['an empty object', () => ({ status: 200, body: {} })],
  ['nothing where a list should be', () => ({ status: 200, body: { data: null } })],
];

for (const [what, wrong] of WRONG_ANSWERS) {
  test(`the API answers ${what}: every screen shows the error state or what it could, inside the frame`, async ({
    page,
  }) => {
    test.setTimeout(5 * 60_000);
    const uncaught: string[] = [];
    page.on('pageerror', (error) => uncaught.push(error.message));
    const pool = new FakePool(page);
    await pool.install();
    await signInOnPoolSite(page);
    // The clients stay right, so the side list draws; every other path is answered wrongly.
    pool.apiAnswer = (path) => (path === '/v1/clients' ? standInAnswer(path) : wrong(path));

    for (const address of ADDRESSES) {
      await page.goto(`${POOL_ORIGIN}${address}`);
      const main = page.getByRole('main');
      // The side list is still there, so she can go somewhere else.
      await expect(page.getByRole('navigation', { name: 'Listora' }), address).toBeVisible();
      await expect(main.locator('.ds-loading, .ds-skeleton'), address).toHaveCount(0);
      // The screen says something: its error state, or its own heading over what it could draw.
      await expect(
        main
          .getByRole('alert')
          .or(main.getByRole('heading', { level: 1 }))
          .first(),
        address,
      ).toBeVisible();
      await expect(main, address).not.toBeEmpty();
    }
    expect(uncaught).toEqual([]);
  });
}

test('the clients themselves answered wrongly: the page says so and offers to try again', async ({
  page,
}) => {
  const uncaught: string[] = [];
  page.on('pageerror', (error) => uncaught.push(error.message));
  const pool = new FakePool(page);
  await pool.install();
  await signInOnPoolSite(page);
  pool.apiAnswer = () => ({ status: 200, body: {} });
  await page.goto(`${POOL_ORIGIN}/today`);
  const alert = page.getByRole('alert').first();
  await expect(alert).toContainText('Something went wrong in Listora. Try again.');
  // Once the API answers as the contract says, Try again brings the app back.
  pool.apiAnswer = standInAnswer;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  expect(uncaught).toEqual([]);
});
