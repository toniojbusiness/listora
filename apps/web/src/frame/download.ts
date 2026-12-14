// Saving a file the API answered (a spreadsheet, a backup) to the computer. The file's name
// comes from the server and is cleaned before it is used: a name is never a path.

const MAX_NAME_LENGTH = 120;

/**
 * A name safe to save under: no folder, no control character, nothing a file system reserves,
 * no leading dot, and not too long. `fallback` when nothing usable is left.
 */
export function cleanFileName(name: string, fallback: string): string {
  const cleaned = name
    .normalize('NFC')
    // Only the last part of anything that looks like a path.
    .split(/[/\\]/)
    .at(-1)
    ?.replace(/[\p{Cc}<>:"|?*]/gu, '')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '')
    .slice(0, MAX_NAME_LENGTH);
  return cleaned === undefined || cleaned === '' ? fallback : cleaned;
}

/** The file name an answer's `Content-Disposition` gives, cleaned; `fallback` when it gives none. */
export function fileNameOf(response: Response, fallback: string): string {
  const header = response.headers.get('content-disposition') ?? '';
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1];
  if (encoded !== undefined) {
    try {
      return cleanFileName(decodeURIComponent(encoded.trim()), fallback);
    } catch {
      // Not valid percent-encoding: the plain name below, or the fallback.
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header);
  return cleanFileName(plain?.[1] ?? plain?.[2] ?? '', fallback);
}

/**
 * Hands a file to the browser's Downloads under a cleaned name. The file stays on that
 * computer: say so where it holds other people's details.
 */
export function saveFile(file: Blob, name: string, fallback = 'Listora file'): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = cleanFileName(name, fallback);
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // After the click has been taken up, so the download is not cut off.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
