// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { CLIENT_COLORS } from './client-color.ts';
import { contrastRatio, mix, rgb } from './testing/color.ts';
import { webColors, webTokens, type Pair } from './testing/sources.ts';

// The contrast promises of docs/features/design.md, on the web's own values: the pairs the
// iPad's `PaletteTests` and `ClientColorTests` check, and the pairs only the web's components
// make. Text is held to WCAG AA (4.5:1); a mark that carries meaning to 3:1.

const TEXT = 4.5;
const GRAPHIC = 3;

const colors = webColors();
const upperFirst = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

function color(name: string): Pair<string> {
  const found = colors.get(name);
  if (found === undefined) throw new Error(`tokens.css has no color --${name}`);
  return found;
}

function expectContrast(foreground: string, background: string, minimum: number): void {
  const [text, behind] = [color(foreground), color(background)];
  for (const mode of ['light', 'dark'] as const) {
    const ratio = contrastRatio(text[mode], behind[mode]);
    expect(
      ratio,
      `${foreground} on ${background} (${mode}) is ${ratio.toFixed(2)}:1`,
    ).toBeGreaterThanOrEqual(minimum);
  }
}

const BACKGROUNDS = ['background', 'surface', 'surfaceSecondary'];
const FOREGROUNDS = [
  'textPrimary',
  'textSecondary',
  'brand',
  'success',
  'warning',
  'danger',
  'info',
];
const TONES = ['brand', 'success', 'warning', 'danger', 'info'];

describe('the contrast arithmetic', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 9);
    expect(contrastRatio('#ffffff', '#000000')).toBe(contrastRatio('#000000', '#ffffff'));
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    // #767676 on white is the well-known 4.54:1 AA threshold gray.
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
    expect(rgb('#ff8000')).toEqual([1, 128 / 255, 0]);
  });
});

describe('the palette', () => {
  it.each(BACKGROUNDS.flatMap((background) => FOREGROUNDS.map((text) => [text, background])))(
    '%s is readable on %s',
    (text, background) => {
      expectContrast(text, background, TEXT);
    },
  );

  it.each(TONES)('%s and the primary text are readable on its soft background', (tone) => {
    expectContrast(tone, `${tone}Soft`, TEXT);
    expectContrast('textPrimary', `${tone}Soft`, TEXT);
  });

  it('button labels are readable on the brand and danger colors', () => {
    expectContrast('onBrand', 'brand', TEXT);
    expectContrast('onDanger', 'danger', TEXT);
  });

  it('controls on photos are readable on the media background', () => {
    expectContrast('onMedia', 'mediaBackground', TEXT);
  });

  it.each(['thread', 'rail'])('the %s stands out on every background', (mark) => {
    for (const background of BACKGROUNDS) expectContrast(mark, background, GRAPHIC);
  });

  it('the stitching stays quieter than the string', () => {
    for (const background of ['surface', 'background']) {
      for (const mode of ['light', 'dark'] as const) {
        expect(contrastRatio(color('stitch')[mode], color(background)[mode])).toBeLessThan(
          contrastRatio(color('thread')[mode], color(background)[mode]),
        );
      }
    }
  });

  it('the brand and status colors look different from each other', () => {
    const strong = [...TONES, 'textSecondary'];
    for (const mode of ['light', 'dark'] as const) {
      expect(new Set(strong.map((name) => color(name)[mode])).size).toBe(strong.length);
    }
  });
});

describe.each(CLIENT_COLORS)('the client color %s', (name) => {
  const token = (role: string): string => `client${upperFirst(name)}${role}`;

  it('has a label readable on its fill', () => {
    expectContrast(token('OnFill'), token('Fill'), TEXT);
  });

  it('stands out on every background', () => {
    for (const background of BACKGROUNDS) expectContrast(token('Fill'), background, GRAPHIC);
  });

  it('has ink readable on every background and on its soft color', () => {
    for (const background of [...BACKGROUNDS, token('Soft')]) {
      expectContrast(token('Ink'), background, TEXT);
    }
  });

  it('changes between light and dark mode', () => {
    for (const role of ['Fill', 'OnFill', 'Soft', 'Ink']) {
      expect(color(token(role)).light).not.toBe(color(token(role)).dark);
    }
  });
});

describe('the client colors together', () => {
  it('look different from each other', () => {
    for (const mode of ['light', 'dark'] as const) {
      const fills = CLIENT_COLORS.map((name) => color(`client${upperFirst(name)}Fill`)[mode]);
      expect(new Set(fills).size).toBe(fills.length);
    }
  });
});

describe('the web’s own pairs', () => {
  // A bright tag is a label on a solid fill (components/status.css).
  it.each([
    ['surface', 'success'],
    ['surface', 'info'],
    ['surface', 'warning'],
    ['surface', 'danger'],
    ['surface', 'textSecondary'],
    ['surface', 'textPrimary'],
    ['textPrimary', 'surfaceSecondary'],
  ])('a bright tag’s %s label is readable on %s', (label, fill) => {
    expectContrast(label, fill, TEXT);
  });

  // A toast is the page reversed: the surface's color as text on the primary text's color.
  it('a toast’s words and its action are readable', () => {
    expectContrast('surface', 'textPrimary', TEXT);
    expectContrast('brandSoft', 'textPrimary', TEXT);
  });

  it('a field’s edge stands out from the page and from a card', () => {
    const value = webTokens().get('fieldBorder')?.light ?? '';
    const parts = /^color-mix\(in srgb, var\(--(\w+)\) (\d+)%, var\(--(\w+)\)\)$/.exec(value);
    expect(parts, '--fieldBorder is a mix of two tokens').not.toBeNull();
    const [, one = '', share = '', other = ''] = parts ?? [];
    for (const mode of ['light', 'dark'] as const) {
      const edge = mix(color(one)[mode], Number(share) / 100, color(other)[mode]);
      for (const behind of ['background', 'surface']) {
        const ratio = contrastRatio(edge, color(behind)[mode]);
        expect(
          ratio,
          `the edge on ${behind} (${mode}) is ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(GRAPHIC);
      }
    }
  });
});
