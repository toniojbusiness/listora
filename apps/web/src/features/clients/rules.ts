// The words a client is kept by, checked the way the server checks them
// (apps/api/src/clients/letters.ts) and the iPad does (ClientsFeature/Model/ClientRules.swift),
// so she reads what is wrong under the field it is wrong in. The server stays the last word: a
// value that passes here and is refused there shows the server's own message.
import type { components } from '@listora/api-contract/types';

export type ClientPayoutMethod = components['schemas']['ClientPayoutMethod'];

/** What a typed value is once checked: the value as it is stored, or why it cannot be saved. */
export type Checked<Value> =
  { readonly ok: true; readonly value: Value } | { readonly ok: false; readonly message: string };

const valid = <Value>(value: Value): Checked<Value> => ({ ok: true, value });
const invalid = (message: string): Checked<never> => ({ ok: false, message });

/** The checked value, or undefined while something is wrong with it. */
export function valueOf<Value>(checked: Checked<Value>): Value | undefined {
  return checked.ok ? checked.value : undefined;
}

/** What is wrong, or undefined when nothing is. */
export function messageOf(checked: Checked<unknown>): string | undefined {
  return checked.ok ? undefined : checked.message;
}

export const MAX_NAME_LENGTH = 120;
export const MAX_PHONE_LENGTH = 32;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PAYOUT_LABEL_LENGTH = 40;
export const MAX_PAYOUT_HANDLE_LENGTH = 80;
/** The highest number a code can have: JR999999. */
export const MAX_CODE_NUMBER = 999_999;
/** The most items one move names (`setItemsOwner`). */
export const ITEMS_PER_MOVE = 200;

const length = (text: string): number => Array.from(text).length;

/** Text as stored: trimmed, single spaces, and undefined when blank. */
export function tidy(raw: string): string | undefined {
  const text = raw.split(/\s+/u).filter(Boolean).join(' ');
  return text === '' ? undefined : text;
}

export function checkName(raw: string): Checked<string> {
  const name = tidy(raw);
  if (name === undefined) return invalid("Type the client's name.");
  if (length(name) > MAX_NAME_LENGTH) {
    return invalid(`Keep the name to ${String(MAX_NAME_LENGTH)} characters.`);
  }
  return valid(name);
}

/** What she typed in the letters field as the field keeps it: capitals only, four at most. */
export function typedLetters(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z]/gu, '')
    .slice(0, 4);
}

/** Code letters as stored: 2 to 4 capitals. */
export function checkLetters(raw: string): Checked<string> {
  const letters = raw.trim().toUpperCase();
  return /^[A-Z]{2,4}$/u.test(letters)
    ? valid(letters)
    : invalid('Use 2 to 4 letters, such as JR.');
}

/** A phone number as typed, when it could be one; blank means none. */
export function checkPhone(raw: string): Checked<string | undefined> {
  const phone = tidy(raw);
  if (phone === undefined) return valid(undefined);
  if (length(phone) > MAX_PHONE_LENGTH || !/^[0-9 +().-]+$/u.test(phone) || !/[0-9]/u.test(phone)) {
    return invalid('Type a phone number: digits, spaces, and + - ( ) .');
  }
  return valid(phone);
}

/** Something, an at sign, something, a dot, something, with no spaces and one at sign. */
function looksLikeEmail(email: string): boolean {
  if (/\s/u.test(email)) return false;
  const parts = email.split('@');
  if (parts.length !== 2 || parts[0] === '') return false;
  const domain = (parts[1] ?? '').split('.');
  if (domain.length < 2 || domain.at(-1) === '') return false;
  // The server's pattern needs one dot with something on both sides of it.
  return domain.slice(0, -1).join('.') !== '';
}

/** An email address, when it could be one; blank means none. */
export function checkEmail(raw: string): Checked<string | undefined> {
  const email = raw.trim();
  if (email === '') return valid(undefined);
  if (length(email) > MAX_EMAIL_LENGTH || !looksLikeEmail(email)) {
    return invalid('Type an email address, such as jane@example.com.');
  }
  return valid(email);
}

/** How the client is paid; a blank label means none, and a handle needs a label. */
export function checkPayout(
  rawLabel: string,
  rawHandle: string,
): Checked<ClientPayoutMethod | undefined> {
  const handle = tidy(rawHandle);
  const label = tidy(rawLabel);
  if (label === undefined) {
    return handle === undefined
      ? valid(undefined)
      : invalid('Say how they are paid, such as Venmo, before the handle.');
  }
  if (length(label) > MAX_PAYOUT_LABEL_LENGTH) {
    return invalid(`Keep the payout method to ${String(MAX_PAYOUT_LABEL_LENGTH)} characters.`);
  }
  if (handle !== undefined && length(handle) > MAX_PAYOUT_HANDLE_LENGTH) {
    return invalid(`Keep the handle to ${String(MAX_PAYOUT_HANDLE_LENGTH)} characters.`);
  }
  return valid(handle === undefined ? { label } : { label, handle });
}

/** A code written the one way: the letters, then the number with at least three digits. */
export function formatCode(letters: string, number: number): string {
  return letters + String(number).padStart(3, '0');
}

/** The number in a code (44 in JR044); undefined for text that has none. */
export function codeNumber(code: string | undefined): number | undefined {
  const digits = /[0-9]+$/u.exec(code ?? '')?.[0];
  return digits === undefined ? undefined : Number(digits);
}

/**
 * A code as she typed it, stored the one way: `jr 44`, `JR-044`, and `JR0044` are all `JR044`.
 * `letters` are the client's; a code in other letters is not this client's.
 */
export function checkTypedCode(raw: string, letters: string): Checked<string> {
  const example = formatCode(letters, 44);
  const match = /^([A-Z]*)[\s-]*(.*)$/u.exec(raw.trim().toUpperCase());
  const typed = match?.[1] ?? '';
  const digits = match?.[2] ?? '';
  if (!/^[A-Z]{2,4}$/u.test(typed) || !/^[0-9]{1,9}$/u.test(digits)) {
    return invalid(`Type letters and a number, such as ${example}.`);
  }
  if (typed !== letters) {
    return invalid(`This client's codes start with ${letters}, such as ${example}.`);
  }
  const number = Number(digits);
  if (number < 1 || number > MAX_CODE_NUMBER) {
    return invalid(`Use a number from 1 to ${String(MAX_CODE_NUMBER)}, such as ${example}.`);
  }
  return valid(formatCode(letters, number));
}

/**
 * The code a client's codes are to go on from, as she typed it in Edit client: a code in the
 * client's letters, or the number alone (`15` is `JR015`). Left empty, the next code follows
 * the highest code on the client's items, which is no code to send.
 */
export function checkNextCode(raw: string, letters: string): Checked<string | undefined> {
  const typed = raw.trim();
  if (typed === '') return valid(undefined);
  return checkTypedCode(/^[0-9]+$/u.test(typed) ? `${letters}${typed}` : typed, letters);
}

/**
 * The codes `count` items would take, starting at the client's next one: "JR045", or "JR045 to
 * JR047" for several. It only reads the next code the server sent and writes the last one of
 * the run; the server gives the codes.
 */
export function nextCodesText(nextCode: string, letters: string, count: number): string {
  const first = valueOf(checkTypedCode(nextCode, letters));
  const number = codeNumber(first);
  if (count <= 1 || first === undefined || number === undefined) return nextCode;
  return `${first} to ${formatCode(letters, number + count - 1)}`;
}

/** "1 item", "3 items". */
export function countOf(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? `1 ${one}` : `${String(count)} ${many}`;
}
