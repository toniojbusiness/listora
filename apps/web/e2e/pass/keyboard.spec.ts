// The web pass, part three (the web plan's piece W9): the app with a keyboard only. No test here
// clicks or points at anything.
//
// - Signing in, the side list from top to bottom, and opening a screen.
// - Every control of every screen is reached with Tab.
// - A dialog: it opens with the keyboard inside it, keeps Tab inside, saves with Enter, and
//   Escape closes it and gives the keyboard back to the button that opened it.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { STACK_CONTROL_URL, STACK_EMAIL, STACK_ORIGIN } from '../support/sites.ts';
import { open, seedWorld, settled, side, watchPage } from './world.ts';

test.use({ timezoneId: 'UTC' });

/**
 * The key that moves to the next control. Safari on a Mac keeps Tab for fields and buttons
 * unless its "Press Tab to highlight each item" setting is on, and moves through everything
 * with Option-Tab; the other browsers use Tab.
 */
const nextKey = (browserName: string): string => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

/**
 * The control the keyboard is on, by its name as a screen reader would say it; empty when it is
 * on no control. (Firefox also stops on an area that scrolls, so that the arrow keys can scroll
 * it: the side list, when the clients are many. That is the browser's own stop, not a control.)
 */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element?.matches('a[href], button, input, select, textarea, summary, main')) {
      return '';
    }
    const labelledBy = element.getAttribute('aria-labelledby');
    const named =
      element.getAttribute('aria-label') ??
      (labelledBy === null ? null : document.getElementById(labelledBy)?.textContent) ??
      (element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement
        ? element.labels?.[0]?.textContent
        : null) ??
      element.textContent;
    return named.replace(/\s+/g, ' ').trim();
  });
}

/**
 * How often the next-control key may be pressed before a control counts as out of reach: once
 * round the whole page, which grows with the clients in the side list and the cards on the
 * page, and a little more for the browser's own bar on the way round.
 */
async function reach(page: Page): Promise<number> {
  return (await page.locator('a[href], button, input, select, textarea').count()) + 20;
}

/** Signs in with the keyboard only: the email, Enter, the code, Enter. */
async function signInByKeyboard(
  page: Page,
  request: APIRequestContext,
  path: string,
): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  // The email field has the keyboard when the page opens.
  await expect(page.getByLabel('Email')).toBeFocused();
  await page.keyboard.type(STACK_EMAIL);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Code from the email')).toBeFocused();
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.keyboard.type(code);
  await page.keyboard.press('Enter');
  await expect(side(page)).toBeVisible();
}

/**
 * Presses the next-control key, or with `back` the one before it (Shift), until the keyboard is
 * on the control named, and says how often.
 */
async function tabTo(
  page: Page,
  browserName: string,
  name: string | RegExp,
  direction: 'on' | 'back' = 'on',
): Promise<number> {
  const key = direction === 'back' ? `Shift+${nextKey(browserName)}` : nextKey(browserName);
  const limit = await reach(page);
  for (let presses = 1; presses <= limit; presses += 1) {
    await page.keyboard.press(key);
    const on = await focused(page);
    if (typeof name === 'string' ? on === name : name.test(on)) return presses;
  }
  throw new Error(`Tab never reached ${String(name)}`);
}

test('signing in, the side list, and opening a screen, by keyboard', async ({
  page,
  request,
  browserName,
}) => {
  const problems = watchPage(page, browserName);
  const world = await seedWorld(request);
  await signInByKeyboard(page, request, '/today');
  await settled(page);

  // From the top of the page: the way past the side list first, then the side list in the
  // iPad's order, then who is signed in and Sign out.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const stops: string[] = [];
  const limit = await reach(page);
  for (let presses = 0; presses < limit; presses += 1) {
    await page.keyboard.press(nextKey(browserName));
    const on = await focused(page);
    if (on !== '') stops.push(on);
    if (on === 'Sign out') break;
  }
  // A client's row is said with the letters on their mark first: "JRClient 1".
  const isClient = (stop: string): boolean => /^[A-Z]{2,4}Client \d+$/.test(stop);
  expect(stops.filter((stop) => !isClient(stop))).toEqual([
    'Skip to the page',
    'Listora',
    'Today',
    'Inventory',
    'Sales',
    'To pull',
    'Money',
    'Client updates',
    'Pickups',
    'Reports',
    'Backup',
    'Settings',
    'Everyone',
    'My own',
    expect.stringMatching(/^To sort/),
    'Sign out',
  ]);
  // The clients come between Everyone and My own, by number, the seeded one among them.
  const clients = stops.filter(isClient);
  expect(stops.slice(stops.indexOf('Everyone') + 1, stops.indexOf('My own'))).toEqual(clients);
  const numbers = clients.map((stop) => Number(stop.replace(/^\D+/, '')));
  expect(numbers).toEqual(numbers.toSorted((a, b) => a - b));
  expect(numbers).toContain(world.client.number);

  // Back up the list with Shift and Tab, from Sign out to Money. Enter on a row opens its
  // screen, and the row is then the lit one.
  await tabTo(page, browserName, 'Money', 'back');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(`${STACK_ORIGIN}/money`);
  await expect(page.getByRole('heading', { level: 1, name: 'Money' })).toBeVisible();
  await expect(side(page).locator('a[aria-current="page"]')).toHaveText('Money');

  // Further back, to the top: "Skip to the page" puts the keyboard past the side list, on the
  // page itself.
  await tabTo(page, browserName, 'Skip to the page', 'back');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  expect(problems).toEqual([]);
});

