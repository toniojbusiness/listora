// A price tag's outline, apart from its component so it can be tested: a card with one end cut
// to a point where the string ties on, the far corners rounded, and the eyelet punched through.
// The measurements and the arithmetic are the iPad's `TagShape` and `TagMetrics`
// (HangTag/TagShape.swift), for a tag lying on its side with the pointed end at the start.

/** The measurements every tag shares, in CSS pixels. */
export const TAG = {
  /** How deep the pointed end is cut. */
  chamfer: 22,
  /** The radius of the two far corners: `--radiusMedium`. */
  cornerRadius: 12,
  /** The radius the cut's own corners are eased by: `--radiusTight`. */
  pointRadius: 3,
  /** The punched hole's radius, and the brass ring's around it. */
  eyeletHoleRadius: 4.5,
  eyeletRingRadius: 8,
  /** How far the eyelet's center is from the pointed end. */
  eyeletInset: 13,
  /** How far inside the edge the stitched line runs. */
  stitchInset: 5,
} as const;

type Vertex = readonly [x: number, y: number, radius: number];

const number = (value: number): string => String(Math.round(value * 100) / 100);

/** A closed path through `vertices`, given clockwise, each corner rounded by its radius. */
function roundedPolygon(vertices: readonly Vertex[]): string {
  const count = vertices.length;
  const at = (index: number): Vertex => vertices[(index + count) % count] ?? [0, 0, 0];
  const [lastX, lastY] = at(-1);
  const [firstX, firstY] = at(0);
  const parts = [`M${number((lastX + firstX) / 2)} ${number((lastY + firstY) / 2)}`];
  vertices.forEach(([x, y, radius], index) => {
    const [previousX, previousY] = at(index - 1);
    const [nextX, nextY] = at(index + 1);
    const before = Math.hypot(previousX - x, previousY - y);
    const after = Math.hypot(nextX - x, nextY - y);
    if (radius <= 0 || before === 0 || after === 0) {
      parts.push(`L${number(x)} ${number(y)}`);
      return;
    }
    // The two edges' directions away from the corner, and the angle between them.
    const [inX, inY] = [(previousX - x) / before, (previousY - y) / before];
    const [outX, outY] = [(nextX - x) / after, (nextY - y) / after];
    const angle = Math.acos(Math.min(1, Math.max(-1, inX * outX + inY * outY)));
    // How far from the corner the arc begins; never past the middle of an edge.
    const reach = Math.min(radius / Math.tan(angle / 2), before / 2, after / 2);
    const eased = reach * Math.tan(angle / 2);
    parts.push(
      `L${number(x + inX * reach)} ${number(y + inY * reach)}`,
      `A${number(eased)} ${number(eased)} 0 0 1 ${number(x + outX * reach)} ${number(y + outY * reach)}`,
    );
  });
  parts.push('Z');
  return parts.join(' ');
}

/**
 * The outline of a tag `width` by `height`, drawn `inset` inside its edge (0 for the tag
 * itself; the stitched line is drawn inset). An inset 45-degree cut moves in by (2 - sqrt 2) of
 * the inset, so the stitched line stays parallel to the edge. Empty for a tag with no size.
 */
export function tagOutline(width: number, height: number, inset = 0): string {
  const [left, top, right, bottom] = [inset, inset, width - inset, height - inset];
  if (!(right - left > 0) || !(bottom - top > 0)) return '';
  const cut = Math.max(
    0,
    Math.min(TAG.chamfer - inset * (2 - Math.SQRT2), Math.min(right - left, bottom - top) / 2),
  );
  const corner = Math.max(0, TAG.cornerRadius - inset);
  const point = Math.min(TAG.pointRadius, cut / 2);
  return roundedPolygon([
    [left + cut, top, point],
    [right, top, corner],
    [right, bottom, corner],
    [left + cut, bottom, point],
    [left, bottom - cut, point],
    [left, top + cut, point],
  ]);
}

/** Where the eyelet sits in a tag `height` tall: a string down a column of tags runs through it. */
export function tagEyelet(height: number): { readonly x: number; readonly y: number } {
  return { x: TAG.eyeletInset, y: height / 2 };
}

/** The punched hole, as a path to cut out of the outline by the even-odd rule. */
export function tagEyeletHole(height: number): string {
  const { x, y } = tagEyelet(height);
  const radius = TAG.eyeletHoleRadius;
  const arc = `A${number(radius)} ${number(radius)} 0 1 0`;
  return `M${number(x + radius)} ${number(y)} ${arc} ${number(x - radius)} ${number(y)} ${arc} ${number(x + radius)} ${number(y)} Z`;
}
