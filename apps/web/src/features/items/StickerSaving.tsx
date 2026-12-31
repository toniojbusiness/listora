// Saving stickers from the inventory (docs/features/pack-check.md, "The website's sticker"):
// "Save sticker" on each item, the sticker size, and "Save stickers" for the ticked items. The
// PDF is made in the browser by `stickers/`, held to the iPad app's sticker by one shared
// statement of the label; a file goes to the browser's Downloads under the app's file name.
import { useId, useState } from 'react';

import { useApi } from '../../app-context.tsx';
import {
  Button,
  ChoiceChips,
  Dialog,
  IconButton,
  SelectField,
  Stack,
  toast,
} from '../../design/index.ts';
import { saveFile } from '../../frame/download.ts';
import { stickerCount, stickerFilePath, stickerFilePlace } from './stickers/file-place.ts';
import { STICKER_FORMATS } from './stickers/label.ts';
import { manyStickers, oneSticker, type ManyKind, type ManyStickers } from './stickers/save.ts';
import { useStickerSize } from './stickers/size.ts';
import { itemTitle, type ItemSummary } from './words.ts';

function wordsOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Try again.';
}

/**
 * The sticker size, the same one as in the iPad app (Settings > Stickers): every sticker is made
 * in it, here and there.
 */
export function StickerSizeField() {
  const size = useStickerSize();
  return (
    <SelectField
      label="Sticker size"
      hint="The same here and on the iPad."
      error={
        size.problem === null ? undefined : `The size was not changed. ${wordsOf(size.problem)}`
      }
      value={size.format?.id ?? ''}
      disabled={size.format === undefined}
      onChange={(event) => {
        const chosen = STICKER_FORMATS.find((candidate) => candidate.id === event.target.value);
        if (chosen !== undefined) size.choose(chosen);
      }}
    >
      {size.format === undefined ? <option value="">Loading the size</option> : null}
      {STICKER_FORMATS.map((candidate) => (
        <option key={candidate.id} value={candidate.id}>
          {candidate.name}
        </option>
      ))}
    </SelectField>
  );
}

/**
 * "Save sticker" on one item, without opening it: reads the item, makes its sticker, and hands
 * the PDF to Downloads under the app's name for it (`8.pdf` for `JR008`).
 */
export function SaveStickerButton({
  item,
  variant = 'plain',
}: {
  readonly item: ItemSummary;
  readonly variant?: 'plain' | 'outlined';
}) {
  const api = useApi();
  const size = useStickerSize();
  const [saving, setSaving] = useState(false);
  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      const saved = await oneSticker(api, item, await size.read());
      saveFile(saved.file, saved.name, 'sticker.pdf');
      toast(saved.said, { tone: 'success' });
    } catch (error) {
      toast(`The sticker was not saved. ${wordsOf(error)}`, { tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };
  return (
    <IconButton
      icon="download"
      variant={variant}
      label={`Save sticker, ${itemTitle(item.title)}`}
      disabled={saving}
      onClick={() => {
        void save();
      }}
    />
  );
}

const KINDS = [
  { value: 'files', label: 'A file for each sticker' },
  { value: 'onePdf', label: 'One PDF to print' },
] as const;

type Run =
  | { readonly state: 'choosing' }
  | { readonly state: 'running'; readonly done: number; readonly total: number }
  | { readonly state: 'done'; readonly result: ManyStickers }
  | { readonly state: 'failed'; readonly reason: string };

/**
 * "Save stickers" for the ticked items: one choice (a file for each in one zip with the app's
 * folders, or one PDF to print), one line of progress, and one summary, with each sticker that
 * was not made and why.
 */
export function SaveStickersDialog({
  open,
  items,
  onClose,
}: {
  readonly open: boolean;
  readonly items: readonly ItemSummary[];
  readonly onClose: () => void;
}) {
  const api = useApi();
  const size = useStickerSize();
  const [kind, setKind] = useState<ManyKind>('files');
  const [run, setRun] = useState<Run>({ state: 'choosing' });
  const progressId = useId();
  const example = stickerFilePath(stickerFilePlace('JR008', ''));

  const close = (): void => {
    setRun({ state: 'choosing' });
    onClose();
  };
  const start = async (): Promise<void> => {
    setRun({ state: 'running', done: 0, total: items.length });
    try {
      const result = await manyStickers(api, items, {
        kind,
        format: await size.read(),
        madeAt: new Date(),
        onProgress: (done, total) => {
          setRun({ state: 'running', done, total });
        },
      });
      if (result.saved !== undefined) saveFile(result.saved.file, result.saved.name, 'stickers');
      setRun({ state: 'done', result });
    } catch (error) {
      setRun({ state: 'failed', reason: wordsOf(error) });
    }
  };

  return (
    <Dialog
      open={open}
      title={`Save ${stickerCount(items.length)}`}
      busy={run.state === 'running'}
      onClose={close}
      actions={
        run.state === 'choosing' || run.state === 'failed' ? (
          <>
            <Button onClick={close}>Cancel</Button>
            <Button
              variant="primary"
              icon="download"
              onClick={() => {
                void start();
              }}
            >
              {run.state === 'failed' ? 'Try again' : `Save ${stickerCount(items.length)}`}
            </Button>
          </>
        ) : run.state === 'done' ? (
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        ) : undefined
      }
    >
      {run.state === 'running' ? (
        <Stack gap="sm">
          <p id={progressId} role="status">
            Reading {Math.min(run.done + 1, run.total)} of {run.total} items
          </p>
          <progress aria-labelledby={progressId} value={run.done} max={run.total} />
        </Stack>
      ) : run.state === 'done' ? (
        <Stack gap="sm">
          <p role="status">{run.result.saved?.said ?? 'No sticker was saved.'}</p>
          {run.result.failures.length === 0 ? null : (
            <>
              <p>Not saved:</p>
              <ul aria-label="Not saved">
                {run.result.failures.map((failure) => (
                  <li key={failure.itemId}>
                    {failure.name}: {failure.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Stack>
      ) : (
        <Stack gap="md">
          <ChoiceChips label="What to save" options={KINDS} value={kind} onChange={setKind} />
          <p>
            {kind === 'files'
              ? `One zip with a PDF for each sticker, each in its client's folder, named by the number of its code: ${example}.`
              : 'All of them in one PDF, in code order, client by client, in the sticker size below.'}
          </p>
          <StickerSizeField />
          <p>Nothing of your items changes.</p>
          {run.state === 'failed' ? (
            <p role="alert">The stickers were not saved. {run.reason}</p>
          ) : null}
        </Stack>
      )}
    </Dialog>
  );
}
