/**
 * The words a client is kept by (docs/features/clients.md): the name, the letters their codes
 * start with, a code the seller types, and how to reach them. The seller types all of them, so
 * each is stored one way, and the checks here say in plain words why something can't be saved.
 */
import {
  CLIENT_CODE_LETTERS_PATTERN,
  formatClientCode,
  MAX_CLIENT_CODE_NUMBER,
  parseClientCode,
} from '@listora/db';

export type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

export const MAX_NAME_LENGTH = 120;
export const MAX_PHONE_LENGTH = 32;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PAYOUT_LABEL_LENGTH = 40;
export const MAX_PAYOUT_HANDLE_LENGTH = 80;

/** Text as stored: trimmed, single spaces, and none when blank. */
export function tidy(raw: string | undefined): string | null {
  const text = raw?.trim().replaceAll(/\s+/g, ' ');
  return text === undefined || text === '' ? null : text;
}

export function checkName(raw: string): Checked<string> {
  const name = tidy(raw);
  if (name === null) return { ok: false, message: 'must not be blank' };
  if (name.length > MAX_NAME_LENGTH) {
    return { ok: false, message: `must be at most ${String(MAX_NAME_LENGTH)} characters` };
  }
  return { ok: true, value: name };
}

/** Code letters as stored: 2 to 4 capitals. */
export function checkLetters(raw: string): Checked<string> {
  const letters = raw.trim().toUpperCase();
  return CLIENT_CODE_LETTERS_PATTERN.test(letters)
    ? { ok: true, value: letters }
    : { ok: false, message: 'must be 2 to 4 letters, such as JR' };
}

const PHONE = /^[0-9 +().-]+$/;

/** A phone number as typed, when it could be one: digits with the usual punctuation. */
export function checkPhone(raw: string | undefined): Checked<string | null> {
  const phone = tidy(raw);
  if (phone === null) return { ok: true, value: null };
  if (phone.length > MAX_PHONE_LENGTH || !PHONE.test(phone) || !/[0-9]/.test(phone)) {
    return { ok: false, message: 'must be a phone number: digits, spaces, and + - ( ) .' };
  }
  return { ok: true, value: phone };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkEmail(raw: string | undefined): Checked<string | null> {
  const email = raw?.trim() ?? '';
  if (email === '') return { ok: true, value: null };
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) {
    return { ok: false, message: 'must be an email address, such as jane@example.com' };
  }
  return { ok: true, value: email };
}

/** A name's letters, word by word, in plain capitals (`Zoë O'Neil` → `ZOE`, `ONEIL`). */
function letterWords(name: string): string[] {
  return name
    .normalize('NFD')
    .toUpperCase()
    .split(/\s+/)
    .map((word) => word.replaceAll(/[^A-Z]/g, ''))
    .filter((word) => word !== '');
}

/**
 * The name's initials: the first letter of its first and last words (`JR` for Jane Roe, `JR`
 * for Jane Ann Roe), or a single word's first two letters (`CH` for Cher). Undefined for a
 * name without two letters.
 */
export function initialsOf(name: string): string | undefined {
  const words = letterWords(name);
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const initials =
    words.length === 1 ? first.slice(0, 2) : `${first.slice(0, 1)}${last.slice(0, 1)}`;
  return initials.length === 2 ? initials : undefined;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
/** What a name without two letters starts from. */
const FALLBACK_LETTERS = 'CL';

/**
 * Letters to offer for a new client: the initials when no client has them, otherwise the
 * initials with one more letter, the name's own next letters first (`JRO` for Jane Roe, the
 * letter the seller would add by hand), then the alphabet's; with every one of those taken, a fourth
 * letter. `taken` is every client's letters.
 */
export function suggestLetters(
  name: string,
  taken: ReadonlySet<string>,
): { initials?: string; letters: string } {
  const initials = initialsOf(name);
  const base = initials ?? FALLBACK_LETTERS;
  const withInitials = initials === undefined ? {} : { initials };
  if (!taken.has(base)) return { ...withInitials, letters: base };
  const words = letterWords(name);
  // The rest of the last name, then of the first: the letters the seller would reach for.
  const own =
    words.length <= 1
      ? (words[0] ?? '').slice(2)
      : `${(words.at(-1) ?? '').slice(1)}${(words[0] ?? '').slice(1)}`;
  // Plain capitals only (`letterWords`), so splitting by character is exact.
  const extras = [...new Set([...own.split(''), ...ALPHABET])];
  for (const extra of extras) {
    if (!taken.has(`${base}${extra}`)) return { ...withInitials, letters: `${base}${extra}` };
  }
  for (const third of extras) {
    for (const fourth of ALPHABET) {
      const letters = `${base}${third}${fourth}`;
      if (!taken.has(letters)) return { ...withInitials, letters };
    }
  }
  // 702 clients would have to share these two initials; an account has at most 200.
  throw new Error(`no free code letters for ${base}`);
}

const TYPED_CODE = /^([A-Z]{2,4})[\s-]*([0-9]{1,9})$/;

/**
 * A code as the seller typed it, stored the one way: `jr 44`, `JR-044`, and `JR0044` are all
 * `JR044`. `letters` are the client's; a code in other letters is not one of this client's.
 */
export function checkTypedCode(raw: string, letters: string): Checked<string> {
  const example = formatClientCode(letters, 44);
  const match = TYPED_CODE.exec(raw.trim().toUpperCase());
  if (match?.[1] === undefined || match[2] === undefined) {
    return { ok: false, message: `must be letters and a number, such as ${example}` };
  }
  if (match[1] !== letters) {
    return { ok: false, message: `must start with this client's letters, such as ${example}` };
  }
  const number = Number(match[2]);
  if (number < 1 || number > MAX_CLIENT_CODE_NUMBER) {
    return {
      ok: false,
      message: `must have a number from 1 to ${String(MAX_CLIENT_CODE_NUMBER)}, such as ${example}`,
    };
  }
  return { ok: true, value: formatClientCode(letters, number) };
}

/**
 * The number a client's codes are to go on from, as the seller typed its code: a whole code in
 * the client's letters (`checkTypedCode`), or the number alone, `15`.
 */
export function checkNextCode(raw: string, letters: string): Checked<number> {
  const typed = raw.trim();
  const bare = /^[0-9]{1,9}$/.test(typed);
  const checked = checkTypedCode(bare ? `${letters}${typed}` : typed, letters);
  if (!checked.ok) return checked;
  const number = parseClientCode(checked.value)?.number;
  return number === undefined
    ? { ok: false, message: `must be a code such as ${formatClientCode(letters, 44)}` }
    : { ok: true, value: number };
}
