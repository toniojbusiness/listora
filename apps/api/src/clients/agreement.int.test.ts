/**
 * A client's signed agreement against a real Postgres and the local storage driver
 * (docs/features/clients.md, "The signed agreement"): pages uploaded and then saved, read back
 * only by a signed-in request of the client's own account, the type and size checks, replacing
 * and removing, and the files deleted with the agreement, the client, and the account. Also
 * what the agreement must never be in: another answer, a URL, or a log line.
 */
import { storageKeys } from '@listora/photos';
import { sha256Hex } from '@listora/shared';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';
import {
  agreementPrefix,
  MAX_AGREEMENT_PAGE_BYTES,
  MAX_AGREEMENT_PAGES,
  UNSAVED_PAGE_TTL_MS,
} from './agreement.ts';

const OWNER = 'agreement.owner@example.com';
const STRANGER = 'agreement.stranger@example.com';
const LEAVER = 'agreement.leaver@example.com';

/** Words only the invented PDF holds, to look for where they must not be. */
const PDF_WORDS = 'INVENTED-AGREEMENT-WORDS';

/** A photo of a page as a phone's camera writes it: turned, with a location and a serial. */
async function photo(seed: number, options: { width?: number; height?: number } = {}) {
  const { width = 640, height = 480 } = options;
  return new Uint8Array(
    await sharp({
      create: { width, height, channels: 3, background: { r: seed % 256, g: 200, b: 190 } },
    })
      .withExif({
        IFD0: { Make: 'Apple', Model: 'iPhone 17 Pro' },
        IFD2: { DateTimeOriginal: '2026:12:01 09:41:00', BodySerialNumber: 'F2LXK0QPHG7F' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '37/1 47/1 18/1',
          GPSLongitudeRef: 'W',
          GPSLongitude: '122/1 24/1 30/1',
        },
      })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 80 })
      .toBuffer(),
  );
}

