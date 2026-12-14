import { useId, useState, type ComponentType, type ReactNode } from 'react';
import { NavLink } from 'react-router';

import { Icon, type IconName } from '../icons.tsx';
import { IconButton } from './Button.tsx';
import './app-frame.css';

export interface AppFrameProps {
  /** The top of the side list: the wordmark, as a link home. */
  readonly brand: ReactNode;
  /** The side list: `SideNavList`s and `SideNavSection`s of `SideNavRow`s. */
  readonly nav: ReactNode;
  /** The foot of the side list: who is signed in, and Sign out. */
  readonly foot?: ReactNode;
  /** What a screen reader calls the side list. */
  readonly navLabel?: string;
  /** The current screen. */
  readonly children: ReactNode;
}

/**
 * The signed-in page frame, as the iPad's sidebar: the wordmark, the areas, the clients with
 * their colors, and who is signed in, down the side; the current screen beside it. In a narrow
 * window the side list folds under a bar with a Menu button, and choosing a row folds it again.
 */
export function AppFrame({ brand, nav, foot, navLabel = 'Listora', children }: AppFrameProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  return (
    <div className="ds-frame">
      <a className="ds-frame-skip" href="#main">
        Skip to the page
      </a>
      <div className="ds-frame-side" data-open={open ? '' : undefined}>
        <header className="ds-frame-bar">
          {brand}
          <span className="ds-frame-menu">
            <IconButton
              icon={open ? 'close' : 'menu'}
              label="Menu"
              aria-expanded={open}
              aria-controls={menuId}
              onClick={() => {
                setOpen(!open);
              }}
            />
          </span>
        </header>
        <nav
          className="ds-frame-nav"
          id={menuId}
          aria-label={navLabel}
          onClick={(event) => {
            // Choosing where to go folds the list away again in a narrow window.
            if (event.target instanceof Element && event.target.closest('a') !== null) {
              setOpen(false);
            }
          }}
        >
          <div className="ds-frame-rows">{nav}</div>
          {/* Who is signed in and Sign out are part of getting around, as on the iPad. */}
          {foot === undefined ? null : <div className="ds-frame-foot">{foot}</div>}
        </nav>
      </div>
      <main id="main" className="ds-frame-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

/** A group of side-list rows with no heading: the areas. */
export function SideNavList({ children }: { readonly children: ReactNode }) {
  return <ul className="ds-side-list">{children}</ul>;
}

/** A group of side-list rows under a small-capitals heading: "Clients". */
export function SideNavSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section className="ds-side-section" aria-labelledby={headingId}>
      <h2 className="ds-side-heading" id={headingId}>
        {title}
      </h2>
      <ul className="ds-side-list">{children}</ul>
    </section>
  );
}

export interface SideNavRowProps {
  /** Where the row goes: a path of the app. */
  readonly to: string;
  /** The row's words: "Money", "Client 1". */
  readonly label: string;
  /** Only the exact address is the current page (the home row). */
  readonly end?: boolean;
  /** An icon by name, or the icon a feature's `nav` row carries. */
  readonly icon?: IconName | ComponentType<{ className?: string }>;
  /** In the icon's place: a client's `ClientMark`. */
  readonly mark?: ReactNode;
  /** Quiet words at the row's end: a client's code letters. */
  readonly trailing?: string;
  /** A count at the row's end, with what it counts for a screen reader: `{ count: 2, label: 'need you' }`. */
  readonly badge?: { readonly count: number; readonly label: string };
}

/** A row of the side list. The row of the page being shown sits on the brand's soft clay. */
export function SideNavRow({
  to,
  label,
  end,
  icon: RowIcon,
  mark,
  trailing,
  badge,
}: SideNavRowProps) {
  return (
    <li>
      <NavLink className="ds-side-row" to={to} end={end ?? false}>
        {mark}
        {RowIcon === undefined ? null : typeof RowIcon === 'string' ? (
          <Icon name={RowIcon} size={22} className="ds-side-row-icon" />
        ) : (
          <RowIcon className="ds-icon ds-side-row-icon" />
        )}
        <span className="ds-side-row-label">{label}</span>
        {/* The space keeps the two apart when the row is read out: "Client 1 JR". */}
        {trailing === undefined ? null : ' '}
        {trailing === undefined ? null : <span className="ds-side-row-trailing">{trailing}</span>}
        {badge === undefined || badge.count <= 0 ? null : (
          <span className="ds-side-badge">
            <span aria-hidden="true">{badge.count}</span>
            <span className="ds-visually-hidden">{`, ${String(badge.count)} ${badge.label}`}</span>
          </span>
        )}
      </NavLink>
    </li>
  );
}
