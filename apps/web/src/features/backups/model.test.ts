// @vitest-environment node
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { unreachable } from '../../api/problem.ts';

import {
  DestinationCancelledError,
  NeedsClickError,
  type BackupDestination,
} from './destination.ts';
import { BackupModel, type BackupPhase } from './model.ts';
import { PhotoUnreachableError, type Backup, type BackupSource } from './source.ts';
import { MemoryFile, readZip } from './testing/zips.ts';

const PASSWORD = 'correct horse 9';
const PHOTO = Uint8Array.from({ length: 400 }, (_, at) => at % 97);

const BACKUP: Backup = {
  fileName: 'Listora full backup 2026-12-13.zip',
  madeOn: '2026-12-13',
  files: [{ name: 'Read me.txt', content: 'The backup.\r\n', rowCount: 0 }],
  photos: [
    {
      path: 'Photos/Client 1/JR044/1.jpg',
      url: 'https://photos.listora.test/public/1.jpg',
      byteSize: PHOTO.byteLength,
      sha256: createHash('sha256').update(PHOTO).digest('hex'),
    },
  ],
  photoCount: 1,
  agreementPages: [],
};

function source(overrides: Partial<BackupSource> = {}): BackupSource {
  return {
    contents: (kind) =>
      Promise.resolve(
        kind === 'small'
          ? { ...BACKUP, fileName: 'Listora records 2026-12-13.zip', photos: [], photoCount: 0 }
          : BACKUP,
      ),
    photo: () => Promise.resolve(PHOTO),
    agreementPage: () => Promise.resolve(undefined),
    ...overrides,
  };
}

/** A destination that lives in the test; `opens` says what each `open` does, in turn. */
function destination(
  opens: readonly ('file' | Error)[] = ['file'],
  options: { readonly ready?: boolean; readonly free?: number } = {},
) {
  const files: MemoryFile[] = [];
  const names: string[] = [];
  let cleared = 0;
  let turn = 0;
  const made: BackupDestination = {
    kind: 'downloads',
    open(name) {
      names.push(name);
      const next = opens[Math.min(turn, opens.length - 1)];
      turn += 1;
      if (next instanceof Error) return Promise.reject(next);
      const file = new MemoryFile();
      files.push(file);
      return Promise.resolve(file);
    },
    ready: () => Promise.resolve(options.ready ?? true),
    clear: () => {
      cleared += 1;
      return Promise.resolve();
    },
    freeSpace: () => Promise.resolve(options.free),
  };
  return { made, files, names, cleared: () => cleared };
}

/** Every phase a backup went through, in order, without repeats. */
function watch(model: BackupModel, kind: 'small' | 'full'): string[] {
  const seen: string[] = [];
  const note = (): void => {
    const phase: BackupPhase = model.getState()[kind];
    const word = phase.status === 'working' ? `working:${phase.progress.step}` : phase.status;
    if (seen.at(-1) !== word) seen.push(word);
  };
  model.subscribe(note);
  return seen;
}

const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

