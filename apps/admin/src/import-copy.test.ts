import { describe, expect, it } from 'vitest';

import { parseCommand, UsageError } from './args.ts';

const ACCOUNT = '0190a000-0000-7000-8000-000000000001';

describe('import-copy on the command line', () => {
  it('queues a check or a load of a run for an account, named by its id', () => {
    expect(
      parseCommand(['import-copy', 'check', '--run', '2026-12-14', '--account', ACCOUNT]),
    ).toEqual({
      name: 'import-copy-queue',
      runId: '2026-12-14',
      accountId: ACCOUNT,
      mode: 'check',
      manifestSha256: undefined,
    });
    expect(
      parseCommand([
        'import-copy',
        'load',
        '--run',
        'wire-up_1',
        '--account',
        ACCOUNT,
        '--manifest',
        'A'.repeat(64),
      ]),
    ).toEqual({
      name: 'import-copy-queue',
      runId: 'wire-up_1',
      accountId: ACCOUNT,
      mode: 'load',
      manifestSha256: 'a'.repeat(64),
    });
  });

  it('reads the status of a run', () => {
    expect(
      parseCommand(['import-copy', 'status', '--run', 'r1', '--account', ACCOUNT, '--json']),
    ).toEqual({ name: 'import-copy-status', runId: 'r1', accountId: ACCOUNT, json: true });
  });

  it('refuses anything else, so a typo never loads another copy or account', () => {
    const refused: string[][] = [
      ['import-copy'],
      ['import-copy', 'erase', '--run', 'r1', '--account', ACCOUNT],
      ['import-copy', 'load', '--account', ACCOUNT],
      ['import-copy', 'load', '--run', 'r1'],
      ['import-copy', 'load', '--run', '../other', '--account', ACCOUNT],
      ['import-copy', 'load', '--run', 'r1', '--account', 'seller@example.com'],
      ['import-copy', 'load', '--run', 'r1', '--account', ACCOUNT, '--manifest', 'short'],
      ['import-copy', 'load', '--run', 'r1', '--account', ACCOUNT, '--json'],
      ['import-copy', 'status', '--run', 'r1', '--account', ACCOUNT, '--manifest', 'a'.repeat(64)],
      ['import-copy', 'load', 'extra', '--run', 'r1', '--account', ACCOUNT],
    ];
    for (const argv of refused) {
      expect(() => parseCommand(argv), argv.join(' ')).toThrow(UsageError);
    }
  });
});
