// @vitest-environment node
import { knownClientColorValues } from '@listora/api-contract/types';
import { expect, it } from 'vitest';

import {
  CLIENT_COLORS,
  CLIENT_COLOR_SUGGESTION_ORDER,
  clientColorNamed,
  clientColorTitle,
  suggestedClientColor,
} from './client-color.ts';
import { readIos } from './testing/sources.ts';

const swift = readIos('Clients/ClientColor.swift');

it('has the contract’s ten names, in the iPad’s order', () => {
  expect(CLIENT_COLORS).toEqual(knownClientColorValues);
  const cases = [...swift.matchAll(/^ {4}case (\w+)$/gm)].map((match) => match[1]);
  expect(CLIENT_COLORS).toEqual(cases);
});

it('offers new clients the colors in the iPad’s order', () => {
  const order = /suggestionOrder: \[ClientColor\] = \[([^\]]+)\]/.exec(swift)?.[1] ?? '';
  expect(CLIENT_COLOR_SUGGESTION_ORDER).toEqual(
    [...order.matchAll(/\.(\w+)/g)].map((match) => match[1]),
  );
});

it('offers every color once before one repeats', () => {
  const firstTen = Array.from({ length: 10 }, (_, index) => suggestedClientColor(index + 1));
  expect(new Set(firstTen).size).toBe(10);
  expect(firstTen).toEqual(CLIENT_COLOR_SUGGESTION_ORDER);
  expect(suggestedClientColor(11)).toBe(suggestedClientColor(1));
  expect(suggestedClientColor(0)).toBe(CLIENT_COLOR_SUGGESTION_ORDER.at(-1));
});

it('uses a client’s saved color, and falls back to the suggestion for one it does not know', () => {
  expect(clientColorNamed('teal', 1)).toBe('teal');
  expect(clientColorNamed('sunflower', 1)).toBe('sunflower');
  expect(clientColorNamed(null, 3)).toBe(suggestedClientColor(3));
  expect(clientColorNamed(undefined, 3)).toBe(suggestedClientColor(3));
  // The contract's names are an open set: a shade added later never fails.
  for (const unknown of ['chartreuse', 'marigold', 'Teal', '', '#FF0000', 'toString']) {
    for (const number of [1, 2, 7, 12]) {
      expect(clientColorNamed(unknown, number), `${unknown} for client ${String(number)}`).toBe(
        suggestedClientColor(number),
      );
    }
  }
});

it('names a color as the picker shows it', () => {
  expect(clientColorTitle('coral')).toBe('Coral');
});
