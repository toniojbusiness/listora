// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { formatMoney, formatMoneyInput, parseMoneyInput } from './money.ts';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' }) as const;

describe('formatMoney', () => {
  it.each([
    [4800, '$48.00'],
    [0, '$0.00'],
    [5, '$0.05'],
    [1005, '$10.05'],
    [14653, '$146.53'],
    [123456789, '$1,234,567.89'],
    [-547, '-$5.47'],
    // Amounts whose hundredths have no exact binary form.
    [1999, '$19.99'],
    [10, '$0.10'],
    [2675, '$26.75'],
    [100000000001, '$1,000,000,000.01'],
  ])('writes %i cents as %s', (cents, words) => {
    expect(formatMoney(usd(cents))).toBe(words);
  });

  it('writes every amount of cents under a hundred dollars exactly', () => {
    for (let cents = 0; cents < 10_000; cents += 1) {
      expect(formatMoney(usd(cents))).toBe(
        `$${String(Math.trunc(cents / 100))}.${String(cents % 100).padStart(2, '0')}`,
      );
    }
  });
});

describe('parseMoneyInput', () => {
  it.each([
    ['48', 4800],
    ['48.5', 4850],
    ['48.50', 4850],
    ['0.05', 5],
    ['.5', 50],
    ['48.', 4800],
    ['$48', 4800],
    ['$ 1,234.50', 123450],
    ['  19.99 ', 1999],
    ['0', 0],
    ['1234567.89', 123456789],
  ])('reads %s as %i cents', (text, cents) => {
    expect(parseMoneyInput(text)).toBe(cents);
  });

  it.each([
    '',
    ' ',
    '.',
    'abc',
    '48.505',
    '-5',
    '1,23',
    '12,34.00',
    '4 8',
    '1e3',
    '$',
    '48,',
    '1000000000',
  ])('does not guess at %j', (text) => {
    expect(parseMoneyInput(text)).toBeNull();
  });

  it('reads back what it writes', () => {
    for (const cents of [0, 5, 10, 1999, 4800, 123456789]) {
      expect(parseMoneyInput(formatMoneyInput(cents))).toBe(cents);
    }
    expect(formatMoneyInput(4800)).toBe('48.00');
    expect(formatMoneyInput(-547)).toBe('-5.47');
  });
});
