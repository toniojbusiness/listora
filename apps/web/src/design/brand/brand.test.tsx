import { readFileSync } from 'node:fs';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { IOS_BRAND_DIR, PUBLIC_DIR, readIos } from '../testing/sources.ts';
import { LOOPTAG, Looptag, Wordmark } from './Brand.tsx';
import {
  WORDMARK_BOX,
  WORDMARK_LETTERS,
  WORDMARK_MARK,
  WORDMARK_STRING_WIDTH,
  WORDMARK_TAG,
} from './wordmark-outline.ts';

const attribute = (source: string, name: string): string =>
  new RegExp(`${name}="([^"]+)"`).exec(source)?.[1] ?? '';

describe('the Looptag mark', () => {
  // The source of the app icons and of the iPad's `Looptag` shape.
  const svg = readFileSync(`${IOS_BRAND_DIR}looptag-mark.svg`, 'utf8');
  const tag = /<g id="tag"[^>]*>\s*<path[^>]*>/.exec(svg)?.[0] ?? '';
  const string = /<path id="string"[^>]*>/.exec(svg)?.[0] ?? '';
  const hole = /<circle[^>]*>/.exec(svg)?.[0] ?? '';

  it('is the geometry of apps/ios/Brand/looptag-mark.svg', () => {
    expect(LOOPTAG.string).toBe(attribute(string, ' d'));
    expect(String(LOOPTAG.stringWidth)).toBe(attribute(string, 'stroke-width'));
    expect(LOOPTAG.tag).toBe(attribute(tag, ' d'));
    expect(String(LOOPTAG.tagOutlineWidth)).toBe(attribute(tag, 'stroke-width'));
    expect(attribute(tag, 'transform')).toBe(
      `translate(${LOOPTAG.tagOrigin.join(' ')}) rotate(${String(LOOPTAG.tagAngle)})`,
    );
    expect([attribute(hole, 'cx'), attribute(hole, 'cy')]).toEqual(LOOPTAG.holeCenter.map(String));
    expect(String(LOOPTAG.holeRadius)).toBe(attribute(hole, ' r'));
  });

  it('is the iPad’s too', () => {
    const swift = readIos('Brand/Looptag.swift');
    expect(swift.replaceAll(/"\s*\+\s*"/g, '')).toContain(`"${LOOPTAG.string}"`);
    expect(swift).toContain(`"${LOOPTAG.tag}"`);
  });

  it('is decoration unless it is named', () => {
    const { container, rerender } = render(<Looptag />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    rerender(<Looptag label="Listora" />);
    expect(screen.getByRole('img', { name: 'Listora' })).toBeDefined();
  });

  it('draws the tag with its hole, then the string over it', () => {
    const { container } = render(<Looptag size={48} />);
    const paths = [...container.querySelectorAll('path')];
    expect(paths.map((path) => path.getAttribute('class'))).toEqual([
      'ds-brand-tag',
      'ds-brand-string',
    ]);
    // The hole is drawn half the outline's width larger, since the outline covers that much.
    expect(paths[0]?.getAttribute('d')).toContain('A6.8 6.8 0 1 0');
    expect(paths[0]?.getAttribute('fill-rule')).toBe('evenodd');
    expect(container.querySelector('svg')?.getAttribute('width')).toBe('3rem');
  });
});

describe('the wordmark', () => {
  const swift = readIos('Brand/Wordmark.swift');

  it('is laid out by the numbers of the iPad’s WordmarkLayout', () => {
    // If one of these changes on the iPad, the outline is made again (wordmark-outline.ts).
    for (const line of [
      'static let tracking: CGFloat = -0.01',
      'static let stem: CGFloat = 0.168',
      'let height = lBounds.maxY * 1.04',
      'let scale = height / 78',
      'let width = Self.stem * size * 0.72 / scale',
      'translationX: -10 * scale + width * scale / 2,',
      'y: -height - scale,',
      'let advance = 47 * scale + 0.10 * size',
      'tag = Looptag.tag(angle: 72, scale: 0.9).applying(markTransform)',
    ]) {
      expect(swift, line).toContain(line);
    }
    const { scale } = WORDMARK_MARK;
    // The string is 0.72 of the font's stem, in thousandths of the font size.
    expect(WORDMARK_STRING_WIDTH * scale).toBeCloseTo(0.168 * 1000 * 0.72, 1);
    expect(WORDMARK_MARK.x).toBeCloseTo(-10 * scale + (WORDMARK_STRING_WIDTH * scale) / 2, 1);
    expect(WORDMARK_MARK.y).toBeCloseTo(-78 * scale - scale, 1);
    expect(WORDMARK_TAG).toEqual({ angle: 72, scale: 0.9 });
  });

  it('is read as Listora, and sized by its font size', () => {
    render(<Wordmark size={32} />);
    const svg = screen.getByRole('img', { name: 'Listora' });
    const [, , width, height] = WORDMARK_BOX;
    expect(svg.getAttribute('width')).toBe(`${String((32 * width) / 1000 / 16)}rem`);
    expect(svg.getAttribute('height')).toBe(`${String((32 * height) / 1000 / 16)}rem`);
    expect(svg.querySelector('.ds-brand-letters')?.getAttribute('d')).toBe(WORDMARK_LETTERS);
  });
});

describe('the site’s own icon', () => {
  it('is the mark, for a browser tab', () => {
    const icon = readFileSync(`${PUBLIC_DIR}favicon.svg`, 'utf8');
    expect(icon).toContain(`d="${LOOPTAG.string}"`);
    expect(icon).toContain(LOOPTAG.tag);
    // A browser asks for this one by itself, with no link in the page.
    expect(readFileSync(`${PUBLIC_DIR}favicon.ico`).subarray(0, 4)).toEqual(
      Buffer.from([0, 0, 1, 0]),
    );
  });
});
