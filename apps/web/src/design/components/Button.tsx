import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';

import { Icon, type IconName } from '../icons.tsx';
import './button.css';

/**
 * The five kinds of the iPad's `ListoraButtonStyle`. `primary` is a screen's one main action;
 * `secondary` the others; `destructive` deletes; `tertiary` and `destructiveText` are words
 * alone, for the quiet action beside a filled one (Cancel, Undo).
 */
export type ButtonVariant =
  'primary' | 'secondary' | 'destructive' | 'tertiary' | 'destructiveText';

/** `compact` is 44 pixels tall, for a button among content; `large` is 52, a page's main action. */
export type ButtonSize = 'compact' | 'large';

export interface ButtonLook {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** As wide as its container, for the one action under a form or a card. */
  readonly fullWidth?: boolean;
}

const VARIANT_CLASS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'ds-button-primary',
  secondary: 'ds-button-secondary',
  destructive: 'ds-button-destructive',
  tertiary: 'ds-button-tertiary',
  destructiveText: 'ds-button-destructive-text',
};

/**
 * The classes of a button, for the rare element that must look like one and cannot be `Button`
 * or `ButtonLink`: a `mailto:` link, a file input's label.
 */
export function buttonClassName({
  variant = 'secondary',
  size = 'compact',
  fullWidth = false,
}: ButtonLook = {}): string {
  return [
    'ds-button',
    VARIANT_CLASS[variant],
    size === 'large' ? 'ds-button-large' : '',
    fullWidth ? 'ds-button-full' : '',
  ]
    .filter((name) => name !== '')
    .join(' ');
}

/** A turning ring for an action in progress. Beside words it is decoration; alone it is named. */
export function Spinner({ label }: { readonly label?: string }) {
  if (label === undefined) return <span className="ds-spinner" aria-hidden="true" />;
  return (
    <span className="ds-spinner-status" role="status">
      <span className="ds-spinner" aria-hidden="true" />
      <span className="ds-visually-hidden">{label}</span>
    </span>
  );
}

export interface ButtonProps
  extends ButtonLook, Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> {
  readonly children: ReactNode;
  /** An icon before the words. */
  readonly icon?: IconName;
  /**
   * The action is running: a spinner takes the words' place, the button keeps its size and its
   * focus, and a click does nothing until it is over.
   */
  readonly loading?: boolean;
}

/** A button. It is `type="button"` unless told otherwise, so it never submits a form by chance. */
export function Button({
  variant,
  size,
  fullWidth,
  icon,
  loading = false,
  type = 'button',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const look = { variant, size, fullWidth } as ButtonLook;
  return (
    <button
      {...rest}
      type={type}
      className={buttonClassName(look)}
      aria-busy={loading ? true : undefined}
      aria-disabled={loading ? true : undefined}
      data-loading={loading ? '' : undefined}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        // A running action is not started twice. The button is not `disabled`, which would
        // drop the keyboard's focus on the floor.
        if (loading) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
    >
      {loading ? <Spinner /> : null}
      <span className="ds-button-content">
        {icon === undefined ? null : <Icon name={icon} />}
        <span>{children}</span>
      </span>
    </button>
  );
}

export interface ButtonLinkProps extends ButtonLook, Omit<LinkProps, 'className' | 'children'> {
  readonly children: ReactNode;
  readonly icon?: IconName;
}

/** A link to another page of the app that looks like a button ("Open sale"). */
export function ButtonLink({ variant, size, fullWidth, icon, children, ...rest }: ButtonLinkProps) {
  return (
    <Link {...rest} className={buttonClassName({ variant, size, fullWidth } as ButtonLook)}>
      <span className="ds-button-content">
        {icon === undefined ? null : <Icon name={icon} />}
        <span>{children}</span>
      </span>
    </Link>
  );
}

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'className' | 'children' | 'aria-label'
> {
  readonly icon: IconName;
  /** What the button does, in words: its name for a screen reader and its tooltip. */
  readonly label: string;
  /** `plain` is the icon alone; `outlined` sits on a round surface, as in the iPad's bar. */
  readonly variant?: 'plain' | 'outlined';
}

/** A round button that is only an icon, 44 pixels across. It always has a name. */
export function IconButton({
  icon,
  label,
  variant = 'plain',
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={
        variant === 'outlined' ? 'ds-icon-button ds-icon-button-outlined' : 'ds-icon-button'
      }
      aria-label={label}
      title={label}
    >
      <Icon name={icon} size={22} />
    </button>
  );
}
