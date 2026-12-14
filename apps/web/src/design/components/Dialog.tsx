import { useEffect, useId, useRef, type ReactNode } from 'react';

import { Button, IconButton } from './Button.tsx';
import './dialog.css';

export interface DialogProps {
  readonly open: boolean;
  /** Escape, the close button, or a click outside asked to close it. The caller sets `open`. */
  readonly onClose: () => void;
  /** The dialog's heading, which also names it for a screen reader. */
  readonly title: string;
  readonly children?: ReactNode;
  /** The buttons along the bottom, the main one last: Cancel, then Save. */
  readonly actions?: ReactNode;
  /** `small` for a question, `medium` for a form (the default), `large` for a long one. */
  readonly size?: 'small' | 'medium' | 'large';
  /** Its action is running: nothing closes it until that is over. */
  readonly busy?: boolean;
  /** `alertdialog` for a question that must be answered; a screen reader reads `describedBy`. */
  readonly role?: 'dialog' | 'alertdialog';
  readonly describedBy?: string;
}

// A page drawn without a browser (a component test) has no modal dialogs. There the dialog is
// simply open or not; in every browser the app supports it is the browser's own modal.
type MaybeModal = Partial<Pick<HTMLDialogElement, 'showModal' | 'close'>>;

function showModal(dialog: HTMLDialogElement): void {
  if ((dialog as MaybeModal).showModal === undefined) dialog.setAttribute('open', '');
  else dialog.showModal();
}

function close(dialog: HTMLDialogElement): void {
  if ((dialog as MaybeModal).close === undefined) dialog.removeAttribute('open');
  else dialog.close();
}

/**
 * Where the keyboard starts in a dialog that just opened: its first field, so a form can be
 * typed into at once; with no field, its first button along the bottom, which is the answer
 * that changes nothing (Cancel). With neither, the browser's own choice stands.
 */
function firstStop(dialog: HTMLDialogElement): HTMLElement | null {
  return (
    dialog.querySelector<HTMLElement>(
      '.ds-dialog-body :is(input, select, textarea):not(:disabled)',
    ) ?? dialog.querySelector<HTMLElement>('.ds-dialog-actions button:not(:disabled)')
  );
}

/**
 * A dialog over the page, as the iPad's sheet: a heading, content that scrolls when it is long,
 * and its buttons along the bottom. It is the browser's own modal dialog, so the keyboard stays
 * inside it, Escape closes it, and the focus goes back to where it was.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  actions,
  size = 'medium',
  busy = false,
  role = 'dialog',
  describedBy,
}: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    if (open && !element.open) {
      showModal(element);
      firstStop(element)?.focus();
    }
    if (!open && element.open) close(element);
  }, [open]);

  const ask = (): void => {
    if (!busy) onClose();
  };

  return (
    <dialog
      ref={dialog}
      className={`ds-dialog ds-dialog-${size}`}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={(event) => {
        // The caller decides whether it closes; the browser does not close it by itself.
        event.preventDefault();
        ask();
      }}
      onMouseDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // A click on the dimmed page, not one that began inside and was let go outside.
        if (event.target === event.currentTarget && pressedOutside.current) ask();
        pressedOutside.current = false;
      }}
    >
      {open ? (
        <div className="ds-dialog-box">
          <header className="ds-dialog-header">
            <h2 className="ds-dialog-title" id={titleId}>
              {title}
            </h2>
            <IconButton icon="close" label="Close" onClick={ask} disabled={busy} />
          </header>
          <div className="ds-dialog-body">{children}</div>
          {actions === undefined ? null : <footer className="ds-dialog-actions">{actions}</footer>}
        </div>
      ) : null}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  readonly open: boolean;
  /** The question: "Delete Client 3?". */
  readonly title: string;
  /** What will happen, and whether it can be undone. */
  readonly message: string;
  /** The button that goes ahead, named for what it does: "Delete client". Never "OK". */
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  /** The action deletes or cannot be undone: its button is the destructive kind. */
  readonly destructive?: boolean;
  /** The action is running: its button shows a spinner and nothing closes the dialog. */
  readonly busy?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** A question before something that deletes or cannot be undone, with the two answers. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const messageId = useId();
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="small"
      busy={busy}
      role="alertdialog"
      describedBy={messageId}
      actions={
        <>
          <Button variant="tertiary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            loading={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="ds-dialog-message" id={messageId}>
        {message}
      </p>
    </Dialog>
  );
}
