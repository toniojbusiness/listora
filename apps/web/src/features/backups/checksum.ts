// Whether a file that was read is the file the server named: its size and its SHA-256
// (`BackupChecksum` on the iPad). A photo or a page that is anything else is never put in a
// backup.

const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** Lowercase hex SHA-256 of `bytes`, by the browser's own crypto. */
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let hex = '';
  for (const byte of digest) hex += HEX[byte] ?? '';
  return hex;
}

export async function matchesNamedFile(
  bytes: Uint8Array<ArrayBuffer>,
  named: { readonly byteSize: number; readonly sha256: string },
): Promise<boolean> {
  return bytes.byteLength === named.byteSize && (await sha256Hex(bytes)) === named.sha256;
}
