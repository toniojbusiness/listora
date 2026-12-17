import { describe, expect, it } from 'vitest';

import { nextCodeNote } from './views.ts';

describe("what a client's page says beside a next code that passed codes over", () => {
  const offer = (from: number, code: string | undefined, onListingsOnly = 0) => ({
    code,
    from,
    set: false,
    onListingsOnly,
  });

  it('says nothing when the first code looked at was free, or none is left', () => {
    expect(nextCodeNote('TW', offer(15, 'TW015'))).toBeUndefined();
    expect(nextCodeNote('TW', offer(15, undefined))).toBeUndefined();
  });

  it('says the codes are in use when items have them', () => {
    expect(nextCodeNote('TW', offer(15, 'TW016'))).toBe(
      'TW015 is already in use, so the next code is TW016.',
    );
    expect(nextCodeNote('TW', offer(15, 'TW021'))).toBe(
      'TW015 to TW020 are already in use, so the next code is TW021.',
    );
  });

  it('says which codes only listings in her shops still show, and what frees them', () => {
    expect(nextCodeNote('TW', offer(15, 'TW021', 6))).toBe(
      'TW015 to TW020 are not on any item, but listings in your shops still show them, so the ' +
        "next code is TW021. Change the code on those listings in the shop's app and they are " +
        'free again.',
    );
    expect(nextCodeNote('TW', offer(15, 'TW016', 1))).toBe(
      'TW015 is not on any item, but a listing in your shops still shows it, so the next code ' +
        "is TW016. Change the code on that listing in the shop's app and it is free again.",
    );
    expect(nextCodeNote('TW', offer(15, 'TW021', 2))).toBe(
      'TW015 to TW020 are already in use, so the next code is TW021. 2 of them are only on ' +
        'listings in your shops, not on an item.',
    );
  });

  it('fits the contract with the longest codes', () => {
    for (const only of [0, 1, 500]) {
      const note = nextCodeNote('TWXY', offer(999_000, 'TWXY999999', only)) ?? '';
      expect(note.length).toBeLessThanOrEqual(200);
    }
  });
});
