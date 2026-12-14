// Where a backup's zip is written on this computer, as it is made, so that it is never held in
// memory (docs/features/backups.md; a full backup can be several gigabytes):
//
// - `chosen`: straight into a file the seller picks (Chrome, Edge). The browser writes beside
//   the file and puts it in place only when it is whole.
// - `downloads`: into the browser's private file area for this site, then handed to Downloads
//   when it is whole (Safari, Firefox). The private copy is removed afterwards: when the next
//   backup is made, when the Backup page is opened again, when she signs out, and when the tab
//   closes.
//
// Either way a backup that stops half-way leaves nothing behind. A browser with neither (a
// private window of Safari, for one) has no destination, and the screen says to make the full
// backup on the iPad.
import { cleanFileName, saveFile } from '../../frame/download.ts';

import type { ByteSink } from './zip.ts';

/** A backup's file while it is being written. */
export interface OpenBackupFile extends ByteSink {
  /** The zip is whole: puts it in its place and answers its size. */
  finish(): Promise<{ readonly byteCount: number }>;
  /** The backup stopped: removes everything written. Never throws. */
  discard(): Promise<void>;
}

export interface BackupDestination {
  /** `chosen`: a file she picked. `downloads`: the browser's Downloads folder. */
  readonly kind: 'chosen' | 'downloads';
  /**
   * Opens the file to write, under `name` cleaned. For `chosen` this asks where to save, which a
   * browser allows only right after a click: it rejects with `NeedsClickError` when the click
   * was too long ago, and with `DestinationCancelledError` when she closed the question.
   */
  open(name: string): Promise<OpenBackupFile>;
  /**
   * Whether a file can be written here now. A private window has the private file area's
   * functions and refuses to open it, which only asking shows.
   */
  ready(): Promise<boolean>;
  /** Removes what an earlier backup left in the browser's private file area. Never throws. */
  clear(): Promise<void>;
  /** The free space the browser says this site may use, in bytes; undefined when it does not say. */
  freeSpace(): Promise<number | undefined>;
}

/** The browser wants a fresh click before it asks where to save. */
export class NeedsClickError extends Error {
  constructor() {
    super('The browser needs a click before it asks where to save.');
    this.name = 'NeedsClickError';
  }
}

/** She closed the question of where to save. */
export class DestinationCancelledError extends Error {
  constructor() {
    super('Choosing where to save was cancelled.');
    this.name = 'DestinationCancelledError';
  }
}

const FALLBACK_NAME = 'Listora backup.zip';

/** The server's name without any folder, always ending in `.zip` (`BackupBuilder.safeFileName`). */
export function backupFileName(name: string): string {
  const cleaned = cleanFileName(name, FALLBACK_NAME);
  return cleaned.toLowerCase().endsWith('.zip') ? cleaned : `${cleaned}.zip`;
}

// The parts of the File System Access API the browser's types do not have: the save question is
// Chromium's only, and removing a handle is newer than the types.
interface SaveFilePickerOptions {
  readonly suggestedName: string;
  readonly types: readonly {
    readonly description: string;
    readonly accept: Readonly<Record<string, readonly string[]>>;
  }[];
}
type RemovableFileHandle = FileSystemFileHandle & { remove?: () => Promise<void> };
export interface DestinationWindow {
  readonly showSaveFilePicker?:
    ((options: SaveFilePickerOptions) => Promise<FileSystemFileHandle>) | undefined;
  readonly navigator: {
    readonly storage?: Partial<Pick<StorageManager, 'getDirectory' | 'estimate'>> | undefined;
  };
}

/** A thrown thing's name. A browser's own exception is not always an `Error` of this page. */
function errorName(error: unknown): string {
  if (typeof error !== 'object' || error === null) return '';
  const { name } = error as { readonly name?: unknown };
  return typeof name === 'string' ? name : '';
}

