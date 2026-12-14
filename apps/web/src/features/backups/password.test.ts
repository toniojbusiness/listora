import { describe, expect, it } from 'vitest';

import { confirmationProblem, passwordAccepted, passwordProblem } from './password.ts';

describe('the password that locks a full backup', () => {
  it('takes 8 to 64 characters of the English keyboard', () => {
    expect(passwordProblem('correct horse 9')).toBeUndefined();
    expect(passwordProblem('a'.repeat(8))).toBeUndefined();
    expect(passwordProblem('~'.repeat(64))).toBeUndefined();
    expect(passwordProblem(' !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~x'.trimStart())).toBeUndefined();
  });

  it('says what is wrong, in the iPad’s words', () => {
    expect(passwordProblem('')).toBe('Use at least 8 characters.');
    expect(passwordProblem('1234567')).toBe('Use at least 8 characters.');
    expect(passwordProblem('a'.repeat(65))).toBe('Use at most 64 characters.');
    expect(passwordProblem('motdepassé')).toBe(
      'Use only letters, numbers, spaces, and symbols on the English keyboard, so the password works in every unzip app.',
    );
    expect(passwordProblem('tab\tinside it')).toMatch(/^Use only letters/);
    expect(passwordProblem(' password')).toBe("Don't start or end the password with a space.");
    expect(passwordProblem('password ')).toBe("Don't start or end the password with a space.");
  });

  it('counts an emoji as one character, then refuses it', () => {
    expect(passwordProblem('🙂'.repeat(7))).toBe('Use at least 8 characters.');
    expect(passwordProblem('🙂'.repeat(8))).toMatch(/^Use only letters/);
  });

  it('asks for the same password twice', () => {
    expect(confirmationProblem('correct horse 9', '')).toBeUndefined();
    expect(confirmationProblem('correct horse 9', 'correct horse 9')).toBeUndefined();
    expect(confirmationProblem('correct horse 9', 'correct horse')).toBe(
      "The two passwords don't match.",
    );
    expect(passwordAccepted('correct horse 9', 'correct horse 9')).toBe(true);
    expect(passwordAccepted('correct horse 9', 'correct horse 8')).toBe(false);
    expect(passwordAccepted('short', 'short')).toBe(false);
  });
});
