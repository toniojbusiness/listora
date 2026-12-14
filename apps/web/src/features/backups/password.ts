// The rules for the password that locks a full backup (docs/features/backups.md), the same as
// the iPad's (`BackupPassword.swift`), sentence for sentence.
//
// The password is the seller's to choose. The rules exist so that it opens the backup in any
// unzip app on any computer: unzip apps disagree on how to read a password with accents or
// emoji, so only the characters of the English keyboard are taken, and a space at either end,
// which nobody sees, is refused. Listora cannot recover a password, so the screen asks for it
// twice.

export const MINIMUM_PASSWORD_LENGTH = 8;
export const MAXIMUM_PASSWORD_LENGTH = 64;

/** Every character is one of the English keyboard's: a space to a tilde. */
const ENGLISH_KEYBOARD = /^[ -~]*$/u;

const characters = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** What is wrong with a password, in a sentence for the seller; undefined when it can be used. */
export function passwordProblem(password: string): string | undefined {
  // Characters as she counts them (and as the iPad does), so an emoji is one.
  const length = [...characters.segment(password)].length;
  if (length < MINIMUM_PASSWORD_LENGTH) {
    return `Use at least ${String(MINIMUM_PASSWORD_LENGTH)} characters.`;
  }
  if (length > MAXIMUM_PASSWORD_LENGTH) {
    return `Use at most ${String(MAXIMUM_PASSWORD_LENGTH)} characters.`;
  }
  if (!ENGLISH_KEYBOARD.test(password)) {
    return 'Use only letters, numbers, spaces, and symbols on the English keyboard, so the password works in every unzip app.';
  }
  if (password.startsWith(' ') || password.endsWith(' ')) {
    return "Don't start or end the password with a space.";
  }
  return undefined;
}

/** What is wrong with the password typed again; undefined when it matches or is still empty. */
export function confirmationProblem(password: string, again: string): string | undefined {
  return again === '' || again === password ? undefined : "The two passwords don't match.";
}

/** Whether the two fields hold one usable password. */
export function passwordAccepted(password: string, again: string): boolean {
  return passwordProblem(password) === undefined && password === again;
}
