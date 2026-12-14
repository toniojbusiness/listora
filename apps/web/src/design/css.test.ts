// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { designStyleSheets, webTokens, withoutComments } from './testing/sources.ts';

// The rules every style sheet of the design language keeps, so the tokens stay the one place a
// value lives and nothing the page's content security policy refuses is ever written.

const sheets = new Map(
  [...designStyleSheets()].map(([file, css]) => [file, withoutComments(css)] as const),
);
const tokens = webTokens();

/** Words that are a color by themselves. `transparent` and `currentcolor` are not a value of the palette. */
const NAMED_COLOR =
  /(?<![\w-])(?:white|black|red|green|blue|yellow|orange|purple|pink|gr[ae]y|silver|maroon|navy|teal|olive|lime|aqua|fuchsia|brown|beige|ivory|gold|coral|crimson|indigo|violet|tan|salmon|khaki)(?![\w-])/i;

/** Every declaration of a sheet, as `property: value`. */
function declarations(css: string): string[] {
  return [...css.matchAll(/(?<=[{;]\s*)([\w-]+)\s*:\s*([^;{}]+);/g)].map(
    (match) => `${match[1] ?? ''}: ${(match[2] ?? '').replaceAll(/\s+/g, ' ').trim()}`,
  );
}

/** A selector list's selectors: split at the commas that are not inside `:is(...)` or `:has(...)`. */
function topLevelParts(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = '';
  for (const character of list) {
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    if (character === ',' && depth === 0) {
      parts.push(part.trim());
      part = '';
    } else {
      part += character;
    }
  }
  parts.push(part.trim());
  return parts;
}

it('reads every style sheet of the design language', () => {
  expect([...sheets.keys()]).toEqual(
    expect.arrayContaining(['tokens.css', 'base.css', 'type.css']),
  );
  expect(sheets.size).toBeGreaterThan(10);
});

describe.each([...sheets.keys()])('%s', (file) => {
  const css = sheets.get(file) ?? '';
  // The palette's own values are written once, in tokens.css.
  const values = declarations(css).filter(
    (declaration) => file !== 'tokens.css' || !/^--\w+: #[0-9a-f]{6}$/i.test(declaration),
  );

  it('names no color of its own: every color is a token or a mix of tokens', () => {
    const raw = values.filter((declaration) => {
      const value = declaration.slice(declaration.indexOf(':') + 1);
      return (
        /#[0-9a-f]{3,8}\b/i.test(value) ||
        /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i.test(value) ||
        NAMED_COLOR.test(value.replaceAll(/var\(--[\w-]+\)|'[^']*'/g, ''))
      );
    });
    expect(raw).toEqual([]);
  });

  it('uses only tokens that exist, and its own `--ds-` variables', () => {
    const used = [...css.matchAll(/var\(--([\w-]+)/g)].map((match) => match[1] ?? '');
    const unknown = used.filter((name) => !tokens.has(name) && !name.startsWith('ds-'));
    expect([...new Set(unknown)]).toEqual([]);
  });

  it('loads nothing from another site, and nothing the page’s policy refuses', () => {
    // No `@import`, no address of another site, and no `data:` picture: the policy allows
    // pictures and fonts from the site itself only.
    expect(css).not.toMatch(/@import/);
    expect(css).not.toMatch(/url\(\s*['"]?(?:https?:)?\/\//i);
    expect(css).not.toMatch(/url\(\s*['"]?data:/i);
  });

  it.runIf(file !== 'base.css' && file !== 'tokens.css' && !file.startsWith('testing/'))(
    'styles only its own `ds-` classes, never a bare element or another piece’s class',
    () => {
      // Rules only: an at-rule's own line (`@media ...`, `@keyframes ...`) is not a selector.
      const rules = css.replaceAll(/@[^{;]+\{/g, '{');
      const selectors = [...rules.matchAll(/([^{}]+)\{/g)]
        .flatMap((match) => topLevelParts(match[1] ?? ''))
        .filter((selector) => selector !== '' && !/^(?:from|to|\d+%)$/.test(selector));
      const foreign = selectors.filter(
        (selector) =>
          !/^(?:\.ds-|\[data-(?:tone|client-color)=|:root:has\(\.ds-|h1\.ds-)/.test(selector),
      );
      expect(foreign).toEqual([]);
      const classes = [...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((match) => match[1] ?? '');
      expect(classes.filter((name) => !name.startsWith('ds-'))).toEqual([]);
    },
  );
});

it('keeps every animation still for someone who asked for less motion', () => {
  for (const [file, css] of sheets) {
    if (!/animation:|transition:/.test(css)) continue;
    expect(css, `${file} moves but has no reduced-motion rule`).toMatch(
      /@media \(prefers-reduced-motion: reduce\)/,
    );
  }
});
