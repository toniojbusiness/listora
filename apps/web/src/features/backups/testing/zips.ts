// What the backup's tests share: a file in memory to write a zip into, reading a zip back, and
// `bsdtar` (libarchive), an unzip tool that is not Listora's.
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import {
  BlobReader,
  Uint8ArrayWriter,
  ZipReader,
  type Entry,
} from '@zip.js/zip.js/lib/zip-core-native.js';

import type { OpenBackupFile } from '../destination.ts';

const run = promisify(execFile);

/** A backup's file that lives in the test, and says what was done with it. */
export class MemoryFile implements OpenBackupFile {
  readonly #parts: Uint8Array<ArrayBuffer>[] = [];
  finished = false;
  discarded = false;
  /** Set to make the next `write` fail as a full disk does. */
  full = false;

  readonly write = (chunk: Uint8Array<ArrayBuffer>): Promise<void> => {
    if (this.full) return Promise.reject(new DOMException('No space', 'QuotaExceededError'));
    // A chunk is only valid until `write` settles.
    this.#parts.push(chunk.slice());
    return Promise.resolve();
  };

  finish(): Promise<{ readonly byteCount: number }> {
    this.finished = true;
    return Promise.resolve({ byteCount: this.bytes().byteLength });
  }

  discard(): Promise<void> {
    this.discarded = true;
    this.#parts.length = 0;
    return Promise.resolve();
  }

  bytes(): Uint8Array<ArrayBuffer> {
    const whole = new Uint8Array(this.#parts.reduce((total, part) => total + part.byteLength, 0));
    let offset = 0;
    for (const part of this.#parts) {
      whole.set(part, offset);
      offset += part.byteLength;
    }
    return whole;
  }
}

/** A zip's entries by name, each read with `password`; a wrong password rejects. */
export async function readZip(
  zip: Uint8Array<ArrayBuffer>,
  password?: string,
): Promise<Map<string, { readonly entry: Entry; readonly bytes: Uint8Array<ArrayBuffer> }>> {
  const reader = new ZipReader(new BlobReader(new Blob([zip])), {
    useWebWorkers: false,
    ...(password === undefined ? {} : { password }),
  });
  const read = new Map<string, { entry: Entry; bytes: Uint8Array<ArrayBuffer> }>();
  for (const entry of await reader.getEntries()) {
    if (entry.directory) continue;
    const bytes = await entry.getData(new Uint8ArrayWriter());
    read.set(entry.filename, { entry, bytes: new Uint8Array(bytes) });
  }
  await reader.close();
  return read;
}

/** The bytes as text, with a byte order mark kept as the character it is. */
export function text(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

/** Whether this computer has `bsdtar`: every Mac does, and a Linux with libarchive-tools. */
export function hasBsdtar(): boolean {
  try {
    execFileSync('bsdtar', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** The names `bsdtar` lists in a zip file, which it reads without any password. */
export async function bsdtarList(file: string): Promise<string[]> {
  const { stdout } = await run('bsdtar', ['-tf', file], { maxBuffer: 256 * 1024 * 1024 });
  // A Mac lists an accented name with its accent apart; the name in the zip is the composed one.
  return stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.normalize('NFC'));
}

/** One entry's bytes as `bsdtar` extracts them with `password`; a wrong password rejects. */
export async function bsdtarRead(file: string, name: string, password: string): Promise<Buffer> {
  const { stdout } = await run('bsdtar', ['-xOf', file, '--passphrase', password, name], {
    encoding: 'buffer',
    maxBuffer: 256 * 1024 * 1024,
  });
  return stdout;
}

/** Runs `use` with a scratch folder that is removed afterwards. */
export async function withScratch<Result>(
  use: (folder: string) => Promise<Result>,
): Promise<Result> {
  const folder = await mkdtemp(join(tmpdir(), 'listora-web-zip-'));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export { join, readFile, writeFile };
