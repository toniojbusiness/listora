/**
 * A copy is checked against its own SHA256SUMS before anything of it is read
 * (docs/features/account-import.md, The copy).
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { isAccountImportPayload } from './job.ts';
import { CopyFormatError } from './json.ts';
import { folderSource, isRunId, stagingPrefix, verifyCopy } from './source.ts';
import { inventCopy, memorySource } from './testing.ts';

describe('checking a copy', () => {
  it('reads every file once and keeps the JSON, the sizes, and the checksums', async () => {
    const invented = await inventCopy();
    const verified = await verifyCopy(memorySource(invented.files));
    expect(verified.manifestSha256).toBe(invented.manifestSha256);
    // Every file but SHA256SUMS itself is listed in it.
    expect(verified.sha256ByPath.size).toBe(invented.files.size - 1);
    expect(verified.imageSizeByPath.size).toBe(invented.photos.length);
    expect([...verified.json.keys()].every((path) => path.endsWith('.json'))).toBe(true);
  });

  it('refuses a copy with a changed file, saying how many and nothing of what', async () => {
    const invented = await inventCopy();
    const [photo] = [...invented.files.keys()].filter((path) => path.startsWith('photos/'));
    invented.files.set(photo ?? '', Buffer.from('A SECRET CHANGE'));
    invented.files.set('api/profile.json', Buffer.from('{"email":"secret@example.com"}'));
    const refusal = verifyCopy(memorySource(invented.files));
    await expect(refusal).rejects.toThrow(CopyFormatError);
    await expect(refusal).rejects.toThrow(
      /^2 of the copy's \d+ files are missing or do not match SHA256SUMS$/,
    );
  });

  it('refuses a copy with a file missing', async () => {
    const invented = await inventCopy();
    invented.files.delete('api/profile.json');
    await expect(verifyCopy(memorySource(invented.files))).rejects.toThrow(/^1 of the copy's/);
  });

  it('refuses a folder that is not a finished copy', async () => {
    await expect(verifyCopy(memorySource(new Map()))).rejects.toThrow(
      'no SHA256SUMS: this is not a finished copy',
    );
    await expect(
      verifyCopy(memorySource(new Map([['SHA256SUMS', Buffer.from('not a checksum line\n')]]))),
    ).rejects.toThrow('SHA256SUMS has a line that is not a checksum and a file path');
    await expect(
      verifyCopy(memorySource(new Map([['SHA256SUMS', Buffer.from(`${'a'.repeat(64)}  ../x\n`)]]))),
    ).rejects.toThrow(CopyFormatError);
  });

  it('refuses a copy that is not the one the operator named', async () => {
    const invented = await inventCopy();
    const source = memorySource(invented.files);
    await expect(verifyCopy(source, { manifestSha256: 'f'.repeat(64) })).rejects.toThrow(
      'the staged copy is not the one named: its manifest differs',
    );
    await expect(
      verifyCopy(source, { manifestSha256: invented.manifestSha256 }),
    ).resolves.toBeDefined();
  });

  it('reads a copy from a folder too', async () => {
    const invented = await inventCopy();
    const dir = await mkdtemp(join(tmpdir(), 'listora-account-import-'));
    try {
      for (const [path, bytes] of invented.files) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), bytes);
      }
      const verified = await verifyCopy(folderSource(dir));
      expect(verified.manifestSha256).toBe(invented.manifestSha256);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('a run', () => {
  it('is staged under a private prefix named by its id', () => {
    expect(stagingPrefix('2026-12-14')).toBe('uploads/import/2026-12-14/');
    expect(isRunId('wire-up_1.a')).toBe(true);
    for (const bad of ['', '..', 'a/b', 'a b', '-x', 'x'.repeat(65)]) {
      expect(isRunId(bad)).toBe(false);
      expect(() => stagingPrefix(bad)).toThrow(RangeError);
    }
  });

  it('is a job only with a run, an account id, and a mode', () => {
    const job = { runId: 'r1', accountId: '0190a000-0000-7000-8000-000000000001', mode: 'load' };
    expect(isAccountImportPayload(job)).toBe(true);
    expect(isAccountImportPayload({ ...job, manifestSha256: 'a'.repeat(64) })).toBe(true);
    expect(isAccountImportPayload({ ...job, mode: 'erase' })).toBe(false);
    expect(isAccountImportPayload({ ...job, accountId: 'seller@example.com' })).toBe(false);
    expect(isAccountImportPayload({ ...job, runId: '../other' })).toBe(false);
    expect(isAccountImportPayload({ ...job, manifestSha256: 'short' })).toBe(false);
    expect(isAccountImportPayload(null)).toBe(false);
  });
});
