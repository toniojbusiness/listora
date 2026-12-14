// @vitest-environment node
import { expect, it } from 'vitest';

import { TAG, tagEyelet, tagEyeletHole, tagOutline } from './tag-shape.ts';
import { readIos, webTokens } from './testing/sources.ts';

const swift = readIos('HangTag/TagShape.swift');
const metric = (name: string): number =>
  Number(new RegExp(`static let ${name}: CGFloat = ([\\d.]+)`).exec(swift)?.[1]);

it('has the iPad’s measurements', () => {
  expect(TAG.chamfer).toBe(metric('chamfer'));
  expect(TAG.eyeletHoleRadius).toBe(metric('eyeletHoleRadius'));
  expect(TAG.eyeletRingRadius).toBe(metric('eyeletRingRadius'));
  expect(TAG.eyeletInset).toBe(metric('eyeletInset'));
  // The far corners are the medium radius, the cut's own corners at most the tight one, and
  // the stitched line runs 5 points inside a tag's edge.
  expect(swift).toContain('cornerRadius: CGFloat = Radius.medium');
  expect(swift).toContain('let point = min(Radius.tight, cut / 2)');
  expect(swift).toContain('.stitchedEdge(TagShape(end: .leading, punchesEyelet: false), inset: 5)');
  const tokens = webTokens();
  expect(tokens.get('radiusMedium')?.light).toBe(`${String(TAG.cornerRadius)}px`);
  expect(tokens.get('radiusTight')?.light).toBe(`${String(TAG.pointRadius)}px`);
  expect(TAG.stitchInset).toBe(5);
});

/** The points a path passes through: the end of each of its commands. */
function points(path: string): [number, number][] {
  return [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)(?= [LAZ]|$)/g)].map((match) => [
    Number(match[1]),
    Number(match[2]),
  ]);
}

it('is a card with one end cut to a point and the far corners rounded', () => {
  const path = tagOutline(300, 100);
  expect(path.startsWith('M11 11 ')).toBe(true);
  expect(path.endsWith(' Z')).toBe(true);
  const reached = points(path);
  const xs = reached.map(([x]) => x);
  const ys = reached.map(([, y]) => y);
  // It fills its box.
  expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
    0, 300, 0, 100,
  ]);
  // The far corners are rounded by the medium radius: the outline leaves the top edge 12 short
  // of the corner and meets the far edge 12 down it.
  expect(path).toContain('L288 0 A12 12 0 0 1 300 12');
  expect(path).toContain('L300 88 A12 12 0 0 1 288 100');
  // The pointed end: nothing of the outline is in the two corners the cut takes away.
  for (const [x, y] of reached) {
    expect(x + y, `(${String(x)}, ${String(y)}) is in the cut corner`).toBeGreaterThanOrEqual(
      TAG.chamfer - 1.5,
    );
    expect(x + (100 - y)).toBeGreaterThanOrEqual(TAG.chamfer - 1.5);
  }
});

it('draws the stitched line parallel to the edge, 5 inside it', () => {
  const path = tagOutline(300, 100, TAG.stitchInset);
  const reached = points(path);
  expect(Math.min(...reached.map(([x]) => x))).toBe(5);
  expect(Math.max(...reached.map(([x]) => x))).toBe(295);
  expect(Math.min(...reached.map(([, y]) => y))).toBe(5);
  expect(Math.max(...reached.map(([, y]) => y))).toBe(95);
  // The far corners' radius shrinks by the inset.
  expect(path).toContain('A7 7 0 0 1 295 12');
  // The cut moves in by (2 - sqrt 2) of the inset: the diagonal stays 5 from the edge's.
  const cut = TAG.chamfer - TAG.stitchInset * (2 - Math.SQRT2);
  for (const [x, y] of reached) {
    expect(x - 5 + (y - 5)).toBeGreaterThanOrEqual(cut - 1.5);
  }
});

it('never cuts deeper than half a small tag, and is nothing for a tag with no size', () => {
  const reached = points(tagOutline(30, 20));
  expect(Math.max(...reached.map(([x]) => x))).toBe(30);
  expect(Math.max(...reached.map(([, y]) => y))).toBe(20);
  expect(tagOutline(0, 100)).toBe('');
  expect(tagOutline(100, 0)).toBe('');
  expect(tagOutline(8, 8, 5)).toBe('');
});

it('punches the eyelet through the pointed end, halfway down', () => {
  expect(tagEyelet(100)).toEqual({ x: 13, y: 50 });
  expect(tagEyeletHole(100)).toBe('M17.5 50 A4.5 4.5 0 1 0 8.5 50 A4.5 4.5 0 1 0 17.5 50 Z');
});
