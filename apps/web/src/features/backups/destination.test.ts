import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  backupFileName,
  DestinationCancelledError,
  fullBackupDestination,
  isOutOfSpace,
  NeedsClickError,
  PRIVATE_FOLDER,
  type DestinationWindow,
} from './destination.ts';

/** A file handle that lives in the test, and says what was done with it. */
function fakeHandle(name: string) {
  const state = { name, written: [] as number[], closed: false, aborted: false, removed: false };
  const handle = {
    kind: 'file',
    name,
    createWritable: () =>
      Promise.resolve({
        getWriter: () => ({
          write: (chunk: Uint8Array) => {
            state.written.push(...chunk);
            return Promise.resolve();
          },
          close: () => {
            state.closed = true;
            return Promise.resolve();
          },
          abort: () => {
            state.aborted = true;
            return Promise.resolve();
          },
        }),
      }),
    getFile: () => Promise.resolve(new File([Uint8Array.from(state.written)], name)),
    remove: () => {
      state.removed = true;
      return Promise.resolve();
    },
  };
  return { state, handle: handle as unknown as FileSystemFileHandle };
}

/** The browser's private file area, in the test: one folder deep, as the backup uses it. */
function fakeStorage(options: { readonly opens?: boolean } = {}) {
  const folders = new Map<string, Map<string, ReturnType<typeof fakeHandle>>>();
  const root = {
    getDirectoryHandle: (name: string) => {
      const files = folders.get(name) ?? new Map<string, ReturnType<typeof fakeHandle>>();
      folders.set(name, files);
      return Promise.resolve({
        getFileHandle: (fileName: string) => {
          const file = files.get(fileName) ?? fakeHandle(fileName);
          files.set(fileName, file);
          return Promise.resolve(file.handle);
        },
      });
    },
    removeEntry: (name: string) => {
      if (!folders.delete(name)) return Promise.reject(new DOMException('gone', 'NotFoundError'));
      return Promise.resolve();
    },
  };
  return {
    folders,
    storage: {
      getDirectory: () =>
        options.opens === false
          ? Promise.reject(new DOMException('no file area', 'UnknownError'))
          : Promise.resolve(root as unknown as FileSystemDirectoryHandle),
      estimate: () => Promise.resolve({ quota: 1000, usage: 400 }),
    },
  };
}

const NAME = 'Listora full backup 2026-12-13.zip';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a backup’s file name', () => {
  it('is the server’s, without any folder, always ending in .zip', () => {
    expect(backupFileName(NAME)).toBe(NAME);
    expect(backupFileName('../../etc/Listora records.ZIP')).toBe('Listora records.ZIP');
    expect(backupFileName('C:\\Users\\her\\Listora records')).toBe('Listora records.zip');
    expect(backupFileName('  ..  ')).toBe('Listora backup.zip');
    expect(backupFileName('a<b>:"c|d?*.zip')).toBe('abcd.zip');
  });
});

