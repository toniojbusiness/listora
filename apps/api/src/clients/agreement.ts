/**
 * A client's signed agreement (docs/features/clients.md, "The signed agreement"): up to six
 * pages, each a photo or a PDF, kept with the client as private stored objects.
 *
 * The agreement is another person's signed paper, so it is held apart from everything else:
 * - a page's file is under the account's own private prefix, never under `public/`, and is
 *   read only through `getClientAgreementPage`, a signed-in request of the client's own
 *   account. No URL to it exists, public or signed;
 * - nothing here sends it anywhere (no AI, no marketplace, no metric), reads it for text, or
 *   logs it: a log line holds at most a count;
 * - removing the agreement or deleting the client deletes the files and reads storage back
 *   before the rows go, and deleting the account purges the prefix they are under.
 */
import { randomBytes } from 'node:crypto';

import type { ClientAgreement, ClientAgreementPage } from '@listora/api-contract';
import type {
  ClientAgreementContentType,
  ClientAgreementPageTable,
  DbExecutor,
  DbTransaction,
} from '@listora/db';
import { processImage, UnusableImageError } from '@listora/photos';
import { sha256Hex } from '@listora/shared';
import { PRIVATE_CACHE_CONTROL, purgeObjects, type ObjectStorage } from '@listora/storage';
import type { FastifyBaseLogger } from 'fastify';
import type { Selectable } from 'kysely';

import { validationFailed, type ApiError } from '../errors.ts';
import type { Tenant } from '../tenancy.ts';

export type AgreementPageRow = Selectable<ClientAgreementPageTable>;

/** An agreement has at most this many pages. */
export const MAX_AGREEMENT_PAGES = 6;
/**
 * The largest page: 5 MiB. Base64 in JSON it is about 7 MB, under the 10 MB an answer of the
 * deployed API may be (docs/features/costs.md).
 */
export const MAX_AGREEMENT_PAGE_BYTES = 5 * 1024 * 1024;
/** The largest upload request: the largest page in base64, and room for the JSON around it. */
export const AGREEMENT_UPLOAD_BODY_BYTES = 8 * 1024 * 1024;
/** How long a page uploaded and never saved is kept before a later upload deletes it. */
export const UNSAVED_PAGE_TTL_MS = 60 * 60 * 1000;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Every JPEG starts with a start-of-image marker followed by another marker. */
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
/** `%PDF-`, the first bytes of every PDF file. */
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
/** `%%EOF`, which ends a whole PDF file; readers look for it in the last 1024 bytes. */
const PDF_END = Buffer.from('%%EOF', 'latin1');
const PDF_END_WINDOW = 1024;

const WRONG_TYPE = 'A page must be a photo (JPEG) or a PDF file.';
const TOO_LARGE = 'A page can be up to 5 MB. Take a photo of it instead, or split the file.';

/**
 * Where a client's agreement pages are stored: an area of their own inside the account's
 * private photo prefix (`storageKeys.accountPrefixes`), which account deletion purges and
 * checks. Nothing else is under it, so deleting everything under it deletes the agreement.
 */
export function agreementPrefix(accountId: string, clientId: string): string {
  return `photos/${accountId}/agreements/${clientId}/`;
}

/** A new page's key: private, under an unguessable name. */
function agreementPageKey(
  accountId: string,
  clientId: string,
  contentType: ClientAgreementContentType,
): string {
  const extension = contentType === 'application/pdf' ? 'pdf' : 'jpg';
  return `${agreementPrefix(accountId, clientId)}${randomBytes(16).toString('hex')}.${extension}`;
}

/** What a file is, told from its own first bytes; undefined for anything but a JPEG or a PDF. */
export function agreementContentType(bytes: Uint8Array): ClientAgreementContentType | undefined {
  if (JPEG_MAGIC.every((byte, index) => bytes[index] === byte)) return 'image/jpeg';
  if (PDF_MAGIC.every((byte, index) => bytes[index] === byte)) return 'application/pdf';
  return undefined;
}

export interface AgreementFile {
  contentType: ClientAgreementContentType;
  bytes: Uint8Array;
}

/**
 * The file of an upload as it is stored, or `422` with a sentence the seller can read. A photo
 * is decoded and encoded again upright, without any metadata (no location, no capture time);
 * a PDF is kept as it is. Neither is read for what it says.
 */
