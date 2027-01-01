// A sticker as a PDF, made in the browser: the same label as the app's `StickerSheet.pdf` (the
// label sizes, the QR code's text, the words, and where each sits), written out by hand because
// the web app's dependencies are fixed (docs/features/web.md) and a sticker is a few rectangles
// and three lines of words.
//
// What differs from the app's PDF, and cannot be otherwise: the typeface. The app draws with
// the iPad's system font, which cannot be shipped on the web; this file names the fonts every
// PDF reader has built in (Courier Bold for the code, Helvetica Bold for the bin, Helvetica for
// the title). The QR code is drawn as squares, not as a picture, so it prints sharp at any size.
//
// The same stickers always give the same bytes: no date and no random id is written.
import { STICKER_LAYOUT, stickerQrText } from './label.ts';
import type { Sticker, StickerFormat } from './label.ts';
import { qrCode } from './qr.ts';

type Font = 'F1' | 'F2' | 'F3';

/** The PDF's own names for the three fonts. */
const FONTS: Readonly<Record<Font, string>> = {
  F1: 'Courier-Bold',
  F2: 'Helvetica-Bold',
  F3: 'Helvetica',
};

/** A line's height and where its baseline sits under its top, as shares of the font size. */
const LINE_HEIGHT = 1.2;
const ASCENT = 0.95;

// Helvetica's and Helvetica Bold's widths for the characters 32 to 126, in thousandths of the
// font size (Adobe's font metrics for the 14 standard fonts). Courier is 600 throughout.
// prettier-ignore
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
// prettier-ignore
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
  611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
  278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** The letters the accented ones (192 to 255 in the PDF's Western encoding) are as wide as. */
const ACCENTED = 'AAAAAAACEEEEIIIIDNOOOOOxOUUUUYPBaaaaaaaceeeeiiiidnooooo-ouuuuypy';

/** The characters outside Latin-1 that the PDF's Western encoding (WinAnsi) still has. */
const WIN_ANSI: Readonly<Record<string, number>> = {
  '€': 0x80,
  '…': 0x85,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '™': 0x99,
};
const ELLIPSIS = 0x85;

/** `text` in the PDF's Western encoding, a byte a character; what it lacks becomes `?`. */
function encode(text: string): number[] {
  return Array.from(text.normalize('NFC'), (character) => {
    const code = character.codePointAt(0) ?? 0x3f;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code;
    return WIN_ANSI[character] ?? 0x3f;
  });
}

/** One encoded character's width at size 1. */
function widthOf(font: Font, byte: number): number {
  if (font === 'F1') return 0.6;
  const table = font === 'F2' ? HELVETICA_BOLD : HELVETICA;
  if (byte >= 0x20 && byte <= 0x7e) return (table[byte - 0x20] ?? 556) / 1000;
  if (byte >= 0xc0) return widthOf(font, ACCENTED.charCodeAt(byte - 0xc0));
  if (byte === ELLIPSIS || byte === 0x97 || byte === 0x99) return 1;
  return byte === 0xa0 ? 0.278 : 0.556;
}

function widthOfAll(font: Font, bytes: readonly number[], size: number): number {
  return bytes.reduce((sum, byte) => sum + widthOf(font, byte), 0) * size;
}

/** As many of `bytes` as fit in `width` with an ellipsis after them: there was more. */
function cutShort(font: Font, bytes: readonly number[], size: number, width: number): number[] {
  const kept = [...bytes];
  while (kept.length > 0 && widthOfAll(font, [...kept, ELLIPSIS], size) > width) kept.pop();
  while (kept.at(-1) === 0x20) kept.pop();
  return [...kept, ELLIPSIS];
}

/** `bytes` when they fit in `width`; otherwise cut short. */
function fitted(font: Font, bytes: readonly number[], size: number, width: number): number[] {
  return widthOfAll(font, bytes, size) <= width ? [...bytes] : cutShort(font, bytes, size, width);
}

/** `text` broken at its spaces into lines no wider than `width`; a word too long for a line is cut. */
function wrapped(font: Font, text: string, size: number, width: number): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  for (const word of text.split(/\s+/).filter((part) => part !== '')) {
    let bytes = encode(word);
    const joined = line.length === 0 ? bytes : [...line, 0x20, ...bytes];
    if (widthOfAll(font, joined, size) <= width) {
      line = joined;
      continue;
    }
    if (line.length > 0) lines.push(line);
    // A word wider than the line by itself goes on as many lines as it takes.
    while (widthOfAll(font, bytes, size) > width && bytes.length > 1) {
      let count = bytes.length - 1;
      while (count > 1 && widthOfAll(font, bytes.slice(0, count), size) > width) count -= 1;
      lines.push(bytes.slice(0, count));
      bytes = bytes.slice(count);
    }
    line = bytes;
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

/** A number as a PDF writes it: at most three decimals, no trailing zeros. */
function number(value: number): string {
  return String(Number(value.toFixed(3)));
}

/** Encoded text as a PDF string: the bytes as they are, with `(`, `)`, and `\` escaped. */
function pdfString(bytes: readonly number[]): string {
  return `(${bytes
    .map((byte) => {
      const character = String.fromCharCode(byte);
      return character === '(' || character === ')' || character === '\\'
        ? `\\${character}`
        : character;
    })
    .join('')})`;
}

/** Draws on one page, whose top left corner is the origin, as the app's drawing has it. */
class PageDrawing {
  readonly #height: number;
  readonly #operations: string[] = [];

  constructor(height: number) {
    this.#height = height;
  }

  /** One line of encoded text whose top is at `top`. */
  text(font: Font, size: number, x: number, top: number, bytes: readonly number[]): void {
    const baseline = this.#height - top - ASCENT * size;
    this.#operations.push(
      `BT /${font} ${number(size)} Tf ${number(x)} ${number(baseline)} Td ${pdfString(bytes)} Tj ET`,
    );
  }

  /** A filled black rectangle. */
  box(x: number, top: number, width: number, height: number): void {
    this.#operations.push(
      `${number(x)} ${number(this.#height - top - height)} ${number(width)} ${number(height)} re`,
    );
  }

  /** Fills the rectangles drawn since the last fill. */
  fill(): void {
    this.#operations.push('f');
  }

  get content(): string {
    return this.#operations.join('\n');
  }
}

