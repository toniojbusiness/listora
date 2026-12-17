// Pickups and the 90-day clock on the computer, against the local stack's real API
// (docs/features/pickups.md): the seeded Give back list in the server's words, "New pickup"
// starting with 90 days left, moving its day, deleting it, and that the page counts no day.
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { typeRemove } from './support/removal.ts';
import { askForTheCode } from './support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

// The seeds date their pickups in UTC, and the server reads the seller's day in the zone the
// browser sends. In one zone, the two agree at every hour the tests run.
test.use({ timezoneId: 'UTC' });

interface SeededClient {
  id: string;
  number: number;
  codeLetters: string;
  pickupId: string;
  pickedUpOn: string;
}
interface SeededGiveBack {
  client: SeededClient;
  listed: { id: string; clientCode?: string };
  unlisted: { id: string; clientCode?: string };
}
interface ClockAnswer {
  today: string;
  pickups: { id: string; daysLeftLabel: string }[];
  giveBack: { id: string; daysLeftLabel: string }[];
  stillListed: { id: string; daysLeftLabel: string }[];
  headsUp: { id: string; daysLeftLabel: string }[];
}

/** Jane Roe's pickup, 91 days back, with one item live on the fake eBay and one never listed. */
async function seedGiveBack(request: APIRequestContext): Promise<SeededGiveBack> {
  const seeded = await request.post(`${STACK_CONTROL_URL}/pickups/give-back`, { data: {} });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  return (await seeded.json()) as SeededGiveBack;
}

/** Signs in through the screen, as she does, and lands on `path`. */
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

/** What the page's content security policy refused, which must be nothing. */
function watchPolicy(page: Page): string[] {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|trusted ?types/i.test(message.text())) {
      refused.push(message.text());
    }
  });
  return refused;
}

/** A calendar day in words, as the page writes one of this year: "Dec 15". */
function words(day: string, today: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(new Date(`${day}T12:00:00Z`));
}

const main = (page: Page): Locator => page.getByRole('main');
const card = (page: Page, pickupId: string): Locator =>
  page.locator('li', { has: page.locator(`a[href="/pickups/${pickupId}"]`) });
const row = (list: Locator, itemId: string): Locator =>
  list.locator('li', { has: list.page().locator(`a[href="/items/${itemId}"]`) });

/** What an accessibility scan of the page finds (WCAG 2.2 A and AA, and best practices). */
async function scan(page: Page): Promise<string[]> {
  // A dialog fading in or a color easing to the dark scheme is read mid-way as a poor contrast:
  // let what is moving come to rest first.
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

/** Whether the page is wider than its window, so that it would scroll sideways. */
const overflows = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

/**
 * A picture of the whole page, for a person to look at. Chromium takes it, as in the screen
 * pass (e2e/pass): the lists hold every pickup the run has seeded so far, and WebKit on Linux
 * cannot take a picture taller than 32,767 pixels.
 */
async function picture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (testInfo.project.name !== 'chromium') return;
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
}