export async function agreementFile(dataBase64: string): Promise<AgreementFile> {
  if (dataBase64.length % 4 !== 0 || !BASE64.test(dataBase64)) {
    throw invalidFile('is not base64', 'This file could not be read. Add it again.');
  }
  const uploaded = new Uint8Array(Buffer.from(dataBase64, 'base64'));
  if (uploaded.byteLength > MAX_AGREEMENT_PAGE_BYTES) throw invalidFile('is too large', TOO_LARGE);
  const contentType = agreementContentType(uploaded);
  switch (contentType) {
    case undefined:
      throw invalidFile('is not a JPEG photo or a PDF file', WRONG_TYPE);
    case 'application/pdf': {
      const end = Buffer.from(uploaded.subarray(Math.max(0, uploaded.byteLength - PDF_END_WINDOW)));
      if (!end.includes(PDF_END)) {
        throw invalidFile('is not a whole PDF file', 'This PDF file is not whole. Add it again.');
      }
      return { contentType, bytes: uploaded };
    }
    case 'image/jpeg': {
      let bytes: Uint8Array;
      try {
        bytes = (await processImage(uploaded)).derivatives.original.bytes;
      } catch (error) {
        if (error instanceof UnusableImageError) {
          throw invalidFile(
            'is not a usable photo',
            error.code === 'too_large'
              ? 'This photo is too large. Take it again, or choose a smaller one.'
              : 'This photo could not be read. Take it again.',
          );
        }
        throw error;
      }
      if (bytes.byteLength > MAX_AGREEMENT_PAGE_BYTES) throw invalidFile('is too large', TOO_LARGE);
      return { contentType, bytes };
    }
  }
}

function invalidFile(fieldMessage: string, message: string): ApiError {
  return validationFailed([{ field: 'dataBase64', message: fieldMessage }], message);
}

export function agreementPageView(row: AgreementPageRow): ClientAgreementPage {
  return {
    id: row.id,
    contentType: row.content_type,
    byteSize: row.byte_size,
    sha256: row.sha256,
    createdAt: row.created_at.toISOString(),
  };
}

export function agreementView(pages: readonly AgreementPageRow[]): ClientAgreement {
  return { pages: pages.map(agreementPageView) };
}

/** The agreement's pages, in order. A page uploaded and not saved yet is not one of them. */
export async function agreementPageRows(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
): Promise<AgreementPageRow[]> {
  return db
    .selectFrom('client_agreement_page')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .where('position', 'is not', null)
    .orderBy('position')
    .execute();
}

/** One page of the client, saved or not. */
export async function findAgreementPage(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
  pageId: string,
): Promise<AgreementPageRow | undefined> {
  return db
    .selectFrom('client_agreement_page')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .where('id', '=', pageId)
    .executeTakeFirst();
}

/**
 * Stores an uploaded page's file and records it, not yet part of the agreement. The caller
 * holds the client's row lock. Also takes away what earlier uploads left behind: the account's
 * unsaved pages older than `UNSAVED_PAGE_TTL_MS`, and this client's unsaved pages beyond the
 * newest `MAX_AGREEMENT_PAGES`; their files go once the rows are deleted.
 */
