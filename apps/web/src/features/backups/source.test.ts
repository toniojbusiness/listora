// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createApiClient } from '../../api/client.ts';
import { ApiProblem } from '../../api/problem.ts';

import { createBackupSource, PhotoUnreachableError, type Backup } from './source.ts';

const API = 'https://api.listora.test';
const PHOTOS = 'https://photos.listora.test';
const signal = new AbortController().signal;

const BACKUP: Backup = {
  fileName: 'Listora full backup 2026-12-13.zip',
  madeOn: '2026-12-13',
  files: [{ name: 'Read me.txt', content: 'The full backup.\r\n', rowCount: 0 }],
  photos: [
    {
      path: 'Photos/Client 1/JR044/1.jpg',
      url: `${PHOTOS}/public/abc/1.jpg`,
      byteSize: 3,
      sha256: 'a'.repeat(64),
    },
  ],
  photoCount: 1,
  agreementPages: [],
};

function source(
  answer: (request: Request) => Response,
  photo: (...args: Parameters<typeof fetch>) => Promise<Response> = () =>
    Promise.resolve(new Response(Uint8Array.of(1, 2, 3))),
) {
  const requests: Request[] = [];
  const photoRequests: Parameters<typeof fetch>[] = [];
  const api = createApiClient({
    baseUrl: API,
    session: {
      bearer: () => Promise.resolve('the-bearer'),
      bearerAfterRefusal: () => Promise.resolve('the-bearer'),
      refused: () => undefined,
    },
    fetch: (request) => {
      requests.push(request);
      return Promise.resolve(answer(request));
    },
  });
  return {
    requests,
    photoRequests,
    source: createBackupSource({
      api,
      photoBaseUrl: PHOTOS,
      timeZone: () => 'America/New_York',
      fetch: (...args) => {
        photoRequests.push(args);
        return photo(...args);
      },
    }),
  };
}

describe('what a backup is made from', () => {
  it('reads each backup from its own operation, in her time zone', async () => {
    const { source: reads, requests } = source(() => Response.json(BACKUP));
    expect(await reads.contents('small', signal)).toEqual(BACKUP);
    expect(await reads.contents('full', signal)).toEqual(BACKUP);
    expect(requests.map((request) => request.url)).toEqual([
      `${API}/v1/backups/small?timeZone=America%2FNew_York`,
      `${API}/v1/backups/full?timeZone=America%2FNew_York`,
    ]);
  });

  it('refuses an answer that names a photo anywhere but the photo host', async () => {
    for (const url of ['https://elsewhere.test/public/1.jpg', 'not an address', `${API}/1.jpg`]) {
      const backup = { ...BACKUP, photos: BACKUP.photos.map((photo) => ({ ...photo, url })) };
      const failure = await source(() => Response.json(backup))
        .source.contents('full', signal)
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ApiProblem);
      expect((failure as ApiProblem).message).toBe(
        'Listora sent an answer this version of the app cannot read.',
      );
    }
  });

  it('reads a photo from its own address, without the session’s token or a cookie', async () => {
    const { source: reads, photoRequests } = source(() => Response.json(BACKUP));
    const [photo] = BACKUP.photos;
    if (photo === undefined) throw new Error('no photo');
    expect(await reads.photo(photo, signal)).toEqual(Uint8Array.of(1, 2, 3));
    expect(photoRequests).toEqual([
      [
        photo.url,
        { signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' },
      ],
    ]);
  });

  it.each([403, 404, 410])('takes a photo answered %i as deleted meanwhile', async (status) => {
    const { source: reads } = source(
      () => Response.json(BACKUP),
      () => Promise.resolve(new Response('', { status })),
    );
    const [photo] = BACKUP.photos;
    if (photo === undefined) throw new Error('no photo');
    expect(await reads.photo(photo, signal)).toBeUndefined();
  });

  it('takes any other answer, and no answer, as a photo out of reach', async () => {
    const [photo] = BACKUP.photos;
    if (photo === undefined) throw new Error('no photo');
    for (const answer of [
      () => Promise.resolve(new Response('', { status: 500 })),
      () => Promise.resolve(new Response('', { status: 204 })),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      const { source: reads } = source(() => Response.json(BACKUP), answer);
      await expect(reads.photo(photo, signal)).rejects.toBeInstanceOf(PhotoUnreachableError);
    }
  });

  it('reads a page of a signed agreement signed in, and takes 404 as removed meanwhile', async () => {
    const page = {
      path: 'Agreements/Client 1/Page 1.pdf',
      clientId: 'client-1',
      pageId: 'page-1',
      byteSize: 3,
      sha256: 'b'.repeat(64),
    };
    const there = source(() =>
      Response.json({
        id: 'page-1',
        contentType: 'application/pdf',
        byteSize: 3,
        sha256: 'b'.repeat(64),
        dataBase64: 'AQID',
      }),
    );
    expect(await there.source.agreementPage(page, signal)).toEqual(Uint8Array.of(1, 2, 3));
    expect(there.requests[0]?.url).toBe(`${API}/v1/clients/client-1/agreement/pages/page-1`);
    expect(there.requests[0]?.headers.get('authorization')).toBe('Bearer the-bearer');

    const gone = source(() =>
      Response.json(
        {
          error: { code: 'not_found', message: 'No such page.', retryable: false, requestId: 'r' },
        },
        { status: 404 },
      ),
    );
    expect(await gone.source.agreementPage(page, signal)).toBeUndefined();

    const down = source(() =>
      Response.json(
        {
          error: {
            code: 'internal',
            message: 'Listora had a problem.',
            retryable: true,
            requestId: 'r',
          },
        },
        { status: 500 },
      ),
    );
    await expect(down.source.agreementPage(page, signal)).rejects.toBeInstanceOf(ApiProblem);
  });
});
