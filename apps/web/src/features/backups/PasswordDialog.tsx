import { useId, useState } from 'react';

import { Banner, Button, Dialog, Stack, TextField } from '../../design/index.ts';

import {
  confirmationProblem,
  MINIMUM_PASSWORD_LENGTH,
  passwordAccepted,
  passwordProblem,
} from './password.ts';

import './backups.css';

/** The plain fact every password screen repeats: nobody can recover it. */
export function LostPasswordWarning() {
  return (
    <Banner tone="warning" title="A lost password means a lost backup">
      Listora never sees the password and can&apos;t recover it. Without it the full backup
      can&apos;t be opened. Write it down somewhere safe.
    </Banner>
  );
}

export interface PasswordDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The password, typed twice and accepted. It is handed over and kept nowhere here. */
  readonly onSubmit: (password: string) => void;
}

/**
 * Choosing the password that locks a full backup: typed twice, with the plain warning that a
 * lost password means a lost backup (the iPad's `BackupPasswordSheet`). The password lives in
 * these two fields until it is handed over or the dialog closes, and nowhere else.
 */
export function PasswordDialog({ open, onClose, onSubmit }: PasswordDialogProps) {
  const formId = useId();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const accepted = passwordAccepted(password, again);

  const forget = (): void => {
    setPassword('');
    setAgain('');
  };
  const close = (): void => {
    forget();
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Lock the backup"
      actions={
        <>
          <Button variant="tertiary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} disabled={!accepted}>
            Back up
          </Button>
        </>
      }
    >
      <Stack gap="lg">
        <LostPasswordWarning />
        <form
          id={formId}
          className="backups-form"
          // The fields never leave the page: there is nowhere to send them.
          onSubmit={(event) => {
            event.preventDefault();
            if (!accepted) return;
            const chosen = password;
            forget();
            onSubmit(chosen);
          }}
        >
          <TextField
            label="Password"
            type="password"
            // A new password of her own: the browser must not fill in one it saved for a site.
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            hint={`At least ${String(MINIMUM_PASSWORD_LENGTH)} characters. It's yours to choose.`}
            error={password === '' ? undefined : passwordProblem(password)}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
          />
          <TextField
            label="Password again"
            type="password"
            autoComplete="new-password"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            error={confirmationProblem(password, again)}
            value={again}
            onChange={(event) => {
              setAgain(event.target.value);
            }}
          />
        </form>
      </Stack>
    </Dialog>
  );
}
