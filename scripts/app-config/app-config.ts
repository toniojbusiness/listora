// Writes, signs, and checks the settings file the release app finds its server with
// (docs/features/server-discovery.md). Run from the repository root:
//
//   node scripts/app-config/app-config.ts init
//   node scripts/app-config/app-config.ts sign --api https://... --region us-east-1 \
//     --pool-id us-east-1_AbCd --client-id ... [--media https://...] [--notice "..."]
//   node scripts/app-config/app-config.ts verify [file] | --url https://... | --published
//
// It never pushes anything: `sign` prints the git commands that publish the file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { builtIn, createSigningKey, keyDirectory, loadSigningKey } from './keys.ts';
import type { BuiltIn } from './keys.ts';
import {
  MAX_FILE_BYTES,
  SettingsError,
  publicKeyText,
  signSettings,
  verifySettings,
} from './settings.ts';
import type { ServerSettings } from './settings.ts';

/** The branch of this repository that holds the published file, and the file's name on it. */
export const BRANCH = 'app-config';
export const FILE_NAME = 'prod.json';

const USAGE = `Usage: node scripts/app-config/app-config.ts <command>

  init                 Create the signing key pair, once, and print the public key.
  public-key           Print the public key of the signing key.
  sign                 Write and sign a settings file, check it as the app does, and print
                       the git commands that publish it.
      --api <https address>      the API (required)
      --region <aws region>      the sign-in pool's region (required)
      --pool-id <id>             the sign-in pool's id (required)
      --client-id <id>           the pool's public app client, which has no secret (required)
      --media <https address>    where listing photos are served from
      --notice <text>            plain words for the seller, shown on the sign-in screen
      --sequence <number>        default: the time now, which always rises
      --out <file>               default: .local/app-config/${FILE_NAME}
  verify [file]        Check a file as the app does (default: the file sign wrote).
      --url <https address>      check a published file instead
      --published                check every address the app is built with
`;

export interface Context {
  readonly repositoryRoot: string;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => Date;
  readonly write: (text: string) => void;
  readonly fetch: (url: string) => Promise<Buffer>;
}

function prodXcconfig(context: Context): string {
  return join(context.repositoryRoot, 'apps', 'ios', 'Config', 'Prod.xcconfig');
}

function defaultOut(context: Context): string {
  return join(context.repositoryRoot, '.local', 'app-config', FILE_NAME);
}

function required(value: string | undefined, flag: string): string {
  if (value === undefined || value.trim() === '') throw new SettingsError(`${flag} is required.`);
  return value;
}

/** The app's own check, with the keys the release build carries. */
function verifyAsTheApp(file: string | Buffer, app: BuiltIn): ServerSettings {
  if (app.publicKeys.length === 0) {
    throw new SettingsError(
      'apps/ios/Config/Prod.xcconfig names no public key (SERVER_DISCOVERY_PUBLIC_KEYS). Run init and set it.',
    );
  }
  return verifySettings(file, app.publicKeys);
}

function describe(settings: ServerSettings): string {
  return [
    `  sequence   ${String(settings.sequence)}`,
    `  API        ${settings.apiBaseURL}`,
    ...(settings.mediaBaseURL === undefined ? [] : [`  photos     ${settings.mediaBaseURL}`]),
    `  sign-in    ${settings.signIn.userPoolId}, app client ${settings.signIn.clientId}`,
    ...(settings.notice === undefined ? [] : [`  notice     ${settings.notice}`]),
    '',
  ].join('\n');
}

