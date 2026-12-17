// The design language in real browsers: the gallery page pictured in light and dark at three
// widths, scanned for accessibility, and driven by keyboard and mouse. Run with
// `node apps/web/src/design/testing/run.ts`; the pictures land in
// `.local/web/design-gallery-pictures/`.
import { mkdirSync, statSync } from 'node:fs';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { columnCount } from '../photo-wall.ts';
import { PICTURES_DIR } from './playwright.config.ts';

const SIZES = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 834, height: 1194 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;

type Size = (typeof SIZES)[number];
type Scheme = (typeof SCHEMES)[number];

const DESKTOP = SIZES[2];
const PHONE = SIZES[0];

/**
 * Opens the gallery and waits until it is drawn: the display font and every photo loaded.
 * Returns what went wrong on the page while it was open: an error, a failed request, or
 * anything the content security policy refused.
 */
async function openGallery(page: Page, scheme: Scheme, size: Size): Promise<string[]> {
  const problems: string[] = [];
  // WebKit draws the inside of its own `<select>` with a style attribute and reports it
  // against the page's policy (the app writes none: Chromium, which runs the same code,
  // reports nothing, and a test below shows the select working). That one report is its own.
  const webkitSelect =
    page.context().browser()?.browserType().name() === 'webkit'
      ? /style-src-attr inline|Refused to apply a stylesheet/
      : undefined;
  const note = (problem: string): void => {
    if (webkitSelect?.test(problem) !== true) problems.push(problem);
  };
  page.on('pageerror', (error) => {
    note(`error: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') note(`console: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    note(`failed: ${request.url()}`);
  });
  await page.exposeFunction('reportPolicyViolation', (what: string) => {
    note(`policy: ${what}`);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { reportPolicyViolation: (what: string) => void })
        .reportPolicyViolation;
      report(
        `${event.violatedDirective} ${event.blockedURI} at ${event.sourceFile}:${String(event.lineNumber)} ${event.sample}`,
      );
    });
  });
  await page.setViewportSize({ width: size.width, height: size.height });
  await page.emulateMedia({ colorScheme: scheme });
  const response = await page.goto('/');
  // The page is served as the deployed site is: under its content security policy.
  expect(response?.headers()['content-security-policy']).toContain("style-src 'self'");
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  // Photos load as they come near the window: bring each one in, then wait for all of them.
  for (const photo of await page.locator('img').all()) await photo.scrollIntoViewIfNeeded();
  await page.waitForFunction(() =>
    [...document.images].every((image) => image.complete && image.naturalWidth > 0),
  );
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  return problems;
}

/** Whether the page is wider than its window, which would make it scroll sideways. */
async function overflows(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

async function scan(page: Page): Promise<{ rule: string; where: string[] }[]> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return results.violations.map((violation) => ({
    rule: `${violation.id}: ${violation.help}`,
    where: violation.nodes.map((node) => `${node.target.join(' ')} ${node.failureSummary ?? ''}`),
  }));
}

test.beforeAll(() => {
  mkdirSync(PICTURES_DIR, { recursive: true });
});

for (const scheme of SCHEMES) {
  for (const size of SIZES) {
    test(`is pictured in ${scheme} mode at ${size.name} width`, async ({ page }, testInfo) => {
      const problems = await openGallery(page, scheme, size);
      // Fraunces is the site's own file, and it loaded.
      expect(await page.evaluate(() => document.fonts.check('700 34px Fraunces'))).toBe(true);
      expect(
        await page.evaluate(
          () => getComputedStyle(document.querySelector('h1') as Element).fontFamily,
        ),
      ).toContain('Fraunces');
      // The colors are the mode's own.
      expect(
        await page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--background').trim(),
        ),
      ).toBe(scheme === 'light' ? '#f7f4ee' : '#0f1913');
      expect(await overflows(page), 'the page scrolls sideways').toBe(false);
      // The browser's tab is named after the page.
      expect(await page.title()).toBe('Client 1 - Jane Roe - JR - Listora');
      expect(problems).toEqual([]);
      // The picture is taken last: on WebKit, taking one has the test tool add a style of its
      // own to the page, which the policy rightly refuses.
      const picture = `${PICTURES_DIR}${testInfo.project.name}-${scheme}-${size.name}.png`;
      await page.screenshot({ path: picture, fullPage: true });
      expect(statSync(picture).size).toBeGreaterThan(50_000);
    });
  }
}

