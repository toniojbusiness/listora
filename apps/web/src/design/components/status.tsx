import type { ReactNode } from 'react';

import type { ClientColorName } from '../client-color.ts';
import { Icon, type IconName } from '../icons.tsx';
import { statusLook, type Tone } from '../tone.ts';
import { monogram, monogramSize } from './monogram.tsx';
import './status.css';

/** A status as the server sends it (`StatusDisplay`): its words, in full, and one of six tones. */
export interface StatusDisplay {
  readonly tone: string;
  readonly label: string;
  /** Extra context, such as a marketplace's own error text. */
  readonly detail?: string | undefined;
}

export interface StatusBadgeProps {
  readonly status: StatusDisplay;
  /**
   * `badge` is a woven label: the tone's soft color, its icon, a stitched edge (the default).
   * `inline` is the same words as plain colored text, for the end of a row.
   */
  readonly variant?: 'badge' | 'inline';
  /** Shows the status's `detail` under its words. */
  readonly showDetail?: boolean;
}

/**
 * The honest status, in the server's words and never cut short: a long label wraps. Only
 * `success` looks done, and a tone this build does not know is drawn as neutral.
 */
export function StatusBadge({ status, variant = 'badge', showDetail = false }: StatusBadgeProps) {
  const look = statusLook(status.tone);
  const detail =
    showDetail && status.detail !== undefined ? (
      <span className="ds-status-detail">{status.detail}</span>
    ) : null;
  if (variant === 'inline') {
    return (
      <span className="ds-status-inline" data-tone={look.tone}>
        <span>{status.label}</span>
        {detail}
      </span>
    );
  }
  return (
    <span className="ds-status-badge" data-tone={look.tone}>
      <Icon name={look.icon} size={14} />
      <span className="ds-status-words">
        <span>{status.label}</span>
        {detail}
      </span>
    </span>
  );
}

export interface BrightTagProps {
  /** The one short fact: a code, a price, the days left, "Sold". */
  readonly children: ReactNode;
  readonly icon?: IconName;
  /** In a client's own color: their item's code. */
  readonly client?: ClientColorName | undefined;
  /** In a tone at full strength; `success` only for what is confirmed. */
  readonly tone?: Exclude<Tone, 'brand'> | undefined;
  /** Ink on paper, reversed: the price. */
  readonly ink?: boolean;
}

/**
 * One short fact on a photo card, in bold on a solid pill. Solid where a `StatusBadge` is soft,
 * so a wall of cards reads at a glance; the words carry the meaning and the color only groups
 * them. With no `client`, `tone`, or `ink` it is quiet, on the card's own surface. Never cut
 * short.
 */
export function BrightTag({ children, icon, client, tone, ink = false }: BrightTagProps) {
  const kind =
    client !== undefined ? 'client' : tone !== undefined ? 'tone' : ink ? 'ink' : 'plain';
  return (
    <span
      className={`ds-bright-tag ds-bright-tag-${kind}`}
      data-client-color={kind === 'client' ? client : undefined}
      data-tone={kind === 'tone' ? tone : undefined}
    >
      {icon === undefined ? null : <Icon name={icon} size={13} />}
      <span>{children}</span>
    </span>
  );
}

/**
 * An item's code as a bright tag in its client's color ("JR044"). An item that is no client's
 * (`color` null) gets a quiet tag: the code is still there in words.
 */
export function CodeChip({
  code,
  color,
}: {
  readonly code: string;
  readonly color: ClientColorName | null;
}) {
  return <BrightTag client={color ?? undefined}>{code}</BrightTag>;
}

/** A rubber-stamp word in inked capitals ("Urgent", "Soon"), for a mark that is not a status. */
export function Stamp({
  children,
  tone = 'neutral',
}: {
  readonly children: string;
  readonly tone?: 'neutral' | 'danger' | 'warning' | 'success';
}) {
  return (
    <span className="ds-stamp" data-tone={tone === 'neutral' ? undefined : tone}>
      {children}
    </span>
  );
}

export interface ClientMarkProps {
  /** The client's color; null for a view that is no one client's ("Everyone", "My own"). */
  readonly color: ClientColorName | null;
  /** The client's code letters ("JR"), shown from `row` size up. */
  readonly letters?: string;
  /** Takes the letters' place on a view that has none. */
  readonly icon?: IconName;
  /** `dot` is 12 pixels, beside a line of text; `row` 28, a row's mark; `large` 44, a page's. */
  readonly size?: 'dot' | 'row' | 'large';
}

/**
 * A client's color as a mark: a dot, or a round monogram of their code letters on the color.
 * Decoration: the row or heading it sits in names the client in words, so the color is never
 * the only mark.
 */
export function ClientMark({ color, letters, icon, size = 'dot' }: ClientMarkProps) {
  return (
    <span
      className={`ds-client-mark ds-client-mark-${size}`}
      data-client-color={color ?? undefined}
      // Code letters are two to four: three and four are drawn smaller, so every one fits.
      data-letters={size === 'dot' ? undefined : monogramSize(letters)}
      aria-hidden="true"
    >
      {size === 'dot' ? null : icon !== undefined ? (
        <Icon name={icon} size={size === 'large' ? 22 : 15} />
      ) : (
        monogram(letters)
      )}
    </span>
  );
}
