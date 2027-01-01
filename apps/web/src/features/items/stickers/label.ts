// The item sticker as the website makes it: the same label as the app's
// (`StickerSheet` in the iPad app, docs/features/pack-check.md, "Item stickers"). The one
// statement of the label is `packages/shared/fixtures/stickers.json`, which the app's tests and
// this folder's tests both hold their maker to: the label sizes, what the QR code holds, the
// words, and where a saved file goes.

/** A label size, in points (72 to the inch). The ids are the app's (`StickerFormat`). */
export interface StickerFormat {
  readonly id: 'roll225x125' | 'roll2125x1' | 'sheet30';
  readonly name: string;
  readonly detail: string;
  /** One sticker. */
  readonly sticker: { readonly width: number; readonly height: number };
  /** The page: one sticker on a roll, a letter sheet otherwise. */
  readonly page: { readonly width: number; readonly height: number };
  /** A letter sheet's stickers: how many a page, in how many columns, from where, how far apart. */
  readonly sheet?: {
    readonly perPage: number;
    readonly columns: number;
    readonly origin: { readonly x: number; readonly y: number };
    readonly pitch: { readonly width: number; readonly height: number };
  };
}

const ROLL_225_125: StickerFormat = {
  id: 'roll225x125',
  name: 'Label roll, 2.25 × 1.25 in',
  detail: 'Dymo 30334, Rollo, Zebra, Munbyn',
  sticker: { width: 162, height: 90 },
  page: { width: 162, height: 90 },
};
const ROLL_2125_1: StickerFormat = {
  id: 'roll2125x1',
  name: 'Label roll, 2.125 × 1 in',
  detail: 'Dymo 30336, Brother',
  sticker: { width: 153, height: 72 },
  page: { width: 153, height: 72 },
};
const SHEET_30: StickerFormat = {
  id: 'sheet30',
  name: 'Letter sheet, 30 per page',
  detail: 'Avery 5160 and other address labels',
  sticker: { width: 189, height: 72 },
  page: { width: 612, height: 792 },
  sheet: { perPage: 30, columns: 3, origin: { x: 13.5, y: 36 }, pitch: { width: 198, height: 72 } },
};

/** The label sizes, in the app's order. */
export const STICKER_FORMATS: readonly StickerFormat[] = [ROLL_225_125, ROLL_2125_1, SHEET_30];

/** The label size a sticker is made in until another is chosen: the app's own first choice. */
export const DEFAULT_STICKER_FORMAT = ROLL_225_125;

/** How a sticker is laid out inside its rectangle, in points; the app's numbers. */
export const STICKER_LAYOUT = {
  /** The margin all round. */
  inset: 6,
  /** Between the QR code and the words. */
  gap: 6,
  /** The client code: at most this size, and the QR code's side over the divisor. */
  code: { maxSize: 14, sideDivisor: 4.2 },
  /** "Bin B-12", with its gap above. */
  bin: { maxSize: 11, sideDivisor: 5.5, gapAbove: 2 },
  /** The title, wrapped in what is left, with its gap above. */
  title: { maxSize: 8, sideDivisor: 7.5, gapAbove: 2 },
} as const;

/** What a sticker shows of an item. */
export interface Sticker {
  /** The item's own Listora code, which only the QR code holds. */
  readonly sku: string;
  /** The code the seller sees on the item, when it has one. */
  readonly clientCode?: string | undefined;
  /** The item's bin, `B-12`. */
  readonly bin?: string | undefined;
  readonly title?: string | undefined;
}

/** What an item sticker's QR code holds: the link the iPad's Camera opens in Listora. */
export function stickerQrText(sku: string): string {
  return `listora://item/${sku}`;
}

/** The words a sticker prints, top to bottom: the client code, the bin, the title. */
export function stickerWords(sticker: Sticker): string[] {
  const words: string[] = [];
  if (sticker.clientCode !== undefined && sticker.clientCode !== '') words.push(sticker.clientCode);
  if (sticker.bin !== undefined && sticker.bin !== '') words.push(`Bin ${sticker.bin}`);
  if (sticker.title !== undefined && sticker.title !== '') words.push(sticker.title);
  return words;
}
