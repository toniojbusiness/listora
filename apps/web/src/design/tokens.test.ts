// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  IOS_DESIGN_DIR,
  PUBLIC_DIR,
  iosColors,
  readDesign,
  readIos,
  webColors,
  webTokens,
  withoutComments,
} from './testing/sources.ts';

// The iPad's design system is the source of the design tokens. These tests read its Swift
// sources, whose values are plain literals, and fail when the web's differ: the iPad can change
// a color or a size, and the web cannot quietly keep the old one.

const upperFirst = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
const kebab = (name: string): string => name.replaceAll(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();

/** The body of `public enum <name> { ... }` in a Swift source. */
function swiftEnum(swift: string, name: string): string {
  const start = swift.indexOf(`public enum ${name}`);
  if (start === -1) throw new Error(`no enum ${name}`);
  const end = swift.indexOf('\n}', start);
  return swift.slice(start, end);
}

describe('colors', () => {
  const ios = iosColors();
  const web = webColors();

  it('reads the whole palette: 26 colors and ten client colors of four tokens', () => {
    expect(ios.size).toBe(26 + 10 * 4);
    expect(ios.get('background')).toEqual({ light: '#f7f4ee', dark: '#0f1913' });
    expect(ios.get('clientMagentaInk')).toEqual({ light: '#a81877', dark: '#ff99d9' });
  });

  it.each([...ios.keys()])('--%s is the iPad’s, in light and dark', (name) => {
    expect(web.get(name), `--${name} is missing from tokens.css`).toEqual(ios.get(name));
  });

  it('has no color the iPad does not have', () => {
    expect([...web.keys()].filter((name) => !ios.has(name))).toEqual([]);
  });

  it('has the ten client colors the contract names', async () => {
    const { knownClientColorValues } = await import('@listora/api-contract/types');
    for (const color of knownClientColorValues) {
      for (const role of ['Fill', 'OnFill', 'Soft', 'Ink']) {
        expect(web.has(`client${upperFirst(color)}${role}`), `${color} ${role}`).toBe(true);
      }
    }
  });
});

describe('type scale', () => {
  // Dynamic Type's sizes at the default text size, in points: the web's sizes in pixels at the
  // browser's default, and they grow with its text size as the iPad's do.
  const TEXT_STYLE_SIZE: Readonly<Record<string, number>> = {
    largeTitle: 34,
    title2: 22,
    title3: 20,
    headline: 17,
    body: 17,
    callout: 16,
    subheadline: 15,
    footnote: 13,
    caption: 12,
    caption2: 11,
  };
  const WEIGHT: Readonly<Record<string, number>> = { semibold: 600, bold: 700, heavy: 800 };

  interface Style {
    readonly name: string;
    readonly size: number;
    readonly weight: number;
    readonly family: 'Display' | 'Body' | 'Mono';
    readonly tabular: boolean;
  }

  function iosStyles(): Style[] {
    const body = swiftEnum(readIos('Typography.swift'), 'Typography');
    return [...body.matchAll(/public static let (\w+) = (.+)/g)].map((match) => {
      const [, name = '', expression = ''] = match;
      const display = /^BrandFont\.display\(size: (\d+), relativeTo: \.\w+\)$/.exec(expression);
      if (display !== null) {
        // The bundled Fraunces is one bold instance.
        return { name, size: Number(display[1]), weight: 700, family: 'Display', tabular: false };
      }
      const font = /^Font\.(\w+)((?:\.\w+\([.\w]*\))*)$/.exec(expression);
      if (font === null) throw new Error(`Typography.${name} is not a style this test reads`);
      const [, textStyle = '', modifiers = ''] = font;
      const size = TEXT_STYLE_SIZE[textStyle];
      if (size === undefined) throw new Error(`Typography.${name} uses ${textStyle}`);
      const weight = /\.weight\(\.(\w+)\)/.exec(modifiers)?.[1];
      return {
        name,
        size,
        weight:
          weight === undefined ? (textStyle === 'headline' ? 600 : 400) : (WEIGHT[weight] ?? 0),
        family: modifiers.includes('.monospaced()') ? 'Mono' : 'Body',
        tabular: modifiers.includes('.monospacedDigit()'),
      };
    });
  }

  const styles = iosStyles();
  const tokens = webTokens();
  const classes = withoutComments(readDesign('type.css'));

  it('reads every style of Typography.swift', () => {
    expect(styles.map((style) => style.name)).toEqual([
      'largeTitle',
      'title',
      'title3',
      'headline',
      'number',
      'body',
      'callout',
      'code',
      'subheadline',
      'emphasis',
      'footnote',
      'metadata',
      'sku',
      'smallEmphasis',
      'caption',
      'label',
      'stamp',
      'eyebrow',
      'price',
      'priceLarge',
      'amountEntry',
      'keypad',
    ]);
  });

  it.each(styles)('$name has the iPad’s size, weight, and font', (style) => {
    const value = tokens.get(`type${upperFirst(style.name)}`)?.light;
    expect(value, `--type${upperFirst(style.name)} is missing`).toBeDefined();
    const parts = /^(\d{3}) ([\d.]+)rem\/[\d.]+ var\(--font(Display|Body|Mono)\)$/.exec(
      value ?? '',
    );
    expect(
      parts,
      `--type${upperFirst(style.name)} is not "weight size/line-height family"`,
    ).not.toBeNull();
    expect({
      weight: Number(parts?.[1]),
      size: Number(parts?.[2]) * 16,
      family: parts?.[3],
    }).toEqual({ weight: style.weight, size: style.size, family: style.family });
  });

  it.each(styles)(
    '.ds-type-$name draws it, with digits that hold still where the iPad’s do',
    (style) => {
      const rule = new RegExp(`\\.ds-type-${kebab(style.name)} \\{([^}]*)\\}`).exec(classes)?.[1];
      expect(rule, `type.css has no .ds-type-${kebab(style.name)}`).toBeDefined();
      expect(rule).toContain(`font: var(--type${upperFirst(style.name)});`);
      expect(rule?.includes('font-variant-numeric: tabular-nums;')).toBe(style.tabular);
    },
  );

  it('has no style the iPad does not have', () => {
    const names = new Set(styles.map((style) => `type${upperFirst(style.name)}`));
    expect(
      [...tokens.keys()].filter((name) => name.startsWith('type') && !names.has(name)),
    ).toEqual([]);
  });

  it('serves the display font the iPad bundles, with its license, from the site itself', () => {
    const face = /@font-face \{([^}]*)\}/.exec(withoutComments(readDesign('base.css')))?.[1] ?? '';
    const file = /url\('\/(fonts\/[\w.-]+\.woff2)'\)/.exec(face)?.[1];
    expect(file).toBe('fonts/Fraunces-72ptSuperSoftBoldNonWonky.woff2');
    expect(face).toContain('font-family: Fraunces;');
    expect(tokens.get('fontDisplay')?.light.startsWith("'Fraunces',")).toBe(true);
    // The iPad's file under the same name, in the format browsers take.
    expect(
      existsSync(`${IOS_DESIGN_DIR}Resources/Fonts/Fraunces-72ptSuperSoftBoldNonWonky.ttf`),
    ).toBe(true);
    const font = readFileSync(`${PUBLIC_DIR}${file ?? ''}`);
    expect(font.subarray(0, 4).toString('latin1')).toBe('wOF2');
    // The Open Font License travels with the font.
    expect(readFileSync(`${PUBLIC_DIR}fonts/OFL.txt`, 'utf8')).toBe(
      readFileSync(`${IOS_DESIGN_DIR}Resources/Fonts/OFL.txt`, 'utf8'),
    );
  });
});

