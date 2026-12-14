// Makes a backup (docs/features/backups.md): reads its files from Listora, fetches the full
// one's photos, and writes the zip on this computer, locked with the password for the full one.
// The password is used here and nowhere else: it is never stored, sent, logged, or put in an
// address.
//
// The same care as the iPad's builder (`BackupBuilder.swift`):
//
// - each photo and each page is checked against the size and SHA-256 the server named, and one
//   that is not that file is not used;
// - photos are fetched four at a time, and written in the server's order;
// - a photo deleted since the backup was listed is left out, and `Photos left out.txt` in the
//   zip names it; the same for a page of a signed agreement, in `Agreements left out.txt`;
// - a photo or a page that cannot be reached stops the backup with nothing half-made left
//   behind: a backup is whole or it is not there.
//
// Unlike the iPad, nothing is staged on disk first: each photo goes from the photo host into the
// zip, so at most four photos are in memory at once and the zip is the only file written.
import { ApiProblem } from '../../api/problem.ts';

import { matchesNamedFile } from './checksum.ts';
import {
  DestinationCancelledError,
  isOutOfSpace,
  type BackupDestination,
  type OpenBackupFile,
} from './destination.ts';
import { fileSize } from './format.ts';
import {
  PhotoUnreachableError,
  type Backup,
  type BackupAgreementPage,
  type BackupKind,
  type BackupPhoto,
  type BackupSource,
} from './source.ts';
import { BackupZip, textBytes, type ByteSink } from './zip.ts';

/** How many photos are fetched at once. */
export const PHOTOS_AT_ONCE = 4;
export const PHOTOS_LEFT_OUT_FILE = 'Photos left out.txt';
export const AGREEMENTS_LEFT_OUT_FILE = 'Agreements left out.txt';
/** Room left for the computer once the backup is written. */
const SPACE_MARGIN = 50_000_000;

/** What a backup being made is doing, for the screen. */
export type BackupProgress =
  /** Asking Listora for the records. */
  | { readonly step: 'reading' }
  /** Getting the photos: `done` of `total` are in the zip. */
  | { readonly step: 'photos'; readonly done: number; readonly total: number }
  /** Writing and locking the rest of the zip. */
  | { readonly step: 'writing' };

/** A backup that was made: a zip on this computer. */
export interface BuiltBackup {
  readonly kind: BackupKind;
  /** The name it was saved under: the server's, cleaned. */
  readonly fileName: string;
  readonly byteCount: number;
  readonly photoCount: number;
  /** Photos deleted while the backup was being made; the zip's `Photos left out.txt` names them. */
  readonly photosLeftOut: number;
  /** Where it went: the Downloads folder, or a file she picked. */
  readonly savedTo: 'downloads' | 'chosen';
}

export type BackupFailureReason =
  'api' | 'photosUnreachable' | 'agreementsUnreachable' | 'noSpace' | 'file' | 'cancelled';

/** Why a backup was not made, as a sentence for the seller. Nothing is left behind. */
export class BackupFailure extends Error {
  readonly reason: BackupFailureReason;

  constructor(reason: BackupFailureReason, message: string) {
    super(message);
    this.name = 'BackupFailure';
    this.reason = reason;
  }
}

const failures = {
  api: (problem: ApiProblem) => new BackupFailure('api', problem.message),
  photosUnreachable: () =>
    new BackupFailure(
      'photosUnreachable',
      "Couldn't get all your photos. Check your connection and try again.",
    ),
  agreementsUnreachable: () =>
    new BackupFailure(
      'agreementsUnreachable',
      "Couldn't get your clients' signed agreements. Check your connection and try again.",
    ),
  noSpace: (neededBytes: number) =>
    new BackupFailure(
      'noSpace',
      `This backup needs about ${fileSize(neededBytes)} of free space on this computer. Free some space and try again.`,
    ),
  file: () =>
    new BackupFailure('file', "The backup file couldn't be written on this computer. Try again."),
  cancelled: () => new BackupFailure('cancelled', 'The backup was stopped.'),
} as const;

/** Anything thrown while a backup is made, as the failure the screen shows. */
function failureOf(error: unknown, signal: AbortSignal): BackupFailure {
  if (error instanceof BackupFailure) return error;
  if (signal.aborted || error instanceof DestinationCancelledError) return failures.cancelled();
  if (error instanceof ApiProblem) return failures.api(error);
  if (error instanceof PhotoUnreachableError) return failures.photosUnreachable();
  return failures.file();
}

