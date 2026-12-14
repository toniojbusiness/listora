// Run with: node --test scripts/app-config/app-config.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { FILE_NAME, publishCommands, run } from './app-config.ts';
import type { Context } from './app-config.ts';
import { createSigningKey, loadSigningKey } from './keys.ts';
import {
  FORMAT,
  SettingsError,
  privateKeyFromSeed,
  publicKeyFromText,
  publicKeyText,
  signSettings,
  validateSettings,
  verifySettings,
} from './settings.ts';
import type { ServerSettings } from './settings.ts';

// Test keys come from fixed seeds, so the same file is signed on every run and no private key
// is kept in the repository. The app's tests build the same key from the same seed.
const testKey = privateKeyFromSeed(Buffer.alloc(32, 7));
const otherKey = privateKeyFromSeed(Buffer.alloc(32, 9));
const testPublicKeys = [publicKeyFromText(publicKeyText(testKey))];

const settings: ServerSettings = {
  sequence: 12,
  apiBaseURL: 'https://api.listora.example',
  mediaBaseURL: 'https://media.listora.example',
  signIn: { region: 'us-east-1', userPoolId: 'us-east-1_AbCdEf123', clientId: '1example23456789' },
  notice: 'Listora has moved. Sign in again to carry on.',
};

/** The signed file the app's tests read too (CoreTests/ServerSettingsVerifierTests.swift). */
const fixture = resolve(
  import.meta.dirname,
  '../../apps/ios/Packages/Core/Tests/CoreTests/Fixtures/server-settings.json',
);

function parts(file: string): { format: string; payload: string; signature: string } {
  return JSON.parse(file) as { format: string; payload: string; signature: string };
}

function withPayload(file: string, change: (payload: Record<string, unknown>) => void): string {
  const envelope = parts(file);
  const payload = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8')) as Record<
    string,
    unknown
  >;
  change(payload);
  return JSON.stringify({
    ...envelope,
    payload: Buffer.from(JSON.stringify(payload)).toString('base64'),
  });
}

void describe('the signed settings file', () => {
  void test('a signed file verifies and reads back the same settings', () => {
    assert.deepEqual(verifySettings(signSettings(settings, testKey), testPublicKeys), settings);
  });

  void test('the optional parts can be left out', () => {
    const bare: ServerSettings = {
      sequence: settings.sequence,
      apiBaseURL: settings.apiBaseURL,
      signIn: settings.signIn,
    };
    assert.deepEqual(verifySettings(signSettings(bare, testKey), testPublicKeys), bare);
  });

  void test('the fixture the app tests read is what this tool signs', () => {
    const signed = signSettings(settings, testKey);
    if (process.env['UPDATE_FIXTURE'] === '1') writeFileSync(fixture, signed);
    assert.equal(readFileSync(fixture, 'utf8'), signed);
  });

  void test('a file changed after signing is refused', () => {
    const signed = signSettings(settings, testKey);
    const moved = withPayload(signed, (payload) => {
      payload['apiBaseURL'] = 'https://elsewhere.example';
    });
    assert.throws(() => verifySettings(moved, testPublicKeys), /signature does not match/);
  });

  void test('a file signed by another key is refused', () => {
    assert.throws(
      () => verifySettings(signSettings(settings, otherKey), testPublicKeys),
      /signature does not match/,
    );
  });

  void test('a file with no signature, or one for another layout, is refused', () => {
    const envelope = parts(signSettings(settings, testKey));
    const unsigned = JSON.stringify({ format: envelope.format, payload: envelope.payload });
    assert.throws(() => verifySettings(unsigned, testPublicKeys), /signature is not base64/);
    const otherFormat = JSON.stringify({ ...envelope, format: 'listora-app-config/2' });
    assert.throws(
      () => verifySettings(otherFormat, testPublicKeys),
      new RegExp(`format is not ${FORMAT}`),
    );
    assert.throws(() => verifySettings('not json', testPublicKeys), /not JSON/);
    assert.throws(() => verifySettings('x'.repeat(20_000), testPublicKeys), /too large/);
  });

  void test('settings the app would refuse cannot be signed', () => {
    const refused: [Partial<Record<keyof ServerSettings, unknown>>, RegExp][] = [
      [{ apiBaseURL: 'http://api.listora.example' }, /apiBaseURL must use https/],
      [{ apiBaseURL: 'https://user:pw@api.listora.example' }, /user or password/],
      [{ apiBaseURL: 'https://api.listora.example/?key=1' }, /query or fragment/],
      [{ apiBaseURL: 'api.listora.example' }, /absolute https address/],
      [{ mediaBaseURL: 'http://media.listora.example' }, /mediaBaseURL must use https/],
      [{ sequence: 0 }, /sequence/],
      [{ sequence: 1.5 }, /sequence/],
      [{ notice: 'x'.repeat(501) }, /notice/],
      [{ signIn: { ...settings.signIn, region: 'virginia' } }, /region/],
      [{ signIn: { ...settings.signIn, userPoolId: 'eu-west-1_AbCdEf123' } }, /userPoolId/],
      [{ signIn: { ...settings.signIn, clientId: 'has space' } }, /clientId/],
    ];
    for (const [change, message] of refused) {
      assert.throws(
        () => signSettings({ ...settings, ...change } as ServerSettings, testKey),
        message,
      );
    }
  });

  void test('only the fields the app reads are signed', () => {
    const extra = { ...settings, clientSecret: 'never' };
    assert.deepEqual(validateSettings(extra), settings);
    assert.ok(
      !Buffer.from(parts(signSettings(extra, testKey)).payload, 'base64')
        .toString()
        .includes('never'),
    );
  });
});

