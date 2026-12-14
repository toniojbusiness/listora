// The states every screen has besides its content: a wait, nothing yet, and something went
// wrong. They take the same properties as the frame's own (src/frame/states.tsx), so a screen
// reads the same whichever it uses, and no screen ends in a dead end: an empty or failed screen
// says what happened and offers the next step (docs/features/design.md, "No dead ends").
import type { ReactNode } from 'react';

import { problemWords } from '../../api/problem.ts';
import { Icon, icons, type IconName } from '../icons.tsx';
import type { Tone } from '../tone.ts';
import { Button, IconButton } from './Button.tsx';
import './states.css';

export interface SkeletonProps {
  /** `line` is a line of text; `block` a card or a photo; `circle` a mark. */
  readonly shape?: 'line' | 'block' | 'circle';
  /** How wide the line is, as a share of its row. */
  readonly width?: 'full' | 'long' | 'short';
}

/** A placeholder where content will be, pulsing quietly. Decoration: `LoadingState` says "loading". */
export function Skeleton({ shape = 'line', width = 'full' }: SkeletonProps) {
  return (
    <span className={`ds-skeleton ds-skeleton-${shape} ds-skeleton-${width}`} aria-hidden="true" />
  );
}

export interface LoadingStateProps {
  /** What a screen reader hears: "Loading your clients". */
  readonly label?: string;
  /** Placeholders shaped like the content to come: rows of a list, a photo wall, or cards. */
  readonly shape?: 'rows' | 'wall' | 'cards';
  /** How many placeholders. */
  readonly count?: number;
}

/** A wait, as placeholders shaped like the content instead of a spinner. Read once, by its label. */
export function LoadingState({ label = 'Loading', shape = 'rows', count = 3 }: LoadingStateProps) {
  const places = Array.from({ length: Math.max(1, count) }, (_, index) => index);
  return (
    <div className={`ds-loading ds-loading-${shape}`} role="status">
      <span className="ds-visually-hidden">{label}</span>
      {places.map((place) =>
        shape === 'rows' ? (
          <div className="ds-loading-row" key={place}>
            <Skeleton shape="block" />
            <div className="ds-loading-lines">
              <Skeleton width="long" />
              <Skeleton width="short" />
            </div>
          </div>
        ) : (
          <Skeleton shape="block" key={place} />
        ),
      )}
    </div>
  );
}

/** The empty state's art: an empty tag hanging from a rail by its string, an icon printed on it. */
function SpotIllustration({ icon }: { readonly icon: IconName }) {
  const Shape = icons[icon];
  return (
    <svg
      className="ds-spot"
      viewBox="0 0 120 136"
      width="120"
      height="136"
      aria-hidden="true"
      focusable="false"
    >
      <path className="ds-spot-rail" d="M4 6 H116" />
      <g transform="rotate(5 60 6)">
        <path
          className="ds-spot-tag"
          d="M60 28 L90 48 V120 Q90 128 82 128 H38 Q30 128 30 120 V48 Z"
        />
        <path
          className="ds-spot-stitch"
          d="M60 35 L84.5 51.5 V119 Q84.5 122.5 81 122.5 H39 Q35.5 122.5 35.5 119 V51.5 Z"
        />
        <circle className="ds-spot-eyelet" cx="60" cy="46" r="4.5" />
        <path className="ds-spot-string" d="M60 6 V45" />
        <Shape className="ds-spot-icon" x={42} y={68} width={36} height={36} strokeWidth={1.75} />
      </g>
    </svg>
  );
}

export interface EmptyStateProps {
  /** What is not here yet: "No clients yet". */
  readonly title: string;
  /** What would put something here. */
  readonly detail?: string;
  /** Numbered steps, when getting something here takes more than one. */
  readonly steps?: readonly string[];
  /** The one next step, as a button. */
  readonly action?: ReactNode;
  /** The icon printed on the art's tag. */
  readonly icon?: IconName;
  /** A page that is only this state passes `h1`, so every page has its one main heading. */
  readonly heading?: 'h1' | 'h2';
}

/** Nothing here yet, what would put something here, and one clear next step. */
export function EmptyState({
  title,
  detail,
  steps,
  action,
  icon = 'tag',
  heading: Heading = 'h2',
}: EmptyStateProps) {
  return (
    <div className="ds-empty">
      <SpotIllustration icon={icon} />
      <Heading className="ds-empty-title">{title}</Heading>
      {detail === undefined ? null : <p className="ds-empty-detail">{detail}</p>}
      {steps === undefined ? null : (
        <ol className="ds-empty-steps">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
      {action}
    </div>
  );
}

export interface ErrorStateProps {
  /** Whatever was thrown. Its words are the API's own; a status number or a code is never shown. */
  readonly problem: unknown;
  /** Shows "Try again". */
  readonly onRetry?: () => void;
}

/** Something went wrong, in words, with a way forward. Announced when it appears. */
export function ErrorState({ problem, onRetry }: ErrorStateProps) {
  const words = problemWords(problem);
  return (
    <div className="ds-error" role="alert" data-tone="danger">
      <Icon name="failed" size={22} />
      <div className="ds-error-words">
        <p className="ds-error-message">{words.message}</p>
        {words.advice === undefined ? null : <p>{words.advice}</p>}
        {onRetry === undefined ? null : (
          <Button variant="secondary" icon="refresh" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

const BANNER_ICON: Readonly<Record<Tone, IconName>> = {
  brand: 'info',
  info: 'info',
  success: 'success',
  warning: 'actionNeeded',
  danger: 'failed',
  neutral: 'info',
};

export interface BannerProps {
  /** `info` by default; `success` only for what is confirmed; `danger` is announced at once. */
  readonly tone?: Tone;
  /** A bold first line. */
  readonly title?: string;
  /** The message. */
  readonly children?: ReactNode;
  /** One action at the banner's end: Retry, Undo. */
  readonly action?: ReactNode;
  /** Shows a close button. */
  readonly onDismiss?: () => void;
}

/** A message across the top of a page or a card, in a tone, with one action or a way to close it. */
export function Banner({ tone = 'info', title, children, action, onDismiss }: BannerProps) {
  return (
    <div className="ds-banner" data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon name={BANNER_ICON[tone]} size={20} />
      <div className="ds-banner-words">
        {title === undefined ? null : <p className="ds-banner-title">{title}</p>}
        {children === undefined ? null : <div>{children}</div>}
      </div>
      {action}
      {onDismiss === undefined ? null : (
        <IconButton icon="close" label="Dismiss" onClick={onDismiss} />
      )}
    </div>
  );
}
