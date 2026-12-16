// The Backup screen in real browsers, against the local stack's real API, under the deployed
// site's headers (docs/features/backups.md): the small backup, the full locked one written to
// disk as it is made, and the care the iPad's builder takes. Every zip is opened by `bsdtar`
// (libarchive), a tool that is not Listora.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';

import { expect, test, type APIRequestContext, type Page, type Request } from '@playwright/test';

import { askForTheCode } from './support/sign-in.ts';
import { downloadedAs } from './support/downloads.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

const run = promisify(execFile);

// A backup's name carries the seller's day, in the zone the browser sends, and the test asks the
// API for the same backup itself. In one zone, the two agree at every hour the tests run (in the
// evening west of UTC they were a day apart).
const ZONE = 'UTC';
test.use({ timezoneId: ZONE });

/** A password of the English keyboard that is no word of any page, request, or sheet. */
const PASSWORD = 'Quill-and-7-Lanterns!';

// The stack's invented clients (packages/e2e, seed.ts): what the small backup must never hold.
const PERSONAL = [
  'Jane Roe',
  'Sam Poe',
  'Jane',
  'Poe',
  '010-0142',
  'jane.roe@example.com',
  'sam.poe@example.com',
  '@jane-roe',
  'Venmo',
  'Zelle',
];

interface SeededClient {
  readonly id: string;
  readonly number: number;
  readonly codeLetters: string;
  readonly pickupId: string;
}

interface FullBackup {
  readonly fileName: string;
  readonly photos: readonly {
    readonly path: string;
    readonly url: string;
    readonly byteSize: number;
    readonly sha256: string;
  }[];
  readonly agreementPages: readonly { readonly path: string; readonly sha256: string }[];
}

/** The smallest file the API takes as a PDF: it tells a page apart by its own bytes. */
const AGREEMENT_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
);

function seller(): Record<string, string> {
  return { authorization: `Bearer ${process.env['LISTORA_E2E_ACCESS_TOKEN'] ?? ''}` };
}

/**
 * The stack's two clients, one item with two photos for the first, and that client's signed
 * agreement. Asked again, it answers with the same clients and adds nothing twice.
 */
async function seed(request: APIRequestContext): Promise<readonly SeededClient[]> {
  const seeded = await request.post(`${STACK_CONTROL_URL}/clients`, { data: {} });
  expect(seeded.ok()).toBe(true);
  const clients = (await seeded.json()) as SeededClient[];
  const first = clients[0];
  if (first === undefined) throw new Error('the stack seeded no client');

  const backup = await fullBackup(request);
  if (backup.photos.length === 0) {
    const item = await request.post(`${STACK_CONTROL_URL}/items`, {
      data: { owner: { ownership: 'client', clientId: first.id, pickupId: first.pickupId } },
    });
    expect(item.ok()).toBe(true);
  }
  if (backup.agreementPages.length === 0) {
    const page = await request.post(`${STACK_API_URL}/v1/clients/${first.id}/agreement/pages`, {
      headers: { ...seller(), 'idempotency-key': crypto.randomUUID() },
      data: { dataBase64: AGREEMENT_PDF.toString('base64') },
    });
    expect(page.status()).toBe(201);
    const { id } = (await page.json()) as { id: string };
    const agreement = await request.put(`${STACK_API_URL}/v1/clients/${first.id}/agreement`, {
      headers: seller(),
      data: { pageIds: [id] },
    });
    expect(agreement.ok()).toBe(true);
  }
  return clients;
}

/** The full backup as the API lists it, to check a zip against. */
async function fullBackup(request: APIRequestContext): Promise<FullBackup> {
  const answer = await request.get(`${STACK_API_URL}/v1/backups/full`, {
    headers: seller(),
    params: { timeZone: ZONE },
  });
  expect(answer.ok()).toBe(true);
  return (await answer.json()) as FullBackup;
}

