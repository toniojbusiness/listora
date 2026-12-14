import { describe, expect, it } from 'vitest';

import { formatClientCode, MAX_CLIENT_CODE_NUMBER, parseClientCode } from './client-codes.ts';

describe('formatClientCode', () => {
  it('writes the letters and the number in at least three digits', () => {
    expect(formatClientCode('JR', 1)).toBe('JR001');
    expect(formatClientCode('JR', 44)).toBe('JR044');
    expect(formatClientCode('JR', 999)).toBe('JR999');
    expect(formatClientCode('JR', 1000)).toBe('JR1000');
    expect(formatClientCode('ABCD', MAX_CLIENT_CODE_NUMBER)).toBe('ABCD999999');
  });

  it.each([0, -1, 1.5, MAX_CLIENT_CODE_NUMBER + 1, Number.NaN])(
    'rejects the number %s',
    (number) => {
      expect(() => formatClientCode('JR', number)).toThrow(RangeError);
    },
  );

  it.each(['J', 'ABCDE', 'jr', 'J1', ''])('rejects the letters %j', (letters) => {
    expect(() => formatClientCode(letters, 1)).toThrow(RangeError);
  });
});

describe('parseClientCode', () => {
  it('reads back every code formatClientCode writes', () => {
    for (const number of [1, 44, 999, 1000, 12345, MAX_CLIENT_CODE_NUMBER]) {
      expect(parseClientCode(formatClientCode('JR', number))).toEqual({ letters: 'JR', number });
    }
  });

  it.each(['JR44', 'JR0044', 'JR000', 'JR-044', 'jr044', 'J044', 'ABCDE044', 'JR1234567', ''])(
    'refuses %j, which is not a code as stored',
    (code) => {
      expect(parseClientCode(code)).toBeUndefined();
    },
  );
});