/** The note a zip gets when photos were deleted while it was being made. */
export function photosLeftOutNote(photos: readonly BackupPhoto[]): string {
  const first =
    photos.length === 1
      ? '1 photo was deleted while this backup was being made, so it is not in it:'
      : `${String(photos.length)} photos were deleted while this backup was being made, so they are not in it:`;
  return `${[first, '', ...photos.map((photo) => photo.path)].join('\r\n')}\r\n`;
}

/** The note a zip gets when a signed agreement was removed or replaced while it was being made. */
export function agreementsLeftOutNote(pages: readonly BackupAgreementPage[]): string {
  const first =
    pages.length === 1
      ? '1 page of a signed agreement was removed while this backup was being made, so it is not in it:'
      : `${String(pages.length)} pages of signed agreements were removed while this backup was being made, so they are not in it:`;
  return `${[first, '', ...pages.map((page) => page.path)].join('\r\n')}\r\n`;
}

/** What the zip needs on disk: its photos, its pages, its sheets, and a little room. */
export function neededBytes(contents: Backup): number {
  const photos = contents.photos.reduce((total, photo) => total + photo.byteSize, 0);
  const pages = contents.agreementPages.reduce((total, page) => total + page.byteSize, 0);
  const text = contents.files.reduce((total, file) => total + file.content.length, 0);
  return photos + pages + text + SPACE_MARGIN;
}

export interface BuildOptions {
  readonly source: BackupSource;
  readonly signal: AbortSignal;
  readonly progress?: (progress: BackupProgress) => void;
  readonly now?: () => Date;
}

/**
 * Reads a backup's files from Listora: the first step of either backup. A failure is a
 * `BackupFailure`.
 */
export async function readBackup(kind: BackupKind, options: BuildOptions): Promise<Backup> {
  options.progress?.({ step: 'reading' });
  try {
    const contents = await options.source.contents(kind, options.signal);
    options.signal.throwIfAborted();
    return contents;
  } catch (error) {
    throw failureOf(error, options.signal);
  }
}

/** The sheets and the note, deflated, in the order a reader opens them. */
async function addFiles(zip: BackupZip, contents: Backup): Promise<void> {
  for (const file of contents.files) {
    await zip.add(file.name, textBytes(file.content), { compress: true });
  }
}

/**
 * The small backup: the sheets in a plain zip, held in memory (it has no photos and is small
 * enough to email). The caller hands it to Downloads.
 */
export async function buildSmallBackup(
  contents: Backup,
  options: BuildOptions,
): Promise<{ readonly zip: Blob; readonly built: Omit<BuiltBackup, 'fileName'> }> {
  options.progress?.({ step: 'writing' });
  // A chunk is only valid until `write` settles, so each is copied into a blob of its own.
  const parts: Blob[] = [];
  const sink: ByteSink = {
    write: (chunk) => {
      parts.push(new Blob([chunk]));
      return Promise.resolve();
    },
  };
  try {
    const zip = new BackupZip(sink, {
      madeAt: (options.now ?? (() => new Date()))(),
      signal: options.signal,
    });
    await addFiles(zip, contents);
    await zip.finish();
    return {
      zip: new Blob(parts, { type: 'application/zip' }),
      built: {
        kind: 'small',
        byteCount: zip.byteCount,
        photoCount: 0,
        photosLeftOut: 0,
        savedTo: 'downloads',
      },
    };
  } catch (error) {
    throw failureOf(error, options.signal);
  }
}

type Fetched =
  | { readonly outcome: 'read'; readonly bytes: Uint8Array<ArrayBuffer> }
  /** Deleted since the backup was listed, or not the file the server named. */
  | { readonly outcome: 'gone' }
  | { readonly outcome: 'failed'; readonly error: unknown };

async function fetchPhoto(
  photo: BackupPhoto,
  source: BackupSource,
  signal: AbortSignal,
): Promise<Fetched> {
  try {
    const bytes = await source.photo(photo, signal);
    if (bytes === undefined || !(await matchesNamedFile(bytes, photo))) return { outcome: 'gone' };
    return { outcome: 'read', bytes };
  } catch (error) {
    return { outcome: 'failed', error };
  }
}

/**
 * Fetches the photos a few at once and writes each into the zip in the server's order. Answers
 * the photos that were left out.
 */