describe('where the browser asks where to save', () => {
  function scope(pick: DestinationWindow['showSaveFilePicker']): DestinationWindow {
    return { showSaveFilePicker: pick, navigator: { storage: fakeStorage().storage } };
  }

  it('writes straight into the file she picked, and is whole only when finished', async () => {
    const picked = fakeHandle(NAME);
    const asked: unknown[] = [];
    const destination = fullBackupDestination(
      scope((options) => {
        asked.push(options);
        return Promise.resolve(picked.handle);
      }),
    );
    expect(destination?.kind).toBe('chosen');
    expect(await destination?.ready()).toBe(true);
    const file = await destination?.open(`folder/${NAME}`);
    expect(asked).toEqual([
      {
        suggestedName: NAME,
        types: [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }],
      },
    ]);
    await file?.write(Uint8Array.of(1, 2));
    await file?.write(Uint8Array.of(3));
    expect(picked.state.closed).toBe(false);
    expect(await file?.finish()).toEqual({ byteCount: 3 });
    expect(picked.state).toMatchObject({ closed: true, aborted: false, removed: false });
  });

  it('removes the file she picked when the backup stops', async () => {
    const picked = fakeHandle(NAME);
    const file = await fullBackupDestination(scope(() => Promise.resolve(picked.handle)))?.open(
      NAME,
    );
    await file?.write(Uint8Array.of(1));
    await file?.discard();
    expect(picked.state).toMatchObject({ closed: false, aborted: true, removed: true });
  });

  it('tells a closed question from a click that was too long ago', async () => {
    const closed = fullBackupDestination(
      scope(() => Promise.reject(new DOMException('closed', 'AbortError'))),
    );
    await expect(closed?.open(NAME)).rejects.toBeInstanceOf(DestinationCancelledError);
    for (const name of ['SecurityError', 'NotAllowedError']) {
      const late = fullBackupDestination(
        scope(() => Promise.reject(new DOMException('needs a click', name))),
      );
      await expect(late?.open(NAME)).rejects.toBeInstanceOf(NeedsClickError);
    }
  });
});

describe('where the browser cannot ask', () => {
  function stubFileHandles(): void {
    vi.stubGlobal('FileSystemFileHandle', { prototype: { createWritable: () => undefined } });
  }

  it('writes into the browser’s private file area, then hands the whole file to Downloads', async () => {
    stubFileHandles();
    const saved: { file: Blob; name: string }[] = [];
    vi.stubGlobal('URL', {
      createObjectURL: (file: Blob) => {
        saved.push({ file, name: '' });
        return 'blob:test';
      },
      revokeObjectURL: () => undefined,
    });
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    const { storage, folders } = fakeStorage();
    // What an earlier backup left.
    folders.set(PRIVATE_FOLDER, new Map([['old.zip', fakeHandle('old.zip')]]));
    const destination = fullBackupDestination({ navigator: { storage } });
    expect(destination?.kind).toBe('downloads');
    expect(await destination?.ready()).toBe(true);
    expect(await destination?.freeSpace()).toBe(600);

    const file = await destination?.open(NAME);
    expect([...(folders.get(PRIVATE_FOLDER)?.keys() ?? [])]).toEqual([NAME]);
    await file?.write(Uint8Array.of(1, 2, 3, 4));
    expect(clicked).toEqual([]);
    expect(await file?.finish()).toEqual({ byteCount: 4 });
    expect(clicked).toEqual([NAME]);
    expect(saved[0]?.file.size).toBe(4);

    await destination?.clear();
    expect(folders.has(PRIVATE_FOLDER)).toBe(false);
    // Nothing there is nothing to remove.
    await expect(destination?.clear()).resolves.toBeUndefined();
    click.mockRestore();
  });

  it('leaves nothing in the private file area when the backup stops', async () => {
    stubFileHandles();
    const { storage, folders } = fakeStorage();
    const file = await fullBackupDestination({ navigator: { storage } })?.open(NAME);
    await file?.write(Uint8Array.of(1));
    await file?.discard();
    expect(folders.size).toBe(0);
  });

  it('is not ready in a private window, whose file area does not open', async () => {
    stubFileHandles();
    const destination = fullBackupDestination({
      navigator: { storage: fakeStorage({ opens: false }).storage },
    });
    expect(await destination?.ready()).toBe(false);
  });

  it('has no destination in a browser with no file area at all', () => {
    expect(fullBackupDestination({ navigator: {} })).toBeUndefined();
    vi.stubGlobal('FileSystemFileHandle', { prototype: {} });
    expect(
      fullBackupDestination({ navigator: { storage: fakeStorage().storage } }),
    ).toBeUndefined();
  });
});

it('knows a full disk by its name', () => {
  expect(isOutOfSpace(new DOMException('full', 'QuotaExceededError'))).toBe(true);
  expect(isOutOfSpace(new Error('other'))).toBe(false);
});
