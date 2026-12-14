import { describe, expect, it } from 'vitest';

import {
  checkEmail,
  checkLetters,
  checkName,
  checkPhone,
  checkTypedCode,
  initialsOf,
  suggestLetters,
} from './letters.ts';

describe('client names and contact details', () => {
  it('stores a name trimmed with single spaces, and refuses a blank one', () => {
    expect(checkName('  Jane   Roe ')).toEqual({ ok: true, value: 'Jane Roe' });
    expect(checkName('   ')).toEqual({ ok: false, message: 'must not be blank' });
  });

  it('stores letters in capitals and refuses anything but 2 to 4 letters', () => {
    expect(checkLetters(' jr ')).toEqual({ ok: true, value: 'JR' });
    expect(checkLetters('JROE')).toEqual({ ok: true, value: 'JROE' });
    for (const letters of ['J', 'JROEX', 'J1', 'J R', '']) {
      expect(checkLetters(letters).ok, letters).toBe(false);
    }
  });

  it('takes a phone number with the usual punctuation, and none when blank', () => {
    expect(checkPhone(' +1 (555) 010-0199 ')).toEqual({ ok: true, value: '+1 (555) 010-0199' });
    expect(checkPhone('')).toEqual({ ok: true, value: null });
    expect(checkPhone(undefined)).toEqual({ ok: true, value: null });
    for (const phone of ['call me', '()', '555-0100 ext 4']) {
      expect(checkPhone(phone).ok, phone).toBe(false);
    }
  });

  it('takes an email address, and none when blank', () => {
    expect(checkEmail(' jane@example.com ')).toEqual({ ok: true, value: 'jane@example.com' });
    expect(checkEmail('  ')).toEqual({ ok: true, value: null });
    for (const email of ['jane', 'jane@', 'jane @example.com', '@example.com']) {
      expect(checkEmail(email).ok, email).toBe(false);
    }
  });
});

describe('code letters for a new client', () => {
  it.each([
    ['Jane Roe', 'JR'],
    ['jane ann roe', 'JR'],
    ['Cher', 'CH'],
    ["Zoë O'Neil", 'ZO'],
    ['  Mary-Kate   Olsen ', 'MO'],
  ])('reads the initials of %j as %s', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it.each(['', 'J', '42', '?'])('finds no initials in %j', (name) => {
    expect(initialsOf(name)).toBeUndefined();
  });

  it('offers the initials while no client has them', () => {
    expect(suggestLetters('Jane Roe', new Set(['SP']))).toEqual({ initials: 'JR', letters: 'JR' });
  });

  it("adds the name's own next letter when the initials are taken", () => {
    expect(suggestLetters('Jane Roe', new Set(['JR']))).toEqual({ initials: 'JR', letters: 'JRO' });
    expect(suggestLetters('Jane Roe', new Set(['JR', 'JRO']))).toEqual({
      initials: 'JR',
      letters: 'JRE',
    });
    expect(suggestLetters('Cher', new Set(['CH']))).toEqual({ initials: 'CH', letters: 'CHE' });
  });

  it('always finds free letters, a fourth one once every third is taken', () => {
    const taken = new Set([
      'JR',
      ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter) => `JR${letter}`),
    ]);
    const { letters } = suggestLetters('Jane Roe', taken);
    expect(letters).toBe('JROA');
    expect(taken.has(letters)).toBe(false);
  });

  it('starts from CL for a name without two letters', () => {
    expect(suggestLetters('7', new Set())).toEqual({ letters: 'CL' });
    expect(suggestLetters('7', new Set(['CL']))).toEqual({ letters: 'CLA' });
  });
});

describe('a code the seller types', () => {
  it.each(['JR044', 'jr044', ' jr 44 ', 'JR-044', 'JR0044', 'Jr44'])(
    'stores %j as JR044',
    (typed) => {
      expect(checkTypedCode(typed, 'JR')).toEqual({ ok: true, value: 'JR044' });
    },
  );

  it('keeps a number past 999 as it is', () => {
    expect(checkTypedCode('JR1000', 'JR')).toEqual({ ok: true, value: 'JR1000' });
    expect(checkTypedCode('jr 999999', 'JR')).toEqual({ ok: true, value: 'JR999999' });
  });

  it("refuses another client's letters, naming this client's", () => {
    expect(checkTypedCode('SP044', 'JR')).toEqual({
      ok: false,
      message: "must start with this client's letters, such as JR044",
    });
  });

  it.each(['044', 'JR', 'JR 0', 'JR1000000', 'JR04A', 'J-R-044'])('refuses %j', (typed) => {
    expect(checkTypedCode(typed, 'JR').ok).toBe(false);
  });
});
