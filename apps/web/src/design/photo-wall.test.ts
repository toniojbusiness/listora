// @vitest-environment node
import { expect, it } from 'vitest';

import { clampAspectRatio, columnCount, distribute } from './photo-wall.ts';

// The cases of the iPad's `PhotoWallTests`, so a wall is dealt the same way on both.

it('has two columns in a narrow window and more as it widens, never fewer than one', () => {
  expect(columnCount(343)).toBe(2);
  expect(columnCount(408)).toBe(2);
  expect(columnCount(522)).toBe(2);
  expect(columnCount(882)).toBe(3);
  expect(columnCount(1054)).toBe(4);
  expect(columnCount(288)).toBe(2);
  expect(columnCount(200)).toBe(1);
  expect(columnCount(0)).toBe(1);
  expect(columnCount(Number.NaN)).toBe(1);
});

it('has columns twice as wide at twice the text size', () => {
  expect(columnCount(343, 2)).toBe(1);
  expect(columnCount(408, 2)).toBe(1);
  expect(columnCount(522, 2)).toBe(1);
  expect(columnCount(882, 2)).toBe(2);
});

it('deals cards to the shortest column, so the columns end about level and keep their order', () => {
  expect(distribute([1, 1, 1, 1], 2)).toEqual([
    [0, 2],
    [1, 3],
  ]);
  // A tall first card: the next two both go beside it.
  expect(distribute([3, 1, 1, 1], 2)).toEqual([[0], [1, 2, 3]]);
  // What the iPad's `PhotoWall.distribute` gives for these heights, run by itself.
  expect(distribute([2, 1, 1, 2, 1], 3)).toEqual([[0], [1, 3], [2, 4]]);
  expect(distribute([], 3)).toEqual([[], [], []]);
  expect(distribute([1, 2], 0)).toEqual([[0, 1]]);
  const dealt = distribute(
    Array.from({ length: 40 }, (_, index) => 1 + (index % 3)),
    4,
  );
  expect(dealt.flat().toSorted((a, b) => a - b)).toEqual(
    Array.from({ length: 40 }, (_, index) => index),
  );
  for (const column of dealt) expect(column).toEqual(column.toSorted((a, b) => a - b));
});

it('holds a photo’s shape between 1:2 and 2:1', () => {
  expect(clampAspectRatio(0.1)).toBe(0.5);
  expect(clampAspectRatio(5)).toBe(2);
  expect(clampAspectRatio(1.25)).toBe(1.25);
  expect(clampAspectRatio(undefined)).toBe(0.8);
  expect(clampAspectRatio(0)).toBe(0.8);
});
