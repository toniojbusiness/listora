/**
 * Where a copy's files are read from, and the first thing done with them: every file is checked
 * against the copy's own `SHA256SUMS` before a single record is read
 * (docs/features/account-import.md, The copy). In AWS the copy is staged under a private prefix
 * of the photo bucket and read through the storage driver; tests and a local run may read a
 * folder.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isStorageKey } from '@listora/storage';
import type { ObjectStorage } from '@listora/storage';

import { CopyFormatError } from './json.ts';

/** One file of the copy by its path in it (`api/profile.json`); undefined when there is none. */
export interface CopySource {
  read(path: string): Promise<Uint8Array | undefined>;
}

/** A copy in a folder of this machine. */
export function folderSource(dir: string): CopySource {
  return {
    read: async (path) => {
      try {
        return await readFile(join(dir, path));
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
        throw error;
      }
    },
  };
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function isRunId(value: string): boolean {
  return RUN_ID.test(value) && value !== '.' && value !== '..';
}

/**
 * The private prefix a run's copy is staged under. `uploads/` is never served to anyone, and
 * the bucket's own rule deletes what is left there after a week.
 */
export function stagingPrefix(runId: string): string {
  if (!isRunId(runId)) throw new RangeError('a run id is 1 to 64 letters, digits, ".", "_" or "-"');
  return `uploads/import/${runId}/`;
}

/** A copy staged in object storage under `prefix` (which ends with `/`). */
export function storageSource(storage: ObjectStorage, prefix: string): CopySource {
  return { read: (path) => storage.get(`${prefix}${path}`) };
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A copy whose every file matched its checksum. */
export interface VerifiedCopy {
  /** The JSON files, by path: the old API's answers and the manifest. */
  json: ReadonlyMap<string, Uint8Array>;
  /** Every file's SHA-256, by path. */
  sha256ByPath: ReadonlyMap<string, string>;
  /** Every file's size in bytes, by path. */
  bytesByPath: ReadonlyMap<string, number>;
  /** The pixel size of every JPEG, by path; absent for a file that is not a whole JPEG. */
  imageSizeByPath: ReadonlyMap<string, ImageSize>;
  /** What names this copy: the SHA-256 of its `manifest.json`. */
  manifestSha256: string;
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Width and height from a JPEG's frame header; undefined when the bytes are not a whole JPEG. */
export function jpegSize(bytes: Uint8Array): ImageSize | undefined {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = view.length;
  if (end < 4 || view[0] !== 0xff || view[1] !== 0xd8) return undefined;
  if (view[end - 2] !== 0xff || view[end - 1] !== 0xd9) return undefined;
  let at = 2;
  while (at + 9 < end) {
    if (view[at] !== 0xff) return undefined;
    const marker = view[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // A start-of-frame marker, which is every 0xC0 to 0xCF but the three table markers.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: view.readUInt16BE(at + 5), width: view.readUInt16BE(at + 7) };
    }
    at += 2 + view.readUInt16BE(at + 2);
  }
  return undefined;
}

export interface VerifyOptions {
  /** The manifest's SHA-256 as the operator read it from their own copy; checked when given. */
  manifestSha256?: string;
  /** Files read at once (default 4). */
  concurrency?: number;
}

const SUMS_LINE = /^([0-9a-f]{64}) {2}(.+)$/;

/**
 * Reads `SHA256SUMS` and then every file it lists, once, and refuses the copy unless each is
 * there with the checksum listed. Nothing of a file's content is in an error: only how many
 * files failed.
 */
export async function verifyCopy(
  source: CopySource,
  options: VerifyOptions = {},
): Promise<VerifiedCopy> {
  const sums = await source.read('SHA256SUMS');
  if (sums === undefined) {
    throw new CopyFormatError('no SHA256SUMS: this is not a finished copy');
  }
  const sha256ByPath = new Map<string, string>();
  for (const line of Buffer.from(sums).toString('utf8').split('\n')) {
    if (line === '') continue;
    const match = SUMS_LINE.exec(line);
    const [, sha256, path] = match ?? [];
    if (sha256 === undefined || path === undefined || !isStorageKey(path)) {
      throw new CopyFormatError('SHA256SUMS has a line that is not a checksum and a file path');
    }
    sha256ByPath.set(path, sha256);
  }
  const manifestSha256 = sha256ByPath.get('manifest.json');
  if (manifestSha256 === undefined) {
    throw new CopyFormatError('SHA256SUMS does not list manifest.json');
  }
  if (options.manifestSha256 !== undefined && options.manifestSha256 !== manifestSha256) {
    throw new CopyFormatError('the staged copy is not the one named: its manifest differs');
  }

  const json = new Map<string, Uint8Array>();
  const bytesByPath = new Map<string, number>();
  const imageSizeByPath = new Map<string, ImageSize>();
  let failed = 0;
  const paths = [...sha256ByPath.keys()];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const path = paths[next];
      next += 1;
      if (path === undefined) return;
      const bytes = await source.read(path);
      if (bytes === undefined || sha256Hex(bytes) !== sha256ByPath.get(path)) {
        failed += 1;
        continue;
      }
      bytesByPath.set(path, bytes.byteLength);
      if (path.endsWith('.json')) json.set(path, bytes);
      const size = path.endsWith('.jpg') ? jpegSize(bytes) : undefined;
      if (size !== undefined) imageSizeByPath.set(path, size);
    }
  };
  await Promise.all(Array.from({ length: options.concurrency ?? 4 }, worker));
  if (failed > 0) {
    throw new CopyFormatError(
      `${String(failed)} of the copy's ${String(paths.length)} files are missing or do not match SHA256SUMS`,
    );
  }
  return { json, sha256ByPath, bytesByPath, imageSizeByPath, manifestSha256 };
}
