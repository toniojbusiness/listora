// Writes a backup's zip, one entry after another, straight into wherever it is being saved: the
// whole backup is never held in memory (a full one can be several gigabytes).
//
// The format is the iPad's (`BackupFeature/Zip`, docs/features/backups.md): sheets deflated,
// photos stored as they are, names in UTF-8, each entry's sizes in its own header, and the Zip64
// records once an archive passes 4 GB or 65,535 files. With a password every entry is locked
// with WinZip's AES-256 ("AE-2": a random salt per file, PBKDF2-HMAC-SHA1 keys, AES in counter
// mode, an HMAC-SHA1 check), the password-protected zip that 7-Zip, Keka, The Unarchiver, WinZip,
// and libarchive open. A locked zip still shows its file names, which is why they never name a
// person.
//
// zip.js does the writing. It runs here without web workers and without WebAssembly: the page's
// content security policy allows neither a worker from a blob nor compiled code, and the
// browser's own `CompressionStream` and crypto do the heavy work.
import { configure, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';

configure({ useWebWorkers: false });

/** Where a zip's bytes go, in order. A chunk is only valid until `write` settles. */
export interface ByteSink {
  readonly write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
}

export interface BackupZipOptions {
  /** Locks every entry with AES-256. Used here and nowhere else: never stored, sent, or logged. */
  readonly password?: string | undefined;
  /** When the backup was made: every entry's date. */
  readonly madeAt: Date;
  /** Stops the writing; `add` and `finish` then reject. */
  readonly signal?: AbortSignal | undefined;
}

export class BackupZip {
  readonly #writer: ZipWriter<unknown>;
  readonly #signal: AbortSignal | undefined;
  #byteCount = 0;

  constructor(sink: ByteSink, options: BackupZipOptions) {
    this.#signal = options.signal;
    const stream = new WritableStream<Uint8Array<ArrayBuffer>>({
      write: async (chunk) => {
        await sink.write(chunk);
        this.#byteCount += chunk.byteLength;
      },
    });
    this.#writer = new ZipWriter(stream, {
      // One entry at a time, whole, with its sizes in its own header: no data descriptor, which
      // some unzip apps cannot read on a locked entry.
      keepOrder: true,
      bufferedWrite: true,
      dataDescriptor: false,
      lastModDate: options.madeAt,
      ...(options.password === undefined
        ? {}
        : { password: options.password, encryptionStrength: 3 as const }),
    });
  }

  /** The bytes written so far; the zip's size once `finish` has settled. */
  get byteCount(): number {
    return this.#byteCount;
  }

  /**
   * Adds one file. `compress` deflates it (a sheet, a note); a photo is stored as it is, since a
   * JPEG does not get smaller.
   */
  async add(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    options: { readonly compress: boolean },
  ): Promise<void> {
    await this.#writer.add(path, new Uint8ArrayReader(bytes), {
      ...(options.compress ? {} : { level: 0 }),
      ...(this.#signal === undefined ? {} : { signal: this.#signal }),
    });
  }

  /** Writes the zip's directory. The zip is whole only after this settles. */
  async finish(): Promise<void> {
    this.#signal?.throwIfAborted();
    await this.#writer.close();
  }
}

/** A text file's bytes: UTF-8, exactly the text the server sent (its sheets carry their own BOM). */
export function textBytes(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}
