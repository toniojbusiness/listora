// Saving stickers from the website (docs/features/pack-check.md, "The website's sticker"): one
// item's sticker as a PDF under the app's file name, or many at once as one zip with the app's
// folders or as one PDF to print. A list's row has no bin, which the sticker prints, so each
// item is read first (`getItem`), as the app reads it. Reading is all it does to an item.
import type { ApiClient } from '../../../api/client.ts';
import { unwrap } from '../../../api/problem.ts';
import { BackupZip } from '../../backups/zip.ts';
import type { Item, ItemSummary } from '../words.ts';
import {
  combinedFileName,
  compareInCodeOrder,
  savedSentence,
  stickerCount,
  stickerFileName,
  stickerFilePath,
  stickerFilePlace,
  type StickerFilePlace,
} from './file-place.ts';
import type { Sticker, StickerFormat } from './label.ts';
import { stickerPdf } from './pdf.ts';

/** How many items are read at once, as in the app. */
const PARALLEL = 4;

/** What the sticker shows of an item: its codes, its bin, and its title. */
export function stickerOf(item: Item): Sticker {
  return {
    sku: item.sku,
    clientCode: item.clientCode,
    bin: item.storageLocation?.code,
    title: item.details.title,
  };
}

function placeOf(sticker: Sticker): StickerFilePlace {
  return stickerFilePlace(sticker.clientCode, sticker.sku);
}

/** A file to hand to the browser's Downloads. */
export interface SavedFile {
  readonly name: string;
  readonly file: Blob;
  /** What to say once it is saved. */
  readonly said: string;
}

/** An item whose sticker was not made, and why, in the server's words. */
export interface StickerFailure {
  readonly itemId: string;
  /** What a sentence calls the item: its client code, or its title. */
  readonly name: string;
  readonly reason: string;
}

async function readSticker(
  api: ApiClient,
  item: ItemSummary,
  signal?: AbortSignal,
): Promise<Sticker> {
  const read = unwrap(
    await api.GET('/v1/items/{itemId}', {
      params: { path: { itemId: item.id } },
      ...(signal === undefined ? {} : { signal }),
    }),
  );
  return stickerOf(read);
}

/**
 * One item's sticker as a PDF named as the app names it: `8.pdf` for `JR008`. The name says the
 * client's folder too, since a browser saves every file into one Downloads folder.
 */
export async function oneSticker(
  api: ApiClient,
  item: ItemSummary,
  format: StickerFormat,
): Promise<SavedFile> {
  const sticker = await readSticker(api, item);
  const place = placeOf(sticker);
  const name = stickerFileName(place);
  return {
    name,
    file: new Blob([stickerPdf([sticker], format)], { type: 'application/pdf' }),
    said: `Saved ${name} to your Downloads. In the app it is ${stickerFilePath(place)}.`,
  };
}

/** What a run of many stickers came to. */
export interface ManyStickers {
  /** The zip or the one PDF; nothing when no sticker could be made. */
  readonly saved?: SavedFile;
  readonly failures: readonly StickerFailure[];
}

export type ManyKind = 'files' | 'onePdf';

export interface ManyOptions {
  readonly kind: ManyKind;
  readonly format: StickerFormat;
  /** When it is made: the zip's entries' date, and the day in a file's name (the seller's own). */
  readonly madeAt: Date;
  /** Called as each item is read: how many are done, of how many. */
  readonly onProgress?: (done: number, total: number) => void;
  readonly signal?: AbortSignal;
}

/** `2026-12-22`, the day on the seller's own calendar. */
function dayOf(date: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Reads the items a few at a time; the stickers come back in the order the items were given. */
async function readAll(
  api: ApiClient,
  items: readonly ItemSummary[],
  options: ManyOptions,
): Promise<{ stickers: Sticker[]; failures: StickerFailure[] }> {
  const read = new Map<number, Sticker>();
  const failures: StickerFailure[] = [];
  let next = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) continue;
      options.signal?.throwIfAborted();
      try {
        read.set(index, await readSticker(api, item, options.signal));
      } catch (error) {
        options.signal?.throwIfAborted();
        failures.push({
          itemId: item.id,
          name: item.clientCode ?? item.title ?? 'An item',
          reason: error instanceof Error ? error.message : 'It could not be read.',
        });
      }
      done += 1;
      options.onProgress?.(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return {
    stickers: [...read.entries()].sort(([left], [right]) => left - right).map(([, value]) => value),
    failures,
  };
}

/** The stickers as one zip with the app's folders: `Listora Stickers/JR/8.pdf`. */
async function zipOf(stickers: readonly Sticker[], options: ManyOptions): Promise<Blob> {
  const parts: Blob[] = [];
  const zip = new BackupZip(
    {
      write: (chunk) => {
        // A chunk is only valid until `write` settles: a blob keeps its own copy.
        parts.push(new Blob([chunk]));
        return Promise.resolve();
      },
    },
    { madeAt: options.madeAt, signal: options.signal },
  );
  const taken = new Set<string>();
  for (const sticker of stickers) {
    const place = placeOf(sticker);
    // Two items never share a place in one account; if they ever did, neither is lost.
    let copy = 1;
    while (taken.has(stickerFilePath(place, copy))) copy += 1;
    const path = stickerFilePath(place, copy);
    taken.add(path);
    await zip.add(path, stickerPdf([sticker], options.format), { compress: true });
  }
  await zip.finish();
  return new Blob(parts, { type: 'application/zip' });
}

/**
 * Many items' stickers in one file: a zip with a PDF for each in its client's folder, or one PDF
 * of them all in code order, client by client. An item that cannot be read is left out and
 * named in `failures`; the others are still saved.
 */
export async function manyStickers(
  api: ApiClient,
  items: readonly ItemSummary[],
  options: ManyOptions,
): Promise<ManyStickers> {
  const { stickers, failures } = await readAll(api, items, options);
  if (stickers.length === 0) return { failures };
  const places = stickers.map(placeOf);
  const day = dayOf(options.madeAt);
  if (options.kind === 'onePdf') {
    const ordered = stickers
      .map((sticker, index) => ({ sticker, index, place: placeOf(sticker) }))
      .sort(
        (left, right) => compareInCodeOrder(left.place, right.place) || left.index - right.index,
      )
      .map((entry) => entry.sticker);
    const name = `${combinedFileName(places, day)}.pdf`;
    return {
      saved: {
        name,
        file: new Blob([stickerPdf(ordered, options.format)], { type: 'application/pdf' }),
        said: `Saved ${stickerCount(stickers.length)} in one PDF: ${name}, in your Downloads.`,
      },
      failures,
    };
  }
  const name = `Listora Stickers ${day}.zip`;
  return {
    saved: {
      name,
      file: await zipOf(stickers, options),
      said: `${savedSentence(places).replace(/\.$/, '')}, in ${name}, in your Downloads.`,
    },
    failures,
  };
}
