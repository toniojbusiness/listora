// How the backup screen writes a file's size, as the iPad does (`BackupFormat.size`): the way
// Finder shows it, in thousands. It is a size on disk, never money or days.

const KILO = 1000;

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const twoDecimals = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** `13 KB`, `412.5 MB`, `1.82 GB`. */
export function fileSize(bytes: number): string {
  if (bytes < KILO) return bytes === 1 ? '1 byte' : `${whole.format(bytes)} bytes`;
  if (bytes < KILO ** 2) return `${whole.format(bytes / KILO)} KB`;
  if (bytes < KILO ** 3) return `${oneDecimal.format(bytes / KILO ** 2)} MB`;
  return `${twoDecimals.format(bytes / KILO ** 3)} GB`;
}
