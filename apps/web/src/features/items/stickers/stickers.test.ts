// @vitest-environment node
// The website's sticker maker against the one statement of the label
// (`packages/shared/fixtures/stickers.json`), which the iPad app's tests hold the app's maker to
// as well, and against the PDFs kept beside it, which the app's own reader scans in the app's
// tests (`WebStickerTests`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  combinedFileName,
  compareInCodeOrder,
  OTHER_CODES_FOLDER,
  OWN_STOCK_FOLDER,
  ROOT_FOLDER,
  savedSentence,
  stickerFileName,
  stickerFilePath,
  stickerFilePlace,
} from './file-place.ts';
import { DEFAULT_STICKER_FORMAT, STICKER_FORMATS, stickerQrText, stickerWords } from './label.ts';
import type { Sticker, StickerFormat } from './label.ts';
import { stickerPdf } from './pdf.ts';
import { MAX_QR_BYTES, qrCode } from './qr.ts';

interface Fixture {
  formats: {
    id: string;
    name: string;
    sticker: { width: number; height: number };
    page: { width: number; height: number };
    perPage: number;
    columns?: number;
    origin?: { x: number; y: number };
    pitch?: { width: number; height: number };
  }[];
  defaultFormat: string;
  stickers: {
    note: string;
    sku: string;
    clientCode: string | null;
    bin: string | null;
    title: string | null;
    qr: string;
    words: string[];
    never: string[];
    webFile: string;
  }[];
  folders: { root: string; ownStock: string; otherCodes: string };
  files: { clientCode: string | null; sku: string; folder: string; file: string }[];
  secondCopy: { clientCode: string; sku: string; copy: number; file: string };
  codeOrder: { given: { clientCode: string | null; sku: string }[]; ordered: string[] };
  batches: {
    note: string;
    codes: (string | null)[];
    sentence: string;
    day: string;
    combined: string;
  }[];
}

const fixturesFolder = fileURLToPath(
  new URL('../../../../../../packages/shared/fixtures/', import.meta.url),
);
const fixture = JSON.parse(readFileSync(`${fixturesFolder}stickers.json`, 'utf8')) as Fixture;

function sticker(entry: Fixture['stickers'][number]): Sticker {
  return {
    sku: entry.sku,
    clientCode: entry.clientCode ?? undefined,
    bin: entry.bin ?? undefined,
    title: entry.title ?? undefined,
  };
}

function formatWithId(id: string): StickerFormat {
  const format = STICKER_FORMATS.find((candidate) => candidate.id === id);
  if (format === undefined) throw new Error(`no label size ${id}`);
  return format;
}

/** A PDF's bytes as text, a character a byte. */
function latin1(pdf: Uint8Array): string {
  return Buffer.from(pdf).toString('latin1');
}

/** The words a PDF draws, in the order it draws them. */
function drawnWords(pdf: Uint8Array): string[] {
  return [...latin1(pdf).matchAll(/Td \(((?:[^()\\]|\\.)*)\) Tj/g)].map((match) =>
    (match[1] ?? '').replace(/\\(.)/g, '$1'),
  );
}

describe('the label', () => {
  it('has the label sizes of the shared statement, and the same first choice', () => {
    expect(
      STICKER_FORMATS.map((format) => ({
        id: format.id,
        name: format.name,
        sticker: format.sticker,
        page: format.page,
        perPage: format.sheet?.perPage ?? 1,
        ...(format.sheet === undefined
          ? {}
          : {
              columns: format.sheet.columns,
              origin: format.sheet.origin,
              pitch: format.sheet.pitch,
            }),
      })),
    ).toEqual(fixture.formats);
    expect(DEFAULT_STICKER_FORMAT.id).toBe(fixture.defaultFormat);
  });

  it.each(fixture.stickers)("holds the QR code's text and the words of $note", (entry) => {
    expect(stickerQrText(entry.sku)).toBe(entry.qr);
    expect(stickerWords(sticker(entry))).toEqual(entry.words);
  });
});

