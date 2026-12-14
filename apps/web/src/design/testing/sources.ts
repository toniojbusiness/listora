// What the design's own tests read from disk: the web's CSS, and the iPad design system's Swift
// sources, whose values are plain literals. Node only; nothing here is part of the app.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** `apps/web/src/design/`. */
export const DESIGN_DIR = at('../');
/** `apps/web/public/`. */
export const PUBLIC_DIR = at('../../../public/');
/** The iPad's design system sources. */
export const IOS_DESIGN_DIR = at('../../../../ios/Packages/DesignSystem/Sources/DesignSystem/');
/** The brand's SVG sources. */
export const IOS_BRAND_DIR = at('../../../../ios/Brand/');

export function readDesign(file: string): string {
  return readFileSync(`${DESIGN_DIR}${file}`, 'utf8');
}

export function readIos(file: string): string {
  return readFileSync(`${IOS_DESIGN_DIR}${file}`, 'utf8');
}

/** Every style sheet of the design language, by its path under `src/design/`. */
export function designStyleSheets(): ReadonlyMap<string, string> {
  const sheets = new Map<string, string>();
  for (const entry of readdirSync(DESIGN_DIR, { recursive: true, encoding: 'utf8' }).toSorted()) {
    if (entry.endsWith('.css')) sheets.set(entry, readDesign(entry));
  }
  return sheets;
}

/** One value for light mode and one for dark mode. */
export interface Pair<Value> {
  readonly light: Value;
  readonly dark: Value;
}

/** A sheet without its comments, so words in a comment are never read as a rule. */
export function withoutComments(css: string): string {
  return css.replaceAll(/\/\*[\s\S]*?\*\//g, '');
}

/** The inside of the first `{ ... }` block that follows `start`, braces matched. */
function blockAfter(text: string, start: number): string {
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1;
    if (text[index] === '}') depth -= 1;
    if (depth === 0) return text.slice(open + 1, index);
  }
  throw new Error('a block is not closed');
}

/** The custom properties a block declares, by name without the `--`. */
function declarations(block: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of block.matchAll(/--([A-Za-z0-9]+):\s*([^;]+);/g)) {
    const [, name, value] = match;
    if (name === undefined || value === undefined) continue;
    found.set(name, value.replaceAll(/\s+/g, ' ').trim());
  }
  return found;
}

/**
 * The tokens of `tokens.css`: what `:root` declares, and what the dark block declares in its
 * place. A token the dark block leaves out is the same in both.
 */
export function webTokens(): ReadonlyMap<string, Pair<string>> {
  const css = withoutComments(readDesign('tokens.css'));
  const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');
  if (darkAt === -1) throw new Error('tokens.css has no dark block');
  const light = declarations(blockAfter(css, css.indexOf(':root')));
  const dark = declarations(blockAfter(css, css.indexOf(':root', darkAt)));
  for (const name of dark.keys()) {
    if (!light.has(name)) throw new Error(`--${name} is declared for dark mode only`);
  }
  const tokens = new Map<string, Pair<string>>();
  for (const [name, value] of light)
    tokens.set(name, { light: value, dark: dark.get(name) ?? value });
  return tokens;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** The tokens that are plain colors, as `#rrggbb` in lower case. */
export function webColors(): ReadonlyMap<string, Pair<string>> {
  const colors = new Map<string, Pair<string>>();
  for (const [name, { light, dark }] of webTokens()) {
    if (HEX.test(light) && HEX.test(dark)) {
      colors.set(name, { light: light.toLowerCase(), dark: dark.toLowerCase() });
    }
  }
  return colors;
}

const COLOR_TOKEN = /ColorToken\(light: 0x([0-9A-Fa-f]{6}), dark: 0x([0-9A-Fa-f]{6})\)/;

function pair(match: RegExpMatchArray | RegExpExecArray): Pair<string> {
  return {
    light: `#${(match[1] ?? '').toLowerCase()}`,
    dark: `#${(match[2] ?? '').toLowerCase()}`,
  };
}

/**
 * Every color of Palette.swift under the name the web gives it: `background`, and
 * `clientCoralFill` for the `fill` of `clientCoral`.
 */
export function iosColors(): ReadonlyMap<string, Pair<string>> {
  const swift = readIos('Palette.swift');
  const colors = new Map<string, Pair<string>>();
  const plain = new RegExp(`static let (\\w+) = ${COLOR_TOKEN.source}`, 'g');
  for (const match of swift.matchAll(plain)) {
    const name = match[1];
    if (name === undefined) continue;
    colors.set(name, pair(match.slice(1) as RegExpMatchArray));
  }
  const client = /static let (client[A-Z]\w+) = ClientColorTokens\(([\s\S]*?)\n {4}\)/g;
  const part = new RegExp(`(fill|onFill|soft|ink): ${COLOR_TOKEN.source}`, 'g');
  for (const match of swift.matchAll(client)) {
    const [, name, body] = match;
    if (name === undefined || body === undefined) continue;
    for (const token of body.matchAll(part)) {
      const role = token[1] ?? '';
      colors.set(
        `${name}${role.charAt(0).toUpperCase()}${role.slice(1)}`,
        pair(token.slice(1) as RegExpMatchArray),
      );
    }
  }
  return colors;
}
