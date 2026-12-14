// The brand: the Looptag mark (a price tag whose string writes a cursive l) and the wordmark
// whose l is that mark. The geometry is the one in apps/ios/Brand/looptag-mark.svg, which the
// app icon and the iPad's `Looptag` draw from too; `brand.test.tsx` checks that they agree.
import './brand.css';
import {
  WORDMARK_BOX,
  WORDMARK_LETTERS,
  WORDMARK_MARK,
  WORDMARK_STRING_WIDTH,
  WORDMARK_TAG,
} from './wordmark-outline.ts';

/** The mark's geometry, in its 100 x 100 box. */
export const LOOPTAG = {
  /** The string's center line: an entry flick, the tall loop, and the curve into the tag's hole. */
  string:
    'M10 66 C20 60 32 48 41 34 C50 20 54 5 44 4 C33 3 27 18 27 36 C27 54 27 68 34 76 C42 83 51 80 57 73',
  /** The tag, pointed end at the origin (where the string ties on), body to the right. */
  tag: 'M0 0 L11 -13 H38 Q42 -13 42 -9 V9 Q42 13 38 13 H11 Z',
  stringWidth: 9.5,
  /** The tag is filled and also stroked this wide with round joins, which rounds its corners. */
  tagOutlineWidth: 5,
  /** Where the tag's origin sits in the box, and its turn in degrees. */
  tagOrigin: [55, 68],
  tagAngle: 50,
  /** The hole, in the tag's own coordinates. */
  holeCenter: [9.5, 0],
  holeRadius: 4.3,
} as const;

/**
 * The tag with its hole, as one path. The hole is cut by the even-odd rule, and drawn half the
 * outline's width larger than it is, because the outline is stroked along the hole's edge too
 * and covers that much of it again.
 */
function tagPath(): string {
  const [x, y] = LOOPTAG.holeCenter;
  const radius = LOOPTAG.holeRadius + LOOPTAG.tagOutlineWidth / 2;
  const arc = `A${String(radius)} ${String(radius)} 0 1 0`;
  return `${LOOPTAG.tag} M${String(x + radius)} ${String(y)} ${arc} ${String(x - radius)} ${String(y)} ${arc} ${String(x + radius)} ${String(y)} Z`;
}

function Tag({ angle, scale }: { readonly angle: number; readonly scale: number }) {
  const [x, y] = LOOPTAG.tagOrigin;
  return (
    <path
      className="ds-brand-tag"
      d={tagPath()}
      fillRule="evenodd"
      strokeWidth={LOOPTAG.tagOutlineWidth}
      strokeLinejoin="round"
      transform={`translate(${String(x)} ${String(y)}) rotate(${String(angle)}) scale(${String(scale)})`}
    />
  );
}

function StringLine({ width }: { readonly width: number }) {
  return (
    <path
      className="ds-brand-string"
      d={LOOPTAG.string}
      fill="none"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

const rem = (pixels: number): string => `${String(pixels / 16)}rem`;

/**
 * The Looptag mark. `size` is its side in pixels at the default text size. Decoration unless
 * `label` names it.
 */
export function Looptag({ size = 32, label }: { readonly size?: number; readonly label?: string }) {
  return (
    <svg
      className="ds-brand"
      viewBox="0 0 100 100"
      width={rem(size)}
      height={rem(size)}
      focusable="false"
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      {/* The tag first: the string ties on over it, through the hole. */}
      <Tag angle={LOOPTAG.tagAngle} scale={1} />
      <StringLine width={LOOPTAG.stringWidth} />
    </svg>
  );
}

/**
 * The Listora wordmark: "listora" in Fraunces, where the l is the Looptag mark, its string at
 * the font's stem weight and the clay tag hanging below the baseline like a descender. `size`
 * is the font size in pixels at the default text size; the drawing is about 1.1 times as tall
 * and 3.2 times as wide. A screen reader reads it as "Listora".
 */
export function Wordmark({ size = 30 }: { readonly size?: number }) {
  const [x, y, width, height] = WORDMARK_BOX;
  return (
    <svg
      className="ds-brand"
      viewBox={`${String(x)} ${String(y)} ${String(width)} ${String(height)}`}
      width={rem((size * width) / 1000)}
      height={rem((size * height) / 1000)}
      role="img"
      aria-label="Listora"
      focusable="false"
    >
      {/* The name in words too, for whatever reads the drawing's text instead of its label. */}
      <title>Listora</title>
      <g
        transform={`translate(${String(WORDMARK_MARK.x)} ${String(WORDMARK_MARK.y)}) scale(${String(WORDMARK_MARK.scale)})`}
      >
        <Tag angle={WORDMARK_TAG.angle} scale={WORDMARK_TAG.scale} />
        <StringLine width={WORDMARK_STRING_WIDTH} />
      </g>
      <path className="ds-brand-letters" d={WORDMARK_LETTERS} />
    </svg>
  );
}
