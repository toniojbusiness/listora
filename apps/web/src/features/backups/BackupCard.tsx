import type { ReactNode } from 'react';

import { Button, Card, Icon, Row, Spinner, Stack, type IconName } from '../../design/index.ts';

import type { BackupProgress, BuiltBackup } from './builder.ts';
import { fileSize } from './format.ts';
import type { BackupPhase } from './model.ts';
import type { BackupKind } from './source.ts';

import './backups.css';

/** An icon on a soft tile, as the iPad's `IconTile`. */
export function IconTile({ icon, tone }: { readonly icon: IconName; readonly tone?: 'neutral' }) {
  return (
    <span className="backups-tile" data-tone={tone} aria-hidden="true">
      <Icon name={icon} size={22} />
    </span>
  );
}

const TITLE: Readonly<Record<BackupKind, string>> = {
  small: 'Records to email',
  full: 'Full backup, locked',
};

const WHAT_IT_HOLDS: Readonly<Record<BackupKind, string>> = {
  small:
    "Your items and money figures, with clients by number and code only. No names, phone numbers, or emails, so it's safe to email.",
  full: "Everything: your clients' details and the photos of the items you still have, in a zip locked with a password you choose.",
};

export function progressText(progress: BackupProgress): string {
  switch (progress.step) {
    case 'reading':
      return 'Reading your records…';
    case 'photos':
      return `Getting your photos: ${String(progress.done)} of ${String(progress.total)}`;
    case 'writing':
      return 'Writing the backup…';
  }
}

export function readyText(built: BuiltBackup): string {
  let text = `${built.fileName}, ${fileSize(built.byteCount)}`;
  if (built.kind === 'full') {
    text += built.photoCount === 1 ? ', 1 photo' : `, ${String(built.photoCount)} photos`;
  }
  text += built.savedTo === 'chosen' ? '. Saved where you chose.' : '. Saved to your Downloads.';
  if (built.photosLeftOut > 0) {
    text +=
      built.photosLeftOut === 1
        ? ' 1 photo was deleted meanwhile and is not in it.'
        : ` ${String(built.photosLeftOut)} photos were deleted meanwhile and are not in it.`;
  }
  return text;
}

export interface BackupCardProps {
  readonly kind: BackupKind;
  readonly phase: BackupPhase;
  /** Why this browser cannot make this backup; the card then has no button. */
  readonly unavailable?: string | undefined;
  readonly onMake: () => void;
  readonly onChoose?: () => void;
  readonly onStop: () => void;
}

/**
 * One of the two backups of "Back up now": what it holds, what it is doing, and its button, as
 * the iPad's `BackupCard`. Made, the file is already on the computer.
 */
export function BackupCard({
  kind,
  phase,
  unavailable,
  onMake,
  onChoose,
  onStop,
}: BackupCardProps) {
  const title = TITLE[kind];
  let detail: string;
  let action: ReactNode;
  switch (phase.status) {
    case 'idle':
      detail = WHAT_IT_HOLDS[kind];
      action =
        unavailable === undefined ? (
          <Row>
            <Button onClick={onMake} aria-label={`Make it: ${title}`}>
              Make it
            </Button>
          </Row>
        ) : null;
      break;
    case 'working':
      detail = progressText(phase.progress);
      action = (
        <Stack gap="sm">
          {phase.progress.step === 'photos' && phase.progress.total > 0 ? (
            <progress
              className="backups-progress"
              value={phase.progress.done}
              max={phase.progress.total}
              aria-label="Getting your photos"
            />
          ) : (
            <Spinner label="Making the backup" />
          )}
          <Row>
            <Button variant="tertiary" onClick={onStop} aria-label={`Stop: ${title}`}>
              Stop
            </Button>
          </Row>
        </Stack>
      );
      break;
    case 'choosing':
      detail = 'Your records are ready. Choose where to save the backup.';
      action = (
        <Row>
          <Button variant="primary" onClick={onChoose}>
            Choose where to save
          </Button>
          <Button variant="tertiary" onClick={onStop} aria-label={`Stop: ${title}`}>
            Stop
          </Button>
        </Row>
      );
      break;
    case 'ready':
      detail = readyText(phase.built);
      action = (
        <Row>
          <Button variant="tertiary" onClick={onMake} aria-label={`Make again: ${title}`}>
            Make again
          </Button>
        </Row>
      );
      break;
    case 'failed':
      detail = phase.message;
      action = (
        <Row>
          <Button onClick={onMake} aria-label={`Try again: ${title}`}>
            Try again
          </Button>
        </Row>
      );
      break;
  }
  const failed = phase.status === 'failed';
  return (
    <Card variant="flat">
      <Stack gap="sm">
        <div className="backups-card-head">
          <IconTile icon={kind === 'small' ? 'mail' : 'lock'} />
          <div className="backups-card-words">
            <h3 className="backups-card-title">{title}</h3>
            <p
              className="backups-card-detail"
              data-failed={failed ? '' : undefined}
              // A failure is said at once; a backup that is made, when the reader is free.
              role={failed ? 'alert' : phase.status === 'ready' ? 'status' : undefined}
            >
              {detail}
            </p>
            {unavailable === undefined || phase.status !== 'idle' ? null : (
              <p className="backups-card-detail">{unavailable}</p>
            )}
          </div>
        </div>
        {action}
      </Stack>
    </Card>
  );
}