for (const scheme of SCHEMES) {
  for (const size of [PHONE, DESKTOP]) {
    test(`passes the accessibility scan in ${scheme} mode at ${size.name} width`, async ({
      page,
    }) => {
      await openGallery(page, scheme, size);
      expect(await scan(page)).toEqual([]);
    });
  }
}

test('a dialog keeps the keyboard inside it, closes on Escape, and gives the focus back', async ({
  page,
  browserName,
}) => {
  // Safari's Tab stops only at text fields unless Option is held; that is the computer's own
  // setting, not the page's.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await openGallery(page, 'light', DESKTOP);
  // Opened from the keyboard, so the button holds the focus in every browser (Safari does not
  // focus a button that is clicked).
  const opener = page.getByRole('button', { name: 'Edit client' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Client 1' });
  await expect(dialog).toBeVisible();
  // The focus starts in the form's first field, not on the close button.
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  // It is the browser's own modal: the page behind it cannot be reached.
  expect(await dialog.evaluate((element) => element.matches(':modal'))).toBe(true);
  // Tab goes round the dialog's own controls (and the browser's, past the last one, where the
  // page has no focus at all): it never lands on the page behind.
  const inside = new Set<string>();
  for (let press = 0; press < 30; press += 1) {
    await page.keyboard.press(tab);
    const where = await page.evaluate(() => {
      const focused = document.activeElement;
      if (focused === null || focused === document.body) return 'nowhere';
      return focused.closest('dialog') === null
        ? 'behind'
        : (focused.getAttribute('aria-label') ?? focused.textContent);
    });
    expect(where, `after ${String(press + 1)} presses of Tab`).not.toBe('behind');
    if (where !== 'nowhere') inside.add(where);
  }
  // Every control of the dialog was reached, the close button and both actions among them.
  expect([...inside]).toEqual(expect.arrayContaining(['Close', 'Cancel', 'Save']));
  expect(await scan(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test('a dialog fits a phone, and its content scrolls under its heading and buttons', async ({
  page,
}) => {
  await openGallery(page, 'dark', PHONE);
  await page.getByRole('button', { name: 'Edit client' }).click();
  const dialog = page.getByRole('dialog', { name: 'Client 1' });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box?.width).toBeLessThanOrEqual(PHONE.width);
  expect(box?.height).toBeLessThanOrEqual(PHONE.height);
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport();
  await expect(dialog.getByRole('heading', { name: 'Client 1' })).toBeInViewport();
  expect(await scan(page)).toEqual([]);
  // Save closes it and says so.
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('Client 1 saved');
});

test('a removal asks first and waits for the word "remove"; its toast can undo it', async ({
  page,
}) => {
  await openGallery(page, 'light', DESKTOP);
  await page.getByRole('button', { name: 'Delete client' }).click();
  const question = page.getByRole('alertdialog', { name: 'Delete Client 1?' });
  await expect(question).toBeVisible();
  await expect(question).toContainText('Nothing changes on your shops.');
  // The keyboard starts in the box for the word, and the button that deletes is off.
  const word = question.getByLabel('Type the word remove to go ahead');
  await expect(word).toBeFocused();
  const goAhead = question.getByRole('button', { name: 'Delete client' });
  await expect(goAhead).toBeDisabled();
  // Pictured as it is asked, in light and dark, and scanned, once it has come in.
  await expect(question).toHaveCSS('opacity', '1');
  const browser = page.context().browser()?.browserType().name() ?? 'browser';
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${PICTURES_DIR}removal-question-${scheme}-${browser}.png` });
    expect(await scan(page), `the removal question in ${scheme}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  // Enter does nothing before the word is there; Escape closes it and deletes nothing.
  await word.fill('remov');
  await word.press('Enter');
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(page.getByText('Client 1 deleted')).toHaveCount(0);
  // Asked again, the word is asked for again; typed in capitals, the button works.
  await page.getByRole('button', { name: 'Delete client' }).click();
  await expect(word).toHaveValue('');
  await word.fill('Remove');
  await expect(goAhead).toBeEnabled();
  await goAhead.click();
  await expect(question).toBeHidden();
  const toasts = page.getByRole('region', { name: 'Notifications' });
  await expect(toasts).toContainText('Client 1 deleted');
  await toasts.getByRole('button', { name: 'Undo' }).click();
  await expect(toasts).toContainText('Client 1 is back');
  await expect(toasts).not.toContainText('Client 1 deleted');
});

test('a toast is announced, floats over the page, and leaves by itself', async ({ page }) => {
  await openGallery(page, 'dark', DESKTOP);
  await page.getByRole('button', { name: 'Show a toast' }).click();
  const toasts = page.getByRole('region', { name: 'Notifications' });
  await expect(toasts).toHaveAttribute('aria-live', 'polite');
  const copied = toasts.getByText('Copied');
  await expect(copied).toBeVisible();
  await expect(copied).toBeInViewport();
  expect(await scan(page)).toEqual([]);
  await expect(copied).toBeHidden({ timeout: 8000 });
});

test('the side list folds under a Menu button in a narrow window', async ({ page }) => {
  await openGallery(page, 'light', PHONE);
  const menu = page.getByRole('button', { name: 'Menu' });
  const nav = page.getByRole('navigation', { name: 'Listora' });
  // The bar with the wordmark and Menu stays; the rows and the foot are folded away.
  await expect(menu).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Listora' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Money' })).toBeHidden();
  await expect(nav.getByRole('button', { name: 'Sign out' })).toBeHidden();
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Money' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Client 1', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(await overflows(page)).toBe(false);
  // The whole list can be reached in a short window: it scrolls under the bar.
  await nav.getByRole('button', { name: 'Sign out' }).scrollIntoViewIfNeeded();
  await expect(nav.getByRole('button', { name: 'Sign out' })).toBeInViewport();
  await expect(menu).toBeInViewport();
  // Choosing a row folds it again.
  await nav.getByRole('link', { name: 'Money' }).click();
  await expect(nav.getByRole('link', { name: 'Money' })).toBeHidden();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
});

test('the side list stands beside the page in a wide window, with no Menu button', async ({
  page,
}) => {
  await openGallery(page, 'light', DESKTOP);
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Menu' })).toBeHidden();
  const side = await page.locator('.ds-frame-side').boundingBox();
  // 280 points, as the iPad's sidebar.
  expect(side?.width).toBe(280);
  // However many clients there are, who is signed in and Sign out stay in sight: the rows
  // scroll between the wordmark and the foot.
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport();
  await page.setViewportSize({ width: DESKTOP.width, height: 480 });
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport();
  await expect(page.getByRole('link', { name: 'Listora' })).toBeInViewport();
  const toSort = page.getByRole('link', { name: 'To sort' });
  await expect(toSort).not.toBeInViewport();
  await toSort.focus();
  await expect(toSort).toBeInViewport();
  await page.setViewportSize({ width: DESKTOP.width, height: DESKTOP.height });
  // The skip link goes to the page.
  const skip = page.getByRole('link', { name: 'Skip to the page' });
  await skip.focus();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});

for (const { size, columns } of [
  { size: PHONE, columns: 2 },
  { size: SIZES[1], columns: 2 },
  { size: DESKTOP, columns: 4 },
]) {
  test(`the photo wall has ${String(columns)} columns at ${size.name} width, dealt as on the iPad`, async ({
    page,
  }) => {
    await openGallery(page, 'light', size);
    const wall = page.getByRole('list', { name: 'Client 1’s items' }).first();
    const width = (await wall.boundingBox())?.width ?? 0;
    expect(columnCount(width)).toBe(columns);
    await expect(wall.locator('.ds-photo-wall-column')).toHaveCount(columns);
    await expect(wall.getByRole('listitem')).toHaveCount(6);
    // The first cards stay at the top: each column starts with the next card in order.
    const firsts = await wall
      .locator('.ds-photo-wall-column > :first-child .ds-bright-tag-client')
      .allTextContents();
    expect(firsts).toEqual(['JR001', 'JR002', 'JR003', 'JR004'].slice(0, columns));
    // A card is one link, named by its title.
    await expect(
      wall.getByRole('link', { name: 'Madewell Blue Denim Trucker Jacket Size M' }),
    ).toBeVisible();
  });
}

test('the wall and the list are one choice, moved by the arrow keys', async ({ page }) => {
  await openGallery(page, 'light', DESKTOP);
  const choice = page.getByRole('group', { name: 'Show items as' });
  await choice.getByRole('radio', { name: 'Wall' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(choice.getByRole('radio', { name: 'List' })).toBeChecked();
  await expect(page.locator('.ds-photo-wall')).toHaveCount(0);
  const list = page.getByRole('list', { name: 'Client 1’s items' });
  await expect(list.getByRole('listitem')).toHaveCount(6);
  expect(await scan(page)).toEqual([]);
});

test('a table wider than its page scrolls inside itself', async ({ page }) => {
  await openGallery(page, 'light', PHONE);
  const region = page.getByRole('region', { name: 'Statement for Client 1' });
  expect(await region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(await overflows(page)).toBe(false);
  // The keyboard can reach it to scroll.
  await region.focus();
  await expect(region).toBeFocused();
  // Its order is the caller's: pressing a heading asks for the other way round.
  const code = region.getByRole('columnheader', { name: 'Code' });
  await expect(code).toHaveAttribute('aria-sort', 'ascending');
  await code.getByRole('button').click();
  await expect(code).toHaveAttribute('aria-sort', 'descending');
});

test('text twice the size still fits the window, and the wall gives it wider cards', async ({
  page,
}) => {
  await openGallery(page, 'light', DESKTOP);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expect(page.locator('.ds-photo-wall-column')).toHaveCount(2);
  expect(await overflows(page), 'the page scrolls sideways at twice the text size').toBe(false);
  expect(await scan(page)).toEqual([]);
});

test('nothing turns or pulses for someone who asked for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGallery(page, 'light', DESKTOP);
  const animation = (selector: string): Promise<string> =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).animationName);
  expect(await animation('.ds-skeleton')).toBe('none');
  // A spinner holds still and pulses instead of turning.
  expect(await animation('.ds-spinner')).toBe('ds-pulse');
});

test('a tag card is drawn to its own size, and redrawn when the window changes', async ({
  page,
}) => {
  await openGallery(page, 'light', DESKTOP);
  const card = page.locator('.ds-tag-card').first();
  const drawn = async (): Promise<{ box: number[]; view: string | null; cut: boolean }> => {
    const box = await card.boundingBox();
    const shape = card.locator('.ds-tag-card-shape');
    return {
      box: [Math.round(box?.width ?? 0), Math.round(box?.height ?? 0)],
      view: await shape.getAttribute('viewBox'),
      // The far corners are rounded and the eyelet is punched through.
      cut:
        ((await shape.locator('.ds-tag-card-stock').getAttribute('d')) ?? '').includes(
          'A4.5 4.5 0 1 0',
        ) && (await shape.locator('.ds-tag-card-stock').getAttribute('fill-rule')) === 'evenodd',
    };
  };
  const wide = await drawn();
  expect(wide.cut).toBe(true);
  expect(
    wide.view
      ?.split(' ')
      .slice(2)
      .map((side) => Math.round(Number(side))),
  ).toEqual(wide.box);
  // The words keep clear of the pointed end.
  const words = await card
    .getByText('Ship J.Crew Cream Navy Striped Breton Top Size S')
    .boundingBox();
  const edge = await card.boundingBox();
  expect((words?.x ?? 0) - (edge?.x ?? 0)).toBeGreaterThanOrEqual(34);
  await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
  await expect.poll(async () => (await drawn()).box[0]).toBeLessThan(wide.box[0] ?? 0);
  const narrow = await drawn();
  expect(
    narrow.view
      ?.split(' ')
      .slice(2)
      .map((side) => Math.round(Number(side))),
  ).toEqual(narrow.box);
  expect(await overflows(page)).toBe(false);
});

test('rows are ticked by a click anywhere on them, and one of several rows is chosen', async ({
  page,
}) => {
  await openGallery(page, 'light', DESKTOP);
  const list = page.getByRole('list', { name: 'Items to sort' });
  const jeans = list.getByRole('checkbox', {
    name: 'Levi’s Dark Wash 501 Straight Jeans Size 28x30',
  });
  const sweater = list.getByRole('checkbox', {
    name: 'Aritzia Sage Green Crew Neck Sweater Size S',
  });
  await expect(jeans).toBeChecked();
  await expect(sweater).not.toBeChecked();
  // Anywhere on the row: the whole of it is the tick box's target.
  const row = (words: string) => list.getByRole('listitem').filter({ hasText: words });
  await row('Aritzia Sage Green').click();
  await expect(sweater).toBeChecked();
  await row('Levi’s Dark Wash').click({ position: { x: 400, y: 20 } });
  await expect(jeans).not.toBeChecked();
  await expect(page.getByText('1 selected')).toBeVisible();
  // The keyboard too.
  await jeans.focus();
  await page.keyboard.press('Space');
  await expect(jeans).toBeChecked();

  const moveTo = page.getByRole('group', { name: 'Move to' });
  await expect(moveTo.getByRole('radio', { checked: true })).toHaveCount(0);
  // A click anywhere on a row lands on its radio button, which covers the row.
  const second = await moveTo.getByText('Sam Poe').boundingBox();
  await page.mouse.click((second?.x ?? 0) + 4, (second?.y ?? 0) + 4);
  await expect(moveTo.getByRole('radio', { name: 'Client 2 Sam Poe' })).toBeChecked();
  // Safari does not focus a radio button that is clicked; from the keyboard it is focused.
  await moveTo.getByRole('radio', { name: 'Client 2 Sam Poe' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(moveTo.getByRole('radio', { name: 'My own' })).toBeChecked();
  expect(await scan(page)).toEqual([]);
});

test('a client’s mark fits two, three, and four code letters, never clipping one', async ({
  page,
}) => {
  await openGallery(page, 'light', DESKTOP);
  // The widest letters there are: if these fit, any code letters do.
  const marks = page.locator('.ds-client-mark[data-letters], .ds-avatar[data-letters]');
  expect(await marks.count()).toBeGreaterThanOrEqual(6);
  for (const mark of await marks.all()) {
    const fit = await mark.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return {
        letters: element.textContent,
        text: range.getBoundingClientRect().width,
        room: element.getBoundingClientRect().width,
      };
    });
    expect(fit.text, `${fit.letters} in a mark ${String(fit.room)} wide`).toBeLessThanOrEqual(
      fit.room - 2,
    );
  }
});

test('a select field is the browser’s own menu, and takes a choice', async ({ page }) => {
  const problems = await openGallery(page, 'light', DESKTOP);
  const paidBy = page.getByRole('combobox', { name: 'Paid by' });
  await expect(paidBy).toHaveValue('venmo');
  await paidBy.selectOption('check');
  await expect(paidBy).toHaveValue('check');
  // It is drawn as the other fields are: as tall, with the design's arrow at its end.
  const [select, field] = await Promise.all([
    paidBy.boundingBox(),
    page.getByRole('textbox', { name: 'Name' }).boundingBox(),
  ]);
  expect(select?.height).toBe(field?.height);
  await expect(page.locator('.ds-select-arrow')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a money field takes an amount by keyboard and tidies it', async ({ page }) => {
  await openGallery(page, 'light', DESKTOP);
  const payout = page.getByRole('textbox', { name: 'Payout' });
  await payout.fill('12.505');
  await payout.blur();
  await expect(page.getByText('Type an amount, such as 12.50.')).toBeVisible();
  await expect(payout).toHaveAttribute('aria-invalid', 'true');
  await payout.fill('1,234.5');
  await payout.blur();
  await expect(payout).toHaveValue('1234.50');
  await expect(payout).not.toHaveAttribute('aria-invalid', 'true');
});