/** A file handle's stream as a sink this module can close or throw away. */
async function openHandle(handle: FileSystemFileHandle): Promise<{
  readonly sink: ByteSink;
  close(): Promise<void>;
  abort(): Promise<void>;
}> {
  const writer = (await handle.createWritable()).getWriter();
  return {
    sink: { write: (chunk) => writer.write(chunk) },
    close: () => writer.close(),
    abort: () => writer.abort().catch(() => undefined),
  };
}

function chosenFile(scope: DestinationWindow): BackupDestination | undefined {
  const pick = scope.showSaveFilePicker;
  if (pick === undefined) return undefined;
  return {
    kind: 'chosen',
    async open(name) {
      let handle: RemovableFileHandle;
      try {
        handle = await pick.call(scope, {
          suggestedName: backupFileName(name),
          types: [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }],
        });
      } catch (error) {
        if (errorName(error) === 'AbortError') throw new DestinationCancelledError();
        if (errorName(error) === 'SecurityError' || errorName(error) === 'NotAllowedError') {
          throw new NeedsClickError();
        }
        throw error;
      }
      const remove = async (): Promise<void> => {
        // The question made an empty file where she chose; a backup that stopped leaves none.
        await handle.remove?.().catch(() => undefined);
      };
      let file: Awaited<ReturnType<typeof openHandle>>;
      try {
        file = await openHandle(handle);
      } catch (error) {
        await remove();
        throw error;
      }
      return {
        write: file.sink.write,
        async finish() {
          await file.close();
          return { byteCount: (await handle.getFile()).size };
        },
        async discard() {
          await file.abort();
          await remove();
        },
      };
    },
    ready: () => Promise.resolve(true),
    clear: () => Promise.resolve(),
    freeSpace: () => Promise.resolve(undefined),
  };
}

/** The folder of the browser's private file area that holds a backup while it is made. */
export const PRIVATE_FOLDER = 'listora-backup';

function downloads(scope: DestinationWindow): BackupDestination | undefined {
  const storage = scope.navigator.storage;
  const getDirectory = storage?.getDirectory?.bind(storage);
  if (getDirectory === undefined) return undefined;
  if (!('createWritable' in FileSystemFileHandle.prototype)) return undefined;
  const clear = async (): Promise<void> => {
    try {
      await (await getDirectory()).removeEntry(PRIVATE_FOLDER, { recursive: true });
    } catch {
      // Nothing was there, or the browser has no private file area in this window.
    }
  };
  return {
    kind: 'downloads',
    async open(name) {
      const fileName = backupFileName(name);
      await clear();
      const folder = await (
        await getDirectory()
      ).getDirectoryHandle(PRIVATE_FOLDER, {
        create: true,
      });
      const handle = await folder.getFileHandle(fileName, { create: true });
      let file: Awaited<ReturnType<typeof openHandle>>;
      try {
        file = await openHandle(handle);
      } catch (error) {
        await clear();
        throw error;
      }
      return {
        write: file.sink.write,
        async finish() {
          await file.close();
          const whole = await handle.getFile();
          // The browser copies it to Downloads from the private file area; the private copy
          // goes at the next `clear`.
          saveFile(whole, fileName, FALLBACK_NAME);
          return { byteCount: whole.size };
        },
        async discard() {
          await file.abort();
          await clear();
        },
      };
    },
    async ready() {
      try {
        await getDirectory();
        return true;
      } catch {
        return false;
      }
    },
    clear,
    async freeSpace() {
      try {
        const estimate = await storage?.estimate?.();
        if (estimate?.quota === undefined) return undefined;
        return Math.max(0, estimate.quota - (estimate.usage ?? 0));
      } catch {
        return undefined;
      }
    },
  };
}

/**
 * Where this browser can write a full backup: a file she picks where the browser can ask, else
 * its private file area and then Downloads; undefined when it can do neither.
 */
export function fullBackupDestination(
  scope: DestinationWindow = window,
): BackupDestination | undefined {
  return chosenFile(scope) ?? downloads(scope);
}

/** Whether `error` says the computer or the browser's allowance is full. */
export function isOutOfSpace(error: unknown): boolean {
  return errorName(error) === 'QuotaExceededError';
}
