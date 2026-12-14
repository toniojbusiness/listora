// The bundle guard: fails a build whose files hold something a browser must never be sent
// (docs/features/web.md, "What must never be in the built files").
//
//   node tools/bundle-guard.ts <built folder> [--allow-dev-sign-in]
//
// It reads every built file. `--allow-dev-sign-in` is for the build the web's own tests run
// against (`LISTORA_WEB_DEV_SIGN_IN=1`), which is never the folder a deploy uploads.
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface Finding {
  /** The file, relative to the built folder. */
  file: string;
  /** What is wrong with it, in words. */
  problem: string;
}

export interface GuardOptions {
  /** True for a build that asked for the dev sign-in by name; never for one that is uploaded. */
  allowDevSignIn?: boolean;
}

interface Rule {
  problem: string;
  pattern: RegExp;
}

// Each is a string a browser must never be sent, or one the page's own policy would refuse.
// A leaked Node import is a quoted specifier (`from"node:fs"`); a bare `node:` would also match
// every minified object that has a `node` property. An AWS key id is `AKIA` and 16 more
// characters; those four letters alone turn up by chance in encoded data.
const FORBIDDEN: readonly Rule[] = [
  { problem: 'imports a Node module', pattern: /["'`]node:[a-z_/]+["'`]/ },
  { problem: 'holds a database address', pattern: /postgres(?:ql)?:\/\// },
  { problem: 'holds an Anthropic key', pattern: /sk-ant/ },
  { problem: 'holds an AWS access key id', pattern: /AKIA[0-9A-Z]{16}/ },
  { problem: 'holds a private key', pattern: /BEGIN [A-Z ]*PRIVATE KEY/ },
  { problem: 'names the token encryption key', pattern: /TOKEN_ENCRYPTION_KEY/ },
  { problem: 'holds the phone runtime', pattern: /phone-runtime/ },
  { problem: 'points at a source map', pattern: /sourceMappingURL=/ },
  // The page's policy lets a picture come from the site's own files, a `blob:`, or the photo
  // host (`img-src`), so one inlined as a `data:` address would be refused in the browser. A
  // picture a screen imports is always built as a file (`assetsInlineLimit: 0`, vite.config.ts).
  { problem: 'holds a picture inlined as a data: address', pattern: /data:image\// },
];
const DEV_SIGN_IN: Rule = { problem: 'holds the dev sign-in', pattern: /\/dev\/auth/ };

/** A page or a style sheet that loads something from another site. */
const FOREIGN_LOAD = /(?:src|href)\s*=\s*["']?(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//i;

// Code, styles, fonts, and pictures. Anything else (a `.json`, a `.map`, a fixture) is data
// or a leak; the one `config.json` is written at deploy time, not built.
const ALLOWED_KINDS = new Set([
  '.html',
  '.js',
  '.css',
  '.woff2',
  '.ttf',
  '.svg',
  '.png',
  '.ico',
  '.webmanifest',
  '.txt',
]);

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Every problem in a built folder; empty when the folder may be served. */
export async function scanBundle(dir: string, options: GuardOptions = {}): Promise<Finding[]> {
  const rules = options.allowDevSignIn === true ? FORBIDDEN : [...FORBIDDEN, DEV_SIGN_IN];
  const findings: Finding[] = [];
  const files = await filesUnder(dir);
  if (!files.some((file) => relative(dir, file) === 'index.html')) {
    findings.push({ file: 'index.html', problem: 'is missing: this is not a built web app' });
  }
  for (const path of files) {
    const file = relative(dir, path);
    const kind = extname(path).toLowerCase();
    if (!ALLOWED_KINDS.has(kind)) {
      findings.push({
        file,
        problem: `is a ${kind || 'nameless'} file, which the app never ships`,
      });
      continue;
    }
    // Latin-1 keeps every byte, so the same search covers text and fonts.
    const content = (await readFile(path)).toString('latin1');
    for (const rule of rules) {
      if (rule.pattern.test(content)) findings.push({ file, problem: rule.problem });
    }
    if ((kind === '.html' || kind === '.css') && FOREIGN_LOAD.test(content)) {
      findings.push({ file, problem: 'loads something from another site' });
    }
  }
  return findings;
}

async function main(argv: readonly string[]): Promise<number> {
  const allowDevSignIn = argv.includes('--allow-dev-sign-in');
  const [dir, ...rest] = argv.filter((arg) => arg !== '--allow-dev-sign-in');
  if (dir === undefined || rest.length > 0) {
    process.stderr.write(
      'Usage: node tools/bundle-guard.ts <built folder> [--allow-dev-sign-in]\n',
    );
    return 2;
  }
  const findings = await scanBundle(resolve(dir), { allowDevSignIn });
  if (findings.length > 0) {
    for (const { file, problem } of findings)
      process.stderr.write(`bundle guard: ${file} ${problem}\n`);
    process.stderr.write(`bundle guard: ${dir} must not be served\n`);
    return 1;
  }
  const note = allowDevSignIn ? ' (a test build with the dev sign-in: never upload it)' : '';
  process.stdout.write(`bundle guard: ${dir} is clean${note}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