/** Signs in through the screen, as she does, and opens Backup from the side list. */
async function openBackup(page: Page, request: APIRequestContext): Promise<void> {
  await page.goto(`${STACK_ORIGIN}/`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await askForTheCode(page);
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page
    .getByRole('navigation', { name: 'Listora' })
    .getByRole('link', { name: 'Backup' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Backup' })).toBeVisible();
}

/** Asks for the full backup and types its password twice. */
async function lockAndBackUp(page: Page, password = PASSWORD): Promise<void> {
  await page.getByRole('button', { name: /^(Make it|Make again|Try again): Full backup/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Lock the backup' });
  await dialog.getByLabel('Password', { exact: true }).fill(password);
  await dialog.getByLabel('Password again').fill(password);
  // Enter in a field is the Back up button.
  await dialog.getByLabel('Password again').press('Enter');
}

/** What the browser's private file area for this site holds, by name. */
function privateFiles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const names: string[] = [];
    const walk = async (folder: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      // The handle's own iterator; the types of this build do not have it yet.
      const entries = (
        folder as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }
      ).entries();
      try {
        for await (const [name, handle] of entries) {
          names.push(prefix + name);
          if (handle.kind === 'directory') {
            await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`);
          }
        }
      } catch (error) {
        // A folder the app removed while it was being listed: what was named so far stands,
        // and the test looks again.
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
      }
    };
    await walk(await navigator.storage.getDirectory(), '');
    return names;
  });
}

async function listZip(zip: string): Promise<string[]> {
  const { stdout } = await run('bsdtar', ['-tf', zip]);
  return stdout.split('\n').filter((line) => line !== '');
}

/** Unzips with `bsdtar`; `password` undefined for a zip with no lock. */
async function unzip(zip: string, into: string, password?: string): Promise<void> {
  await run('bsdtar', [
    '-xf',
    zip,
    '-C',
    into,
    ...(password === undefined ? [] : ['--passphrase', password]),
  ]);
}

async function filesUnder(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** Everything a test's browser sent, to look for the password in. */
function recordRequests(page: Page): Request[] {
  const sent: Request[] = [];
  page.on('request', (request) => sent.push(request));
  return sent;
}

async function expectPasswordNowhere(
  page: Page,
  sent: readonly Request[],
  logged: readonly string[],
) {
  for (const request of sent) {
    const whole = [
      decodeURIComponent(request.url()),
      JSON.stringify(await request.allHeaders()),
      request.postData() ?? '',
    ].join('\n');
    expect(whole, `the password was sent to ${request.url()}`).not.toContain(PASSWORD);
  }
  const kept = await page.evaluate(() => ({
    address: window.location.href,
    session: JSON.stringify(Object.entries(window.sessionStorage)),
    local: JSON.stringify(Object.entries(window.localStorage)),
    cookies: document.cookie,
    page: document.documentElement.outerHTML,
  }));
  for (const [where, text] of Object.entries(kept)) {
    expect(text, `the password is in the ${where}`).not.toContain(PASSWORD);
  }
  expect(logged.join('\n')).not.toContain(PASSWORD);
}

/**
 * A test in an ordinary browser window. Playwright's own window is a private one, where a
 * browser gives a site no private file area (the last test is about that); she uses an
 * ordinary one, with a profile on disk.
 */
const ordinary = test.extend({
  context: async ({ playwright, browserName, contextOptions }, use) => {
    const profile = await mkdtemp(join(tmpdir(), 'listora-web-profile-'));
    const context = await playwright[browserName].launchPersistentContext(profile, {
      ...contextOptions,
      timezoneId: ZONE,
    });
    await use(context);
    await context.close();
    await rm(profile, { recursive: true, force: true });
  },
});

let scratch: string;

test.beforeEach(async () => {
  requireStack();
  scratch = await mkdtemp(join(tmpdir(), 'listora-web-backups-'));
});

test.afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

test('the small backup downloads, opens, and holds no name, phone, or email', async ({
  page,
  request,
  browserName,
}) => {
  await seed(request);
  await openBackup(page, request);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Make it: Records to email' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    new RegExp(`^${downloadedAs('Listora records ', browserName)}\\d{4}-\\d{2}-\\d{2}\\.zip$`),
  );
  const zip = join(scratch, 'small.zip');
  await download.saveAs(zip);
  await expect(page.getByRole('status').filter({ hasText: 'Listora records' })).toContainText(
    'Saved to your Downloads.',
  );

  // A plain zip: it opens with no password, as any unzip app opens it.
  const names = await listZip(zip);
  expect(names).toEqual(expect.arrayContaining(['Read me.txt', 'Items.csv', 'Clients.csv']));
  expect(names.filter((name) => /^(Photos|Agreements)\//.test(name))).toEqual([]);
  const out = join(scratch, 'small');
  await run('mkdir', [out]);
  await unzip(zip, out);
  const files = await filesUnder(out);
  expect(files.length).toBe(names.length);

  // The client is there by number and code; nobody is there by name.
  const items = await readFile(join(out, 'Items.csv'), 'utf8');
  expect(items).toContain('Client 1');
  expect(items).toMatch(/JR\d{3}/);
  const everything = [
    (await readFile(zip)).toString('latin1'),
    names.join('\n'),
    ...(await Promise.all(files.map((file) => readFile(file, 'utf8')))),
  ].join('\n');
  for (const personal of PERSONAL) {
    expect(everything, `the small backup holds "${personal}"`).not.toContain(personal);
  }
});

ordinary(
  'the full backup, saved through Downloads, opens only with its password',
  async ({ page, request, browserName }) => {
    await seed(request);
    const listed = await fullBackup(request);
    expect(listed.photos.length).toBeGreaterThanOrEqual(2);
    // Where the browser can ask where to save, the next test covers that; this one is the way
    // Safari and Firefox save, which Chromium can take too.
    await page.addInitScript(() => {
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
    const sent = recordRequests(page);
    const logged: string[] = [];
    page.on('console', (message) => logged.push(message.text()));
    page.on('pageerror', (error) => logged.push(String(error)));
    await openBackup(page, request);

    // The password is asked for twice, and a slip is said before anything is made.
    await page.getByRole('button', { name: 'Make it: Full backup, locked' }).click();
    const dialog = page.getByRole('dialog', { name: 'Lock the backup' });
    await expect(dialog.getByText('A lost password means a lost backup')).toBeVisible();
    await dialog.getByLabel('Password', { exact: true }).fill('short');
    await expect(dialog.getByText('Use at least 8 characters.')).toBeVisible();
    await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await dialog.getByLabel('Password again').fill(`${PASSWORD}?`);
    await expect(dialog.getByText("The two passwords don't match.")).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Back up' })).toBeDisabled();
    await dialog.getByLabel('Password again').fill(PASSWORD);

    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Back up' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(downloadedAs(listed.fileName, browserName));
    const zip = join(scratch, 'full.zip');
    await download.saveAs(zip);
    const made = page.getByRole('status').filter({ hasText: 'Listora full backup' });
    await expect(made).toContainText(
      `${String(listed.photos.length)} photos. Saved to your Downloads.`,
    );

    // A locked zip shows its file names, which name nobody, and nothing else.
    const names = await listZip(zip);
    expect(names).toEqual(
      expect.arrayContaining([
        'Read me.txt',
        'Clients.csv',
        ...listed.photos.map((photo) => photo.path),
        ...listed.agreementPages.map((page) => page.path),
      ]),
    );
    expect(names.join('\n')).not.toMatch(/Jane|Roe|Sam|Poe/);
    expect((await readFile(zip)).toString('latin1')).not.toContain('Jane Roe');

    // With the password, every file is the file the server named.
    const out = join(scratch, 'full');
    await run('mkdir', [out]);
    await unzip(zip, out, PASSWORD);
    expect(await readFile(join(out, 'Clients.csv'), 'utf8')).toContain('Jane Roe');
    for (const photo of listed.photos) {
      const bytes = await readFile(join(out, photo.path));
      expect(bytes.byteLength).toBe(photo.byteSize);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(photo.sha256);
    }
    for (const agreement of listed.agreementPages) {
      const bytes = await readFile(join(out, agreement.path));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(agreement.sha256);
    }

    // With a wrong password, or none worth the name, nothing opens: the unzip tool says so, and
    // no file it leaves behind is the file. It leaves each one blank, or, once in 65,536 files
    // (a locked zip checks a password by two bytes before reading on), filled with what the
    // wrong password made of it, which CI met once.
    for (const [index, wrong] of [`${PASSWORD}x`, 'x'].entries()) {
      const refused = join(scratch, `refused-${String(index)}`);
      await run('mkdir', [refused]);
      await expect(unzip(zip, refused, wrong)).rejects.toThrow(/passphrase/i);
      for (const file of await filesUnder(refused)) {
        const name = relative(refused, file);
        const left = await readFile(file);
        const real = await readFile(join(out, name));
        expect(real.byteLength, name).toBeGreaterThan(0);
        expect(left.equals(real), name).toBe(false);
      }
    }

    await expectPasswordNowhere(page, sent, logged);
    // The photos were read from the photo host without the session's token.
    for (const request of sent.filter((one) =>
      listed.photos.some((photo) => photo.url === one.url()),
    )) {
      expect((await request.allHeaders())['authorization']).toBeUndefined();
    }

    // Signing out leaves no copy in the browser's private file area.
    await page
      .getByRole('navigation', { name: 'Listora' })
      .getByRole('button', { name: 'Sign out' })
      .click();
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect.poll(() => privateFiles(page)).toEqual([]);
  },
);

ordinary(
  'a photo deleted meanwhile is listed, and a photo out of reach leaves nothing half-made',
  async ({ page, request }) => {
    await seed(request);
    const listed = await fullBackup(request);
    const [gone, kept] = listed.photos;
    if (gone === undefined || kept === undefined) throw new Error('the stack seeded no photos');
    await page.addInitScript(() => {
      delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
    await openBackup(page, request);

    // Deleted since the backup was listed: the photo host no longer has it.
    await page.route(gone.url, (route) => route.fulfill({ status: 404, body: '' }));
    const downloading = page.waitForEvent('download');
    await lockAndBackUp(page);
    const zip = join(scratch, 'left-out.zip');
    await (await downloading).saveAs(zip);
    await expect(page.getByRole('status').filter({ hasText: 'Listora full backup' })).toContainText(
      '1 photo was deleted meanwhile and is not in it.',
    );
    const names = await listZip(zip);
    expect(names).toContain('Photos left out.txt');
    expect(names).toContain(kept.path);
    expect(names).not.toContain(gone.path);
    const out = join(scratch, 'left-out');
    await run('mkdir', [out]);
    await unzip(zip, out, PASSWORD);
    expect(await readFile(join(out, 'Photos left out.txt'), 'utf8')).toBe(
      `1 photo was deleted while this backup was being made, so it is not in it:\r\n\r\n${gone.path}\r\n`,
    );

    // Out of reach: the backup stops, says so, and leaves no file anywhere.
    await page.unroute(gone.url);
    await page.route(kept.url, (route) => route.abort('connectionfailed'));
    let downloads = 0;
    page.on('download', () => (downloads += 1));
    await lockAndBackUp(page);
    await expect(page.getByRole('alert')).toHaveText(
      "Couldn't get all your photos. Check your connection and try again.",
    );
    await expect(
      page.getByRole('button', { name: 'Try again: Full backup, locked' }),
    ).toBeVisible();
    expect(downloads).toBe(0);
    await expect.poll(() => privateFiles(page)).toEqual([]);

    // A photo that is not the file the server named is not used either.
    await page.unroute(kept.url);
    await page.route(kept.url, (route) =>
      route.fulfill({ status: 200, contentType: 'image/jpeg', body: Buffer.from('not the photo') }),
    );
    const again = page.waitForEvent('download');
    await lockAndBackUp(page);
    const second = join(scratch, 'not-the-file.zip');
    await (await again).saveAs(second);
    expect(await listZip(second)).not.toContain(kept.path);
  },
);

ordinary(
  'where the browser can ask, the full backup is written straight into the file she picks',
  async ({ page, request, browserName }) => {
    // The question of where to save is Chromium's (Chrome, Edge). A test cannot press a button of
    // the browser's own window, so the question is answered here with a real file handle, of the
    // browser's private file area; everything after the question is the browser's own.
    ordinary.skip(browserName !== 'chromium', 'only Chromium asks where to save');
    await seed(request);
    const listed = await fullBackup(request);
    await page.addInitScript(() => {
      const asked: string[] = [];
      Object.assign(window, {
        askedToSave: asked,
        showSaveFilePicker: async (options: { suggestedName: string }) => {
          asked.push(options.suggestedName);
          // The first time, as when her click was too long ago.
          if (asked.length === 1)
            throw new DOMException('Must be handling a user gesture', 'SecurityError');
          const picked = await (
            await navigator.storage.getDirectory()
          ).getDirectoryHandle('picked', {
            create: true,
          });
          return picked.getFileHandle(options.suggestedName, { create: true });
        },
      });
    });
    const sent = recordRequests(page);
    await openBackup(page, request);
    let downloads = 0;
    page.on('download', () => (downloads += 1));

    await lockAndBackUp(page);
    await expect(
      page.getByText('Your records are ready. Choose where to save the backup.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Choose where to save' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Listora full backup' })).toContainText(
      'Saved where you chose.',
    );
    expect(downloads).toBe(0);
    expect(
      await page.evaluate(() => (window as unknown as { askedToSave: string[] }).askedToSave),
    ).toEqual([listed.fileName, listed.fileName]);
    expect(await privateFiles(page)).toEqual(['picked', `picked/${listed.fileName}`]);

    const base64 = await page.evaluate(async (name) => {
      const picked = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
      const bytes = new Uint8Array(
        await (await (await picked.getFileHandle(name)).getFile()).arrayBuffer(),
      );
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    }, listed.fileName);
    const zip = join(scratch, 'picked.zip');
    await writeFile(zip, Buffer.from(base64, 'base64'));
    const out = join(scratch, 'picked');
    await run('mkdir', [out]);
    await expect(unzip(zip, out, `${PASSWORD}x`)).rejects.toThrow(/passphrase/i);
    await unzip(zip, out, PASSWORD);
    for (const photo of listed.photos) {
      const bytes = await readFile(join(out, photo.path));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(photo.sha256);
    }
    await expectPasswordNowhere(page, sent, []);

    // Stopped half-way, the file she picked is removed.
    const [first] = listed.photos;
    if (first === undefined) throw new Error('the stack seeded no photos');
    await page.evaluate(async () => {
      await (await navigator.storage.getDirectory()).removeEntry('picked', { recursive: true });
    });
    await page.route(first.url, (route) => route.abort('connectionfailed'));
    await lockAndBackUp(page);
    await expect(page.getByRole('alert')).toHaveText(
      "Couldn't get all your photos. Check your connection and try again.",
    );
    expect(await privateFiles(page)).toEqual(['picked']);
  },
);

test('a private window cannot save a full backup and says so; the small one still works', async ({
  page,
  request,
  browserName,
}) => {
  // WebKit gives a private window no private file area. Chromium gives it one, and asks where
  // to save besides, so there is nothing to refuse there.
  test.skip(browserName !== 'webkit', 'only WebKit refuses a private window its file area');
  await seed(request);
  await openBackup(page, request);

  await expect(
    page.getByText("This browser window can't save a file that large (a private window can't).", {
      exact: false,
    }),
  ).toContainText('Make the full backup on your iPad');
  await expect(page.getByRole('button', { name: /Full backup, locked/ })).toHaveCount(0);

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Make it: Records to email' }).click();
  expect((await downloading).suggestedFilename()).toMatch(
    new RegExp(`^${downloadedAs('Listora records ', browserName)}`),
  );
});
