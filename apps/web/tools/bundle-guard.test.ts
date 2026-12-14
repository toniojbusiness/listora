// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { scanBundle } from './bundle-guard.ts';

const made: string[] = [];

async function bundle(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'listora-bundle-guard-'));
  made.push(dir);
  for (const [name, content] of Object.entries({
    'index.html': '<div id="root"></div>',
    ...files,
  })) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), content);
  }
  return dir;
}

afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

test('a bundle of code, styles, and fonts is clean', async () => {
  const dir = await bundle({
    'assets/app.js': 'const view={node:document.body};fetch("/v1/items")',
    'assets/app.css': '@font-face{src:url(/fonts/fraunces.woff2)}',
    'fonts/fraunces.woff2': 'wOF2',
  });
  expect(await scanBundle(dir)).toEqual([]);
});

test.each([
  ['a Node import', 'import{readFile}from"node:fs/promises"', 'imports a Node module'],
  ['the dev sign-in', 'fetch(api+"/dev/auth/codes")', 'holds the dev sign-in'],
  [
    'a database address',
    'const u="postgres://listora@127.0.0.1/listora"',
    'holds a database address',
  ],
  ['an Anthropic key', 'const k="sk-ant-api03-invented"', 'holds an Anthropic key'],
  ['an AWS key id', 'const k="AKIAIOSFODNN7EXAMPLE"', 'holds an AWS access key id'],
  ['a private key', '-----BEGIN PRIVATE KEY-----', 'holds a private key'],
  ['an RSA private key', '-----BEGIN RSA PRIVATE KEY-----', 'holds a private key'],
  ['the token key name', 'env.TOKEN_ENCRYPTION_KEY', 'names the token encryption key'],
  ['the phone runtime', 'load("phone-runtime.js")', 'holds the phone runtime'],
  ['a source map link', '//# sourceMappingURL=app.js.map', 'points at a source map'],
  [
    'an inlined picture',
    'const mark="data:image/svg+xml,%3csvg%3e%3c/svg%3e"',
    'holds a picture inlined as a data: address',
  ],
])('%s fails the bundle', async (_name, content, problem) => {
  const dir = await bundle({ 'assets/app.js': content });
  expect(await scanBundle(dir)).toEqual([{ file: 'assets/app.js', problem }]);
});

test('a picture inlined in a style sheet fails the bundle', async () => {
  const dir = await bundle({
    'assets/app.css': '.mark{background:url(data:image/png;base64,iVBORw0KGgo=)}',
  });
  expect(await scanBundle(dir)).toEqual([
    { file: 'assets/app.css', problem: 'holds a picture inlined as a data: address' },
  ]);
});

test('the dev sign-in passes only in a build that asked for it', async () => {
  const dir = await bundle({ 'assets/app.js': 'fetch(api+"/dev/auth/codes")' });
  expect(await scanBundle(dir, { allowDevSignIn: true })).toEqual([]);
  expect(await scanBundle(dir, { allowDevSignIn: false })).toHaveLength(1);
});

test('data and source maps are not shipped', async () => {
  const dir = await bundle({
    'assets/app.js.map': '{}',
    'config.json': '{}',
    'fixtures/clients.json': '[]',
  });
  expect((await scanBundle(dir)).map((finding) => finding.file)).toEqual([
    'assets/app.js.map',
    'config.json',
    'fixtures/clients.json',
  ]);
});

test('a page or style sheet that loads from another site fails', async () => {
  const dir = await bundle({
    'index.html': '<script src="https://cdn.example.com/x.js"></script>',
    'assets/app.css': '@font-face{src:url("//fonts.example.com/f.woff2")}',
  });
  expect(await scanBundle(dir)).toEqual([
    { file: 'assets/app.css', problem: 'loads something from another site' },
    { file: 'index.html', problem: 'loads something from another site' },
  ]);
});

test('a folder with no index.html is not a built app', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'listora-bundle-guard-'));
  made.push(dir);
  expect(await scanBundle(dir)).toEqual([
    { file: 'index.html', problem: 'is missing: this is not a built web app' },
  ]);
});
