// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { measureBundle, namedBy, report } from './bundle-size.ts';

const made: string[] = [];

afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

test('the first page is the page and the scripts and styles it names; a screen loaded later is not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'listora-bundle-size-'));
  made.push(dir);
  await mkdir(join(dir, 'assets'));
  await writeFile(
    join(dir, 'index.html'),
    '<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/assets/app.css">' +
      '<script type="module" src="/assets/app.js"></script>',
  );
  await writeFile(join(dir, 'assets/app.js'), 'a'.repeat(4096));
  await writeFile(join(dir, 'assets/app.css'), '.a{color:red}');
  await writeFile(join(dir, 'assets/MoneyPage.js'), 'b'.repeat(2048));
  await writeFile(join(dir, 'favicon.svg'), '<svg/>');

  const sizes = await measureBundle(dir);
  expect(sizes.map((size) => size.file)).toEqual([
    'assets/app.js',
    'assets/MoneyPage.js',
    'index.html',
    'assets/app.css',
    'favicon.svg',
  ]);
  expect(sizes.filter((size) => size.first).map((size) => size.file)).toEqual([
    'assets/app.js',
    'index.html',
    'assets/app.css',
  ]);
  const app = sizes[0];
  expect(app?.bytes).toBe(4096);
  // The same letter over and over travels as almost nothing.
  expect(app?.gzipBytes).toBeLessThan(100);

  const lines = report(sizes);
  expect(lines[1]).toMatch(/^the first page \(3 files\)/);
  expect(lines.at(-1)).toMatch(/^everything \(5 files\)/);
  expect(lines.some((line) => line.startsWith('every .js (2 files)'))).toBe(true);
});

test('a page names its own files, not an address elsewhere or a part of itself', () => {
  expect(
    namedBy('<a href="#main"></a><script src="/assets/a.js"></script><link href="/b.css?x=1">'),
  ).toEqual(['assets/a.js', 'b.css']);
});