/** The QR code in a square of `side` at `x`, `top`, with one module of white around it. */
function drawQr(page: PageDrawing, text: string, x: number, top: number, side: number): void {
  const code = qrCode(text);
  const module = side / (code.size + 2);
  for (let row = 0; row < code.size; row += 1) {
    let column = 0;
    while (column < code.size) {
      if (!code.dark(column, row)) {
        column += 1;
        continue;
      }
      // One rectangle for each run of dark modules in a row.
      let end = column;
      while (end < code.size && code.dark(end, row)) end += 1;
      page.box(
        x + (column + 1) * module,
        top + (row + 1) * module,
        (end - column) * module,
        module,
      );
      column = end;
    }
  }
  page.fill();
}

/** One sticker in its rectangle: the QR code on the left, the words on the right. */
function drawSticker(
  page: PageDrawing,
  sticker: Sticker,
  rect: { x: number; y: number; width: number; height: number },
): void {
  const { inset, gap, code, bin, title } = STICKER_LAYOUT;
  const left = rect.x + inset;
  const top = rect.y + inset;
  const side = rect.height - 2 * inset;
  drawQr(page, stickerQrText(sticker.sku), left, top, side);

  const textLeft = left + side + gap;
  const textWidth = rect.width - 2 * inset - side - gap;
  const bottom = top + side;
  let y = top;
  if (sticker.clientCode !== undefined && sticker.clientCode !== '') {
    const size = Math.min(code.maxSize, side / code.sideDivisor);
    page.text('F1', size, textLeft, y, fitted('F1', encode(sticker.clientCode), size, textWidth));
    y += size * LINE_HEIGHT;
  }
  if (sticker.bin !== undefined && sticker.bin !== '') {
    const size = Math.min(bin.maxSize, side / bin.sideDivisor);
    const words = fitted('F2', encode(`Bin ${sticker.bin}`), size, textWidth);
    page.text('F2', size, textLeft, y + bin.gapAbove, words);
    y += size * LINE_HEIGHT + bin.gapAbove;
  }
  if (sticker.title !== undefined && sticker.title !== '') {
    const size = Math.min(title.maxSize, side / title.sideDivisor);
    const lineHeight = size * LINE_HEIGHT;
    const room = Math.floor((bottom - y - title.gapAbove) / lineHeight);
    const lines = wrapped('F3', sticker.title, size, textWidth);
    lines.slice(0, room).forEach((line, index) => {
      // The last line that fits says there was more.
      const isCut = index === room - 1 && lines.length > room;
      const words = isCut ? cutShort('F3', line, size, textWidth) : line;
      page.text('F3', size, textLeft, y + title.gapAbove + index * lineHeight, words);
    });
  }
}

