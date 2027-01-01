// Items and codes (web screen 3), in real browsers against the local stack's real API: the
// inventory as a photo wall and a list, a search by code, the order by client, a listing's
// status in the server's own words, a title and a price changed, and two tabs changing one
// item, where the second is told to reload instead of writing over the first; and an item's
// photos: one made the cover and one removed, which the server then holds.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { typeRemove } from './support/removal.ts';
import { askForTheCode } from './support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

interface SeededClient {
  readonly id: string;
  readonly number: number;
  readonly codeLetters: string;
}
interface SeededItem {
  readonly id: string;
  readonly sku: string;
  readonly clientCode?: string;
}

/**
 * A word no other item has: the stack keeps what earlier tests and the other browser seeded,
 * so each test finds its own items by searching for this brand.
 */
function ownBrand(): string {
  return `Zest${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

async function seed<Answer>(request: APIRequestContext, path: string, data: object) {
  const answer = await request.post(`${STACK_CONTROL_URL}${path}`, { data, timeout: 240_000 });
  expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
  return (await answer.json()) as Answer;
}

const price = (amountCents: number) => ({ amountCents, currency: 'USD' });

/** The stack's two invented clients, and one item of each with its code. */
async function seedClientItems(request: APIRequestContext, brand: string) {
  const [first, second] = await seed<SeededClient[]>(request, '/clients', {});
  if (first === undefined || second === undefined) throw new Error('the stack seeded no clients');
  const coat = await seed<SeededItem>(request, '/items', {
    details: { title: `Invented Wool Coat ${brand}`, brand, listPrice: price(4800) },
    owner: { ownership: 'client', clientId: first.id },
  });
  const skirt = await seed<SeededItem>(request, '/items', {
    details: { title: `Invented Pleated Skirt ${brand}`, brand, listPrice: price(2600) },
    owner: { ownership: 'client', clientId: second.id },
  });
  return { first, second, coat, skirt };
}

/**
 * What went wrong on a page while it was open: an error of the page's own code, or anything its
 * content security policy refused. WebKit draws the inside of its own `<select>` with a style
 * attribute and reports that against the policy (design/README.md); that report is its own.
 */
async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  page.on('pageerror', (error) => {
    // WebKit alone calls a read that a reload or a new address cut short a refusal. A real one is
    // reported by the other browsers too.
    if (webkit && error.message.endsWith('due to access control checks.')) return;
    problems.push(`error: ${error.message}`);
  });
  await page.exposeFunction('reportPolicyViolation', (what: string) => {
    if (!(webkit && what.startsWith('style-src-attr inline'))) problems.push(`policy: ${what}`);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      (
        window as unknown as { reportPolicyViolation: (what: string) => void }
      ).reportPolicyViolation(`${event.violatedDirective} ${event.blockedURI} ${event.sample}`);
    });
  });
  return problems;
}

/** Opens `path` signed out, and signs in through the screen with the code "from her email". */
async function signIn(page: Page, request: APIRequestContext, path: string): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await askForTheCode(page);
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
}

/**
 * The titles of the items shown, in the order they are read: down the list, or across the
 * wall's first row (a wall deals its cards to columns, so the page's own order is by column).
 * A card is placed by its own corner, not its title's: a client's card has a stripe above it.
 */
async function titlesShown(items: Locator): Promise<string[]> {
  const placed = await items.getByRole('link').evaluateAll((links) =>
    links.map((link) => {
      const box = (link.closest('[role="listitem"], li') ?? link).getBoundingClientRect();
      return { title: link.textContent, x: box.x, y: Math.round(box.y) };
    }),
  );
  return placed.toSorted((a, b) => a.y - b.y || a.x - b.x).map((entry) => entry.title);
}

/** The item's photos as the server holds them: each one's role, the cover first. */
async function photoRoles(request: APIRequestContext, itemId: string): Promise<string[]> {
  const token = process.env['LISTORA_E2E_WEB_ACCESS_TOKEN'];
  if (token === undefined) throw new Error('The stack gave no web seller: run `npm run e2e:web`.');
  const answer = await request.get(`${STACK_API_URL}/v1/items/${itemId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(answer.ok(), await answer.text()).toBe(true);
  const { photos } = (await answer.json()) as { photos: { role: string }[] };
  return photos.map((photo) => photo.role);
}

/** What an accessibility scan of the page finds (WCAG 2.2 A and AA, and best practices). */
async function scan(page: Page): Promise<string[]> {
  // A color easing in is read mid-way as a poor contrast: let it come to rest.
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

test.beforeEach(() => {
  requireStack();
});

test('the wall and the list, a search by code, the order by client, and a status in the server words', async ({
  page,
  request,
}) => {
  test.setTimeout(300_000);
  const brand = ownBrand();
  const { coat, skirt } = await seedClientItems(request, brand);
  // An item listed on the fake eBay, which confirmed it: its status is the server's to word.
  const tee = await seed<SeededItem>(request, '/items/listed', {
    details: { title: `Invented Graphic Tee ${brand}`, brand, listPrice: price(1800) },
    marketplaces: ['ebay'],
  });
  const titles = {
    coat: `Invented Wool Coat ${brand}`,
    skirt: `Invented Pleated Skirt ${brand}`,
    tee: `Invented Graphic Tee ${brand}`,
  };

  const problems = await watch(page);
  // Wide enough for the three cards to hang side by side, in the order they came.
  await page.setViewportSize({ width: 1440, height: 900 });
  // What the API answered the page with, to hold the page to the server's own words.
  const labels = new Map<string, string>();
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (!response.url().startsWith(STACK_API_URL) || pathname !== '/v1/items') return;
    void response
      .json()
      .then(
        (body: { data: { id: string; listings: { statusDisplay: { label: string } }[] }[] }) => {
          for (const item of body.data) {
            const label = item.listings[0]?.statusDisplay.label;
            if (label !== undefined) labels.set(item.id, label);
          }
        },
      )
      .catch(() => undefined);
  });

  // A bookmarked search opens signed out as the sign-in and asks the API for nothing; signed in,
  // it opens as that search.
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`)) asked.push(sent.url());
  });
  await page.goto(`${STACK_ORIGIN}/items?q=${brand}`);
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inventory' })).toHaveCount(0);
  expect(asked).toEqual([]);
  await signIn(page, request, `/items?q=${brand}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible();
  const wall = page.getByRole('list', { name: 'Items' });
  await expect(wall.getByRole('link')).toHaveCount(3);
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(brand);

  // The wall: each item's photo (from the photo host the policy allows), code, and price.
  const coatCard = wall.getByRole('listitem').filter({ hasText: titles.coat });
  await expect(coatCard).toContainText(coat.clientCode ?? 'a code');
  await expect(coatCard).toContainText('$48.00');
  await expect(coatCard).toContainText('Ready to list');
  await expect(coatCard).toContainText('Not listed anywhere yet');
  await expect
    .poll(() => coatCard.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // The listed item's status is the API's own label, in full, after the marketplace's name.
  const teeCard = wall.getByRole('listitem').filter({ hasText: titles.tee });
  await expect.poll(() => labels.get(tee.id)).toBeDefined();
  const label = labels.get(tee.id) ?? '';
  expect(label).toContain('eBay');
  await expect(teeCard).toContainText(`eBay: ${label}`);
  await expect(teeCard).toContainText('Listed');

  // The order by client: Client 1's item, Client 2's, then the one that is no client's.
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Client' });
  await expect(page).toHaveURL(/sort=client/);
  await expect.poll(() => titlesShown(wall)).toEqual([titles.coat, titles.skirt, titles.tee]);
  // And by price, the server's order again: nothing is sorted in the browser.
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Price: low to high' });
  await expect.poll(() => titlesShown(wall)).toEqual([titles.tee, titles.skirt, titles.coat]);
  await page.getByRole('combobox', { name: 'Sort' }).selectOption({ label: 'Client' });
  await expect.poll(() => titlesShown(wall)).toEqual([titles.coat, titles.skirt, titles.tee]);

  // The list: the same items as rows, in the same order, with the same words.
  await page.getByRole('button', { name: 'Show as list' }).click();
  await expect(page).toHaveURL(/view=list/);
  const list = page.getByRole('list', { name: 'Items' });
  await expect.poll(() => titlesShown(list)).toEqual([titles.coat, titles.skirt, titles.tee]);
  const teeRow = list.getByRole('listitem').filter({ hasText: titles.tee });
  await expect(teeRow).toContainText(`eBay: ${label}`);
  await expect(list.getByRole('listitem').filter({ hasText: titles.skirt })).toContainText(
    skirt.clientCode ?? 'a code',
  );

  // The quick filters are the server's too: only the listed item is listed.
  await page.getByRole('radio', { name: 'Listed', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Listed', exact: true })).toBeChecked();
  await expect(page).toHaveURL(/status=listed/);
  await expect.poll(() => titlesShown(list)).toEqual([titles.tee]);
  await page.getByRole('radio', { name: 'All', exact: true }).click();
  await expect(list.getByRole('link')).toHaveCount(3);

  // A search by code finds that one item.
  const search = page.getByRole('searchbox', { name: 'Search' });
  await search.fill(coat.clientCode ?? '');
  await expect.poll(() => titlesShown(list)).toEqual([titles.coat]);
  await expect(page).toHaveURL(new RegExp(`q=${coat.clientCode ?? ''}`));

  // A reload keeps the sign-in (this tab's), the search, and the view: they are in the address.
  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue(coat.clientCode ?? '');
  await expect
    .poll(() => titlesShown(page.getByRole('list', { name: 'Items' })))
    .toEqual([titles.coat]);
  await expect(page.getByRole('button', { name: 'Show as photo wall' })).toBeVisible();

  // A search nothing matches says so, and clearing it brings everything back.
  await page.getByRole('searchbox', { name: 'Search' }).fill(`${brand}-nothing`);
  await expect(page.getByRole('heading', { name: 'No matching items' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search' })).toHaveValue('');

  // The listed item's page: its status as the server words it, and nothing to list or end with.
  await page.goto(`${STACK_ORIGIN}/items/${tee.id}`);
  await expect(page.getByRole('heading', { level: 1, name: titles.tee })).toBeVisible();
  const marketplaces = page.getByRole('list', { name: 'Marketplaces' });
  await expect(marketplaces.getByRole('heading', { name: 'eBay' })).toBeVisible();
  await expect(marketplaces).toContainText(label);
  await expect(page.getByRole('main')).toContainText('$18.00');
  await expect(page.getByRole('img', { name: 'Photo 1 of 2, front' })).toBeVisible();
  await page.getByRole('button', { name: 'Photo 2 of 2, back' }).click();
  await expect(page.getByRole('img', { name: 'Photo 2 of 2, back' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^(list|end|relist|change price|retry)/i }),
  ).toHaveCount(0);

  // The side list's Inventory row goes back to the inventory.
  await page
    .getByRole('navigation', { name: 'Listora' })
    .getByRole('link', { name: 'Inventory' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Inventory' })).toBeVisible();

  expect(problems).toEqual([]);
});

test('a title and a price are changed at the desk, and stay changed', async ({ page, request }) => {
  const brand = ownBrand();
  const { coat } = await seedClientItems(request, brand);
  const problems = await watch(page);

  await signIn(page, request, `/items/${coat.id}`);
  await expect(
    page.getByRole('heading', { level: 1, name: `Invented Wool Coat ${brand}` }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText(coat.clientCode ?? 'a code');

  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit item' });
  // The keyboard starts in the first field.
  await expect(dialog.getByLabel('Title')).toBeFocused();
  await dialog.getByLabel('Title').fill(`Invented Navy Coat ${brand}`);
  await dialog.getByLabel('List price').fill('52.50');
  await dialog.getByRole('button', { name: 'Save' }).click();

  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('heading', { level: 1, name: `Invented Navy Coat ${brand}` }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText('$52.50');
  await expect(page.getByText('Saved')).toBeVisible();

  // It was saved on the server: a reload reads the same, and so does the inventory.
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: `Invented Navy Coat ${brand}` }),
  ).toBeVisible();
  // Every detail the form does not show is still there: the item kept its photos and its code.
  await expect(page.getByRole('img', { name: 'Photo 1 of 2, front' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(coat.clientCode ?? 'a code');

  await page.goto(`${STACK_ORIGIN}/items?q=${coat.clientCode ?? ''}`);
  const card = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(`Invented Navy Coat ${brand}`);
  await expect(card).toContainText('$52.50');

  // Text that is no amount is not saved as "no price".
  await card.getByRole('link').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog.getByLabel('List price').fill('fifty');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Type an amount, such as 12.50.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('main')).toContainText('$52.50');

  expect(problems).toEqual([]);
});

test('two tabs change one item: the second is told to reload, and writes over nothing', async ({
  page,
  context,
  request,
}) => {
  const brand = ownBrand();
  const { coat } = await seedClientItems(request, brand);
  const problems = await watch(page);
  const title = `Invented Wool Coat ${brand}`;

  // Two tabs, each signed in, each with the item open and its form filled from the same version.
  await signIn(page, request, `/items/${coat.id}`);
  const other = await context.newPage();
  await signIn(other, request, `/items/${coat.id}`);
  for (const tab of [page, other]) {
    await expect(tab.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await tab.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(tab.getByRole('dialog', { name: 'Edit item' })).toBeVisible();
  }

  // The first tab saves a new title.
  const first = other.getByRole('dialog', { name: 'Edit item' });
  await first.getByLabel('Title').fill(`Invented Coat, first tab ${brand}`);
  await first.getByRole('button', { name: 'Save' }).click();
  await expect(first).toBeHidden();

  // The second tab, still on the old version, saves a new price: the server refuses it.
  const second = page.getByRole('dialog', { name: 'Edit item' });
  await second.getByLabel('List price').fill('61.00');
  const refused = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url() === `${STACK_API_URL}/v1/items/${coat.id}`,
  );
  await second.getByRole('button', { name: 'Save' }).click();
  const answer = await refused;
  expect(answer.status()).toBe(409);
  const { error } = (await answer.json()) as { error: { code: string; message: string } };
  expect(error.code).toBe('version_conflict');

  // It says so in the API's own words, saves nothing, and will not save until reloaded.
  const alert = second.getByRole('alert');
  await expect(alert).toContainText(error.message);
  await expect(alert).toContainText('Nothing was saved.');
  await expect(second.getByRole('button', { name: 'Save' })).toBeDisabled();

  // Reloading fills the form from the item as it is now: the first tab's title, the old price.
  await second.getByRole('button', { name: 'Reload the item' }).click();
  await expect(second.getByLabel('Title')).toHaveValue(`Invented Coat, first tab ${brand}`);
  await expect(second.getByLabel('List price')).toHaveValue('48.00');
  await expect(second.getByRole('alert')).toHaveCount(0);

  // The price change made again, on the item as it is now, is saved, and the title is kept.
  await second.getByLabel('List price').fill('61.00');
  await second.getByRole('button', { name: 'Save' }).click();
  await expect(second).toBeHidden();
  await expect(
    page.getByRole('heading', { level: 1, name: `Invented Coat, first tab ${brand}` }),
  ).toBeVisible();
  await expect(page.getByRole('main')).toContainText('$61.00');

  // The first tab reads it again when she comes back to it: both changes are there.
  await other.reload();
  await expect(
    other.getByRole('heading', { level: 1, name: `Invented Coat, first tab ${brand}` }),
  ).toBeVisible();
  await expect(other.getByRole('main')).toContainText('$61.00');

  expect(problems).toEqual([]);
});

test('a photo is made the cover and one is removed at the desk, and the server holds the same', async ({
  page,
  request,
}, testInfo) => {
  const brand = ownBrand();
  const { coat, skirt } = await seedClientItems(request, brand);
  const problems = await watch(page);
  expect(await photoRoles(request, coat.id)).toEqual(['front', 'back']);

  await signIn(page, request, `/items/${coat.id}`);
  await expect(page.getByRole('img', { name: 'Photo 1 of 2, front' })).toBeVisible();

  // Opening Edit photos and closing it changes nothing.
  await page.getByRole('button', { name: 'Edit photos' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit photos' });
  const rows = dialog.getByRole('list', { name: 'Photos' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(dialog).toContainText(
    'The first is the cover. Moving or removing a photo is saved at once.',
  );
  await expect(rows.nth(0)).toContainText('Cover');
  await expect(rows.nth(0).getByRole('button')).toHaveText(['Move later', 'Remove photo']);
  await expect(rows.nth(1).getByRole('button')).toHaveText([
    'Make cover',
    'Move earlier',
    'Remove photo',
  ]);
  expect(await scan(page)).toEqual([]);
  if (testInfo.project.name === 'chromium') {
    await page.screenshot({ path: testInfo.outputPath('edit-photos.png') });
  }
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  expect(await photoRoles(request, coat.id)).toEqual(['front', 'back']);

  // The back is made the cover: saved at once, on the server and on the page behind.
  await page.getByRole('button', { name: 'Edit photos' }).click();
  await rows.nth(1).getByRole('button', { name: 'Make cover' }).click();
  await expect(rows.nth(1).getByRole('button', { name: 'Make cover' })).toBeVisible();
  await expect.poll(() => photoRoles(request, coat.id)).toEqual(['back', 'front']);
  await expect(page.getByRole('img', { name: 'Photo 1 of 2, back' })).toBeAttached();

  // Removing asks first: keeping the photo changes nothing, and only the typed word removes it.
  await rows.nth(1).getByRole('button', { name: 'Remove photo' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Remove this photo?' });
  await expect(ask).toContainText('A listing that is already on a shop keeps the photos it has');
  await expect(ask.getByRole('button', { name: 'Remove photo' })).toBeDisabled();
  await ask.getByRole('button', { name: 'Keep the photo' }).click();
  await expect(ask).toBeHidden();
  expect(await photoRoles(request, coat.id)).toEqual(['back', 'front']);

  await rows.nth(1).getByRole('button', { name: 'Remove photo' }).click();
  await typeRemove(ask);
  await ask.getByRole('button', { name: 'Remove photo' }).click();
  await expect(ask).toBeHidden();
  await expect(rows).toHaveCount(1);
  await expect(dialog).toContainText("The item's only photo, so it stays.");
  await expect(rows.nth(0).getByRole('button')).toHaveCount(0);
  await expect.poll(() => photoRoles(request, coat.id)).toEqual(['back']);

  // In the dark, in a window as narrow as a phone: nothing is cut off or scrolls sideways.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await scan(page)).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  if (testInfo.project.name === 'chromium') {
    await page.screenshot({ path: testInfo.outputPath('edit-photos-dark-phone.png') });
  }

  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('img', { name: 'Photo 1 of 1, back' })).toBeVisible();
  // A reload reads the same from the server, and the other item kept both of its photos.
  await page.reload();
  await expect(page.getByRole('img', { name: 'Photo 1 of 1, back' })).toBeVisible();
  expect(await photoRoles(request, skirt.id)).toEqual(['front', 'back']);

  expect(problems).toEqual([]);
});
