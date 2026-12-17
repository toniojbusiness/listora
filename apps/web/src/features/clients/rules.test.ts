import { expect, test } from 'vitest';

import {
  checkEmail,
  checkLetters,
  checkName,
  checkNextCode,
  checkPayout,
  checkPhone,
  checkTypedCode,
  codeNumber,
  countOf,
  formatCode,
  messageOf,
  nextCodesText,
  tidy,
  typedLetters,
  valueOf,
} from './rules.ts';

test('a name is stored trimmed with single spaces, and a blank or long one says why', () => {
  expect(valueOf(checkName('  Jane   Roe '))).toBe('Jane Roe');
  expect(messageOf(checkName('   '))).toBe("Type the client's name.");
  expect(messageOf(checkName('x'.repeat(121)))).toBe('Keep the name to 120 characters.');
  expect(tidy(' \n ')).toBeUndefined();
});

test('code letters are 2 to 4 capitals, and the field keeps only letters', () => {
  expect(valueOf(checkLetters(' jr '))).toBe('JR');
  expect(valueOf(checkLetters('JROE'))).toBe('JROE');
  for (const wrong of ['J', 'JROEX', 'J1', '']) {
    expect(messageOf(checkLetters(wrong))).toBe('Use 2 to 4 letters, such as JR.');
  }
  expect(typedLetters('j-r 4oex')).toBe('JROE');
});

test('a phone and an email are optional, and one that could not be one says why', () => {
  expect(checkPhone('  ')).toEqual({ ok: true, value: undefined });
  expect(valueOf(checkPhone(' +1 (555)  010-0142 '))).toBe('+1 (555) 010-0142');
  for (const wrong of ['call me', '+ ( )', '5'.repeat(33)]) {
    expect(messageOf(checkPhone(wrong))).toBe('Type a phone number: digits, spaces, and + - ( ) .');
  }
  expect(checkEmail('')).toEqual({ ok: true, value: undefined });
  expect(valueOf(checkEmail(' jane@example.com '))).toBe('jane@example.com');
  for (const wrong of ['jane', 'jane@example', '@example.com', 'a b@example.com', 'a@b@c.com']) {
    expect(messageOf(checkEmail(wrong))).toBe('Type an email address, such as jane@example.com.');
  }
});

test('how a client is paid: a label, a handle only with a label, neither is none', () => {
  expect(checkPayout('', '')).toEqual({ ok: true, value: undefined });
  expect(valueOf(checkPayout(' Venmo ', ''))).toEqual({ label: 'Venmo' });
  expect(valueOf(checkPayout('Venmo', ' @jane-roe '))).toEqual({
    label: 'Venmo',
    handle: '@jane-roe',
  });
  expect(messageOf(checkPayout('', '@jane-roe'))).toBe(
    'Say how they are paid, such as Venmo, before the handle.',
  );
  expect(messageOf(checkPayout('x'.repeat(41), ''))).toBe(
    'Keep the payout method to 40 characters.',
  );
  expect(messageOf(checkPayout('Venmo', 'x'.repeat(81)))).toBe('Keep the handle to 80 characters.');
});

test('a code is written the one way, three digits at least', () => {
  expect(formatCode('JR', 1)).toBe('JR001');
  expect(formatCode('JR', 999)).toBe('JR999');
  expect(formatCode('JR', 1000)).toBe('JR1000');
  expect(codeNumber('JR044')).toBe(44);
  expect(codeNumber(undefined)).toBeUndefined();
});

test('a typed code is stored the one way and must be in the client letters', () => {
  for (const typed of ['jr 44', 'JR-044', 'JR0044', ' jr044 ']) {
    expect(valueOf(checkTypedCode(typed, 'JR'))).toBe('JR044');
  }
  expect(valueOf(checkTypedCode('jr1000', 'JR'))).toBe('JR1000');
  expect(messageOf(checkTypedCode('44', 'JR'))).toBe('Type letters and a number, such as JR044.');
  expect(messageOf(checkTypedCode('JR', 'JR'))).toBe('Type letters and a number, such as JR044.');
  expect(messageOf(checkTypedCode('SP044', 'JR'))).toBe(
    "This client's codes start with JR, such as JR044.",
  );
  expect(messageOf(checkTypedCode('JR0', 'JR'))).toBe(
    'Use a number from 1 to 999999, such as JR044.',
  );
  expect(messageOf(checkTypedCode('JR1000000', 'JR'))).toBe(
    'Use a number from 1 to 999999, such as JR044.',
  );
});

test('the next codes of a move name the first and the last of the run', () => {
  expect(nextCodesText('JR045', 'JR', 1)).toBe('JR045');
  expect(nextCodesText('JR045', 'JR', 3)).toBe('JR045 to JR047');
  expect(nextCodesText('JR999', 'JR', 2)).toBe('JR999 to JR1000');
  // A next code that does not read as this client's is shown as sent.
  expect(nextCodesText('??', 'JR', 3)).toBe('??');
});

test('counts are said in words', () => {
  expect(countOf(1, 'item')).toBe('1 item');
  expect(countOf(0, 'item')).toBe('0 items');
  expect(countOf(6, 'client')).toBe('6 clients');
});

test("a next code is a code in the client's letters or the number alone, and empty follows the items", () => {
  expect(valueOf(checkNextCode('jr 15', 'JR'))).toBe('JR015');
  expect(valueOf(checkNextCode(' 15 ', 'JR'))).toBe('JR015');
  expect(valueOf(checkNextCode('1000', 'JR'))).toBe('JR1000');
  expect(checkNextCode('   ', 'JR')).toEqual({ ok: true, value: undefined });
  expect(messageOf(checkNextCode('SP015', 'JR'))).toBe(
    "This client's codes start with JR, such as JR044.",
  );
  expect(messageOf(checkNextCode('0', 'JR'))).toBe('Use a number from 1 to 999999, such as JR044.');
  expect(messageOf(checkNextCode('soon', 'JR'))).toBe('Type letters and a number, such as JR044.');
});