void describe('the tool', () => {
  let root: string;
  let keys: string;
  let output: string;

  function context(now = new Date('2026-12-14T12:00:00Z')): Context {
    return {
      repositoryRoot: root,
      env: { LISTORA_APP_CONFIG_KEY_DIR: keys },
      now: () => now,
      write: (text) => {
        output += text;
      },
      fetch: () => Promise.reject(new SettingsError('no network in tests')),
    };
  }

  function buildAppWith(publicKeys: string): void {
    mkdirSync(join(root, 'apps/ios/Config'), { recursive: true });
    writeFileSync(
      join(root, 'apps/ios/Config/Prod.xcconfig'),
      `SERVER_DISCOVERY_URLS = https:/$()/config.listora.example/${FILE_NAME}\nSERVER_DISCOVERY_PUBLIC_KEYS = ${publicKeys}\n`,
    );
  }

  const signArgs = [
    'sign',
    ...['--api', settings.apiBaseURL, '--region', settings.signIn.region],
    ...['--pool-id', settings.signIn.userPoolId, '--client-id', settings.signIn.clientId],
  ];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'app-config-repo-'));
    keys = join(mkdtempSync(join(tmpdir(), 'app-config-keys-')), 'signing');
    output = '';
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(resolve(keys, '..'), { recursive: true, force: true });
  });

  void test('init creates a key only its owner can read, once, and never prints it', async () => {
    assert.equal(await run(['init'], context()), 0);
    const path = join(keys, 'private-key.pem');
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(statSync(keys).mode & 0o777, 0o700);
    const secret = readFileSync(path, 'utf8').split('\n')[1] ?? '';
    assert.ok(secret.length > 20);
    assert.ok(!output.includes(secret));
    const publicKey = publicKeyText(loadSigningKey(keys, root));
    assert.ok(output.includes(publicKey));

    output = '';
    assert.equal(await run(['init'], context()), 1, 'a second init must not replace the key');
    assert.match(output, /already exists/);
    assert.equal(publicKeyText(loadSigningKey(keys, root)), publicKey);
  });

  void test('the key is refused inside the repository or when others can read it', () => {
    assert.throws(
      () => createSigningKey(join(root, 'keys'), root),
      /cannot live inside the repository/,
    );
    assert.ok(!existsSync(join(root, 'keys')));
    createSigningKey(keys, root);
    execFileSync('chmod', ['644', join(keys, 'private-key.pem')]);
    assert.throws(() => loadSigningKey(keys, root), /can be read by other users/);
  });

  void test('sign writes a file the app accepts and prints how to publish it', async () => {
    await run(['init'], context());
    buildAppWith(publicKeyText(loadSigningKey(keys, root)));
    output = '';
    assert.equal(await run([...signArgs, '--notice', 'Welcome back.'], context()), 0, output);
    const out = join(root, '.local/app-config', FILE_NAME);
    const signed = verifySettings(
      readFileSync(out),
      [loadSigningKey(keys, root)].map((key) => publicKeyFromText(publicKeyText(key))),
    );
    assert.equal(signed.sequence, Date.parse('2026-12-14T12:00:00Z') / 1000);
    assert.equal(signed.notice, 'Welcome back.');
    assert.match(output, /git push origin app-config/);
    assert.ok(
      !output.includes(readFileSync(join(keys, 'private-key.pem'), 'utf8').split('\n')[1] ?? 'x'),
    );

    output = '';
    assert.equal(await run(['verify'], context()), 0, output);
    assert.match(output, /the app accepts it/);
  });

  void test('sign refuses a sequence that does not rise', async () => {
    await run(['init'], context());
    buildAppWith(publicKeyText(loadSigningKey(keys, root)));
    assert.equal(await run(signArgs, context()), 0);
    output = '';
    assert.equal(await run(signArgs, context()), 1, 'the same second again');
    assert.match(output, /does not rise/);
    assert.equal(await run([...signArgs, '--sequence', '5'], context()), 1);
    assert.equal(await run(signArgs, context(new Date('2026-12-14T12:00:01Z'))), 0);
  });

  void test('sign refuses a key the app is not built with, and settings the app would ignore', async () => {
    await run(['init'], context());
    buildAppWith(publicKeyText(otherKey));
    output = '';
    assert.equal(await run(signArgs, context()), 1);
    assert.match(output, /not built with this signing key/);
    assert.ok(!existsSync(join(root, '.local')));

    buildAppWith(publicKeyText(loadSigningKey(keys, root)));
    output = '';
    assert.equal(await run([...signArgs, '--api', 'http://api.listora.example'], context()), 1);
    assert.match(output, /apiBaseURL must use https/);
    assert.ok(!existsSync(join(root, '.local')));
  });

  void test('verify refuses a tampered file and an address that is not https', async () => {
    buildAppWith(publicKeyText(testKey));
    const file = join(root, 'tampered.json');
    writeFileSync(
      file,
      withPayload(signSettings(settings, testKey), (payload) => {
        payload['sequence'] = 99;
      }),
    );
    assert.equal(await run(['verify', file], context()), 1);
    assert.match(output, /signature does not match/);
    output = '';
    assert.equal(
      await run(['verify', '--url', 'http://config.listora.example/prod.json'], context()),
      1,
    );
    assert.match(output, /not an https address/);
  });

  void test('the printed git commands publish the file on its own branch and keep what it holds', () => {
    const git = (cwd: string, ...args: string[]): string =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
    const origin = join(root, 'origin.git');
    const work = join(root, 'work');
    git(root, 'init', '--bare', '--initial-branch=main', origin);
    git(root, 'clone', origin, work);
    for (const [key, value] of [
      ['user.name', 'Test'],
      ['user.email', 'test@listora.example'],
    ] as const) {
      git(work, 'config', key, value);
    }
    writeFileSync(join(work, 'README.md'), 'main\n');
    git(work, 'add', 'README.md');
    git(work, 'commit', '-m', 'main');

    const file = join(root, FILE_NAME);
    const publish = (text: string, sequence: number): void => {
      writeFileSync(file, text);
      execFileSync('bash', ['-euo', 'pipefail', '-c', publishCommands(file, sequence)], {
        cwd: work,
        stdio: 'pipe',
      });
    };
    publish('first\n', 1);
    assert.equal(git(origin, 'show', `app-config:${FILE_NAME}`), 'first');
    assert.equal(
      git(origin, 'ls-tree', '--name-only', 'app-config'),
      FILE_NAME,
      'none of main is on the branch',
    );
    publish('second\n', 2);
    assert.equal(git(origin, 'show', `app-config:${FILE_NAME}`), 'second');
    assert.equal(git(origin, 'rev-list', '--count', 'app-config'), '2');
    assert.equal(git(origin, 'log', '-1', '--format=%s', 'app-config'), 'app config: sequence 2');
    // The checkout the commands ran in is left as it was.
    assert.equal(git(work, 'status', '--porcelain'), '');
    assert.equal(git(work, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  });
});
