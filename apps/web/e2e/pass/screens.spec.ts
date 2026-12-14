// The web pass, part one (the web plan's piece W9): every screen of the app, in light and in
// dark, at a phone's, a tablet's, and a desk's width, on the built files under the deployed
// site's headers, against the local stack's real API and one seeded shop.
//
// Each screen, each way: it draws what it read, it does not scroll sideways, an accessibility
// scan finds nothing (WCAG 2.2 A and AA, and best practices), the lit row of the side list is
// its own, and the page logs no error and is refused nothing by its own policy.
//
// With `LISTORA_WEB_PASS_PICTURES=<folder>` Chromium also saves a picture of each, with a list
// of what each picture shows.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { STACK_ORIGIN } from '../support/sites.ts';
import {
  open,
  SCHEMES,
  seedWorld,
  settled,
  side,
  signIn,
  watchPage,
  WIDTHS,
  type Screen,
} from './world.ts';

// The seeds date their pickups in UTC, and the server reads the seller's day in the zone the
// browser sends. In one zone the two agree at every hour the tests run.
test.use({ timezoneId: 'UTC' });

const PICTURES = process.env['LISTORA_WEB_PASS_PICTURES'];

/** What an accessibility scan of the page finds, once whatever moves has settled. */
async function scan(page: Page): Promise<string[]> {
  await page.evaluate(async () => {
    const moving = document
      .getAnimations()
      .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(moving.map((animation) => animation.finished));
  });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return results.violations.map(
    (violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(' | ')}`,
  );
}

/** How far the page is wider than its window: above 0 it would scroll sideways. */
const sidewaysOverflow = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const captions: string[] = [];

/**
 * Looks at the page as it stands in every scheme and width: no sideways scroll, a clean scan,
 * and, on Chromium when asked, a picture.
 */
async function lookAt(
  page: Page,
  browserName: string,
  number: number,
  screen: Pick<Screen, 'name' | 'caption'>,
): Promise<void> {
  const prefix = `${String(number).padStart(2, '0')}-${screen.name}`;
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const { name, width, height } of WIDTHS) {
      const way = `${screen.name}, ${scheme}, ${name}`;
      await page.setViewportSize({ width, height });
      await settled(page);
      // A wall of photos deals its columns again when the window changes, a moment after it.
      await expect
        .soft(async () => {
          expect(await sidewaysOverflow(page), `${way}: scrolls sideways`).toBeLessThanOrEqual(0);
        })
        .toPass({ timeout: 5000 });
      expect.soft(await scan(page), `${way}: accessibility`).toEqual([]);
      if (PICTURES !== undefined && browserName === 'chromium') {
        await page.screenshot({
          path: join(PICTURES, `${prefix}-${scheme}-${name}.png`),
          fullPage: true,
        });
      }
    }
  }
  captions.push(`- \`${prefix}-<light|dark>-<phone|tablet|desktop>.png\`: ${screen.caption}.`);
}

test('every screen, in light and dark, at a phone, a tablet, and a desk', async ({
  page,
  request,
  browserName,
}) => {
  // One sign-in and one page for the whole walk: 28 screens, six ways each.
  test.setTimeout(20 * 60_000);
  if (PICTURES !== undefined) await mkdir(PICTURES, { recursive: true });
  const problems = watchPage(page, browserName);
  const world = await seedWorld(request);

  // The sign-in, which is what a visitor who is not signed in gets on every address.
  await page.goto(`${STACK_ORIGIN}/today`);
  await expect(page.getByLabel('Email')).toBeVisible();
  let number = 1;
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const { name, width, height } of WIDTHS) {
      await page.setViewportSize({ width, height });
      expect
        .soft(await sidewaysOverflow(page), `sign-in, ${scheme}, ${name}`)
        .toBeLessThanOrEqual(0);
      expect.soft(await scan(page), `sign-in, ${scheme}, ${name}: accessibility`).toEqual([]);
      if (PICTURES !== undefined && browserName === 'chromium') {
        await page.screenshot({
          path: join(PICTURES, `01-sign-in-${scheme}-${name}.png`),
          fullPage: true,
        });
      }
    }
  }
  captions.push(
    '- `01-sign-in-<light|dark>-<phone|tablet|desktop>.png`: Signing in, by email and a code.',
  );

  await page.setViewportSize(WIDTHS[2]);
  await signIn(page, request, '/today');

  for (const screen of world.screens) {
    number += 1;
    await test.step(screen.name, async () => {
      await page.setViewportSize(WIDTHS[2]);
      await open(page, screen.path);
      // The screen is the one asked for: not the page for an address no screen has, and not a
      // screen that failed.
      await expect.soft(page.getByText('This page does not exist')).toHaveCount(0);
      await expect.soft(page.getByRole('main').getByRole('alert')).toHaveCount(0);
      // Its row of the side list is lit, and no other row is.
      const lit = side(page).locator('a[aria-current="page"]');
      await expect.soft(lit, `${screen.name}: the lit row`).toHaveCount(1);
      await expect.soft(lit, `${screen.name}: the lit row`).toHaveAccessibleName(screen.lit);
      await lookAt(page, browserName, number, screen);
    });
  }

  number += 1;
  await page.setViewportSize(WIDTHS[2]);
  await open(page, '/an-address/no-screen-has');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page does not exist');
  await lookAt(page, browserName, number, {
    name: 'no-such-page',
    caption: 'An address no screen has',
  });

  expect(problems).toEqual([]);
  if (PICTURES !== undefined && browserName === 'chromium') {
    await writeFile(
      join(PICTURES, 'README.md'),
      [
        '# Listora on a computer: every screen',
        '',
        "Taken by the web pass (`apps/web/e2e/pass/screens.spec.ts`) in Chrome's engine, from the",
        'built files against the local stack. Everything shown is invented test data. Each screen',
        "is pictured six ways: light and dark, at a phone's width (390), a tablet's (834), and a",
        "desk's (1440).",
        '',
        ...captions,
        '',
      ].join('\n'),
    );
  }
});