describe('space, shape, and sizes', () => {
  const metrics = readIos('Metrics.swift');
  const tokens = webTokens();

  function values(name: string): [string, number][] {
    return [...swiftEnum(metrics, name).matchAll(/public static let (\w+): CGFloat = (\d+)/g)].map(
      (match) => [match[1] ?? '', Number(match[2])],
    );
  }

  it.each(values('Spacing'))('Spacing.%s is %i points', (name, points) => {
    expect(tokens.get(`spacing${upperFirst(name)}`)?.light).toBe(`${String(points / 16)}rem`);
  });

  it.each(values('Radius'))('Radius.%s is %i points', (name, points) => {
    expect(tokens.get(`radius${upperFirst(name)}`)?.light).toBe(`${String(points)}px`);
  });

  // The camera's shutter is the one size with no use in a browser.
  it.each(values('Layout').filter(([name]) => name !== 'shutterSize'))(
    'Layout.%s is %i points',
    (name, points) => {
      expect(tokens.get(`layout${upperFirst(name)}`)?.light).toBe(`${String(points / 16)}rem`);
    },
  );

  it('reads all three scales', () => {
    expect(values('Spacing')).toHaveLength(8);
    expect(values('Radius')).toHaveLength(5);
    expect(values('Layout')).toHaveLength(5);
  });
});

describe('depth', () => {
  const elevation = readIos('Elevation.swift');
  const tokens = webTokens();
  const section = (from: string, to: string): string =>
    elevation.slice(elevation.indexOf(from), elevation.indexOf(to));
  const number = (block: string, level: string): number =>
    Number(new RegExp(`case \\.${level}: ([\\d.]+)`).exec(block)?.[1]);

  it.each(['low', 'medium', 'high'])(
    'Elevation.%s has the iPad’s offset, blur, and strength',
    (level) => {
      const radius = number(section('var radius', 'var y'), level);
      const y = number(section('var y', 'func opacity'), level);
      const opacity = new RegExp(
        `case \\.${level}: colorScheme == \\.dark \\? ([\\d.]+) : ([\\d.]+)`,
      ).exec(elevation);
      const name = upperFirst(level);
      // A CSS blur is twice a SwiftUI shadow's radius.
      expect(tokens.get(`elevation${name}`)?.light).toBe(
        `0 ${String(y)}px ${String(radius * 2)}px color-mix(in srgb, var(--shadow) var(--shadow${name}), transparent)`,
      );
      expect(tokens.get(`shadow${name}`)).toEqual({
        light: `${String(Math.round(Number(opacity?.[2]) * 100))}%`,
        dark: `${String(Math.round(Number(opacity?.[1]) * 100))}%`,
      });
    },
  );
});
