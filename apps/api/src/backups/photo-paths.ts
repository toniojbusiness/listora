/**
 * Where a photo goes in a full backup (docs/features/backups.md): `Photos/<whose>/<item>/<n>.jpg`.
 *
 * A locked zip still shows its file names to anyone who has the file, so a path never holds a
 * person's name: a client is "Client 1", and a client's item is its code. An item with no code
 * (the seller's own, one not sorted yet, one moved to a client and not coded yet) is its title
 * and the last six characters of its id, which keeps two items with one title apart. A path is
 * made from the item alone, so the item's row in `Items.csv` and its photos name the same
 * folder. The system code is in no path, as it is in no file (docs/features/clients.md).
 */
import type { ClientAgreementContentType, ItemOwnership } from '@listora/db';
import { assertNever } from '@listora/shared';

export const PHOTOS_FOLDER = 'Photos';
export const AGREEMENTS_FOLDER = 'Agreements';

/** The longest an item's title is in a folder name, in characters. */
const MAX_TITLE_LENGTH = 60;
const UNTITLED = 'Untitled item';

/**
 * What no file name may hold on Windows, macOS, or in a zip path: the separators and wildcards,
 * and control characters.
 */
// eslint-disable-next-line no-control-regex -- control characters are what this removes
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** The item a folder is named for. */
export interface PhotoFolderItem {
  id: string;
  ownership: ItemOwnership;
  /** The client's number, for a client's item. */
  clientNumber: number | null;
  clientCode: string | null;
  title: string | null;
}

/** Whose the item is, as the app's lists say it; never a person's name. */
export function ownerLabel(item: Pick<PhotoFolderItem, 'ownership' | 'clientNumber'>): string {
  switch (item.ownership) {
    case 'client':
      // The database holds a client's item to its client, so the number is there.
      return item.clientNumber === null ? 'To sort' : `Client ${String(item.clientNumber)}`;
    case 'own':
      return 'My own';
    case 'unsorted':
      return 'To sort';
    default:
      return assertNever(item.ownership);
  }
}

/** The folder of an item's photos: `Photos/Client 1/JR044`. */
export function itemPhotoFolder(item: PhotoFolderItem): string {
  return `${PHOTOS_FOLDER}/${ownerLabel(item)}/${itemFolderName(item)}`;
}

/** The path of an item's photo, counted from 1 in the order the app shows them. */
export function photoPath(folder: string, number: number): string {
  return `${folder}/${String(number)}.jpg`;
}

/**
 * Where a page of a client's signed agreement goes in a full backup:
 * `Agreements/Client 1/Page 1.jpg`. The client is their number, as everywhere in a path.
 */
export function agreementPagePath(page: {
  clientNumber: number;
  position: number;
  contentType: ClientAgreementContentType;
}): string {
  const extension = page.contentType === 'application/pdf' ? 'pdf' : 'jpg';
  return `${AGREEMENTS_FOLDER}/Client ${String(page.clientNumber)}/Page ${String(page.position)}.${extension}`;
}

function itemFolderName(item: PhotoFolderItem): string {
  if (item.clientCode !== null) return safeName(item.clientCode) || idSuffix(item.id);
  return `${safeName(item.title ?? '') || UNTITLED} ${idSuffix(item.id)}`;
}

/** The last six characters of the id's hex: random in a UUIDv7, so no two items share them by plan. */
function idSuffix(id: string): string {
  return id.replaceAll('-', '').slice(-6);
}

/**
 * Text as a file name: unsafe characters become spaces, spaces are tidied, and it is cut to
 * `MAX_TITLE_LENGTH` characters (whole ones, so no emoji is split) with no dot or space at
 * either end, which Windows refuses.
 */
export function safeName(text: string): string {
  const tidy = text.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(tidy)
    .slice(0, MAX_TITLE_LENGTH)
    .join('')
    .replace(/^[. ]+|[. ]+$/g, '');
}