/** A small whole PDF file. */
function pdf(words = PDF_WORDS): Uint8Array {
  return new TextEncoder().encode(
    `%PDF-1.4\n1 0 obj\n<< /Title (${words}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
  );
}

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

describe('a client signed agreement (real Postgres, local storage)', () => {
  let api: TestApi;
  let token: string;
  let strangerToken: string;
  let tenant: Tenant;
  let seed = 0;

  beforeAll(async () => {
    api = await createTestApi('agreement');
    token = await api.signIn(OWNER);
    strangerToken = await api.signIn(STRANGER);
    tenant = await api.tenantOf(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  async function newClient(as = token) {
    seed += 1;
    const letters = `A${String.fromCharCode(65 + (seed % 26))}${String.fromCharCode(65 + Math.floor(seed / 26))}`;
    const created = await api.call('createClient', {
      token: as,
      body: { name: `Invented Client ${String(seed)}`, codeLetters: letters },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  const upload = (clientId: string, bytes: Uint8Array, as = token) =>
    api.call('addClientAgreementPage', {
      token: as,
      params: { clientId },
      body: { dataBase64: base64(bytes) },
    });

  async function uploaded(clientId: string, bytes: Uint8Array) {
    const response = await upload(clientId, bytes);
    expect(response.status).toBe(201);
    return response.body;
  }

  const save = (clientId: string, pageIds: string[], as = token) =>
    api.call('replaceClientAgreement', { token: as, params: { clientId }, body: { pageIds } });

  async function agreement(clientId: string) {
    const response = await api.call('getClientAgreement', { token, params: { clientId } });
    expect(response.status).toBe(200);
    return response.body;
  }

  /** Reads a page as the owner, as another token, or signed out (`null`). */
  const read = (clientId: string, agreementPageId: string, as: string | null = token) =>
    api.call('getClientAgreementPage', {
      ...(as === null ? {} : { token: as }),
      params: { clientId, agreementPageId },
    });

  /** The keys of every stored file of the client's agreement. */
  const files = (clientId: string, accountId = tenant.accountId) =>
    api.storage.list(agreementPrefix(accountId, clientId));

  /** A client with a saved agreement of one photo and one PDF. */
  async function clientWithAgreement() {
    const client = await newClient();
    seed += 1;
    const first = await uploaded(client.id, await photo(seed));
    const second = await uploaded(client.id, pdf());
    const saved = await save(client.id, [first.id, second.id]);
    expect(saved.status).toBe(200);
    return { client, pages: saved.body.pages };
  }

  describe('adding and reading', () => {
    it('has no pages for a client without one, and the client itself says nothing about it', async () => {
      const client = await newClient();
      expect(await agreement(client.id)).toEqual({ pages: [] });

      const listed = await api.call('listClients', { token });
      const got = await api.call('getClient', { token, params: { clientId: client.id } });
      expect(JSON.stringify([listed.body, got.body]).toLowerCase()).not.toContain('agreement');
    });

    it('keeps an uploaded page out of the agreement until it is saved, then lists the pages in order', async () => {
      const client = await newClient();
      const first = await uploaded(client.id, await photo(1));
      const second = await uploaded(client.id, pdf());
      expect(first).toMatchObject({ contentType: 'image/jpeg' });
      expect(second).toMatchObject({ contentType: 'application/pdf', byteSize: pdf().byteLength });
      expect(await agreement(client.id)).toEqual({ pages: [] });

      const saved = await save(client.id, [second.id, first.id]);
      expect(saved.status).toBe(200);
      expect(saved.body.pages.map((page) => page.id)).toEqual([second.id, first.id]);
      expect(await agreement(client.id)).toEqual(saved.body);
    });

    it('answers a page with exactly the stored file, uncached', async () => {
      const { client, pages } = await clientWithAgreement();
      const [photoPage, pdfPage] = pages;
      if (!photoPage || !pdfPage) throw new Error('expected two pages');

      const file = await read(client.id, pdfPage.id);
      expect(file.status).toBe(200);
      expect(file.headers['cache-control']).toBe('private, no-store');
      const bytes = new Uint8Array(Buffer.from(file.body.dataBase64, 'base64'));
      expect(bytes).toEqual(pdf());
      expect(file.body).toMatchObject({
        id: pdfPage.id,
        contentType: 'application/pdf',
        byteSize: bytes.byteLength,
        sha256: sha256Hex(bytes),
      });

      const image = await read(client.id, photoPage.id);
      expect(image.body.sha256).toBe(photoPage.sha256);
      expect(sha256Hex(Buffer.from(image.body.dataBase64, 'base64'))).toBe(photoPage.sha256);
    });

    it('stores a photo upright with none of its metadata: no location, time, or serial', async () => {
      const client = await newClient();
      const source = await photo(7, { width: 800, height: 600 });
      expect((await sharp(source).metadata()).exif).toBeDefined();

      const page = await uploaded(client.id, source);
      const stored = Buffer.from((await read(client.id, page.id)).body.dataBase64, 'base64');
      const metadata = await sharp(stored).metadata();
      // Orientation 6 turned the 800 x 600 pixels to 600 x 800.
      expect([metadata.format, metadata.width, metadata.height]).toEqual(['jpeg', 600, 800]);
      expect([metadata.exif, metadata.xmp, metadata.icc, metadata.orientation]).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
      for (const mark of ['Exif\0\0', 'F2LXK0QPHG7F', 'iPhone 17 Pro']) {
        expect(stored.includes(Buffer.from(mark, 'latin1'))).toBe(false);
      }
    });

    it('answers a repeated upload with the same page and stores it once', async () => {
      const client = await newClient();
      const request = {
        token,
        params: { clientId: client.id },
        body: { dataBase64: base64(pdf()) },
        idempotencyKey: '5f0b6f0e-7c0d-4c0b-9d0e-1f2a3b4c5d6e',
      };
      const first = await api.call('addClientAgreementPage', request);
      const again = await api.call('addClientAgreementPage', request);
      expect([first.status, again.status]).toEqual([201, 201]);
      expect(again.body).toEqual(first.body);
      expect(await files(client.id)).toHaveLength(1);
    });
  });

  describe('who can reach it', () => {
    it('reads another account’s agreement, page, and client as not found, and changes nothing there', async () => {
      const { client, pages } = await clientWithAgreement();
      const pageId = pages[0]?.id ?? '';
      const params = { clientId: client.id };
      const before = await files(client.id);

      const answers = await Promise.all([
        api.call('getClientAgreement', { token: strangerToken, params }),
        read(client.id, pageId, strangerToken),
        upload(client.id, pdf(), strangerToken),
        save(client.id, [pageId], strangerToken),
        api.call('deleteClientAgreement', { token: strangerToken, params }),
      ]);
      expect(answers.map((answer) => answer.status)).toEqual([404, 404, 404, 404, 404]);
      expect(answers.map((answer) => answer.error.code)).toEqual(Array(5).fill('not_found'));

      // Their own client does not open the page either.
      const theirs = await newClient(strangerToken);
      expect((await read(theirs.id, pageId, strangerToken)).status).toBe(404);
      expect((await save(theirs.id, [pageId], strangerToken)).status).toBe(422);

      expect(await files(client.id)).toEqual(before);
      expect((await agreement(client.id)).pages).toEqual(pages);
    });

    it('refuses a signed-out caller, and one with a token that is not a session', async () => {
      const { client, pages } = await clientWithAgreement();
      const pageId = pages[0]?.id ?? '';
      const params = { clientId: client.id };
      for (const as of [null, 'not-a-session-token']) {
        const options = as === null ? {} : { token: as };
        const answers = await Promise.all([
          api.call('getClientAgreement', { ...options, params }),
          read(client.id, pageId, as),
          api.call('addClientAgreementPage', {
            ...options,
            params,
            body: { dataBase64: base64(pdf()) },
          }),
          api.call('replaceClientAgreement', { ...options, params, body: { pageIds: [pageId] } }),
          api.call('deleteClientAgreement', { ...options, params }),
        ]);
        expect(answers.map((answer) => answer.status)).toEqual([401, 401, 401, 401, 401]);
      }
      expect((await agreement(client.id)).pages).toEqual(pages);
    });

    it('has no address of its own: the file is under the account’s private prefix and storage serves it to no one', async () => {
      const { client } = await clientWithAgreement();
      const keys = await files(client.id);
      expect(keys).toHaveLength(2);
      const prefixes = storageKeys.accountPrefixes(tenant.accountId);
      for (const key of keys) {
        expect(prefixes.some((prefix) => key.startsWith(prefix))).toBe(true);
        expect(key.startsWith('public/')).toBe(false);
        for (const headers of [{}, { authorization: `Bearer ${token}` }]) {
          const direct = await api.app.inject({ method: 'GET', url: `/storage/${key}`, headers });
          expect(direct.statusCode).toBe(404);
        }
      }
      const rows = await api.db
        .selectFrom('client_agreement_page')
        .select('storage_key')
        .where('client_id', '=', client.id)
        .execute();
      expect(rows.map((row) => row.storage_key).sort()).toEqual([...keys].sort());
    });
  });

  describe('what a page can be', () => {
    it('refuses a file that is not a JPEG photo or a PDF, whatever it is called', async () => {
      const client = await newClient();
      const png = new Uint8Array(
        await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
          .png()
          .toBuffer(),
      );
      const text = new TextEncoder().encode('just some words, not a file of either kind');
      const notWhole = pdf().subarray(0, 20);
      const brokenPhoto = (await photo(3)).subarray(0, 200);
      for (const bytes of [png, text, notWhole, brokenPhoto]) {
        const refused = await upload(client.id, bytes);
        expect(refused.status).toBe(422);
        expect(fieldsOf(refused)).toEqual(['dataBase64']);
      }
      const notBase64 = await api.call('addClientAgreementPage', {
        token,
        params: { clientId: client.id },
        body: { dataBase64: 'not base64!!' },
      });
      expect(notBase64.status).toBe(422);
      expect(await files(client.id)).toEqual([]);
    });

    it('takes a file of 5 MiB and refuses a larger one', async () => {
      const client = await newClient();
      const padded = (byteSize: number): Uint8Array => {
        const bytes = new Uint8Array(byteSize).fill(0x20);
        bytes.set(new TextEncoder().encode('%PDF-1.4\n'), 0);
        bytes.set(new TextEncoder().encode('\n%%EOF\n'), byteSize - 7);
        return bytes;
      };
      const largest = await upload(client.id, padded(MAX_AGREEMENT_PAGE_BYTES));
      expect(largest.status).toBe(201);
      expect(largest.body.byteSize).toBe(MAX_AGREEMENT_PAGE_BYTES);
      // It reads back whole, as the backup reads it.
      const whole = await read(client.id, largest.body.id);
      expect(Buffer.from(whole.body.dataBase64, 'base64').byteLength).toBe(
        MAX_AGREEMENT_PAGE_BYTES,
      );

      const over = await upload(client.id, padded(MAX_AGREEMENT_PAGE_BYTES + 1));
      expect(over.status).toBe(422);
      expect(fieldsOf(over)).toEqual(['dataBase64']);

      const farOver = await upload(client.id, padded(9 * 1024 * 1024));
      expect(farOver.status).toBe(413);
      expect(farOver.error.code).toBe('payload_too_large');
      expect(await files(client.id)).toHaveLength(1);
    });

    it('refuses a photo larger than 4096 x 4096 pixels', async () => {
      const client = await newClient();
      const refused = await upload(client.id, await photo(1, { width: 5000, height: 4000 }));
      expect(refused.status).toBe(422);
      expect(await files(client.id)).toEqual([]);
    });

    it('holds an agreement to six pages, each named once, each this client’s own', async () => {
      const client = await newClient();
      const other = await newClient();
      const pages = [];
      for (let index = 0; index < MAX_AGREEMENT_PAGES; index += 1) {
        pages.push(await uploaded(client.id, pdf(`page ${String(index)}`)));
      }
      const ids = pages.map((page) => page.id);
      const elsewhere = await uploaded(other.id, pdf());

      const seven = await save(client.id, [...ids, elsewhere.id]);
      expect(seven.status).toBe(422);
      const twice = await save(client.id, [ids[0] ?? '', ids[0] ?? '']);
      expect(twice.status).toBe(422);
      const none = await save(client.id, []);
      expect(none.status).toBe(422);
      const notTheirs = await save(client.id, [ids[0] ?? '', elsewhere.id]);
      expect(notTheirs.status).toBe(422);
      expect(fieldsOf(notTheirs)).toEqual(['pageIds.1']);
      const unknown = await save(client.id, ['018f2c7e-0000-7000-8000-000000000000']);
      expect(fieldsOf(unknown)).toEqual(['pageIds.0']);
      expect(await agreement(client.id)).toEqual({ pages: [] });

      const six = await save(client.id, ids);
      expect(six.status).toBe(200);
      expect(six.body.pages).toHaveLength(MAX_AGREEMENT_PAGES);
    });
  });

  describe('replacing and removing', () => {
    it('replaces the agreement with new pages and deletes the old pages’ files', async () => {
      const { client, pages } = await clientWithAgreement();
      const oldKeys = await files(client.id);
      const fresh = await uploaded(client.id, pdf('the new agreement'));
      // Until it is saved, the old agreement stands.
      expect((await agreement(client.id)).pages).toEqual(pages);

      const replaced = await save(client.id, [fresh.id]);
      expect(replaced.body.pages.map((page) => page.id)).toEqual([fresh.id]);
      const left = await files(client.id);
      expect(left).toHaveLength(1);
      expect(left.some((key) => oldKeys.includes(key))).toBe(false);
      for (const page of pages) expect((await read(client.id, page.id)).status).toBe(404);
    });

    it('takes a page out, adds one, and changes the order, keeping the pages it names', async () => {
      const { client, pages } = await clientWithAgreement();
      const [first, second] = pages.map((page) => page.id);
      if (first === undefined || second === undefined) throw new Error('expected two pages');
      const third = await uploaded(client.id, pdf('a third page'));

      const reordered = await save(client.id, [third.id, first]);
      expect(reordered.body.pages.map((page) => page.id)).toEqual([third.id, first]);
      expect(await files(client.id)).toHaveLength(2);
      expect((await read(client.id, second)).status).toBe(404);
      expect((await read(client.id, first)).status).toBe(200);
    });

    it('refuses to save a page whose file is gone', async () => {
      const client = await newClient();
      const page = await uploaded(client.id, pdf());
      for (const key of await files(client.id)) await api.storage.delete(key);
      const refused = await save(client.id, [page.id]);
      expect(refused.status).toBe(422);
      expect(fieldsOf(refused)).toEqual(['pageIds.0']);
    });

    it('removes the agreement with every file, saved or not, and removing again is fine', async () => {
      const { client } = await clientWithAgreement();
      await uploaded(client.id, pdf('never saved'));
      // A file no row names, as a request that failed half way could leave one.
      await api.storage.put(`${agreementPrefix(tenant.accountId, client.id)}stray.pdf`, pdf(), {
        contentType: 'application/pdf',
      });
      expect(await files(client.id)).toHaveLength(4);

      const params = { clientId: client.id };
      expect((await api.call('deleteClientAgreement', { token, params })).status).toBe(204);
      expect(await files(client.id)).toEqual([]);
      expect(await agreement(client.id)).toEqual({ pages: [] });
      expect(
        await api.db
          .selectFrom('client_agreement_page')
          .select('id')
          .where('client_id', '=', client.id)
          .execute(),
      ).toEqual([]);
      expect((await api.call('deleteClientAgreement', { token, params })).status).toBe(204);
    });

    it('leaves another client’s agreement alone', async () => {
      const kept = await clientWithAgreement();
      const removed = await clientWithAgreement();
      await api.call('deleteClientAgreement', { token, params: { clientId: removed.client.id } });
      expect(await files(kept.client.id)).toHaveLength(2);
      expect((await agreement(kept.client.id)).pages).toEqual(kept.pages);
    });

    it('deletes the files when the client is deleted', async () => {
      const { client } = await clientWithAgreement();
      await uploaded(client.id, pdf('never saved'));
      expect(await files(client.id)).toHaveLength(3);
      const deleted = await api.call('deleteClient', { token, params: { clientId: client.id } });
      expect(deleted.status).toBe(204);
      expect(await files(client.id)).toEqual([]);
    });

    it('keeps the files of a client that cannot be deleted', async () => {
      const { client, pages } = await clientWithAgreement();
      const item = await api.call('createItem', {
        token,
        body: {
          details: { title: 'Invented linen shirt' },
          owner: { ownership: 'client', clientId: client.id },
        },
      });
      expect(item.status).toBe(201);
      const refused = await api.call('deleteClient', { token, params: { clientId: client.id } });
      expect(refused.status).toBe(409);
      expect(await files(client.id)).toHaveLength(2);
      expect((await read(client.id, pages[0]?.id ?? '')).status).toBe(200);
    });

    it('deletes the files when the account is deleted', async () => {
      const leaver = await api.signIn(LEAVER);
      const account = await api.tenantOf(LEAVER);
      const client = await newClient(leaver);
      const page = await upload(client.id, await photo(9), leaver);
      await save(client.id, [page.body.id], leaver);
      await upload(client.id, pdf('never saved'), leaver);
      expect(await files(client.id, account.accountId)).toHaveLength(2);

      expect((await api.call('deleteAccount', { token: leaver })).status).toBe(200);
      expect(await api.accountDeletions.runAll()).toEqual(['completed']);
      expect(await files(client.id, account.accountId)).toEqual([]);
      for (const prefix of storageKeys.accountPrefixes(account.accountId)) {
        expect(await api.storage.list(prefix)).toEqual([]);
      }
    });
  });

  describe('pages uploaded and never saved', () => {
    it('are deleted, an hour old, when a later page is uploaded anywhere in the account', async () => {
      const first = await newClient();
      const second = await newClient();
      const { pages } = await clientWithAgreement();
      await uploaded(first.id, pdf('left behind'));
      expect(await files(first.id)).toHaveLength(1);

      api.clock.now += UNSAVED_PAGE_TTL_MS - 60_000;
      await uploaded(second.id, pdf('soon after'));
      expect(await files(first.id)).toHaveLength(1);

      api.clock.now += 120_000;
      await uploaded(second.id, pdf('an hour after'));
      expect(await files(first.id)).toEqual([]);
      // The first of the second client's own is not an hour old yet, and saved pages stay.
      expect(await files(second.id)).toHaveLength(2);
      expect(pages).toHaveLength(2);
    });

    it('never pile up past six for a client: the oldest gives way', async () => {
      const client = await newClient();
      const ids = [];
      for (let index = 0; index < MAX_AGREEMENT_PAGES + 2; index += 1) {
        api.clock.now += 1_000;
        ids.push((await uploaded(client.id, pdf(`upload ${String(index)}`))).id);
      }
      expect(await files(client.id)).toHaveLength(MAX_AGREEMENT_PAGES);
      expect((await read(client.id, ids[0] ?? '')).status).toBe(404);
      expect((await read(client.id, ids[1] ?? '')).status).toBe(404);
      expect((await save(client.id, ids.slice(2))).status).toBe(200);
    });
  });

  it('writes nothing of a page to the log, and puts it in no other answer', async () => {
    const { client, pages } = await clientWithAgreement();
    const malformed = await api.app.inject({
      method: 'POST',
      url: `/v1/clients/${client.id}/agreement/pages`,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': '0d7c9a52-3a57-4d0b-8a52-6a0f5e2d9c11',
      },
      payload: `{"dataBase64": "${base64(pdf())}`,
    });
    expect(malformed.statusCode).toBe(400);
    await upload(client.id, new TextEncoder().encode(`not a page ${PDF_WORDS}`));

    const logged = JSON.stringify(api.logLines);
    for (const secret of [PDF_WORDS, base64(pdf()).slice(0, 24), base64(pdf()).slice(-24)]) {
      expect(logged).not.toContain(secret);
    }
    for (const page of pages) expect(logged).not.toContain(page.sha256);
    for (const key of await files(client.id)) expect(logged).not.toContain(key);

    const elsewhere = await Promise.all([
      api.call('listClients', { token }),
      api.call('getClient', { token, params: { clientId: client.id } }),
      api.call('listItems', { token }),
      api.call('getSmallBackup', { token, query: { timeZone: 'America/New_York' } }),
    ]);
    const answered = JSON.stringify(elsewhere.map((answer) => answer.body));
    for (const page of pages) {
      expect(answered).not.toContain(page.id);
      expect(answered).not.toContain(page.sha256);
    }
    expect(answered.toLowerCase()).not.toContain('agreements/');
  });
});
