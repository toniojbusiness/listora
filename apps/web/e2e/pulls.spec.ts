// To pull on the computer, against the local stack's real API (docs/features/pack-check.md,
// "Pulling"): two sold items, one a client's with its code in a bin and one in no bin; the page
// lists them by bin in the server's words; a code typed with small letters and a space marks the
// first pulled, "Put it back" undoes it, and a row's own button marks the other. What is pulled
// is listed under Pulled, where any item is put back. Every sentence the page shows is the one
// the API sent.
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';

import { askForTheCode } from './support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

// The server names the day an item sold in the zone the browser sends; in one zone the page and
// the test's own reads agree at every hour the tests run.
test.use({ timezoneId: 'UTC' });

interface SeededOrder {
  id: string;
  sku: string;
  saleId: string;
}
interface PullEntry {
  item: { itemId: string; clientCode?: string; title?: string };
  saleId: string;
  sold: string;
}
interface PullListAnswer {
  enabled: boolean;
  bins: { code?: string; title: string; items: PullEntry[] }[];
  toPull: number;
  summary: string;
  pulledItems: PullEntry[];
  pulledSummary: string;
}
interface PullScanAnswer {
  verdict: string;
  headline: string;
  detail?: string;
}

/** The stack's seller, signed in as the web app, for what the test itself asks the API. */
function bearer(): Record<string, string> {
  const token = process.env['LISTORA_E2E_WEB_ACCESS_TOKEN'];
  if (token === undefined) throw new Error('The stack gave no web seller: run `npm run e2e:web`.');
  return { authorization: `Bearer ${token}` };
}

async function seed<Answer>(request: APIRequestContext, path: string): Promise<Answer> {
  const seeded = await request.post(`${STACK_CONTROL_URL}${path}`, { data: {} });
  expect(seeded.ok(), `${path}: ${await seeded.text()}`).toBe(true);
  return (await seeded.json()) as Answer;
}

async function api<Answer>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<Answer> {
  const answer = await request.fetch(`${STACK_API_URL}${path}`, {
    method,
    headers: {
      ...bearer(),
      ...(method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}),
    },
    ...(data === undefined ? {} : { data }),
  });
  expect(answer.ok(), `${method} ${path}: ${await answer.text()}`).toBe(true);
  return (await answer.json()) as Answer;
}

const readList = (request: APIRequestContext): Promise<PullListAnswer> =>
  api(request, 'GET', '/v1/pack-check/pulls?timeZone=UTC');

/**
 * Two orders to pack with Pack check on (the tee and the dress); the tee is then the item of a
 * client of this run's own, with that client's first code, in a bin of this run's own, and the
 * dress is in no bin.
 */