export async function storeAgreementPage(
  trx: DbTransaction,
  storage: ObjectStorage,
  tenant: Tenant,
  clientId: string,
  file: AgreementFile,
  options: { now: Date; log: FastifyBaseLogger },
): Promise<AgreementPageRow> {
  const key = agreementPageKey(tenant.accountId, clientId, file.contentType);
  await storage.put(key, file.bytes, {
    contentType: file.contentType,
    cacheControl: PRIVATE_CACHE_CONTROL,
  });
  let row: AgreementPageRow;
  let leftBehind: string[];
  try {
    row = await trx
      .insertInto('client_agreement_page')
      .values({
        account_id: tenant.accountId,
        client_id: clientId,
        content_type: file.contentType,
        byte_size: file.bytes.byteLength,
        sha256: sha256Hex(file.bytes),
        storage_key: key,
        created_at: options.now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    leftBehind = await deleteUnsavedLeftBehind(trx, tenant, clientId, options.now);
  } catch (error) {
    // No row names the object: take it away again.
    await deleteAgreementFiles(storage, [key], options.log);
    throw error;
  }
  await deleteAgreementFiles(storage, leftBehind, options.log);
  return row;
}

async function deleteUnsavedLeftBehind(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
  now: Date,
): Promise<string[]> {
  const expired = await trx
    .deleteFrom('client_agreement_page')
    .where('account_id', '=', tenant.accountId)
    .where('position', 'is', null)
    .where('created_at', '<', new Date(now.getTime() - UNSAVED_PAGE_TTL_MS))
    .returning('storage_key')
    .execute();
  const unsaved = await trx
    .selectFrom('client_agreement_page')
    .select('id')
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .where('position', 'is', null)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .offset(MAX_AGREEMENT_PAGES)
    .execute();
  const crowded =
    unsaved.length === 0
      ? []
      : await trx
          .deleteFrom('client_agreement_page')
          .where('account_id', '=', tenant.accountId)
          .where(
            'id',
            'in',
            unsaved.map((page) => page.id),
          )
          .returning('storage_key')
          .execute();
  return [...expired, ...crowded].map((page) => page.storage_key);
}

export interface ReplacedAgreement {
  pages: AgreementPageRow[];
  /** The files of the pages that are no longer the client's; delete them after the commit. */
  removedKeys: string[];
}

/**
 * Makes the named pages the client's agreement, in the order named, and deletes the rows of
 * every other page of the client. The caller holds the client's row lock. A page that is not
 * this client's, or whose file is gone, is `422`.
 */
export async function replaceAgreement(
  trx: DbTransaction,
  storage: ObjectStorage,
  tenant: Tenant,
  clientId: string,
  pageIds: readonly string[],
): Promise<ReplacedAgreement> {
  const all = await trx
    .selectFrom('client_agreement_page')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .orderBy('id')
    .forUpdate()
    .execute();
  const byId = new Map(all.map((page) => [page.id, page]));
  const stored = await Promise.all(
    pageIds.map(async (pageId) => {
      const page = byId.get(pageId);
      if (page === undefined) return false;
      return (await storage.head(page.storage_key))?.byteSize === page.byte_size;
    }),
  );
  const missing = pageIds.flatMap((_, index) =>
    stored[index] === true
      ? []
      : [
          {
            field: `pageIds.${String(index)}`,
            message: "is not a page of this client's agreement",
          },
        ],
  );
  if (missing.length > 0) {
    throw validationFailed(missing, 'A page of this agreement is no longer there. Add it again.');
  }
  // Every place is given up first, so no two pages hold one place on the way.
  await trx
    .updateTable('client_agreement_page')
    .set({ position: null })
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .where('position', 'is not', null)
    .execute();
  for (const [index, pageId] of pageIds.entries()) {
    await trx
      .updateTable('client_agreement_page')
      .set({ position: index + 1 })
      .where('account_id', '=', tenant.accountId)
      .where('id', '=', pageId)
      .execute();
  }
  const kept = new Set(pageIds);
  const removed = all.filter((page) => !kept.has(page.id));
  if (removed.length > 0) {
    await trx
      .deleteFrom('client_agreement_page')
      .where('account_id', '=', tenant.accountId)
      .where(
        'id',
        'in',
        removed.map((page) => page.id),
      )
      .execute();
  }
  return {
    pages: await agreementPageRows(trx, tenant, clientId),
    removedKeys: removed.map((page) => page.storage_key),
  };
}

/**
 * Deletes every file of a client's agreement, the ones no row names included, and reads
 * storage back: it throws while any is left, so the caller's transaction rolls back and
 * nothing is shown as removed before it is. Call it holding the client's row lock, before the
 * rows are deleted for good.
 */
export async function purgeAgreementFiles(
  storage: ObjectStorage,
  tenant: Tenant,
  clientId: string,
): Promise<void> {
  const { remaining } = await purgeObjects(storage, {
    keys: [],
    prefixes: [agreementPrefix(tenant.accountId, clientId)],
  });
  if (remaining.length > 0) {
    throw new Error(
      `${String(remaining.length)} stored object(s) of a client agreement could not be deleted`,
    );
  }
}

/** Deletes the rows of every page of the client, saved or not. */
export async function deleteAgreementRows(
  trx: DbTransaction,
  tenant: Tenant,
  clientId: string,
): Promise<void> {
  await trx
    .deleteFrom('client_agreement_page')
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .execute();
}

/**
 * Deletes the files of pages whose rows are already deleted. A failure is logged as a count,
 * not returned: the pages are gone for the seller either way, and a file left behind is
 * deleted when the agreement is removed, with the client, or with the account.
 */
export async function deleteAgreementFiles(
  storage: ObjectStorage,
  keys: readonly string[],
  log: FastifyBaseLogger,
): Promise<void> {
  const results = await Promise.allSettled(keys.map((key) => storage.delete(key)));
  const failed = results.filter((result) => result.status === 'rejected').length;
  if (failed > 0) {
    log.warn({ failed }, 'could not delete some stored objects of removed agreement pages');
  }
}
