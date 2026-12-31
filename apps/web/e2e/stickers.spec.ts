// Saving stickers on the computer, against the local stack's real API
// (docs/features/pack-check.md, "The website's sticker"): a client's item with its code in a
// bin; "Save sticker" on its row hands Downloads a PDF named by the number of its code, with
// the code and the bin on it; "Save stickers" for the ticked item hands it a zip with the app's
// folders. The item on the server is the same before and after.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { downloadedAs } from './support/downloads.ts';
import { askForTheCode } from './support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

interface StoredItem {
  id: string;
  sku: string;
  version: number;
  status: string;
  clientCode?: string;
  updatedAt: string;
  details: { title?: string; storageLocationId?: string };
}

/** The stack's seller, signed in as the web app, for what the test itself asks the API. */
function bearer(): Record<string, string> {
  const token = process.env['LISTORA_E2E_WEB_ACCESS_TOKEN'];
  if (token === undefined) throw new Error('The stack gave no web seller: run `npm run e2e:web`.');
  return { authorization: `Bearer ${token}` };
}

async function api<Answer>(
  request: APIRequestContext,
  method: 'GET' | 'POST',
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

/**
 * A ready item of a client of this run's own, with that client's first code, in a bin of this
 * run's own: every browser's run shares the stack's one seller, so nothing is shared by name.
 */
async function seedItem(request: APIRequestContext): Promise<{
  item: StoredItem;
  clientId: string;
  code: string;
  letters: string;
  bin: string;
  title: string;
}> {
  const run = String(Date.now() % 1_000_000);
  const title = `Sticker Coat ${run}`;
  const seeded = await request.post(`${STACK_CONTROL_URL}/items`, { data: { details: { title } } });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  const { id } = (await seeded.json()) as { id: string };
  const letter = (): string => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const letters = `Q${letter()}${letter()}${letter()}`;
  const client = await api<{ id: string }>(request, 'POST', '/v1/clients', {
    name: 'Invented Sticker Client',
    codeLetters: letters,
  });
  const moved = await api<{ data: { clientCode?: string }[] }>(request, 'POST', '/v1/item-owners', {
    itemIds: [id],
    owner: { ownership: 'client', clientId: client.id },
    assignCodes: true,
  });
  const code = moved.data[0]?.clientCode;
  if (code === undefined) throw new Error('the item took no code');
  // A short code, as bins have, so the sticker prints it whole. Every browser's run shares the
  // stack's one seller: a bin another run made under the same code is used as it is.
  const bin = `S-${String(100 + Math.floor(Math.random() * 900))}`;
  const bins = await api<{ data: { id: string; code: string }[] }>(
    request,
    'GET',
    '/v1/storage-locations',
  );
  const made =
    bins.data.find((each) => each.code === bin) ??
    (await api<{ id: string }>(request, 'POST', '/v1/storage-locations', { code: bin }));
  await api(request, 'POST', `/v1/storage-locations/${made.id}/items`, { itemIds: [id] });
  return {
    item: await api<StoredItem>(request, 'GET', `/v1/items/${id}`),
    clientId: client.id,
    code,
    letters,
    bin,
    title,
  };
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

let scratch = '';

test.beforeEach(async () => {
  requireStack();
  scratch = await mkdtemp(join(tmpdir(), 'listora-web-stickers-'));
});

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

test('Save sticker on a row, and Save stickers for the ticked item, change nothing of the item', async ({
  page,
  request,
  browserName,
}, testInfo) => {
  const { item, clientId, code, letters, bin, title } = await seedItem(request);
  const number = String(Number(code.slice(letters.length)));
  const refused = watchPolicy(page);
  await signIn(page, request, `/items?view=list&q=${encodeURIComponent(title)}`);

  // One item's sticker, from its row: the file is named by the number of its code.
  const row = page
    .getByRole('list', { name: 'Items' })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(row).toBeVisible();
  expect(await scan(page)).toEqual([]);
  const downloading = page.waitForEvent('download');
  await row.getByRole('button', { name: `Save sticker, ${title}` }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`${number}.pdf`);
  const file = join(scratch, 'one.pdf');
  await download.saveAs(file);
  const pdf = (await readFile(file)).toString('latin1');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  // The whole code and the bin are on the sticker; only the file's name is short.
  expect(pdf).toContain(`(${code})`);
  expect(pdf).toContain(`(Bin ${bin})`);
  expect(pdf).not.toContain(item.sku);
  await expect(
    page.getByText(
      `Saved ${number}.pdf to your Downloads. In the app it is Listora Stickers/${letters}/${number}.pdf.`,
    ),
  ).toBeVisible();
  // The row did not open.
  await expect(page).toHaveURL(/\/items\?/);
  if (testInfo.project.name === 'chromium') {
    await page.screenshot({ path: testInfo.outputPath('stickers-row.png'), fullPage: true });
  }

  // The photo wall: the card keeps its link and has the same button of its own, on its photo.
  await page.getByRole('button', { name: 'Show as photo wall' }).click();
  const card = page
    .getByRole('list', { name: 'Items' })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(card.getByRole('link', { name: title })).toBeVisible();
  const again = page.waitForEvent('download');
  await card.getByRole('button', { name: `Save sticker, ${title}` }).click();
  expect((await again).suggestedFilename()).toBe(`${number}.pdf`);
  await expect(page).toHaveURL(/\/items\?/);
  expect(await scan(page)).toEqual([]);
  if (testInfo.project.name === 'chromium') {
    await page.screenshot({ path: testInfo.outputPath('stickers-wall.png'), fullPage: true });
  }

  // The ticked item's sticker, in a zip with the app's folders.
  await page.getByRole('button', { name: 'Select' }).click();
  // The whole row is the tick box's target (the box itself is drawn by the row).
  await page
    .getByRole('list', { name: 'Items to choose' })
    .getByRole('listitem')
    .filter({ hasText: title })
    .click();
  await expect(page.getByText('1 chosen')).toBeVisible();
  await page.getByRole('button', { name: 'Save stickers' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save 1 sticker' });
  await expect(dialog).toBeVisible();
  expect(await scan(page)).toEqual([]);
  if (testInfo.project.name === 'chromium') {
    await page.screenshot({ path: testInfo.outputPath('stickers-dialog.png'), fullPage: true });
  }
  const zipping = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save 1 sticker' }).click();
  const zip = await zipping;
  expect(zip.suggestedFilename()).toMatch(
    new RegExp(`^${downloadedAs('Listora Stickers ', browserName)}\\d{4}-\\d{2}-\\d{2}\\.zip$`),
  );
  const zipFile = join(scratch, 'many.zip');
  await zip.saveAs(zipFile);
  // The entry's path is in the zip as plain text: the app's folder and file name.
  expect((await readFile(zipFile)).toString('latin1')).toContain(
    `Listora Stickers/${letters}/${number}.pdf`,
  );
  await expect(dialog.getByRole('status')).toContainText(`Saved 1 sticker in ${letters}`);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // The client's page: how many items they have, and the stickers of what is for sale, in one PDF.
  await page.goto(`${STACK_ORIGIN}/clients/${clientId}`);
  await expect(page.getByText('1 item', { exact: true })).toBeVisible();
  const all = page.getByRole('button', { name: "Save stickers for what's for sale" });
  await expect(all).toBeVisible();
  expect(await scan(page)).toEqual([]);
  if (testInfo.project.name === 'chromium') {
    await page.screenshot({ path: testInfo.outputPath('stickers-client.png'), fullPage: true });
  }
  await all.click();
  const theirs = page.getByRole('dialog', { name: 'Save 1 sticker' });
  await theirs.getByRole('radio', { name: 'One PDF to print' }).check();
  const printing = page.waitForEvent('download');
  await theirs.getByRole('button', { name: 'Save 1 sticker' }).click();
  expect((await printing).suggestedFilename()).toMatch(
    new RegExp(
      `^${downloadedAs(`1 sticker - ${letters} - `, browserName)}\\d{4}-\\d{2}-\\d{2}\\.pdf$`,
    ),
  );
  await theirs.getByRole('button', { name: 'Done' }).click();

  // Nothing the page did touched the item, and the page's policy refused nothing. (WebKit
  // draws the inside of its own `<select>` with a style of its own and reports that against
  // the policy, design/README.md: that report is not the page's.)
  expect(await api<StoredItem>(request, 'GET', `/v1/items/${item.id}`)).toEqual(item);
  if (testInfo.project.name === 'chromium') expect(refused).toEqual([]);
});
