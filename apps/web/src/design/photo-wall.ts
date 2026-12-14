// The arithmetic of a photo wall, apart from its component so it can be tested: how many columns
// fit, and which card goes in which. The same numbers and the same rules as the iPad's
// `PhotoWall` (docs/features/design.md, "Photo wall"), so a client's wall is dealt the same way
// on both.

/** How wide a column wants to be, in CSS pixels at the default text size. */
export const IDEAL_COLUMN_WIDTH = 232;
/** The narrowest a column may get to keep two of them. */
export const MINIMUM_COLUMN_WIDTH = 136;
/** A photo's width over its height when the caller does not know it: a portrait 4:5. */
export const DEFAULT_PHOTO_ASPECT_RATIO = 0.8;
/** A card's height over its width when the caller gives no estimate: a 4:5 photo and two lines. */
export const DEFAULT_HEIGHT_RATIO = 1.6;
/** The gap between columns and between cards: `--spacingMd`. */
export const WALL_SPACING = 16;

/**
 * The columns a wall `width` wide has: as many ideal columns as fit with the gap between them,
 * and two narrower ones (down to the minimum) where fewer than two do. One column only in a
 * window too narrow for that. `scale` widens both widths: the browser's text size over its
 * default, so larger text gets wider cards, as on the iPad.
 */
export function columnCount(width: number, scale = 1, spacing = WALL_SPACING): number {
  if (!(width > 0) || !(scale > 0)) return 1;
  const ideal = Math.floor((width + spacing) / (IDEAL_COLUMN_WIDTH * scale + spacing));
  if (ideal >= 2) return ideal;
  return (width + spacing) / (MINIMUM_COLUMN_WIDTH * scale + spacing) >= 2 ? 2 : 1;
}

/**
 * Deals cards of the given heights into columns: each card, in order, into the shortest column
 * so far (the leftmost of equals), so the columns end about level and the first cards stay at
 * the top. Returns each column's card indices, in order.
 */
export function distribute(heights: readonly number[], columns: number): number[][] {
  const count = Math.max(Math.trunc(columns), 1);
  const indices: number[][] = Array.from({ length: count }, () => []);
  const totals = new Array<number>(count).fill(0);
  heights.forEach((height, index) => {
    let shortest = 0;
    for (let column = 1; column < count; column += 1) {
      if ((totals[column] ?? 0) < (totals[shortest] ?? 0)) shortest = column;
    }
    indices[shortest]?.push(index);
    totals[shortest] = (totals[shortest] ?? 0) + Math.max(height, 0);
  });
  return indices;
}

/** A photo's shape held between 1:2 and 2:1, so one odd photo cannot take over a column. */
export function clampAspectRatio(aspectRatio: number | undefined): number {
  if (aspectRatio === undefined || !(aspectRatio > 0)) return DEFAULT_PHOTO_ASPECT_RATIO;
  return Math.min(Math.max(aspectRatio, 0.5), 2);
}