describe('the Backup screen’s model', () => {
  it('makes the small backup and hands it to Downloads under the server’s name', async () => {
    const saved: { file: Blob; name: string }[] = [];
    const model = new BackupModel({
      source: source(),
      destination: undefined,
      save: (file, name) => saved.push({ file, name }),
    });
    const seen = watch(model, 'small');
    await model.makeSmall();
    expect(seen).toEqual(['working:reading', 'working:writing', 'ready']);
    expect(saved.map((one) => one.name)).toEqual(['Listora records 2026-12-13.zip']);
    const zip = new Uint8Array((await saved[0]?.file.arrayBuffer()) ?? new ArrayBuffer(0));
    expect([...(await readZip(zip)).keys()]).toEqual(['Read me.txt']);
    expect(model.getState().small).toEqual({
      status: 'ready',
      built: {
        kind: 'small',
        fileName: 'Listora records 2026-12-13.zip',
        byteCount: zip.byteLength,
        photoCount: 0,
        photosLeftOut: 0,
        savedTo: 'downloads',
      },
    });
    // No full backup in a browser that can write none.
    expect(model.getState().fullSupported).toBe(false);
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({ status: 'idle' });
  });

  it('says the API’s words when the records cannot be read, and can try again', async () => {
    let fails = true;
    const model = new BackupModel({
      source: source({
        contents: (kind) =>
          fails
            ? Promise.reject(unreachable())
            : source().contents(kind, new AbortController().signal),
      }),
      destination: undefined,
      save: () => undefined,
    });
    await model.makeSmall();
    expect(model.getState().small).toEqual({
      status: 'failed',
      message: "Listora can't be reached. Check your internet connection, then try again.",
    });
    fails = false;
    await model.makeSmall();
    expect(model.getState().small.status).toBe('ready');
  });

  it('makes the full backup, locked, into the destination’s file', async () => {
    const { made, files, names } = destination();
    const model = new BackupModel({ source: source(), destination: made });
    await tick();
    expect(model.getState().fullSupported).toBe(true);
    const seen = watch(model, 'full');
    await model.makeFull(PASSWORD);
    expect(seen).toEqual(['working:reading', 'working:photos', 'working:writing', 'ready']);
    expect(names).toEqual([BACKUP.fileName]);
    expect(files[0]?.finished).toBe(true);
    const entries = await readZip(files[0]?.bytes() ?? new Uint8Array(), PASSWORD);
    expect([...entries.keys()]).toEqual(['Read me.txt', 'Photos/Client 1/JR044/1.jpg']);
    expect(model.getState().full).toMatchObject({
      status: 'ready',
      built: { kind: 'full', fileName: BACKUP.fileName, photoCount: 1, savedTo: 'downloads' },
    });
  });

  it('waits for a click when the browser wants one before it asks where to save', async () => {
    const { made, files } = destination([new NeedsClickError(), 'file']);
    const model = new BackupModel({ source: source(), destination: made });
    const seen = watch(model, 'full');
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({ status: 'choosing' });
    expect(files).toEqual([]);
    // A second "Make it" while it waits does nothing.
    await model.makeFull('another password');
    await model.chooseWhereToSave();
    expect(seen).toEqual([
      'working:reading',
      'choosing',
      'working:photos',
      'working:writing',
      'ready',
    ]);
    // Locked with the password she typed, which was kept only for the wait.
    await expect(readZip(files[0]?.bytes() ?? new Uint8Array(), PASSWORD)).resolves.toBeDefined();
    await model.chooseWhereToSave();
    expect(files.length).toBe(1);
  });

  it('is stopped when she closes the question of where to save', async () => {
    const { made } = destination([new DestinationCancelledError()]);
    const model = new BackupModel({ source: source(), destination: made });
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({ status: 'failed', message: 'The backup was stopped.' });
  });

  it('says how much room it needs before writing anything', async () => {
    const { made, files } = destination(['file'], { free: 1000 });
    const model = new BackupModel({ source: source(), destination: made });
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({
      status: 'failed',
      message:
        'This backup needs about 50 MB of free space on this computer. Free some space and try again.',
    });
    expect(files[0]?.discarded).toBe(true);
  });

  it('leaves nothing behind when a photo is out of reach', async () => {
    const { made, files } = destination();
    const model = new BackupModel({
      source: source({ photo: () => Promise.reject(new PhotoUnreachableError()) }),
      destination: made,
    });
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({
      status: 'failed',
      message: "Couldn't get all your photos. Check your connection and try again.",
    });
    expect(files[0]).toMatchObject({ discarded: true, finished: false });
  });

  it('can be stopped while it is made, and then leaves nothing behind', async () => {
    const { made, files } = destination();
    let release: (bytes: Uint8Array<ArrayBuffer>) => void = () => undefined;
    const model = new BackupModel({
      source: source({ photo: () => new Promise((done) => (release = done)) }),
      destination: made,
    });
    const making = model.makeFull(PASSWORD);
    await tick();
    await tick();
    expect(model.getState().full).toMatchObject({ status: 'working' });
    model.stop('full');
    expect(model.getState().full).toEqual({ status: 'failed', message: 'The backup was stopped.' });
    release(PHOTO);
    await making;
    expect(model.getState().full).toEqual({ status: 'failed', message: 'The backup was stopped.' });
    expect(files[0]).toMatchObject({ discarded: true, finished: false });
  });

  it('when the sign-in ends: stops, forgets the password, and clears the private file area', async () => {
    const { made, files, cleared } = destination([new NeedsClickError(), 'file']);
    const model = new BackupModel({ source: source(), destination: made });
    await tick();
    expect(cleared()).toBe(1);
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({ status: 'choosing' });
    model.reset();
    expect(model.getState()).toEqual({
      small: { status: 'idle' },
      full: { status: 'idle' },
      fullSupported: true,
    });
    expect(cleared()).toBe(2);
    // The click that was waited for now does nothing: no password is left to lock with.
    await model.chooseWhereToSave();
    expect(files).toEqual([]);
  });

  it('finds out that a private window can write no full backup', async () => {
    const { made, cleared } = destination(['file'], { ready: false });
    const model = new BackupModel({ source: source(), destination: made });
    await tick();
    expect(model.getState().fullSupported).toBe(false);
    expect(cleared()).toBe(0);
    await model.makeFull(PASSWORD);
    expect(model.getState().full).toEqual({ status: 'idle' });
  });
});
