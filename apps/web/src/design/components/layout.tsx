import { useId, type ReactNode } from 'react';
import { Link } from 'react-router';

import { Icon } from '../icons.tsx';
import type { Tone } from '../tone.ts';
import './layout.css';

/** A step of the spacing scale: 4, 8, 12, 16, 24, 32, 48, or 64 pixels. */
export type Gap = 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl' | 'xxxl';

const classes = (...names: readonly (string | false | undefined)[]): string =>
  names.filter((name) => name !== false && name !== undefined && name !== '').join(' ');

export interface PageProps {
  /** The page's one main heading, in the display font. */
  readonly title: string;
  /** A quiet line under the title: "10 items". */
  readonly subtitle?: ReactNode;
  /** What stands before the title: a client's mark. */
  readonly lead?: ReactNode;
  /** The page's own actions, at the end of the header. */
  readonly actions?: ReactNode;
  /** A way back up, above the title: `{ to: '/sales', label: 'Sales' }`. */
  readonly back?: { readonly to: string; readonly label: string };
  /** `readable` holds a page of text and forms to the readable width; `wide` uses the window. */
  readonly width?: 'wide' | 'readable';
  readonly children?: ReactNode;
}

/**
 * A screen, inside the app's frame: its heading, its actions, and its content in a column with
 * the same gaps everywhere. It also names the browser's tab after the page.
 */
export function Page({
  title,
  subtitle,
  lead,
  actions,
  back,
  width = 'wide',
  children,
}: PageProps) {
  return (
    <div className={classes('ds-page', width === 'readable' && 'ds-page-readable')}>
      <title>{`${title} - Listora`}</title>
      {back === undefined ? null : (
        <Link className="ds-page-back" to={back.to}>
          <Icon name="back" size={18} />
          <span>{back.label}</span>
        </Link>
      )}
      <header className="ds-page-header">
        {lead}
        <div className="ds-page-heading">
          <h1 className="ds-page-title">{title}</h1>
          {subtitle === undefined ? null : <p className="ds-page-subtitle">{subtitle}</p>}
        </div>
        {actions === undefined ? null : <div className="ds-page-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export interface SectionProps {
  /** The section's heading, shown in small capitals. */
  readonly title: string;
  /** A sentence under the heading that says what the section is. */
  readonly detail?: ReactNode;
  /** One action at the heading's end: a button, a way to switch the view. */
  readonly action?: ReactNode;
  /** An anchor for a link to this section. */
  readonly id?: string;
  /**
   * The heading's level: 2 for a section of a page (the default), 3 for a section inside
   * another section, such as one inside a client's page's own section.
   */
  readonly headingLevel?: 2 | 3;
  readonly children?: ReactNode;
}

/** A part of a page under its own small-capitals heading, as the iPad's `SectionHeader`. */
export function Section({ title, detail, action, id, headingLevel = 2, children }: SectionProps) {
  const headingId = useId();
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <section className="ds-section" id={id} aria-labelledby={headingId}>
      <header className="ds-section-header">
        <div className="ds-section-heading">
          <Heading className="ds-section-title" id={headingId}>
            {title}
          </Heading>
          {detail === undefined ? null : <p className="ds-section-detail">{detail}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

export interface CardProps {
  /**
   * `elevated` floats on the page (the default); `flat` is a surface with a hairline, for a card
   * inside a card; `ruled` has no box, only a hairline under it, for dense places.
   */
  readonly variant?: 'elevated' | 'flat' | 'ruled';
  /** Tints the card with a tone's soft color: a note, a warning. */
  readonly tone?: Tone;
  /** Room inside: `md` 16 pixels (the default), `lg` 24, or `none` for content that bleeds. */
  readonly padding?: 'none' | 'md' | 'lg';
  readonly children?: ReactNode;
}

/** A surface that groups what belongs together, as the iPad's `cardStyle`. */
export function Card({ variant = 'elevated', tone, padding = 'md', children }: CardProps) {
  return (
    <div
      className={classes(
        'ds-card',
        `ds-card-${variant}`,
        padding !== 'none' && `ds-card-pad-${padding}`,
        tone !== undefined && 'ds-card-tinted',
      )}
      data-tone={tone}
    >
      {children}
    </div>
  );
}

export interface StackProps {
  /** The space between the children; `md` by default. */
  readonly gap?: Gap;
  readonly children?: ReactNode;
}

/** Children in a column, a step of the spacing scale apart. */
export function Stack({ gap = 'md', children }: StackProps) {
  return <div className={`ds-stack ds-gap-${gap}`}>{children}</div>;
}

export interface RowProps {
  /** The space between the children; `sm` by default. */
  readonly gap?: Gap;
  /** How the children line up across the row; `center` by default. */
  readonly align?: 'start' | 'center' | 'end' | 'baseline';
  /** `between` pushes the first and last children to the row's ends. */
  readonly justify?: 'start' | 'between' | 'end';
  readonly children?: ReactNode;
}

/** Children side by side, wrapping onto more lines when the row is too narrow. */
export function Row({ gap = 'sm', align = 'center', justify = 'start', children }: RowProps) {
  return (
    <div className={`ds-row ds-gap-${gap} ds-align-${align} ds-justify-${justify}`}>{children}</div>
  );
}

export interface LinkCardProps {
  /** Where the card goes: a path of the app. */
  readonly to: string;
  /** The card's title, which is its link: the whole card opens it. */
  readonly title: string;
  /** What stands before the title: a `ClientMark`, an `IconTile`. */
  readonly leading?: ReactNode;
  /** A quieter line under the title. */
  readonly subtitle?: ReactNode;
  /** What ends the title's line: a `Money`, a `StatusBadge`. */
  readonly trailing?: ReactNode;
  /** The rest of the card, under its title. A button or a link there keeps its own click. */
  readonly children?: ReactNode;
  /** Room inside: `md` 16 pixels (the default) or `lg` 24. */
  readonly padding?: 'md' | 'lg';
}

/**
 * A card that is one link: its title is the link, stretched over the whole card, so a click
 * anywhere opens it and a screen reader hears one link named by the title. For a grid of things
 * to open (a pickup, a statement, a client).
 */
export function LinkCard({
  to,
  title,
  leading,
  subtitle,
  trailing,
  children,
  padding = 'md',
}: LinkCardProps) {
  return (
    <article className={`ds-card ds-card-elevated ds-card-pad-${padding} ds-link-card`}>
      <div className="ds-link-card-head">
        {leading}
        <div className="ds-link-card-heading">
          <Link className="ds-link-card-title" to={to}>
            {title}
          </Link>
          {subtitle === undefined ? null : <div className="ds-link-card-subtitle">{subtitle}</div>}
        </div>
        {trailing === undefined ? null : <div className="ds-link-card-trailing">{trailing}</div>}
      </div>
      {children === undefined ? null : <div className="ds-link-card-body">{children}</div>}
    </article>
  );
}