/** The sequence of the file already at `path`, or 0 when there is none the app would accept. */
function previousSequence(path: string, app: BuiltIn): number {
  if (!existsSync(path)) return 0;
  try {
    return verifyAsTheApp(readFileSync(path), app).sequence;
  } catch {
    return 0;
  }
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * The git commands that put `file` on the `app-config` branch and publish it. They build the
 * commit without touching the working tree or the branch that is checked out, keep whatever else
 * the branch holds, and work whether or not the branch exists yet.
 */
export function publishCommands(file: string, sequence: number): string {
  return [
    `git fetch origin ${BRANCH}:${BRANCH} 2>/dev/null || true`,
    'export GIT_INDEX_FILE="$(mktemp -u)"',
    `git read-tree ${BRANCH} 2>/dev/null || git read-tree --empty`,
    `git update-index --add --cacheinfo "100644,$(git hash-object -w ${quote(file)}),${FILE_NAME}"`,
    `parent=$(git rev-parse -q --verify refs/heads/${BRANCH} || true)`,
    `commit=$(git commit-tree "$(git write-tree)" \${parent:+-p "$parent"} -m ${quote(`app config: sequence ${String(sequence)}`)})`,
    'rm -f "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE',
    `git update-ref refs/heads/${BRANCH} "$commit"`,
    `git push origin ${BRANCH}`,
    '',
  ].join('\n');
}

function init(context: Context): void {
  const directory = keyDirectory(context.env);
  const publicKey = createSigningKey(directory, context.repositoryRoot);
  context.write(
    [
      `Created the signing key in ${directory} (readable by you only).`,
      'Back that folder up somewhere safe: an installed app accepts settings signed by this key only.',
      '',
      'The public key, which the app is built with (SERVER_DISCOVERY_PUBLIC_KEYS in',
      'apps/ios/Config/Prod.xcconfig):',
      '',
      `  ${publicKey}`,
      '',
    ].join('\n'),
  );
}

function sign(args: readonly string[], context: Context): void {
  const { values } = parseArgs({
    args: [...args],
    strict: true,
    options: {
      api: { type: 'string' },
      region: { type: 'string' },
      'pool-id': { type: 'string' },
      'client-id': { type: 'string' },
      media: { type: 'string' },
      notice: { type: 'string' },
      sequence: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const app = builtIn(prodXcconfig(context));
  const key = loadSigningKey(keyDirectory(context.env), context.repositoryRoot);
  if (!app.publicKeyTexts.includes(publicKeyText(key))) {
    throw new SettingsError(
      'The app is not built with this signing key: its public key is not in SERVER_DISCOVERY_PUBLIC_KEYS (apps/ios/Config/Prod.xcconfig). The app would ignore a file it signs.',
    );
  }
  const out = resolve(values.out ?? defaultOut(context));
  const previous = previousSequence(out, app);
  const sequence =
    values.sequence === undefined
      ? Math.floor(context.now().getTime() / 1000)
      : Number(values.sequence);
  if (!Number.isSafeInteger(sequence) || sequence <= previous) {
    throw new SettingsError(
      `The sequence must be a whole number above ${String(previous)}, the one of the file already at ${out}: the app ignores a file that does not rise.`,
    );
  }
  const text = signSettings(
    {
      sequence,
      apiBaseURL: required(values.api, '--api'),
      ...(values.media === undefined ? {} : { mediaBaseURL: values.media }),
      signIn: {
        region: required(values.region, '--region'),
        userPoolId: required(values['pool-id'], '--pool-id'),
        clientId: required(values['client-id'], '--client-id'),
      },
      ...(values.notice === undefined ? {} : { notice: values.notice }),
    },
    key,
  );
  // Checked as the app will, before anything is written.
  const settings = verifyAsTheApp(text, app);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  context.write(
    [
      `Signed ${out}. The app accepts it:`,
      describe(settings),
      'To publish it, run these from the repository root. Nothing is pushed until the last one:',
      '',
      publishCommands(out, sequence),
      'Then check what the app will read (it can take five minutes to show):',
      '',
      '  node scripts/app-config/app-config.ts verify --published',
      '',
    ].join('\n'),
  );
}

async function verify(args: readonly string[], context: Context): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    strict: true,
    allowPositionals: true,
    options: { url: { type: 'string' }, published: { type: 'boolean' } },
  });
  const app = builtIn(prodXcconfig(context));
  const urls = values.published === true ? app.urls : values.url === undefined ? [] : [values.url];
  if (values.published === true && urls.length === 0) {
    throw new SettingsError(
      'apps/ios/Config/Prod.xcconfig names no address (SERVER_DISCOVERY_URLS).',
    );
  }
  if (urls.length === 0) {
    const file = resolve(positionals[0] ?? defaultOut(context));
    context.write(
      `${file}: the app accepts it.\n${describe(verifyAsTheApp(readFileSync(file), app))}`,
    );
    return;
  }
  for (const url of urls) {
    if (!url.startsWith('https://')) throw new SettingsError(`${url} is not an https address.`);
    context.write(
      `${url}: the app accepts it.\n${describe(verifyAsTheApp(await context.fetch(url), app))}`,
    );
  }
}

/** Fetches a published file as the app does: https, no redirect, and no more than the app reads. */
export async function fetchFile(url: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: 'error', cache: 'no-store' });
  if (!response.ok) throw new SettingsError(`${url} answered ${String(response.status)}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_FILE_BYTES) throw new SettingsError(`${url} is too large.`);
  return bytes;
}

/** Runs one command. Returns the process's exit code. */
export async function run(argv: readonly string[], context: Context): Promise<number> {
  const command = argv[0] ?? 'help';
  const rest = argv.slice(1);
  try {
    switch (command) {
      case 'init':
        init(context);
        return 0;
      case 'public-key': {
        const key = loadSigningKey(keyDirectory(context.env), context.repositoryRoot);
        context.write(`${publicKeyText(key)}\n`);
        return 0;
      }
      case 'sign':
        sign(rest, context);
        return 0;
      case 'verify':
        await verify(rest, context);
        return 0;
      default:
        context.write(USAGE);
        return command === 'help' || command === '--help' ? 0 : 2;
    }
  } catch (error) {
    // Only the message: a stack or the error's own fields never reach the terminal.
    const message = error instanceof Error ? error.message : 'The command failed.';
    context.write(`error: ${message}\n`);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), {
    repositoryRoot: resolve(import.meta.dirname, '..', '..'),
    env: process.env,
    now: () => new Date(),
    write: (text) => process.stdout.write(text),
    fetch: fetchFile,
  });
}
