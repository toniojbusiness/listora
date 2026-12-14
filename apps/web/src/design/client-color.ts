// A client's color: the name a client's record keeps, drawn here with the web's tokens. The
// iPad's `ClientColor` is the same ten names in the same order; the server only ever sends the
// name (docs/features/design.md, "Client colors").
import type { KnownClientColor } from '@listora/api-contract/types';

export type ClientColorName = KnownClientColor;

/** The ten colors, in the order the color picker shows them. */
export const CLIENT_COLORS: readonly ClientColorName[] = [
  'coral',
  'tangerine',
  'sunflower',
  'lime',
  'emerald',
  'teal',
  'sky',
  'cobalt',
  'violet',
  'magenta',
];

/**
 * The order new clients are offered colors in: neighbors on the wheel are kept apart, so the
 * first few clients look as different from each other as the set allows.
 */
export const CLIENT_COLOR_SUGGESTION_ORDER: readonly ClientColorName[] = [
  'magenta',
  'teal',
  'tangerine',
  'cobalt',
  'lime',
  'violet',
  'coral',
  'sky',
  'sunflower',
  'emerald',
];

const KNOWN: ReadonlySet<string> = new Set(CLIENT_COLORS);

/** The color suggested for a client by its number (1, 2, ...), starting over after the tenth. */
export function suggestedClientColor(clientNumber: number): ClientColorName {
  const count = CLIENT_COLOR_SUGGESTION_ORDER.length;
  const index = (((Math.trunc(clientNumber) - 1) % count) + count) % count;
  return CLIENT_COLOR_SUGGESTION_ORDER[index] ?? 'magenta';
}

/**
 * The color a client's record names. A name this build does not know (a shade added later, or
 * none saved yet) falls back to the suggestion for the client's number, as on the iPad, so a
 * client is never without a color and has the same one on both.
 */
export function clientColorNamed(
  name: string | null | undefined,
  clientNumber: number,
): ClientColorName {
  return name !== null && name !== undefined && KNOWN.has(name)
    ? (name as ClientColorName)
    : suggestedClientColor(clientNumber);
}

/** The name a seller reads in the color picker: `Coral`. */
export function clientColorTitle(color: ClientColorName): string {
  return color.charAt(0).toUpperCase() + color.slice(1);
}