/** How many controls the page shows now. */
async function controlsShown(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => {
        if (element.getClientRects().length === 0) return false;
        return (
          getComputedStyle(element).visibility !== 'hidden' && element.closest('[inert]') === null
        );
      }).length,
  );
}

/**
 * The controls of the page a keyboard should reach, by index, and which of them it has been
 * on. A group of radio buttons is one stop (the arrow keys move inside it), so the group counts
 * as reached when any of its buttons is.
 */
async function unreached(page: Page, browserName: string): Promise<string[]> {
  await page.evaluate(() => {
    const shown = (element: Element): boolean => {
      if (element.getClientRects().length === 0) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && element.closest('[inert]') === null;
    };
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])',
      ),
    ].filter(shown);
    const state = { controls, reached: new Set<HTMLElement>() };
    (window as unknown as { passKeyboard: typeof state }).passKeyboard = state;
    document.addEventListener('focusin', (event) => {
      if (event.target instanceof HTMLElement) state.reached.add(event.target);
    });
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const count = await page.evaluate(
    () =>
      (window as unknown as { passKeyboard: { controls: unknown[] } }).passKeyboard.controls.length,
  );
  // Once round the page. A page that loads more as the keyboard moves down it (the inventory)
  // has more to go round by then: the way round is as long as the page has become.
  let round = count + 3;
  for (let presses = 0; presses < round; presses += 1) {
    await page.keyboard.press(nextKey(browserName));
    if (presses === round - 1) round = Math.max(round, (await controlsShown(page)) + 3);
  }
  return page.evaluate(() => {
    const { controls, reached } = (
      window as unknown as {
        passKeyboard: { controls: HTMLElement[]; reached: Set<HTMLElement> };
      }
    ).passKeyboard;
    const groupReached = (control: HTMLElement): boolean =>
      control instanceof HTMLInputElement &&
      control.type === 'radio' &&
      [...reached].some(
        (other) =>
          other instanceof HTMLInputElement &&
          other.type === 'radio' &&
          other.name === control.name &&
          other.form === control.form,
      );
    return controls
      .filter((control) => !reached.has(control) && !groupReached(control))
      .map(
        (control) =>
          `${control.tagName.toLowerCase()} "${(control.getAttribute('aria-label') ?? control.textContent).replace(/\s+/g, ' ').trim().slice(0, 60)}"`,
      );
  });
}

test('every control of every screen is reached with Tab', async ({
  page,
  request,
  browserName,
}) => {
  test.setTimeout(15 * 60_000);
  const problems = watchPage(page, browserName);
  const world = await seedWorld(request);
  await signInByKeyboard(page, request, '/today');
  for (const screen of world.screens) {
    await test.step(screen.name, async () => {
      await open(page, screen.path);
      expect.soft(await unreached(page, browserName), `${screen.name}: never reached`).toEqual([]);
    });
  }
  expect(problems).toEqual([]);
});

test('a dialog by keyboard: adding a client, and Escape', async ({
  page,
  request,
  browserName,
}) => {
  const problems = watchPage(page, browserName);
  await seedWorld(request);
  await signInByKeyboard(page, request, '/clients');
  await settled(page);
  const dialog = page.getByRole('dialog');

  await tabTo(page, browserName, 'Add client');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  // The keyboard is inside the dialog, on its first field.
  await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
  // Tab never lands on anything behind the dialog, however often it is pressed. (Past the
  // dialog's last control a browser passes through its own bar, where the page has nothing.)
  for (let presses = 0; presses < 40; presses += 1) {
    await page.keyboard.press(nextKey(browserName));
    const behind = await dialog.evaluate(
      (element) =>
        document.activeElement !== document.body && !element.contains(document.activeElement),
    );
    expect(behind).toBe(false);
  }
  // Escape closes it, changes nothing, and the keyboard is back on the button that opened it.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add client' })).toBeFocused();

  // Again, this time to the end: a name typed, then Enter on Save. The new client is in the
  // side list, one row more than before.
  const clients = side(page).getByRole('region', { name: 'Clients' }).getByRole('link');
  const before = await clients.count();
  const name = `Keyboard ${browserName.charAt(0).toUpperCase()}${browserName.slice(1)}`;
  await page.keyboard.press('Enter');
  await expect(dialog.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.type(name);
  // Straight from the name to Save, faster than the letters offered for the name arrive: the
  // press is not lost, and the client is saved with those letters.
  await tabTo(page, browserName, 'Save');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(clients).toHaveCount(before + 1);
  expect(problems).toEqual([]);
});