test('the seeded Give back list, in the words the server sent', async ({
  page,
  request,
}, testInfo) => {
  requireStack();
  const seeded = await seedGiveBack(request);
  const refused = watchPolicy(page);
  const reads: URL[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/pickup-clock`)) reads.push(new URL(sent.url()));
  });
  const answered = page.waitForResponse(
    (response) =>
      response.url().startsWith(`${STACK_API_URL}/v1/pickup-clock?`) && response.status() === 200,
  );

  await signIn(page, request, '/pickups');
  const clock = (await (await answered).json()) as ClockAnswer;
  await expect(page.getByRole('heading', { level: 1, name: 'Pickups' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Listora' }).getByRole('link', { name: 'Pickups' }),
  ).toHaveAttribute('href', '/pickups');

  // The two seeded items are due back, each in the server's own words, each naming its client
  // by number.
  const giveBack = page.getByRole('list', { name: 'Give back' });
  for (const item of [seeded.listed, seeded.unlisted]) {
    const sent = clock.giveBack.find((candidate) => candidate.id === item.id);
    expect(sent, 'the seeded item is on the Give back list the API sent').toBeDefined();
    const line = row(giveBack, item.id);
    await expect(line).toContainText(sent?.daysLeftLabel ?? '');
    await expect(line).toContainText('Due back yesterday');
    await expect(line).toContainText(`Client ${String(seeded.client.number)}`);
    if (item.clientCode !== undefined) await expect(line).toContainText(item.clientCode);
  }
  await expect(row(giveBack, seeded.listed.id)).toContainText('Madewell Denim Jacket');
  await expect(row(giveBack, seeded.listed.id)).toContainText('Listed');
  await expect(row(giveBack, seeded.unlisted.id)).toContainText('J.Crew Wool Sweater');
  await expect(row(giveBack, seeded.unlisted.id)).toContainText('To list');
  // A client is named by number in a list, never by name.
  await expect(main(page)).not.toContainText('Jane Roe');

  // Her pickup's card: the day as she wrote it, and the days the server counted.
  const pickup = card(page, seeded.client.pickupId);
  await expect(pickup).toContainText(`Picked up ${words(seeded.client.pickedUpOn, clock.today)}`);
  await expect(pickup).toContainText('Due back yesterday');
  await expect(pickup).toContainText(`Client ${String(seeded.client.number)}`);
  await picture(page, testInfo, 'pickups');
  expect(await scan(page)).toEqual([]);

  // The seller's time zone goes with every read; the browser says which day it is nowhere else.
  expect(reads.length).toBeGreaterThan(0);
  for (const read of reads) expect(read.searchParams.get('timeZone')).toBe('UTC');

  // The pickup opens to its items. Handing one back is the app's to do, not the computer's.
  await pickup.getByRole('link').click();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: `Picked up ${words(seeded.client.pickedUpOn, clock.today)}`,
    }),
  ).toBeVisible();
  const out = page.getByRole('list', { name: 'Still with you' });
  await expect(row(out, seeded.listed.id)).toContainText('Due back yesterday');
  await expect(row(out, seeded.unlisted.id)).toContainText('Due back yesterday');
  await expect(page.getByRole('button', { name: 'Returned' })).toHaveCount(0);
  // Items came in it, so it cannot be deleted.
  await expect(page.getByRole('button', { name: 'Delete pickup' })).toHaveCount(0);
  await picture(page, testInfo, 'pickup');
  expect(await scan(page)).toEqual([]);

  // In the dark, in a window as narrow as a phone: nothing is cut off or scrolls sideways.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await overflows(page)).toBe(false);
  expect(await scan(page)).toEqual([]);
  await picture(page, testInfo, 'pickup-dark-phone');
  await page.goBack();
  await expect(page.getByRole('list', { name: 'Give back' })).toBeVisible();
  expect(await overflows(page)).toBe(false);
  expect(await scan(page)).toEqual([]);
  await picture(page, testInfo, 'pickups-dark-phone');

  // WebKit draws the inside of its own controls with a style attribute and reports it; the
  // app writes none (src/design/README.md), which Chromium, running the same code, shows.
  if (testInfo.project.name === 'chromium') expect(refused).toEqual([]);
});

test('New pickup shows 90 days left; its day moves; an empty pickup is deleted', async ({
  page,
  request,
}, testInfo) => {
  requireStack();
  const seeded = await seedGiveBack(request);
  const { client } = seeded;
  await signIn(page, request, `/pickups?clientId=${client.id}`);
  await expect(
    page.getByRole('heading', { level: 1, name: `Client ${String(client.number)}'s pickups` }),
  ).toBeVisible();

  // New pickup: the day offered is the server's today, and she only presses Save.
  await page.getByRole('button', { name: 'New pickup' }).click();
  const dialog = page.getByRole('dialog', { name: 'New pickup' });
  const today = await dialog.getByLabel('Pickup day').inputValue();
  expect(today).toBe(new Date().toISOString().slice(0, 10));
  expect(await scan(page)).toEqual([]);
  await picture(page, testInfo, 'new-pickup-dialog');
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url() === `${STACK_API_URL}/v1/clients/${client.id}/pickups`,
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  const answer = await created;
  expect(answer.status()).toBe(201);
  expect(answer.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  const made = (await answer.json()) as { id: string; pickedUpOn: string };
  expect(made.pickedUpOn).toBe(today);
  await expect(dialog).toBeHidden();

  const fresh = card(page, made.id);
  await expect(fresh).toContainText(`Picked up ${words(today, today)}`);
  await expect(fresh).toContainText('90 days left');
  await expect(fresh).toContainText('No items yet');
  await picture(page, testInfo, 'new-pickup');

  // Move its day 30 days back: every date follows, and the days are the server's again.
  await fresh.getByRole('link').click();
  await expect(
    page.getByRole('heading', { level: 1, name: `Picked up ${words(today, today)}` }),
  ).toBeVisible();
  await expect(main(page)).toContainText('90 days left');
  const earlier = new Date(Date.parse(`${today}T12:00:00Z`) - 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await page.getByRole('button', { name: 'Change the day' }).click();
  const change = page.getByRole('dialog', { name: 'Change the day' });
  await expect(change.getByLabel('Pickup day')).toHaveValue(today);
  await change.getByLabel('Pickup day').fill(earlier);
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toBeHidden();
  await expect(
    page.getByRole('heading', { level: 1, name: `Picked up ${words(earlier, today)}` }),
  ).toBeVisible();
  await expect(main(page)).toContainText('60 days left');
  await expect(main(page)).not.toContainText('90 days left');
  await picture(page, testInfo, 'moved-pickup');

  // A reload reads the same from the server: nothing was kept in the page alone.
  await page.reload();
  await expect(main(page)).toContainText('60 days left');

  // Nothing came in it, so it can be deleted; then it is gone from her pickups.
  await page.getByRole('button', { name: 'Delete pickup' }).click();
  const question = page.getByRole('alertdialog', { name: 'Delete this pickup?' });
  await expect(question).toContainText('Nothing came in it, so no item changes.');
  await expect(question.getByRole('button', { name: 'Delete pickup' })).toBeDisabled();
  await typeRemove(question);
  await question.getByRole('button', { name: 'Delete pickup' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: `Client ${String(client.number)}'s pickups` }),
  ).toBeVisible();
  await expect(card(page, client.pickupId)).toBeVisible();
  await expect(card(page, made.id)).toHaveCount(0);
});

test('no day is counted in the browser: the page shows whatever days the server sent', async ({
  page,
  request,
}) => {
  requireStack();
  const seeded = await seedGiveBack(request);
  // The API's real answer, with its words about days swapped for ones no arithmetic on its
  // dates could give. A page that counted days itself would show its own count somewhere.
  await page.route(`${STACK_API_URL}/v1/pickup-clock?*`, async (route) => {
    const response = await route.fetch();
    const clock = (await response.json()) as ClockAnswer;
    clock.pickups.forEach((pickup, index) => {
      pickup.daysLeftLabel = `The server says pickup ${String(index + 1)}`;
    });
    // Every item the clock lists, whichever list it is in: the stack is shared, so other
    // tests' clients have items going back soon too.
    [...clock.giveBack, ...clock.stillListed, ...clock.headsUp].forEach((item, index) => {
      item.daysLeftLabel = `The server says item ${String(index + 1)}`;
    });
    await route.fulfill({ response, json: clock });
  });

  await signIn(page, request, '/pickups');
  const giveBack = page.getByRole('list', { name: 'Give back' });
  await expect(row(giveBack, seeded.listed.id)).toContainText(/The server says item \d+/);
  await expect(row(giveBack, seeded.unlisted.id)).toContainText(/The server says item \d+/);
  await expect(card(page, seeded.client.pickupId)).toContainText(/The server says pickup \d+/);
  // Nothing on the page speaks of days in words of its own.
  await expect(main(page)).not.toContainText(/days? left|due back|days? ago|goes back today/i);
});

test('signed out, the pickups addresses show only the sign-in and ask the API nothing', async ({
  page,
  request,
}) => {
  requireStack();
  const seeded = await seedGiveBack(request);
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(STACK_API_URL)) asked.push(sent.url());
  });
  for (const path of [
    '/pickups',
    `/pickups?clientId=${seeded.client.id}`,
    `/pickups/${seeded.client.pickupId}`,
  ]) {
    await page.goto(`${STACK_ORIGIN}${path}`);
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByText(/pickup/i)).toHaveCount(0);
  }
  expect(asked).toEqual([]);
});
