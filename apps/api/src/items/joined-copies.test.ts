import { describe, expect, it } from 'vitest';

import { MARKETPLACES } from '@listora/db';

import { joinedCopyWords } from './joined-copies.ts';

describe('what a hidden second copy says instead of "Archived"', () => {
  it('says what it is, and that its listing is still for sale, with the code of the item she kept', () => {
    expect(joinedCopyWords({ marketplace: 'poshmark', status: 'active', code: 'JR044' })).toBe(
      'Second copy of JR044. Its Poshmark listing is still for sale.',
    );
    expect(joinedCopyWords({ marketplace: 'depop', status: 'active', code: null })).toBe(
      'Second copy. Its Depop listing is still for sale.',
    );
  });

  it('says so when that listing is sold or ended, and never that it was taken down', () => {
    expect(joinedCopyWords({ marketplace: 'depop', status: 'sold', code: 'JR044' })).toBe(
      'Second copy of JR044. Its Depop listing is sold.',
    );
    expect(joinedCopyWords({ marketplace: 'poshmark', status: 'ended', code: 'JR044' })).toBe(
      'Second copy of JR044. Its Poshmark listing is ended.',
    );
  });

  it('fits the 64 characters a status may have, for every shop, state, and the longest code', () => {
    for (const marketplace of MARKETPLACES) {
      for (const status of ['active', 'sold', 'ended', 'ending', 'unknown']) {
        for (const code of [null, 'JR044', 'ABCD123456']) {
          const words = joinedCopyWords({ marketplace, status, code });
          expect(words.length, words).toBeLessThanOrEqual(64);
          expect(words).toMatch(/^Second copy/);
          expect(words).not.toMatch(/archiv|taken down|delist|iphone/i);
        }
      }
    }
    // The longest code with the longest shop name still names the shop.
    expect(joinedCopyWords({ marketplace: 'poshmark', status: 'active', code: 'ABCD123456' })).toBe(
      'Second copy of ABCD123456. Still for sale on Poshmark.',
    );
  });
});
