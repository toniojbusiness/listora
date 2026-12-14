import { useState, type ReactNode } from 'react';

import type { ClientColorName } from '../client-color.ts';
import { Icon, type IconName } from '../icons.tsx';
import type { Tone } from '../tone.ts';
import { monogram, monogramSize } from './monogram.tsx';
import './marks.css';

export interface ChipProps {
  /** The label's few words, on one line. */
  readonly children: ReactNode;
  readonly icon?: IconName;
  /**
   * `surface` sits on the card's own color, readable over a photo (the default); `prominent`
   * is the brand's fill, for the one that matters ("Cover"); `muted` is quiet, for a fact
   * beside a card's title.
   */
  readonly emphasis?: 'surface' | 'prominent' | 'muted';
}

/**
 * A small label that is not a control, nearly square like a printed tag's sticker: a photo's
 * role, "Cover", how Listora works with a marketplace. A status is a `StatusBadge`, a fact on a
 * photo card a `BrightTag`, a choice a `ChoiceChips`.
 */
export function Chip({ children, icon, emphasis = 'surface' }: ChipProps) {
  return (
    <span className={`ds-chip ds-chip-${emphasis}`}>
      {icon === undefined ? null : <Icon name={icon} size={13} />}
      <span className="ds-chip-words">{children}</span>
    </span>
  );
}

/**
 * Up to two capital letters from the first name that has any, as the iPad's `Avatar.initials`:
 * "Sam Rivera" is "SR", "Second Spin Vintage" is "SS", and an email address gives one letter,
 * "S" for "sam@example.com". Empty when no name has a letter.
 */
export function avatarInitials(names: readonly (string | null | undefined)[]): string {
  for (const name of names) {
    if (name === null || name === undefined) continue;
    const local = name.split('@').find((part) => part !== '') ?? name;
    const letters = local
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== '')
      .slice(0, 2)
      // A word's first character, whole: a letter outside the basic plane is two code units.
      .map((word) => String.fromCodePoint(word.codePointAt(0) ?? 0x20));
    if (letters.length > 0) {
      return (name.includes('@') ? letters.slice(0, 1) : letters).join('').toUpperCase();
    }
  }
  return '';
}

export interface AvatarProps {
  /** One or two letters (`avatarInitials`); empty shows a person instead. */
  readonly initials: string;
  /** The person's photo, in the letters' place. */
  readonly imageUrl?: string | undefined;
  /**
   * A client's color, for a client's round mark: the letters on the client's own shade.
   * Left out or null, it is the seller's: the letters in clay on the brand's soft color.
   */
  readonly color?: ClientColorName | null | undefined;
  /** `toolbar` is 32 pixels, a header's button; `row` 44, a list row (the default); `large` 88. */
  readonly size?: 'toolbar' | 'row' | 'large';
}

/**
 * A person's round picture: their photo, or their initials, or a person symbol when there are
 * no initials yet. With a `color` it is a client's, on their own shade. Decoration: the control
 * or row it sits in says whose it is.
 */
export function Avatar({ initials, imageUrl, color = null, size = 'row' }: AvatarProps) {
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const shown = imageUrl !== undefined && failed !== imageUrl;
  return (
    <span
      className={`ds-avatar ds-avatar-${size}`}
      data-client-color={color ?? undefined}
      data-photo={shown ? '' : undefined}
      // A client's code letters are up to four: three and four are drawn smaller, so all fit.
      data-letters={shown ? undefined : monogramSize(initials)}
      aria-hidden="true"
    >
      {shown ? (
        <img
          src={imageUrl}
          alt=""
          decoding="async"
          onError={() => {
            setFailed(imageUrl);
          }}
        />
      ) : initials === '' ? (
        <Icon name="own" size={size === 'large' ? 40 : size === 'row' ? 22 : 16} />
      ) : (
        monogram(initials)
      )}
    </span>
  );
}

export interface StampMarkProps {
  /** The symbol stamped in the square. */
  readonly icon?: IconName;
  /** A letter or two in the symbol's place: a marketplace's monogram. */
  readonly letters?: string;
  /** What inks the mark: the brand's clay (the default), a tone, or `neutral` for plain ink. */
  readonly tone?: Tone;
  /** `card` is 56 pixels, the size of a card's item photo (the default); `hero` is 96. */
  readonly size?: 'card' | 'hero';
}

/**
 * A symbol, or a letter or two, stamped in ink inside a ruled square, a little crooked like a
 * hand-pressed stamp: the mark of a card that has no item photo (reconnect a marketplace,
 * drafts to review). It takes the place of an icon on a soft tile, so a card reads as a tag
 * with a mark on it. Decoration: the card's words say what it is.
 */
export function StampMark({ icon, letters, tone = 'brand', size = 'card' }: StampMarkProps) {
  return (
    <span
      className={`ds-stamp-mark ds-stamp-mark-${size}`}
      data-tone={tone === 'neutral' ? undefined : tone}
      aria-hidden="true"
    >
      {icon === undefined ? letters : <Icon name={icon} size={size === 'hero' ? 40 : 24} />}
    </span>
  );
}

export interface IconTileProps {
  /** The symbol on the tile. */
  readonly icon?: IconName;
  /** A letter or two in the symbol's place: a marketplace's monogram. */
  readonly letters?: string;
  /** The tile's tone: quiet `neutral` (the default), the brand's clay, or a status tone. */
  readonly tone?: Tone;
  /** `row` is 36 pixels, a row's leading tile (the default); `card` is 48. */
  readonly size?: 'row' | 'card';
}

/**
 * A symbol, or a letter or two, on a soft rounded tile: what a row or a card is about, at a
 * glance (a setting, a kind of report). Decoration: the words beside it say what it is.
 */
export function IconTile({ icon, letters, tone = 'neutral', size = 'row' }: IconTileProps) {
  return (
    <span className={`ds-icon-tile ds-icon-tile-${size}`} data-tone={tone} aria-hidden="true">
      {icon === undefined ? letters : <Icon name={icon} size={size === 'card' ? 24 : 20} />}
    </span>
  );
}
