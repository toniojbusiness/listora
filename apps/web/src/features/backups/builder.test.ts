// @vitest-environment node
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { ApiProblem, unreachable } from '../../api/problem.ts';

import {
  BackupFailure,
  buildFullBackup,
  buildSmallBackup,
  PHOTOS_AT_ONCE,
  readBackup,
  type BackupProgress,
} from './builder.ts';
import {
  PhotoUnreachableError,
  type Backup,
  type BackupAgreementPage,
  type BackupPhoto,
  type BackupSource,
} from './source.ts';
import { MemoryFile, readZip, text } from './testing/zips.ts';

const PASSWORD = 'correct horse 9';
const NOW = () => new Date('2026-12-13T15:04:06Z');

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function photoBytes(index: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length: 300 + index }, (_, at) => (at * (index + 3)) % 251);
}

function photo(index: number): BackupPhoto {
  const bytes = photoBytes(index);
  return {
    path: `Photos/Client 1/JR00${String(index)}/1.jpg`,
    url: `https://photos.listora.test/public/${String(index)}.jpg`,
    byteSize: bytes.byteLength,
    sha256: sha256(bytes),
  };
}

const PAGE_BYTES = Uint8Array.from({ length: 900 }, (_, at) => at % 199);
const PAGE: BackupAgreementPage = {
  path: 'Agreements/Client 1/Page 1.pdf',
  clientId: 'client-1',
  pageId: 'page-1',
  byteSize: PAGE_BYTES.byteLength,
  sha256: sha256(PAGE_BYTES),
};

function contents(photoCount: number, pages: readonly BackupAgreementPage[] = [PAGE]): Backup {
  return {
    fileName: 'Listora full backup 2026-12-13.zip',
    madeOn: '2026-12-13',
    files: [
      { name: 'Read me.txt', content: 'The full backup.\r\n', rowCount: 0 },
      {
        name: 'Clients.csv',
        content: '\uFEFFClient,Client name\r\nClient 1,Invented Name\r\n',
        rowCount: 1,
      },
    ],
    photos: Array.from({ length: photoCount }, (_, index) => photo(index)),
    photoCount,
    agreementPages: [...pages],
  };
}

interface FakeSource extends BackupSource {
  /** The most photos that were being fetched at one moment. */
  mostAtOnce: number;
  /** The photos asked for, by address, in order. */
  readonly asked: string[];
  pagesRead: number;
}