/**
 * The stickers as one PDF in the label size: on a roll a page each, on a letter sheet 30 to a
 * page, in the order given. The words are the ones `stickerWords` lists and the QR code holds
 * `stickerQrText`, as on the app's sticker.
 */
export function stickerPdf(
  stickers: readonly Sticker[],
  format: StickerFormat,
): Uint8Array<ArrayBuffer> {
  const pages: PageDrawing[] = [];
  stickers.forEach((sticker, index) => {
    const { sheet } = format;
    if (sheet === undefined) {
      const page = new PageDrawing(format.page.height);
      pages.push(page);
      drawSticker(page, sticker, { x: 0, y: 0, ...format.sticker });
      return;
    }
    const slot = index % sheet.perPage;
    if (slot === 0) pages.push(new PageDrawing(format.page.height));
    const page = pages.at(-1);
    if (page === undefined) return;
    drawSticker(page, sticker, {
      x: sheet.origin.x + (slot % sheet.columns) * sheet.pitch.width,
      y: sheet.origin.y + Math.floor(slot / sheet.columns) * sheet.pitch.height,
      ...format.sticker,
    });
  });
  return write(pages, format);
}

/** The pages as a PDF file: the objects, then the table that says where each starts. */
function write(pages: readonly PageDrawing[], format: StickerFormat): Uint8Array<ArrayBuffer> {
  const fonts = Object.keys(FONTS) as Font[];
  // 1 the catalog, 2 the page list, 3 to 5 the fonts, 6 the document's information, then a page
  // and its drawing for each page.
  const firstPage = 4 + fonts.length;
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${String(pages.length)} /Kids [${pages
      .map((_, index) => `${String(firstPage + index * 2)} 0 R`)
      .join(' ')}] >>`,
    ...fonts.map(
      (font) =>
        `<< /Type /Font /Subtype /Type1 /BaseFont /${FONTS[font]} /Encoding /WinAnsiEncoding >>`,
    ),
    '<< /Title (Listora stickers) /Producer (Listora) >>',
  ];
  const resources = `<< /Font << ${fonts
    .map((font, index) => `/${font} ${String(3 + index)} 0 R`)
    .join(' ')} >> >>`;
  pages.forEach((page, index) => {
    const content = page.content;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(format.page.width)} ${number(
        format.page.height,
      )}] /Resources ${resources} /Contents ${String(firstPage + index * 2 + 1)} 0 R >>`,
      `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
    );
  });

  // The second line's four high bytes tell a mail program the file is not plain text.
  let file = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const table = file.length;
  file += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`;
  for (const offset of offsets) file += `${String(offset).padStart(10, '0')} 00000 n \n`;
  file += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info ${String(
    3 + fonts.length,
  )} 0 R >>\nstartxref\n${String(table)}\n%%EOF\n`;
  // Every character is one byte: the text was encoded before it was written.
  return Uint8Array.from(file, (character) => character.charCodeAt(0));
}
