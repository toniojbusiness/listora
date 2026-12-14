// The size of a built folder (docs/features/web.md, "The size of the built files"):
//
//   node tools/bundle-size.ts <built folder>
//
// It prints what a browser downloads to show the first page (the page itself and the scripts and
// style sheets it names), then everything else by kind, each as it is on disk and as it travels
// (gzip, which is what the hosting sends). It only measures: it never fails a build.
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

export interface FileSize {
  /** The file, relative to the built folder. */
  readonly file: string;
  readonly bytes: number;
  readonly gzipBytes: number;
  /** True for the page and what the page itself names: downloaded before anything shows. */
  readonly first: boolean;
}

/** The files a page names in a `src` or `href` of its own site. */
export function namedBy(html: string): string[] {
  return [...html.matchAll(/(?:src|href)="\/([^"#?]+)/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/** Every file of a built folder with its sizes, largest first. */
export async function measureBundle(dir: string): Promise<FileSize[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
  const first = new Set<string>(['index.html']);
  if (files.includes('index.html')) {
    const named = namedBy(await readFile(join(dir, 'index.html'), 'utf8'));
    // A picture or a font the page names is fetched beside the first paint, not before it.
    for (const file of named) if (['.js', '.css'].includes(extname(file))) first.add(file);
  }
  const sizes = await Promise.all(
    files.map(async (file) => {
      const content = await readFile(join(dir, file));
      return {
        file,
        bytes: content.byteLength,
        gzipBytes: gzipSync(content).byteLength,
        first: first.has(file),
      };
    }),
  );
  return sizes.sort((a, b) => b.bytes - a.bytes);
}

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1).padStart(8)} kB`;

function total(sizes: readonly FileSize[]): { bytes: number; gzipBytes: number } {
  return {
    bytes: sizes.reduce((sum, size) => sum + size.bytes, 0),
    gzipBytes: sizes.reduce((sum, size) => sum + size.gzipBytes, 0),
  };
}

/** The sizes as the lines the tool prints. */
export function report(sizes: readonly FileSize[]): string[] {
  const line = (name: string, of: { bytes: number; gzipBytes: number }): string =>
    `${name.padEnd(44)}${kb(of.bytes)}${kb(of.gzipBytes)}`;
  const kinds = new Map<string, FileSize[]>();
  for (const size of sizes) {
    const kind = extname(size.file) || 'other';
    kinds.set(kind, [...(kinds.get(kind) ?? []), size]);
  }
  const first = sizes.filter((size) => size.first);
  const files = (count: number): string => (count === 1 ? '1 file' : `${String(count)} files`);
  return [
    `${''.padEnd(44)}${'on disk'.padStart(11)}${'gzip'.padStart(11)}`,
    line(`the first page (${files(first.length)})`, total(first)),
    ...first.map((size) => line(`  ${size.file}`, size)),
    ...[...kinds.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([kind, ofKind]) => line(`every ${kind} (${files(ofKind.length)})`, total(ofKind))),
    line(`everything (${files(sizes.length)})`, total(sizes)),
  ];
}

async function main(argv: readonly string[]): Promise<number> {
  const [dir, ...rest] = argv;
  if (dir === undefined || rest.length > 0) {
    process.stderr.write('Usage: node tools/bundle-size.ts <built folder>\n');
    return 2;
  }
  for (const line of report(await measureBundle(resolve(dir)))) {
    process.stdout.write(`bundle size: ${line}\n`);
  }
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
