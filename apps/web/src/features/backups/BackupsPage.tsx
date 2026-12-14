import { useState } from 'react';

import { Card, Page, Section, Stack } from '../../design/index.ts';

import { BackupCard, IconTile } from './BackupCard.tsx';
import type { BackupModel } from './model.ts';
import { LostPasswordWarning, PasswordDialog } from './PasswordDialog.tsx';
import { useBackupModel } from './use-backup-model.ts';

import './backups.css';

const NO_FULL_BACKUP_HERE =
  "This browser window can't save a file that large (a private window can't). Make the full backup on your iPad, or in an ordinary window of Chrome, Edge, Safari, or Firefox on this computer.";

/**
 * Backup (docs/features/backups.md): "Back up now" for the small backup to email and the full
 * one to lock and save, as on the iPad. A computer makes a backup when she presses the button
 * and asks for the password each time; the weekly one stays the iPad's, since it would need a
 * saved password and an open tab.
 */
export function BackupsPage({ model: given }: { readonly model?: BackupModel }) {
  const { model, state } = useBackupModel(given);
  const [askingPassword, setAskingPassword] = useState(false);

  return (
    <Page title="Backup" width="readable">
      <Section title="Back up now" detail="Two files, each for its own job.">
        <Stack gap="sm">
          <BackupCard
            kind="small"
            phase={state.small}
            onMake={() => void model.makeSmall()}
            onStop={() => {
              model.stop('small');
            }}
          />
          <BackupCard
            kind="full"
            phase={state.full}
            unavailable={state.fullSupported ? undefined : NO_FULL_BACKUP_HERE}
            onMake={() => {
              setAskingPassword(true);
            }}
            onChoose={() => void model.chooseWhereToSave()}
            onStop={() => {
              model.stop('full');
            }}
          />
          <LostPasswordWarning />
        </Stack>
      </Section>

      <Section
        title="Every week"
        detail="A fresh full backup, made when you open Listora on your iPad."
      >
        <Card variant="flat">
          <div className="backups-card-head">
            <IconTile icon="calendar" tone="neutral" />
            <div className="backups-card-words">
              <h3 className="backups-card-title">The weekly backup is made on your iPad</h3>
              <p className="backups-card-detail">
                This computer makes a backup only when you press Make it, and asks for the password
                each time. Turn the weekly backup on or off in Listora on your iPad.
              </p>
            </div>
          </div>
        </Card>
      </Section>

      <p className="backups-footnote">
        A backup is a copy to read when you can&apos;t reach Listora: its sheets open in Numbers,
        Excel, or Google Sheets. It can&apos;t be loaded back into the app. To open the locked one,
        use a free unzip app such as Keka or 7-Zip. A backup made here is saved on this computer and
        stays there, so delete it from a computer that isn&apos;t yours.
      </p>

      <PasswordDialog
        open={askingPassword}
        onClose={() => {
          setAskingPassword(false);
        }}
        onSubmit={(password) => {
          setAskingPassword(false);
          // The backup is made behind the dialog; the card shows its progress.
          void model.makeFull(password);
        }}
      />
    </Page>
  );
}
