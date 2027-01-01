import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';

import type { ClientColorName } from '../client-color.ts';
import { Icon } from '../icons.tsx';
import { DEFAULT_HEIGHT_RATIO, clampAspectRatio, columnCount, distribute } from '../photo-wall.ts';
import './photo-wall.css';

export interface PhotoCardProps {
  /** The item's title: two lines at most, the rest cut with an ellipsis. */
  readonly title: string;
  /** Where the card goes: a path of the app. The whole card opens it. */
  readonly to?: string;
  /** The photo's address; a quiet mark stands in when there is none. */
  readonly photoUrl?: string | undefined;
  /** The photo's width over its height; held between 1:2 and 2:1. A portrait 4:5 when unknown. */
  readonly aspectRatio?: number | undefined;
  /** The item's client's color, as a stripe under the photo; null or left out for no client. */
  readonly clientColor?: ClientColorName | null;
  /** The item's `BrightTag`s: its code, its price, the days it has left, "Sold". They wrap. */
  readonly tags?: ReactNode;
  /** A mark laid over the photo's corner: a `StatusBadge` for an item that needs her. */
  readonly overlay?: ReactNode;
  /**
   * One button of the card's own, laid over the photo's bottom corner: an outlined `IconButton`
   * ("Save sticker"). It keeps its own click: pressing it does not open the card.
   */
  readonly action?: ReactNode;
}

/**
 * A large photo card, the unit of a photo wall: the item's photo edge to edge, a stripe of its
 * client's color, the title, and its bright tags. The photo keeps its shape, so cards of
 * different photos have different heights and the wall reads like a pinboard.
 */
export function PhotoCard({
  title,
  to,
  photoUrl,
  aspectRatio,
  clientColor = null,
  tags,
  overlay,
  action,
}: PhotoCardProps) {
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const shape = { '--ds-photo-ratio': String(clampAspectRatio(aspectRatio)) } as CSSProperties;
  return (
    <article className="ds-photo-card" data-client-color={clientColor ?? undefined}>
      <div className="ds-photo-card-photo" style={shape}>
        {photoUrl === undefined || failed === photoUrl ? (
          <Icon name="noPhoto" size={32} />
        ) : (
          <img
            src={photoUrl}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => {
              setFailed(photoUrl);
            }}
          />
        )}
        {overlay === undefined ? null : <div className="ds-photo-card-overlay">{overlay}</div>}
      </div>
      {clientColor === null ? null : <div className="ds-photo-card-stripe" />}
      <div className="ds-photo-card-body">
        <p className="ds-photo-card-title">
          {to === undefined ? title : <Link to={to}>{title}</Link>}
        </p>
        {tags === undefined ? null : <div className="ds-photo-card-tags">{tags}</div>}
      </div>
      {action === undefined ? null : (
        // The photo's own shape again, laid over it, so the button sits in the photo's corner
        // while it comes after the title for the keyboard and a screen reader.
        <div className="ds-photo-card-action" style={shape}>
          {action}
        </div>
      )}
    </article>
  );
}

export interface PhotoWallProps<Item> {
  /** What the wall is, for a screen reader: "Client 1's items". */
  readonly label: string;
  readonly items: readonly Item[];
  readonly itemKey: (item: Item) => string;
  /** Draws an item's `PhotoCard`. */
  readonly children: (item: Item) => ReactNode;
  /**
   * A card's height over its width, to balance the columns: one over the photo's aspect ratio,
   * plus about 0.35 for the words under it. An estimate is enough.
   */
  readonly heightRatio?: (item: Item) => number;
}

/** The browser's text size over its default: larger text gets wider columns. */
function textScale(): number {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return size > 0 ? size / 16 : 1;
}

/**
 * A wall of photo cards, like a pinboard: as many columns as fit the wall's own width, each
 * card as tall as its photo makes it, dealt in order to the shortest column so the columns end
 * about level. The same rule as the iPad's wall, so a client's wall looks alike on both.
 */
export function PhotoWall<Item>({
  label,
  items,
  itemKey,
  children,
  heightRatio,
}: PhotoWallProps<Item>) {
  const wall = useRef<HTMLDivElement>(null);
  // Nothing is drawn until the width is known: one column of every card would start every
  // photo loading at once.
  const [columns, setColumns] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = wall.current;
    if (element === null) return undefined;
    const measure = (): void => {
      setColumns(columnCount(element.getBoundingClientRect().width, textScale()));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const dealt =
    columns === null
      ? []
      : distribute(
          items.map((item) => heightRatio?.(item) ?? DEFAULT_HEIGHT_RATIO),
          columns,
        );
  return (
    <div className="ds-photo-wall" ref={wall} role="list" aria-label={label}>
      {dealt.map((column, index) => (
        // A column is layout only: the list's items are the cards.
        <div className="ds-photo-wall-column" key={index} role="presentation">
          {column.map((itemIndex) => {
            const item = items[itemIndex];
            return item === undefined ? null : (
              <div key={itemKey(item)} role="listitem">
                {children(item)}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
