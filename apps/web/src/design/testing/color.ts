// WCAG 2.x contrast, as Palette.swift computes it, for the design's own tests.

/** `#rrggbb` as red, green, and blue from 0 to 1. */
export function rgb(hex: string): readonly [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
}

export function hex(color: readonly [number, number, number]): string {
  const channel = (value: number): string =>
    Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(color[0])}${channel(color[1])}${channel(color[2])}`;
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(color: string): number {
  const linear = (channel: number): number =>
    channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  const [red, green, blue] = rgb(color);
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/** WCAG 2.x contrast ratio, from 1 (identical) to 21 (black on white). */
export function contrastRatio(one: string, other: string): number {
  const [lighter, darker] = [relativeLuminance(one), relativeLuminance(other)].toSorted(
    (a, b) => b - a,
  ) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

/** `color-mix(in srgb, one share%, other)`: the browser's own arithmetic, on plain colors. */
export function mix(one: string, share: number, other: string): string {
  const [a, b] = [rgb(one), rgb(other)];
  const blend = (index: 0 | 1 | 2): number => a[index] * share + b[index] * (1 - share);
  return hex([blend(0), blend(1), blend(2)]);
}