async function addPhotos(
  zip: BackupZip,
  photos: readonly BackupPhoto[],
  options: BuildOptions,
  stop: AbortController,
): Promise<BackupPhoto[]> {
  const leftOut: BackupPhoto[] = [];
  if (photos.length === 0) return leftOut;
  options.progress?.({ step: 'photos', done: 0, total: photos.length });
  // The photos being fetched, oldest first: never more than `PHOTOS_AT_ONCE`, counting the one
  // being written.
  const fetching: Promise<Fetched>[] = [];
  let next = 0;
  for (let done = 0; done < photos.length; done += 1) {
    while (fetching.length < PHOTOS_AT_ONCE && next < photos.length) {
      const photo = photos[next];
      if (photo !== undefined) fetching.push(fetchPhoto(photo, options.source, stop.signal));
      next += 1;
    }
    const photo = photos[done];
    const fetched = await fetching.shift();
    if (photo === undefined || fetched === undefined) break;
    stop.signal.throwIfAborted();
    if (fetched.outcome === 'failed') throw fetched.error;
    if (fetched.outcome === 'gone') {
      leftOut.push(photo);
    } else {
      await zip.add(photo.path, fetched.bytes, { compress: false });
    }
    options.progress?.({ step: 'photos', done: done + 1, total: photos.length });
  }
  return leftOut;
}

/**
 * Reads each page of the clients' signed agreements and writes it into the locked zip, one at a
 * time. A page that is gone, or that is not the file the server named, is left out and the zip
 * says which; a page out of reach stops the backup.
 */
async function addAgreementPages(
  zip: BackupZip,
  pages: readonly BackupAgreementPage[],
  options: BuildOptions,
  signal: AbortSignal,
): Promise<void> {
  const leftOut: BackupAgreementPage[] = [];
  for (const page of pages) {
    signal.throwIfAborted();
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    try {
      bytes = await options.source.agreementPage(page, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      throw failures.agreementsUnreachable();
    }
    if (bytes === undefined || !(await matchesNamedFile(bytes, page))) {
      leftOut.push(page);
      continue;
    }
    await zip.add(page.path, bytes, { compress: false });
  }
  if (leftOut.length > 0) {
    await zip.add(AGREEMENTS_LEFT_OUT_FILE, textBytes(agreementsLeftOutNote(leftOut)), {
      compress: true,
    });
  }
}

/**
 * The full backup: the sheets, the photos, and the clients' signed agreements, written into
 * `file` as they are read and locked with `password`. `file` is discarded when anything stops
 * the backup, so nothing half-made is left behind.
 */
export async function buildFullBackup(
  contents: Backup,
  password: string,
  file: OpenBackupFile,
  savedTo: BackupDestination['kind'],
  options: BuildOptions,
): Promise<Omit<BuiltBackup, 'fileName'>> {
  // Stops the photos still being fetched when one fails, and everything when the caller stops.
  const stop = new AbortController();
  const onAbort = (): void => {
    stop.abort(options.signal.reason);
  };
  if (options.signal.aborted) onAbort();
  options.signal.addEventListener('abort', onAbort, { once: true });
  try {
    const zip = new BackupZip(file, {
      password,
      madeAt: (options.now ?? (() => new Date()))(),
      signal: stop.signal,
    });
    await addFiles(zip, contents);
    const leftOut = await addPhotos(zip, contents.photos, options, stop);
    if (leftOut.length > 0) {
      await zip.add(PHOTOS_LEFT_OUT_FILE, textBytes(photosLeftOutNote(leftOut)), {
        compress: true,
      });
    }
    options.progress?.({ step: 'writing' });
    // Only a locked zip takes a page of a signed agreement, and this one always is.
    await addAgreementPages(zip, contents.agreementPages, options, stop.signal);
    await zip.finish();
    const { byteCount } = await file.finish();
    return {
      kind: 'full',
      byteCount,
      photoCount: contents.photos.length - leftOut.length,
      photosLeftOut: leftOut.length,
      savedTo,
    };
  } catch (error) {
    stop.abort();
    await file.discard();
    if (isOutOfSpace(error)) throw failures.noSpace(neededBytes(contents));
    throw failureOf(error, options.signal);
  } finally {
    options.signal.removeEventListener('abort', onAbort);
  }
}

/** The failure for a computer with less free space than the backup needs. */
export function noSpaceFailure(contents: Backup): BackupFailure {
  return failures.noSpace(neededBytes(contents));
}

/** The failure for anything thrown before the zip was started. */
export function failureBeforeWriting(error: unknown, signal: AbortSignal): BackupFailure {
  return failureOf(error, signal);
}
