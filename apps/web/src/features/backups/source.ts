// What a backup is made from (docs/features/backups.md): the server writes a backup's files and
// names its photos and the pages of the clients' signed agreements; this reads them. An
// interface, so the builder's tests run against a source that lives in the test.
import type { components } from '@listora/api-contract/types';

import type { ApiClient } from '../../api/client.ts';
import { ApiProblem, unwrap } from '../../api/problem.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';

export type Backup = components['schemas']['Backup'];
export type BackupPhoto = components['schemas']['BackupPhoto'];
export type BackupAgreementPage = components['schemas']['BackupAgreementPage'];

/** Which backup: the small one to email, or the full one to lock and save. */
export type BackupKind = 'small' | 'full';

/**
 * A photo could not be read now. The backup stops and can be made again later: a backup that
 * silently lacked photos would be worse than none.
 */
export class PhotoUnreachableError extends Error {
  constructor() {
    super('A photo could not be reached.');
    this.name = 'PhotoUnreachableError';
  }
}

export interface BackupSource {
  /** The files of a backup, and for the full one its photos and pages. Throws an `ApiProblem`. */
  contents(kind: BackupKind, signal: AbortSignal): Promise<Backup>;
  /**
   * A photo's bytes; undefined when it is no longer there (deleted since the backup was
   * listed). Throws `PhotoUnreachableError` when it cannot be reached now.
   */
  photo(photo: BackupPhoto, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer> | undefined>;
  /**
   * The file of one page of a client's signed agreement, read as the signed-in seller;
   * undefined when the page is no longer there. Throws an `ApiProblem`. The answer goes into the
   * locked zip and nowhere else.
   */
  agreementPage(
    page: BackupAgreementPage,
    signal: AbortSignal,
  ): Promise<Uint8Array<ArrayBuffer> | undefined>;
}

export interface BackupSourceOptions {
  readonly api: ApiClient;
  /** The photo host (`config.json`): the only place a photo is read from. */
  readonly photoBaseUrl: string;
  /** The seller's IANA time zone; days are counted in it, by the server. */
  readonly timeZone?: () => string;
  readonly fetch?: typeof fetch;
}

function unreadable(): ApiProblem {
  return new ApiProblem({
    code: 'unreadable',
    message: 'Listora sent an answer this version of the app cannot read.',
    retryable: true,
  });
}

/** Base64 as bytes; undefined when the text is not base64. */
function bytesOfBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return undefined;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Statuses that say a photo is gone, as on the iPad (`URLSessionPhotoSource`). */
const GONE = new Set([403, 404, 410]);

export function createBackupSource(options: BackupSourceOptions): BackupSource {
  const { api } = options;
  const timeZone = options.timeZone ?? sellerTimeZone;
  const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const photoOrigin = new URL(options.photoBaseUrl).origin;

  return {
    async contents(kind, signal) {
      const query = { timeZone: timeZone() };
      const backup =
        kind === 'small'
          ? unwrap(await api.GET('/v1/backups/small', { params: { query }, signal }))
          : unwrap(await api.GET('/v1/backups/full', { params: { query }, signal }));
      // A photo is read only from the photo host. An answer that names any other place is one
      // this app cannot use, the same as one it cannot decode.
      for (const photo of backup.photos) {
        let origin: string | undefined;
        try {
          origin = new URL(photo.url).origin;
        } catch {
          origin = undefined;
        }
        if (origin !== photoOrigin) throw unreadable();
      }
      return backup;
    },

    async photo(photo, signal) {
      let response: Response;
      try {
        // The photo's own unguessable address, read without the session's token, which it
        // neither needs nor should see.
        response = await send(photo.url, {
          signal,
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
        });
      } catch {
        throw new PhotoUnreachableError();
      }
      if (GONE.has(response.status)) return undefined;
      if (response.status !== 200) throw new PhotoUnreachableError();
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch {
        throw new PhotoUnreachableError();
      }
    },

    async agreementPage(page, signal) {
      const result = await api.GET('/v1/clients/{clientId}/agreement/pages/{agreementPageId}', {
        params: { path: { clientId: page.clientId, agreementPageId: page.pageId } },
        signal,
      });
      if (result.response.status === 404) return undefined;
      const bytes = bytesOfBase64(unwrap(result).dataBase64);
      if (bytes === undefined) throw unreadable();
      return bytes;
    },
  };
}
