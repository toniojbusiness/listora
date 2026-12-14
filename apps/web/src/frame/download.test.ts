import { afterEach, expect, test, vi } from 'vitest';

import { cleanFileName, fileNameOf, saveFile } from './download.ts';

test.each([
  ['Sales 2026.csv', 'Sales 2026.csv'],
  ['../../etc/passwd', 'passwd'],
  ['C:\\Users\\someone\\Desktop\\Sales.csv', 'Sales.csv'],
  ['.bashrc', 'bashrc'],
  ['  ..hidden.csv.  ', 'hidden.csv'],
  ['Sal\u0000es\n<2026>:"|?*.csv', 'Sales2026.csv'],
  ['Ventes d\u2019\u00e9t\u00e9.csv', 'Ventes d\u2019\u00e9t\u00e9.csv'],
  ['', 'Listora file'],
  ['///', 'Listora file'],
  ['...', 'Listora file'],
])('the name %j is saved as %j', (name, cleaned) => {
  expect(cleanFileName(name, 'Listora file')).toBe(cleaned);
});

test('a very long name is cut', () => {
  expect(cleanFileName('a'.repeat(500), 'x')).toHaveLength(120);
});

function answer(disposition?: string): Response {
  return new Response('', {
    headers: disposition === undefined ? {} : { 'content-disposition': disposition },
  });
}

test.each([
  ['attachment; filename="Listora sales 2026.csv"', 'Listora sales 2026.csv'],
  ['attachment; filename=inventory.csv', 'inventory.csv'],
  [
    'attachment; filename="plain.csv"; filename*=UTF-8\'\'Ventes%20d%27%C3%A9t%C3%A9.csv',
    "Ventes d'\u00e9t\u00e9.csv",
  ],
  ['attachment; filename="../../secrets.csv"', 'secrets.csv'],
  ['attachment; filename*=UTF-8\'\'%E0%A4%A; filename="ok.csv"', 'ok.csv'],
  ['attachment', 'export.csv'],
  [undefined, 'export.csv'],
])('the name is read from %j as %j', (disposition, name) => {
  expect(fileNameOf(answer(disposition), 'export.csv')).toBe(name);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('a file is handed to Downloads under its cleaned name, and nothing is left on the page', () => {
  const created = vi.fn(() => 'blob:listora-test');
  const revoked = vi.fn();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: created, revokeObjectURL: revoked }));
  vi.useFakeTimers();
  const clicked: { href: string; download: string }[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicked.push({ href: this.href, download: this.download });
  });
  try {
    saveFile(new Blob(['a,b']), '../Sales 2026.csv');
    expect(clicked).toEqual([{ href: 'blob:listora-test', download: 'Sales 2026.csv' }]);
    expect(document.querySelector('a')).toBeNull();
    vi.runAllTimers();
    expect(revoked).toHaveBeenCalledWith('blob:listora-test');
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