async function seedPulls(request: APIRequestContext): Promise<{
  tee: SeededOrder & { code: string };
  dress: SeededOrder;
  bin: string;
}> {
  const [tee, dress] = await seed<SeededOrder[]>(request, '/pack/orders');
  if (tee === undefined || dress === undefined) throw new Error('no orders were seeded');
  // A client of this run's own, with letters no seed uses (W and three more), so no other
  // test's client gains an item.
  const letter = (): string => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const client = await api<{ id: string }>(request, 'POST', '/v1/clients', {
    name: 'Invented Pull Client',
    codeLetters: `W${letter()}${letter()}${letter()}`,
  });
  const moved = await api<{ data: { clientCode?: string }[] }>(request, 'POST', '/v1/item-owners', {
    itemIds: [tee.id],
    owner: { ownership: 'client', clientId: client.id },
    assignCodes: true,
  });
  const code = moved.data[0]?.clientCode;
  if (code === undefined) throw new Error('the tee took no code');
  // A bin of this run's own: every browser's run shares the stack's one seller.
  const bin = `T-${String(Date.now() % 1_000_000)}`;
  const made = await api<{ id: string }>(request, 'POST', '/v1/storage-locations', { code: bin });
  await api(request, 'POST', `/v1/storage-locations/${made.id}/items`, { itemIds: [tee.id] });
  // The stack's sold items start in its bin B-12: the dress is taken out, to be in no bin.
  const bins = await api<{ data: { id: string; code: string }[] }>(
    request,
    'GET',
    '/v1/storage-locations',
  );
  const seeded = bins.data.find((each) => each.code === 'B-12');
  if (seeded === undefined) throw new Error('the stack has no bin B-12');
  await api(request, 'DELETE', `/v1/storage-locations/${seeded.id}/items/${dress.id}`);
  return { tee: { ...tee, code }, dress, bin };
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

/** What an accessibility scan of the page finds (WCAG 2.2 A and AA, and best practices). */
async function scan(page: Page): Promise<string[]> {
  // A color easing to the dark scheme is read mid-way as a poor contrast: let it come to rest.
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

/** A picture of the whole page, for a person to look at (Chromium takes it, as in the pass). */
async function picture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (testInfo.project.name !== 'chromium') return;
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
}

/** An item's row among the ones to pull: under its bin, with its own "I pulled it". */
const row = (page: Page, itemId: string): Locator =>
  page
    .getByRole('main')
    .locator('li', { has: page.locator(`a[href="/items/${itemId}"]`) })
    .filter({ has: page.getByRole('button', { name: /^I pulled it: / }) });
/** An item's row under Pulled, with its own "Put it back". */
const pulledRow = (page: Page, itemId: string): Locator =>
  page
    .getByRole('list', { name: 'Pulled' })
    .locator('li', { has: page.locator(`a[href="/items/${itemId}"]`) });
const answer = (page: Page): Locator => page.getByRole('main').getByRole('status');

test('the sold items by bin, a typed code that pulls one, Put it back, and a row’s own button', async ({
  page,
  request,
}, testInfo) => {
  requireStack();
  const { tee, dress, bin } = await seedPulls(request);
  const refused = watchPolicy(page);
  const reads: URL[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/pack-check/pulls`)) {
      reads.push(new URL(sent.url()));
    }
  });

  await signIn(page, request, '/to-pull');
  await expect(page.getByRole('heading', { level: 1, name: 'To pull' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Listora' }).getByRole('link', { name: 'To pull' }),
  ).toHaveAttribute('href', '/to-pull');

  // The list the API sends is the list on the page: its one line, the tee under its bin with
  // its code, the dress under "Not in a bin", each with the day it sold in the server's words.
  const sent = await readList(request);
  expect(sent.enabled).toBe(true);
  await expect(page.getByRole('main')).toContainText(sent.summary);
  const entryOf = (list: PullListAnswer, itemId: string): PullEntry | undefined =>
    list.bins.flatMap((each) => each.items).find((entry) => entry.item.itemId === itemId);
  const teeSent = entryOf(sent, tee.id);
  const dressSent = entryOf(sent, dress.id);
  expect(teeSent, 'the tee is to pull').toBeDefined();
  expect(dressSent, 'the dress is to pull').toBeDefined();
  const shelf = page.getByRole('list', { name: `Bin ${bin}` });
  await expect(shelf.getByRole('listitem')).toHaveCount(1);
  await expect(row(page, tee.id)).toContainText(tee.code);
  await expect(row(page, tee.id)).toContainText('Shaka Wear Heavyweight Tee');
  await expect(row(page, tee.id)).toContainText(teeSent?.sold ?? '');
  const loose = page.getByRole('list', { name: 'Not in a bin' });
  await expect(
    loose.locator('li', { has: page.locator(`a[href="/items/${dress.id}"]`) }),
  ).toBeVisible();
  await expect(row(page, dress.id)).toContainText(dressSent?.sold ?? '');
  // Nothing is pulled yet: the page has no Pulled list.
  expect(sent.pulledItems).toEqual([]);
  await expect(page.getByRole('list', { name: 'Pulled' })).toHaveCount(0);
  // No system code is on the page.
  await expect(page.getByRole('main')).not.toContainText(tee.sku);
  await picture(page, testInfo, 'to-pull');
  expect(await scan(page)).toEqual([]);

  // She types the tee's code with small letters and a space: the server reads it, says it sold
  // and is ready to pack, and the row leaves the list.
  const typed = tee.code.replace(
    /^([A-Z]+)0*/,
    (_all, letters: string) => `${letters.toLowerCase()} `,
  );
  const scanned = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().startsWith(`${STACK_API_URL}/v1/pack-check/pulls`),
  );
  await page.getByLabel('Code on the sticker').fill(typed);
  await page.getByRole('button', { name: 'Mark as pulled' }).click();
  const pulled = (await (await scanned).json()) as PullScanAnswer;
  expect(pulled.verdict).toBe('pulled');
  expect(pulled.headline).toBe(`${teeSent?.sold ?? ''}. Ready to pack.`);
  await expect(answer(page)).toContainText(pulled.headline);
  await expect(answer(page)).toContainText(pulled.detail ?? '');
  await expect(row(page, tee.id)).toHaveCount(0);
  await expect(page.getByLabel('Code on the sticker')).toHaveValue('');
  const onePulled = await readList(request);
  await expect(page.getByRole('main')).toContainText(onePulled.summary);
  // It is listed under Pulled, under the server's line, with its code and the day it sold.
  expect(onePulled.pulledItems.map((entry) => entry.item.itemId)).toEqual([tee.id]);
  await expect(page.getByRole('main')).toContainText(onePulled.pulledSummary);
  await expect(pulledRow(page, tee.id)).toContainText(tee.code);
  await expect(pulledRow(page, tee.id)).toContainText(teeSent?.sold ?? '');
  await picture(page, testInfo, 'to-pull-pulled');
  expect(await scan(page)).toEqual([]);

  // The same code again changes nothing and says so.
  await page.getByLabel('Code on the sticker').fill(tee.code);
  await page.getByRole('button', { name: 'Mark as pulled' }).click();
  await expect(answer(page)).toContainText('This one was already pulled');
  await expect(answer(page)).toContainText('Nothing changed.');

  // Put it back: the tee is to pull again, under its bin.
  await answer(page).getByRole('button', { name: 'Put it back' }).click();
  await expect(answer(page)).toContainText('Put back. It is to pull again.');
  await expect(row(page, tee.id)).toBeVisible();
  await expect(answer(page).getByRole('button', { name: 'Put it back' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Pulled' })).toHaveCount(0);

  // A code no item has is said so, and nothing is marked.
  await page.getByLabel('Code on the sticker').fill('ZZ999');
  await page.getByRole('button', { name: 'Mark as pulled' }).click();
  await expect(answer(page)).toContainText('Listora has no item with the code ZZ999.');

  // Each row's own button marks that item: the dress, then the tee again.
  await row(page, dress.id)
    .getByRole('button', { name: /^I pulled it: / })
    .click();
  await expect(answer(page)).toContainText(`${dressSent?.sold ?? ''}. Ready to pack.`);
  await expect(row(page, dress.id)).toHaveCount(0);
  await row(page, tee.id)
    .getByRole('button', { name: /^I pulled it: / })
    .click();
  await expect(row(page, tee.id)).toHaveCount(0);
  const after = await readList(request);
  expect(entryOf(after, tee.id)).toBeUndefined();
  expect(entryOf(after, dress.id)).toBeUndefined();
  await expect(page.getByRole('main')).toContainText(after.summary);

  // Both are under Pulled, the one pulled last first, as the API lists them. The dress, which
  // is not the last pull, is put back from its own row: it is to pull again, and the tee stays.
  expect(after.pulledItems.map((entry) => entry.item.itemId)).toEqual([tee.id, dress.id]);
  await expect(page.getByRole('main')).toContainText(after.pulledSummary);
  await expect(page.getByRole('list', { name: 'Pulled' }).getByRole('listitem')).toHaveCount(2);
  await picture(page, testInfo, 'to-pull-pulled-list');
  expect(await scan(page)).toEqual([]);
  await pulledRow(page, dress.id)
    .getByRole('button', { name: /^Put it back: / })
    .click();
  await expect(answer(page)).toContainText('Put back. It is to pull again.');
  await expect(pulledRow(page, dress.id)).toHaveCount(0);
  await expect(pulledRow(page, tee.id)).toBeVisible();
  await expect(row(page, dress.id)).toBeVisible();
  const back = await readList(request);
  expect(back.pulledItems.map((entry) => entry.item.itemId)).toEqual([tee.id]);
  expect(entryOf(back, dress.id)).toBeDefined();

  // Her time zone goes with every read and every scan.
  expect(reads.length).toBeGreaterThan(0);
  for (const read of reads) expect(read.searchParams.get('timeZone')).toBe('UTC');

  // In the dark, in a window as narrow as a phone: nothing is cut off or scrolls sideways.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await overflows(page)).toBe(false);
  expect(await scan(page)).toEqual([]);
  await picture(page, testInfo, 'to-pull-dark-phone');

  // WebKit draws the inside of its own controls with a style attribute and reports it; the
  // app writes none (src/design/README.md), which Chromium, running the same code, shows.
  if (testInfo.project.name === 'chromium') expect(refused).toEqual([]);
});
