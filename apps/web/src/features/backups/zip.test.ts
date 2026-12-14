// @vitest-environment node
import { createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { once } from 'node:events';

import { describe, expect, it } from 'vitest';

import {
  bsdtarList,
  bsdtarRead,
  hasBsdtar,
  join,
  MemoryFile,
  readZip,
  text,
  withScratch,
  writeFile,
} from './testing/zips.ts';
import { BackupZip, textBytes, type ByteSink } from './zip.ts';

const PASSWORD = 'correct horse 9';
const MADE = new Date('2026-12-13T15:04:06Z');
const SHEET = '\uFEFFClient,Code\r\nClient 1,JR044\r\n'.repeat(200);
const PHOTO = Uint8Array.from({ length: 5000 }, (_, index) => (index * 31) % 251);

async function backup(password?: string): Promise<MemoryFile> {
  const file = new MemoryFile();
  const zip = new BackupZip(file, { password, madeAt: MADE });
  await zip.add('Read me.txt', textBytes('A backup.\r\n'), { compress: true });
  await zip.add('Items.csv', textBytes(SHEET), { compress: true });
  await zip.add('Photos/Client 1/JR044/1.jpg', PHOTO, { compress: false });
  await zip.add('Photos/My own/Veste en jean délavée d4e5f6/1.jpg', PHOTO, { compress: false });
  await zip.finish();
  expect(zip.byteCount).toBe(file.bytes().byteLength);
  return file;
}

/** The fields of a zip's first local file header. */
function firstHeader(zip: Uint8Array<ArrayBuffer>) {
  const view = new DataView(zip.buffer);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  return {
    signature: view.getUint32(0, true),
    flags: view.getUint16(6, true),
    method: view.getUint16(8, true),
    crc32: view.getUint32(14, true),
    extra: zip.slice(30 + nameLength, 30 + nameLength + extraLength),
  };
}

describe('a backup zip', () => {
  it('with no password is a plain zip: sheets deflated, photos stored, names in UTF-8', async () => {
    const zip = (await backup()).bytes();
    const entries = await readZip(zip);
    expect([...entries.keys()]).toEqual([
      'Read me.txt',
      'Items.csv',
      'Photos/Client 1/JR044/1.jpg',
      'Photos/My own/Veste en jean délavée d4e5f6/1.jpg',
    ]);
    expect(text(entries.get('Items.csv')?.bytes ?? new Uint8Array())).toBe(SHEET);
    expect(entries.get('Photos/Client 1/JR044/1.jpg')?.bytes).toEqual(PHOTO);
    const sheet = entries.get('Items.csv')?.entry;
    expect(sheet?.compressionMethod).toBe(8);
    expect(sheet?.compressedSize).toBeLessThan(sheet?.uncompressedSize ?? 0);
    expect(sheet?.encrypted).toBe(false);
    expect(entries.get('Photos/Client 1/JR044/1.jpg')?.entry.compressionMethod).toBe(0);
    expect(entries.get('Items.csv')?.entry.lastModDate.toISOString()).toBe(
      '2026-12-13T15:04:06.000Z',
    );
    // Each entry's sizes are in its own header: no data descriptor after it.
    expect(firstHeader(zip).signature).toBe(0x04034b50);
    expect(firstHeader(zip).flags & 0b1000).toBe(0);
  });

  it('with a password locks every entry with AES-256 (AE-2) and shows nothing but names', async () => {
    const zip = (await backup(PASSWORD)).bytes();
    const header = firstHeader(zip);
    // Method 99 is "AES"; the real method is in the AES extra field.
    expect(header.method).toBe(99);
    expect(header.flags & 0b1).toBe(1);
    expect(header.flags & 0b1000).toBe(0);
    // AE-2 stores no CRC, so the zip says nothing about what is inside.
    expect(header.crc32).toBe(0);
    const extra = new DataView(header.extra.buffer);
    let aes: DataView | undefined;
    for (let offset = 0; offset + 4 <= extra.byteLength;) {
      const size = extra.getUint16(offset + 2, true);
      if (extra.getUint16(offset, true) === 0x9901) {
        aes = new DataView(header.extra.buffer, offset + 4, size);
      }
      offset += 4 + size;
    }
    expect(aes?.getUint16(0, true)).toBe(2); // AE-2
    expect(text(header.extra.slice((aes?.byteOffset ?? 0) + 2, (aes?.byteOffset ?? 0) + 4))).toBe(
      'AE',
    );
    expect(aes?.getUint8(4)).toBe(3); // AES-256

    const latin1 = Buffer.from(zip).toString('latin1');
    expect(latin1).toContain('Photos/Client 1/JR044/1.jpg');
    expect(latin1).not.toContain('Client 1,JR044');
    expect(latin1).not.toContain('A backup.');
    expect(latin1).not.toContain(PASSWORD);

    const entries = await readZip(zip, PASSWORD);
    expect(text(entries.get('Items.csv')?.bytes ?? new Uint8Array())).toBe(SHEET);
    expect(entries.get('Photos/Client 1/JR044/1.jpg')?.bytes).toEqual(PHOTO);
    await expect(readZip(zip, `${PASSWORD}!`)).rejects.toThrow();
    await expect(readZip(zip)).rejects.toThrow();
  });

  it('uses a new salt for every file, so the same photo twice is not the same bytes twice', async () => {
    const first = (await backup(PASSWORD)).bytes();
    const second = (await backup(PASSWORD)).bytes();
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
  });

  it('stops when told to, and says so', async () => {
    const stop = new AbortController();
    const zip = new BackupZip(new MemoryFile(), { madeAt: MADE, signal: stop.signal });
    await zip.add('Read me.txt', textBytes('A backup.\r\n'), { compress: true });
    stop.abort();
    await expect(zip.add('Items.csv', textBytes(SHEET), { compress: true })).rejects.toThrow();
    await expect(zip.finish()).rejects.toThrow();
  });
});

describe.runIf(hasBsdtar())('a backup zip in bsdtar (libarchive), which is not Listora', () => {
  it('opens only with its password, and lists its names without it', async () => {
    await withScratch(async (folder) => {
      const file = join(folder, 'locked.zip');
      await writeFile(file, (await backup(PASSWORD)).bytes());
      expect(await bsdtarList(file)).toEqual([
        'Read me.txt',
        'Items.csv',
        'Photos/Client 1/JR044/1.jpg',
        'Photos/My own/Veste en jean délavée d4e5f6/1.jpg',
      ]);
      expect((await bsdtarRead(file, 'Items.csv', PASSWORD)).toString('utf8')).toBe(SHEET);
      expect(
        new Uint8Array(await bsdtarRead(file, 'Photos/Client 1/JR044/1.jpg', PASSWORD)),
      ).toEqual(PHOTO);
      await expect(bsdtarRead(file, 'Items.csv', 'not the password')).rejects.toThrow(
        /passphrase/i,
      );
    });
  });

  /** Writes straight to disk, as the browser does: the zip is never in memory. */
  async function writeToDisk(
    file: string,
    fill: (zip: BackupZip) => Promise<void>,
    password?: string,
  ): Promise<void> {
    const stream = createWriteStream(file);
    const sink: ByteSink = {
      write: async (chunk) => {
        if (!stream.write(chunk)) await once(stream, 'drain');
      },
    };
    const zip = new BackupZip(sink, { password, madeAt: MADE });
    await fill(zip);
    await zip.finish();
    stream.end();
    await once(stream, 'finish');
  }

  it('opens past 65,535 files (the Zip64 records)', { timeout: 300_000 }, async () => {
    await withScratch(async (folder) => {
      const file = join(folder, 'many.zip');
      const count = 65_600;
      const one = Uint8Array.of(1, 2, 3);
      await writeToDisk(file, async (zip) => {
        for (let index = 0; index < count; index += 1) {
          await zip.add(`Photos/Client 1/JR${String(index)}/1.jpg`, one, { compress: false });
        }
      });
      const names = await bsdtarList(file);
      expect(names.length).toBe(count);
      expect(names.at(-1)).toBe(`Photos/Client 1/JR${String(count - 1)}/1.jpg`);
    });
  });

  // Needs about 4.5 GB of free disk and a minute, so it runs when asked for by name:
  //   LISTORA_WEB_BIG_ZIP=1 npx vitest run --project web apps/web/src/features/backups/zip.test.ts
  it.runIf(process.env['LISTORA_WEB_BIG_ZIP'] === '1')(
    'opens past 4 GB, locked (the Zip64 records)',
    { timeout: 900_000 },
    async () => {
      await withScratch(async (folder) => {
        const file = join(folder, 'big.zip');
        const photo = new Uint8Array(64 * 1024 * 1024);
        for (let offset = 0; offset < photo.length; offset += 65_536) {
          crypto.getRandomValues(photo.subarray(offset, offset + 65_536));
        }
        const count = 66;
        await writeToDisk(
          file,
          async (zip) => {
            for (let index = 0; index < count; index += 1) {
              await zip.add(`Photos/Client 1/JR${String(index)}/1.jpg`, photo, { compress: false });
            }
          },
          PASSWORD,
        );
        expect((await stat(file)).size).toBeGreaterThan(4 * 1024 ** 3);
        const names = await bsdtarList(file);
        expect(names.length).toBe(count);
        const last = await bsdtarRead(file, names.at(-1) ?? '', PASSWORD);
        expect(last.equals(Buffer.from(photo))).toBe(true);
        await expect(bsdtarRead(file, names.at(-1) ?? '', 'not the password')).rejects.toThrow(
          /passphrase/i,
        );
      });
    },
  );
});
