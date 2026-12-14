import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './Button.tsx';
import { ConfirmDialog, Dialog } from './Dialog.tsx';
import { TextField } from './fields.tsx';

// The page these tests draw on has no modal dialogs, so the dialog is simply open or not here.
// The browser tests of the gallery (testing/gallery.spec.ts) open the real one: the keyboard
// stays inside it, Escape closes it, and the focus goes back.

function dialogElement(): HTMLDialogElement {
  const dialog = document.querySelector('dialog');
  if (dialog === null) throw new Error('no dialog was drawn');
  return dialog;
}

describe('Dialog', () => {
  it('holds nothing while it is closed, and is named by its heading when open', () => {
    const { rerender } = render(
      <Dialog open={false} onClose={vi.fn()} title="Client 1">
        <TextField label="Name" />
      </Dialog>,
    );
    expect(dialogElement().open).toBe(false);
    expect(screen.queryByLabelText('Name')).toBeNull();
    rerender(
      <Dialog open onClose={vi.fn()} title="Client 1" actions={<Button>Save</Button>}>
        <TextField label="Name" />
      </Dialog>,
    );
    const dialog = dialogElement();
    expect(dialog.open).toBe(true);
    const heading = within(dialog).getByRole('heading', { level: 2, hidden: true });
    expect(heading.textContent).toBe('Client 1');
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(within(dialog).getByLabelText('Name')).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Save', hidden: true })).toBeDefined();
  });

  it('starts the keyboard in its first field, or on its first button when it has no field', () => {
    const { unmount } = render(
      <Dialog open onClose={vi.fn()} title="Client 1" actions={<Button>Save</Button>}>
        <p>Words first</p>
        <TextField label="Name" />
        <TextField label="Phone" />
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    unmount();
    render(
      <Dialog
        open
        onClose={vi.fn()}
        title="Mark as paid?"
        actions={
          <>
            <Button variant="tertiary">Cancel</Button>
            <Button variant="primary">Mark paid</Button>
          </>
        }
      >
        <p>Client 1 is paid $60.80.</p>
      </Dialog>,
    );
    expect(document.activeElement?.textContent).toBe('Cancel');
  });

  it('asks to close on Escape, the close button, and a click outside; the caller closes it', async () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Client 1">
        <p>Inside</p>
      </Dialog>,
    );
    const dialog = dialogElement();
    // Escape: the browser's `cancel`. The dialog does not close by itself.
    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close', hidden: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
    // A click on the dimmed page lands on the dialog element itself.
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);
    // A click inside, or one that began inside and was let go outside, does not close it.
    await userEvent.click(screen.getByText('Inside'));
    fireEvent.mouseDown(screen.getByText('Inside'));
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('cannot be closed while its action runs', async () => {
    const onClose = vi.fn();
    render(
      <Dialog open busy onClose={onClose} title="Saving">
        <p>Inside</p>
      </Dialog>,
    );
    const dialog = dialogElement();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close', hidden: true }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes when the caller says so', () => {
    const { rerender } = render(
      <Dialog open onClose={vi.fn()} title="Client 1">
        <p>Inside</p>
      </Dialog>,
    );
    rerender(
      <Dialog open={false} onClose={vi.fn()} title="Client 1">
        <p>Inside</p>
      </Dialog>,
    );
    expect(dialogElement().open).toBe(false);
    expect(screen.queryByText('Inside')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  it('asks a question with its two answers, named for what they do', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete Client 3?"
        message="Their items stay in Listora as your own. This cannot be undone."
        confirmLabel="Delete client"
        destructive
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const dialog = dialogElement();
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    const message = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe(
      'Their items stay in Listora as your own. This cannot be undone.',
    );
    const confirm = within(dialog).getByRole('button', { name: 'Delete client', hidden: true });
    expect(confirm.className).toContain('ds-button-destructive');
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel', hidden: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('starts nothing twice and cannot be cancelled while it runs', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        busy
        title="Mark as paid?"
        message="Client 1 is paid $60.80."
        confirmLabel="Mark paid"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const dialog = dialogElement();
    const confirm = within(dialog).getByRole('button', { name: 'Mark paid', hidden: true });
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    expect(confirm.className).toContain('ds-button-primary');
    await userEvent.click(confirm);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel', hidden: true }));
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
