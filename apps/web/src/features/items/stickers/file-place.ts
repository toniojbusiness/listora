// Where a saved sticker goes and what its file is called: the app's rule
// (`StickerFilePlace` and `StickerBatchSummary` in the iPad app's Core,
// docs/features/pack-check.md, "Saving a sticker as a file"), held to it by the shared fixture
// `packages/shared/fixtures/stickers.json`.

/** The one folder every saved sticker is in. */
export const ROOT_FOLDER = 'Listora Stickers';
/** The folder of the items that are no client's. */
export const OWN_STOCK_FOLDER = 'My stock';
/** The folder of a client code that is not letters and then a number. */
export const OTHER_CODES_FOLDER = 'Other codes';

/** A sticker's place: `JR` and `8` for `JR008`; "My stock" and the item's own Listora code. */
export interface StickerFilePlace {
  /** The folder inside "Listora Stickers". */
  readonly folder: string;
  /** The file's name without `.pdf`. */
  readonly name: string;
}

/** A name a file can have everywhere, as the app cleans it. */
function fileSafe(text: string): string {
  const cleaned = Array.from(text, (character) =>
    /[/:\\\p{Cc}]/u.test(character) ? '-' : character,
  )
    .join('')
    .trim()
    .replace(/^\.+/, '');
  return cleaned === '' ? 'sticker' : cleaned;
}

/** The place of the sticker of an item with this client code (when it has one) and Listora code. */
export function stickerFilePlace(clientCode: string | undefined, sku: string): StickerFilePlace {
  const code = clientCode?.trim() ?? '';
  if (code === '') return { folder: OWN_STOCK_FOLDER, name: fileSafe(sku) };
  const match = /^([A-Za-z]+)([0-9]+)$/.exec(code);
  if (match?.[1] === undefined || match[2] === undefined) {
    return { folder: OTHER_CODES_FOLDER, name: fileSafe(code) };
  }
  const number = match[2].replace(/^0+/, '');
  return { folder: match[1].toUpperCase(), name: number === '' ? '0' : number };
}

/** `8.pdf`; `8 (2).pdf` for a second file of that name. */
export function stickerFileName(place: StickerFilePlace, copy = 1): string {
  return copy > 1 ? `${place.name} (${String(copy)}).pdf` : `${place.name}.pdf`;
}

/** `Listora Stickers/JR/8.pdf`. */
export function stickerFilePath(place: StickerFilePlace, copy = 1): string {
  return `${ROOT_FOLDER}/${place.folder}/${stickerFileName(place, copy)}`;
}

function rank(place: StickerFilePlace): number {
  if (place.folder === OWN_STOCK_FOLDER) return 2;
  return place.folder === OTHER_CODES_FOLDER ? 1 : 0;
}

/**
 * Code order, client by client: the clients by their letters, each client's by number, then any
 * other codes, then the seller's own stock. Negative when `left` comes first.
 */
export function compareInCodeOrder(left: StickerFilePlace, right: StickerFilePlace): number {
  if (rank(left) !== rank(right)) return rank(left) - rank(right);
  if (left.folder !== right.folder) return left.folder < right.folder ? -1 : 1;
  // A number has no leading zeros, so the shorter one is the smaller one.
  if (rank(left) === 0 && left.name.length !== right.name.length) {
    return left.name.length - right.name.length;
  }
  return left.name.localeCompare(right.name, 'en', { numeric: true });
}

/** "42 stickers", "1 sticker". */
export function stickerCount(count: number): string {
  return count === 1 ? '1 sticker' : `${String(count)} stickers`;
}

/** The folders in code order, each with how many stickers it got. */
export function stickerGroups(
  places: readonly StickerFilePlace[],
): { folder: string; count: number }[] {
  const first = new Map<string, StickerFilePlace>();
  const counts = new Map<string, number>();
  for (const place of places) {
    if (!first.has(place.folder)) first.set(place.folder, place);
    counts.set(place.folder, (counts.get(place.folder) ?? 0) + 1);
  }
  return [...first.values()]
    .sort(compareInCodeOrder)
    .map((place) => ({ folder: place.folder, count: counts.get(place.folder) ?? 0 }));
}

/** "Saved 42 stickers: 30 in JR, 12 in TW." With one folder, "Saved 30 stickers in JR." */
export function savedSentence(places: readonly StickerFilePlace[]): string {
  const groups = stickerGroups(places);
  const only = groups[0];
  if (groups.length === 1 && only !== undefined) {
    return `Saved ${stickerCount(places.length)} in ${only.folder}.`;
  }
  const folders = groups.map((group) => `${String(group.count)} in ${group.folder}`).join(', ');
  return `Saved ${stickerCount(places.length)}: ${folders}.`;
}

/**
 * The name of one PDF of them all, for what it holds and the day (`2026-12-22`, the seller's
 * own): `42 stickers - JR, TW - 2026-12-22`, without `.pdf`.
 */
export function combinedFileName(places: readonly StickerFilePlace[], day: string): string {
  const groups = stickerGroups(places);
  const shown = groups
    .slice(0, 4)
    .map((group) => group.folder)
    .join(', ');
  const folders = groups.length > 4 ? `${shown} and ${String(groups.length - 4)} more` : shown;
  return [stickerCount(places.length), folders, day].filter((part) => part !== '').join(' - ');
}
