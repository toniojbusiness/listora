// Money as the contract carries it: integer minor units and a currency, never a floating-point
// amount. This file only writes an amount out and reads a typed one in. It never adds, splits,
// or rounds: every sum is the server's (docs/features/web.md, "What the pieces share").
import type { components } from '@listora/api-contract/types';

export type MoneyAmount = components['schemas']['Money'];

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(currency: string): Intl.NumberFormat {
  let found = formatters.get(currency);
  if (found === undefined) {
    found = new Intl.NumberFormat('en-US', { style: 'currency', currency });
    formatters.set(currency, found);
  }
  return found;
}

/** `{ amountCents: 4800, currency: 'USD' }` as `$48.00`; a negative amount as `-$5.47`. */
export function formatMoney(amount: MoneyAmount): string {
  // A whole number of cents over 100 is nowhere near a rounding boundary of two decimals, so
  // the division cannot change a digit.
  return formatter(amount.currency).format(amount.amountCents / 100);
}

/** The amount as a person types it into a field: `48.00`, with no symbol and no separators. */
export function formatMoneyInput(amountCents: number): string {
  const sign = amountCents < 0 ? '-' : '';
  const cents = Math.abs(Math.trunc(amountCents));
  return `${sign}${String(Math.trunc(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
}

/** The largest amount a field takes: under a billion dollars, far inside exact integers. */
const MAX_CENTS = 99_999_999_999;

/**
 * What a person typed, as cents: `48`, `48.5`, `$1,234.50`, and `.5` are amounts. Text that is
 * not an amount, has more than two decimals, or is negative is `null`: a field never guesses.
 * The digits are read as text, so no floating-point number is ever made from them.
 */
export function parseMoneyInput(text: string): number | null {
  const typed = text.trim().replace(/^\$\s*/, '');
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d{0,2})?$/.test(typed) || !/\d/.test(typed)) return null;
  const [dollars = '', decimals = ''] = typed.replaceAll(',', '').split('.');
  const cents = Number(dollars === '' ? '0' : dollars) * 100 + Number(decimals.padEnd(2, '0'));
  return cents > MAX_CENTS ? null : cents;
}