/** A source that lives in the test. `photos` says what each photo's address answers. */
function fakeSource(
  backup: Backup,
  photos: (photo: BackupPhoto, index: number) => Uint8Array<ArrayBuffer> | undefined | Error = (
    _photo,
    index,
  ) => photoBytes(index),
  page: () => Uint8Array<ArrayBuffer> | undefined | Error = () => PAGE_BYTES,
): FakeSource {
  let fetching = 0;
  const source: FakeSource = {
    mostAtOnce: 0,
    asked: [],
    pagesRead: 0,
    contents: () => Promise.resolve(backup),
    async photo(asked, signal) {
      source.asked.push(asked.url);
      fetching += 1;
      source.mostAtOnce = Math.max(source.mostAtOnce, fetching);
      // Later photos answer sooner, so order is the builder's doing, not the network's.
      const index = backup.photos.indexOf(asked);
      await new Promise((done) => setTimeout(done, Math.max(1, 12 - index)));
      fetching -= 1;
      signal.throwIfAborted();
      const answer = photos(asked, index);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    agreementPage(_page, signal) {
      source.pagesRead += 1;
      signal.throwIfAborted();
      const answer = page();
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return source;
}

function options(source: BackupSource, signal = new AbortController().signal) {
  const seen: BackupProgress[] = [];
  return {
    seen,
    options: {
      source,
      signal,
      now: NOW,
      progress: (progress: BackupProgress) => seen.push(progress),
    },
  };
}

describe('the full backup', () => {
  it('holds the sheets, every photo in the server’s order, and the signed agreements, locked', async () => {
    const backup = contents(9);
    const source = fakeSource(backup);
    const file = new MemoryFile();
    const { seen, options: build } = options(source);

    const built = await buildFullBackup(backup, PASSWORD, file, 'downloads', build);

    expect(built).toEqual({
      kind: 'full',
      byteCount: file.bytes().byteLength,
      photoCount: 9,
      photosLeftOut: 0,
      savedTo: 'downloads',
    });
    expect(file.finished).toBe(true);
    expect(file.discarded).toBe(false);
    const entries = await readZip(file.bytes(), PASSWORD);
    expect([...entries.keys()]).toEqual([
      'Read me.txt',
      'Clients.csv',
      ...backup.photos.map((one) => one.path),
      PAGE.path,
    ]);
    expect(text(entries.get('Clients.csv')?.bytes ?? new Uint8Array())).toBe(
      backup.files[1]?.content,
    );
    for (const [index, one] of backup.photos.entries()) {
      expect(entries.get(one.path)?.bytes).toEqual(photoBytes(index));
      expect(entries.get(one.path)?.entry.encrypted).toBe(true);
    }
    expect(entries.get(PAGE.path)?.bytes).toEqual(PAGE_BYTES);
    await expect(readZip(file.bytes(), 'not the password')).rejects.toThrow();
    // A locked zip shows names only.
    expect(Buffer.from(file.bytes()).toString('latin1')).not.toContain('Invented Name');

    expect(source.mostAtOnce).toBe(PHOTOS_AT_ONCE);
    expect(seen[0]).toEqual({ step: 'photos', done: 0, total: 9 });
    expect(seen.filter((one) => one.step === 'photos').at(-1)).toEqual({
      step: 'photos',
      done: 9,
      total: 9,
    });
    expect(seen.at(-1)).toEqual({ step: 'writing' });
  });

  it('leaves out a photo deleted meanwhile, and one that is not the file named, and says which', async () => {
    const backup = contents(4);
    const source = fakeSource(backup, (_photo, index) => {
      if (index === 1) return undefined;
      if (index === 2) return Uint8Array.of(1, 2, 3);
      return photoBytes(index);
    });
    const file = new MemoryFile();

    const built = await buildFullBackup(backup, PASSWORD, file, 'chosen', options(source).options);

    expect(built).toMatchObject({ photoCount: 2, photosLeftOut: 2, savedTo: 'chosen' });
    const entries = await readZip(file.bytes(), PASSWORD);
    expect([...entries.keys()]).toEqual([
      'Read me.txt',
      'Clients.csv',
      backup.photos[0]?.path,
      backup.photos[3]?.path,
      'Photos left out.txt',
      PAGE.path,
    ]);
    expect(text(entries.get('Photos left out.txt')?.bytes ?? new Uint8Array())).toBe(
      '2 photos were deleted while this backup was being made, so they are not in it:\r\n\r\n' +
        `${backup.photos[1]?.path ?? ''}\r\n${backup.photos[2]?.path ?? ''}\r\n`,
    );
  });

  it('stops at a photo out of reach, with nothing half-made left behind', async () => {
    const backup = contents(12);
    const source = fakeSource(backup, (_photo, index) =>
      index === 5 ? new PhotoUnreachableError() : photoBytes(index),
    );
    const file = new MemoryFile();

    const failure = await buildFullBackup(
      backup,
      PASSWORD,
      file,
      'downloads',
      options(source).options,
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BackupFailure);
    expect((failure as BackupFailure).reason).toBe('photosUnreachable');
    expect((failure as BackupFailure).message).toBe(
      "Couldn't get all your photos. Check your connection and try again.",
    );
    expect(file.discarded).toBe(true);
    expect(file.finished).toBe(false);
    expect(file.bytes().byteLength).toBe(0);
    // The photos after the one that failed were never asked for.
    expect(source.asked.length).toBeLessThan(12);
    expect(source.pagesRead).toBe(0);
  });

  it('leaves out a page of a signed agreement removed meanwhile, and says which', async () => {
    const backup = contents(1);
    const file = new MemoryFile();
    await buildFullBackup(
      backup,
      PASSWORD,
      file,
      'downloads',
      options(fakeSource(backup, undefined, () => undefined)).options,
    );
    const entries = await readZip(file.bytes(), PASSWORD);
    expect([...entries.keys()]).toEqual([
      'Read me.txt',
      'Clients.csv',
      backup.photos[0]?.path,
      'Agreements left out.txt',
    ]);
    expect(text(entries.get('Agreements left out.txt')?.bytes ?? new Uint8Array())).toBe(
      '1 page of a signed agreement was removed while this backup was being made, so it is not in it:\r\n\r\n' +
        `${PAGE.path}\r\n`,
    );
  });

  it('stops at a signed agreement out of reach, with nothing left behind', async () => {
    const backup = contents(1);
    const file = new MemoryFile();
    const failure = await buildFullBackup(
      backup,
      PASSWORD,
      file,
      'downloads',
      options(fakeSource(backup, undefined, () => unreachable())).options,
    ).catch((error: unknown) => error);
    expect((failure as BackupFailure).reason).toBe('agreementsUnreachable');
    expect((failure as BackupFailure).message).toBe(
      "Couldn't get your clients' signed agreements. Check your connection and try again.",
    );
    expect(file.discarded).toBe(true);
  });

  it('stopped by her, leaves nothing behind and says it was stopped', async () => {
    const backup = contents(8);
    const stop = new AbortController();
    const source = fakeSource(backup, (_photo, index) => {
      if (index === 2) stop.abort();
      return photoBytes(index);
    });
    const file = new MemoryFile();
    const failure = await buildFullBackup(
      backup,
      PASSWORD,
      file,
      'downloads',
      options(source, stop.signal).options,
    ).catch((error: unknown) => error);
    expect((failure as BackupFailure).reason).toBe('cancelled');
    expect((failure as BackupFailure).message).toBe('The backup was stopped.');
    expect(file.discarded).toBe(true);
  });

  it('says how much room it needs when the computer is full', async () => {
    const backup = contents(2);
    const file = new MemoryFile();
    file.full = true;
    const failure = await buildFullBackup(
      backup,
      PASSWORD,
      file,
      'downloads',
      options(fakeSource(backup)).options,
    ).catch((error: unknown) => error);
    expect((failure as BackupFailure).reason).toBe('noSpace');
    expect((failure as BackupFailure).message).toBe(
      'This backup needs about 50 MB of free space on this computer. Free some space and try again.',
    );
    expect(file.discarded).toBe(true);
  });

  it('never has the password in a failure', async () => {
    const backup = contents(1);
    const failure = await buildFullBackup(
      backup,
      PASSWORD,
      new MemoryFile(),
      'downloads',
      options(fakeSource(backup, () => new Error(`boom ${PASSWORD}`))).options,
    ).catch((error: unknown) => error);
    expect((failure as BackupFailure).message).toBe(
      "The backup file couldn't be written on this computer. Try again.",
    );
  });
});

describe('the small backup', () => {
  it('is a plain zip of the sheets, and takes no photo or page even if one were listed', async () => {
    const backup = { ...contents(2), fileName: 'Listora records 2026-12-13.zip' };
    const source = fakeSource(backup);
    const { zip, built } = await buildSmallBackup(backup, options(source).options);
    expect(built).toEqual({
      kind: 'small',
      byteCount: zip.size,
      photoCount: 0,
      photosLeftOut: 0,
      savedTo: 'downloads',
    });
    expect(zip.type).toBe('application/zip');
    const entries = await readZip(new Uint8Array(await zip.arrayBuffer()));
    expect([...entries.keys()]).toEqual(['Read me.txt', 'Clients.csv']);
    expect(entries.get('Clients.csv')?.entry.encrypted).toBe(false);
    expect(source.asked).toEqual([]);
    expect(source.pagesRead).toBe(0);
  });
});

describe('reading a backup', () => {
  it('says the API’s own words when it fails', async () => {
    const source: BackupSource = {
      ...fakeSource(contents(0)),
      contents: () =>
        Promise.reject(
          new ApiProblem({
            status: 422,
            code: 'validation_failed',
            message: 'That time zone is not one Listora knows.',
          }),
        ),
    };
    const { seen, options: read } = options(source);
    const failure = await readBackup('full', read).catch((error: unknown) => error);
    expect((failure as BackupFailure).reason).toBe('api');
    expect((failure as BackupFailure).message).toBe('That time zone is not one Listora knows.');
    expect(seen).toEqual([{ step: 'reading' }]);
  });
});
