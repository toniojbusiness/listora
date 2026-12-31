import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { TAG, tagEyelet, tagEyeletHole, tagOutline } from '../tag-shape.ts';
import './tag-card.css';

export interface TagCardProps {
  /** Room around the content: `md` 16 pixels (the default) or `lg` 24. */
  readonly padding?: 'md' | 'lg';
  readonly children?: ReactNode;
}

/**
 * A card shaped like a price tag lying on its side, as the iPad's `tagStyle`: card stock with
 * the pointed end at the start, its eyelet punched through (what is behind shows through the
 * hole), a stitched edge, and a soft shadow. The content keeps clear of the pointed end. For a
 * screen's few most important things, such as the day's cards; a dense list uses a ruled
 * `Card` or a `List` instead. The tag is only a frame: the shape and stitching are decoration,
 * and the card's words say everything.
 */
export function TagCard({ padding = 'md', children }: TagCardProps) {
  const card = useRef<HTMLDivElement>(null);
  // The outline is drawn to the card's own size, so it is not drawn until that is known.
  const [size, setSize] = useState<{ readonly width: number; readonly height: number }>();

  useLayoutEffect(() => {
    const element = card.current;
    if (element === null) return undefined;
    const measure = (): void => {
      const { width, height } = element.getBoundingClientRect();
      setSize((known) =>
        known?.width === width && known.height === height ? known : { width, height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const outline = size === undefined ? '' : tagOutline(size.width, size.height);
  return (
    <div className={`ds-tag-card ds-tag-card-pad-${padding}`} ref={card}>
      {size === undefined || outline === '' ? null : (
        <svg
          className="ds-tag-card-shape"
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${String(size.width)} ${String(size.height)}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            className="ds-tag-card-stock"
            d={`${outline} ${tagEyeletHole(size.height)}`}
            fillRule="evenodd"
          />
          <path
            className="ds-tag-card-stitch"
            d={tagOutline(size.width, size.height, TAG.stitchInset)}
          />
          <circle
            className="ds-tag-card-eyelet"
            cx={tagEyelet(size.height).x}
            cy={tagEyelet(size.height).y}
            // The brass ring runs from the hole's edge to the ring's own radius.
            r={(TAG.eyeletRingRadius + TAG.eyeletHoleRadius) / 2}
            strokeWidth={TAG.eyeletRingRadius - TAG.eyeletHoleRadius}
          />
        </svg>
      )}
      <div className="ds-tag-card-content">{children}</div>
    </div>
  );
}