describe('the PDF', () => {
  const cases = fixture.stickers.flatMap((entry) =>
    STICKER_FORMATS.map((format) => ({ entry, format, name: `${entry.note}, ${format.id}` })),
  );

  it.each(cases)(
    'draws the words of $name, and never its own Listora code',
    ({ entry, format }) => {
      const pdf = stickerPdf([sticker(entry)], format);
      const text = latin1(pdf);
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain(
        `/MediaBox [0 0 ${String(format.page.width)} ${String(format.page.height)}]`,
      );
      expect(text.match(/\/Type \/Page /g)).toHaveLength(1);
      expect(drawnWords(pdf)).toEqual(entry.words);
      for (const word of entry.never) expect(drawnWords(pdf).join(' ')).not.toContain(word);
    },
  );

  it.each(cases)(
    'makes the same bytes every time for $name: the file the app reads in its tests',
    ({ entry, format }) => {
      const pdf = stickerPdf([sticker(entry)], format);
      expect(stickerPdf([sticker(entry)], format)).toEqual(pdf);
      const file = `${fixturesFolder}${entry.webFile}-${format.id}.pdf`;
      // `LISTORA_WRITE_STICKER_FIXTURES=1` writes the files again after a change to the maker;
      // the app's tests then read the new ones.
      if (process.env['LISTORA_WRITE_STICKER_FIXTURES'] === '1' || !existsSync(file)) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, pdf);
      }
      expect(Buffer.from(pdf).equals(readFileSync(file))).toBe(true);
    },
  );

  it('puts a page each on a roll and 30 to a page on the letter sheet, in the order given', () => {
    const many = Array.from({ length: 31 }, (_, index) => ({
      sku: `AJ-${String(index + 1).padStart(6, '0')}`,
      clientCode: `JR${String(index + 1).padStart(3, '0')}`,
    }));
    const roll = latin1(stickerPdf(many, formatWithId('roll225x125')));
    expect(roll.match(/\/Type \/Page /g)).toHaveLength(31);
    const sheet = stickerPdf(many, formatWithId('sheet30'));
    expect(latin1(sheet).match(/\/Type \/Page /g)).toHaveLength(2);
    expect(drawnWords(sheet)).toEqual(many.map((entry) => entry.clientCode));
  });

  it('cuts a long title short with an ellipsis and keeps to what the encoding has', () => {
    const pdf = stickerPdf(
      [{ sku: 'AJ-000184', title: `Café (new) – ${'very long words '.repeat(12)}☃` }],
      DEFAULT_STICKER_FORMAT,
    );
    const words = drawnWords(pdf);
    expect(words[0]).toBe('Caf\xE9 (new) \x96 very');
    expect(words.at(-1)?.endsWith('\x85')).toBe(true);
    // Every line is inside the sticker.
    expect(words.length).toBeLessThanOrEqual(8);
  });
});

describe('the QR code', () => {
  it('has the three finders, the timing lines, and the dark module of a real code', () => {
    const code = qrCode('listora://item/AJ-000184');
    expect(code.size).toBe(25);
    const finder = (left: number, top: number): string =>
      Array.from({ length: 7 }, (_, y) =>
        Array.from({ length: 7 }, (__, x) => (code.dark(left + x, top + y) ? '#' : '.')).join(''),
      ).join('\n');
    const expected = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'];
    expect(finder(0, 0)).toBe(expected.join('\n'));
    expect(finder(18, 0)).toBe(expected.join('\n'));
    expect(finder(0, 18)).toBe(expected.join('\n'));
    for (let position = 8; position < 17; position += 1) {
      expect(code.dark(position, 6)).toBe(position % 2 === 0);
      expect(code.dark(6, position)).toBe(position % 2 === 0);
    }
    expect(code.dark(8, 17)).toBe(true);
  });

  it('grows with its text and refuses more than a sticker holds', () => {
    expect(qrCode('LISTORA:AJ-1').size).toBe(21);
    expect(qrCode('x'.repeat(27)).size).toBe(29);
    expect(qrCode('x'.repeat(MAX_QR_BYTES)).size).toBe(41);
    expect(() => qrCode('x'.repeat(MAX_QR_BYTES + 1))).toThrow(RangeError);
  });
});

describe("a saved sticker's place", () => {
  it('names the folders as the shared statement does', () => {
    expect({
      root: ROOT_FOLDER,
      ownStock: OWN_STOCK_FOLDER,
      otherCodes: OTHER_CODES_FOLDER,
    }).toEqual(fixture.folders);
  });

  it.each(fixture.files)('puts $clientCode ($sku) in $folder as $file', (entry) => {
    const place = stickerFilePlace(entry.clientCode ?? undefined, entry.sku);
    expect(place.folder).toBe(entry.folder);
    expect(stickerFileName(place)).toBe(entry.file);
    expect(stickerFilePath(place)).toBe(`${fixture.folders.root}/${entry.folder}/${entry.file}`);
  });

  it('names a second file of one name as the app does', () => {
    const { clientCode, sku, copy, file } = fixture.secondCopy;
    expect(stickerFileName(stickerFilePlace(clientCode, sku), copy)).toBe(file);
  });

  it("orders stickers client by client, each by number, the seller's own last", () => {
    const ordered = fixture.codeOrder.given
      .map((entry) => stickerFilePlace(entry.clientCode ?? undefined, entry.sku))
      .sort(compareInCodeOrder)
      .map((place) => stickerFilePath(place));
    expect(ordered).toEqual(fixture.codeOrder.ordered);
  });

  it.each(fixture.batches)('words and names $note as the app does', (batch) => {
    const places = batch.codes.map((code, index) =>
      stickerFilePlace(code ?? undefined, `AJ-${String(index + 1).padStart(6, '0')}`),
    );
    expect(savedSentence(places)).toBe(batch.sentence);
    expect(combinedFileName(places, batch.day)).toBe(batch.combined);
  });
});
