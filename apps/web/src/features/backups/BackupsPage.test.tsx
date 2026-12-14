import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppContext } from '../../app-context.tsx';
import { collectFeatures } from '../../frame/features.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { testApp } from '../../testing/app.tsx';

import { progressText, readyText } from './BackupCard.tsx';
import { BackupsPage } from './BackupsPage.tsx';
import { NeedsClickError, type BackupDestination, type OpenBackupFile } from './destination.ts';
import { feature } from './feature.ts';
import { BackupModel } from './model.ts';
import type { Backup, BackupSource } from './source.ts';

const PASSWORD = 'correct horse 9';

const BACKUP: Backup = {
  fileName: 'Listora full backup 2026-12-13.zip',
  madeOn: '2026-12-13',
  files: [{ name: 'Read me.txt', content: 'The backup.\r\n', rowCount: 0 }],
  photos: [],
  photoCount: 0,
  agreementPages: [],
};

const source: BackupSource = {
  contents: (kind) =>
    Promise.resolve(
      kind === 'small' ? { ...BACKUP, fileName: 'Listora records 2026-12-13.zip' } : BACKUP,
    ),
  photo: () => Promise.resolve(undefined),
  agreementPage: () => Promise.resolve(undefined),
};

/** A destination in the test, which counts what it was given. */
function destination(opens: readonly ('file' | Error)[] = ['file']) {
  const state = { bytes: 0, finished: 0, opened: 0 };
  const file: OpenBackupFile = {
    write: (chunk) => {
      state.bytes += chunk.byteLength;
      return Promise.resolve();
    },
    finish: () => {
      state.finished += 1;
      return Promise.resolve({ byteCount: state.bytes });
    },
    discard: () => Promise.resolve(),
  };
  const made: BackupDestination = {
    kind: 'chosen',
    open: () => {
      const next = opens[Math.min(state.opened, opens.length - 1)];
      state.opened += 1;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(file);
    },
    ready: () => Promise.resolve(true),
    clear: () => Promise.resolve(),
    freeSpace: () => Promise.resolve(undefined),
  };
  return { made, state };
}

function draw(model: BackupModel) {
  const user = userEvent.setup();
  render(
    <AppContext value={testApp().services}>
      <BackupsPage model={model} />
    </AppContext>,
  );
  return user;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('the Backup screen', () => {
  it('reads as the iPad’s, without the weekly switch a computer cannot keep', () => {
    draw(new BackupModel({ source, destination: destination().made, save: () => undefined }));
    expect(screen.getByRole('heading', { level: 1, name: 'Backup' })).toBeDefined();
    expect(document.title).toBe('Backup - Listora');
    const now = screen.getByRole('region', { name: 'Back up now' });
    expect(within(now).getByText('Two files, each for its own job.')).toBeDefined();
    expect(within(now).getByRole('heading', { level: 3, name: 'Records to email' })).toBeDefined();
    expect(
      within(now).getByText(
        "Your items and money figures, with clients by number and code only. No names, phone numbers, or emails, so it's safe to email.",
      ),
    ).toBeDefined();
    expect(
      within(now).getByRole('heading', { level: 3, name: 'Full backup, locked' }),
    ).toBeDefined();
    expect(
      within(now).getByText(
        "Everything: your clients' details and the photos of the items you still have, in a zip locked with a password you choose.",
      ),
    ).toBeDefined();
    expect(within(now).getByText('A lost password means a lost backup')).toBeDefined();
    expect(
      within(now).getByText(
        "Listora never sees the password and can't recover it. Without it the full backup can't be opened. Write it down somewhere safe.",
      ),
    ).toBeDefined();
    const weekly = screen.getByRole('region', { name: 'Every week' });
    expect(within(weekly).getByText('The weekly backup is made on your iPad')).toBeDefined();
    expect(within(weekly).queryByRole('button')).toBeNull();
    expect(screen.getByText(/It can't be loaded back into the app\./)).toBeDefined();
    expect(screen.getByText(/saved on this computer and stays there/)).toBeDefined();
  });

  it('makes the small backup at a press and says where it went', async () => {
    const saved: string[] = [];
    const user = draw(
      new BackupModel({ source, destination: undefined, save: (_file, name) => saved.push(name) }),
    );
    await user.click(screen.getByRole('button', { name: 'Make it: Records to email' }));
    expect((await screen.findByText(/^Listora records 2026-12-13\.zip, /)).textContent).toMatch(
      /^Listora records 2026-12-13\.zip, \d+ bytes\. Saved to your Downloads\.$/,
    );
    expect(saved).toEqual(['Listora records 2026-12-13.zip']);
    expect(screen.getByRole('button', { name: 'Make again: Records to email' })).toBeDefined();
  });

  it('asks for the full backup’s password twice, and keeps it nowhere', async () => {
    const { made, state } = destination();
    const user = draw(new BackupModel({ source, destination: made }));
    await user.click(screen.getByRole('button', { name: 'Make it: Full backup, locked' }));
    const dialog = screen.getByRole('dialog', { name: 'Lock the backup' });
    const password = within(dialog).getByLabelText('Password');
    const again = within(dialog).getByLabelText('Password again');
    const submit = within(dialog).getByRole('button', { name: 'Back up' });
    expect(password.getAttribute('type')).toBe('password');
    expect(again.getAttribute('type')).toBe('password');
    expect(within(dialog).getByText("At least 8 characters. It's yours to choose.")).toBeDefined();
    expect(submit).toHaveProperty('disabled', true);

    await user.type(password, 'short');
    expect(within(dialog).getByText('Use at least 8 characters.')).toBeDefined();
    await user.clear(password);
    await user.type(password, PASSWORD);
    await user.type(again, 'correct horse');
    expect(within(dialog).getByText("The two passwords don't match.")).toBeDefined();
    expect(submit).toHaveProperty('disabled', true);
    await user.type(again, ' 9');
    expect(submit).toHaveProperty('disabled', false);

    // (Enter in a field is the button too: the browser test presses it in real browsers.)
    await user.click(submit);
    expect((await screen.findByText(/^Listora full backup 2026-12-13\.zip, /)).textContent).toMatch(
      /^Listora full backup 2026-12-13\.zip, \d+ bytes, 0 photos\. Saved where you chose\.$/,
    );
    expect(state.finished).toBe(1);
    expect(screen.queryByRole('dialog', { name: 'Lock the backup' })).toBeNull();
    expect(document.documentElement.outerHTML).not.toContain(PASSWORD);

    // Asked again, the fields start empty.
    await user.click(screen.getByRole('button', { name: 'Make again: Full backup, locked' }));
    const second = screen.getByRole('dialog', { name: 'Lock the backup' });
    expect(within(second).getByLabelText('Password')).toHaveProperty('value', '');
    expect(within(second).getByLabelText('Password again')).toHaveProperty('value', '');
    await user.type(within(second).getByLabelText('Password'), PASSWORD);
    await user.click(within(second).getByRole('button', { name: 'Cancel' }));
    expect(state.opened).toBe(1);
    expect(document.documentElement.outerHTML).not.toContain(PASSWORD);
  });

  it('asks for a click when the browser wants one before it asks where to save', async () => {
    const { made, state } = destination([new NeedsClickError(), 'file']);
    const user = draw(new BackupModel({ source, destination: made }));
    await user.click(screen.getByRole('button', { name: 'Make it: Full backup, locked' }));
    const dialog = screen.getByRole('dialog', { name: 'Lock the backup' });
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD);
    await user.type(within(dialog).getByLabelText('Password again'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Back up' }));
    expect(
      await screen.findByText('Your records are ready. Choose where to save the backup.'),
    ).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Choose where to save' }));
    expect(await screen.findByText(/Saved where you chose\.$/)).toBeDefined();
    expect(state.finished).toBe(1);
  });

  it('points to the iPad in a browser that cannot write a full backup', () => {
    draw(new BackupModel({ source, destination: undefined, save: () => undefined }));
    expect(
      screen.getByText(/^This browser window can't save a file that large/).textContent,
    ).toContain('Make the full backup on your iPad');
    expect(screen.queryByRole('button', { name: /Full backup, locked/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Make it: Records to email' })).toBeDefined();
  });

  it('says a failure at once, with a way to try again', async () => {
    const failing: BackupSource = {
      ...source,
      contents: () => Promise.reject(new Error('anything')),
    };
    const user = draw(new BackupModel({ source: failing, destination: undefined }));
    await user.click(screen.getByRole('button', { name: 'Make it: Records to email' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      "The backup file couldn't be written on this computer. Try again.",
    );
    expect(screen.getByRole('button', { name: 'Try again: Records to email' })).toBeDefined();
  });
});

describe('the words of a backup card', () => {
  it('says what a backup being made is doing', () => {
    expect(progressText({ step: 'reading' })).toBe('Reading your records…');
    expect(progressText({ step: 'photos', done: 3, total: 12 })).toBe(
      'Getting your photos: 3 of 12',
    );
    expect(progressText({ step: 'writing' })).toBe('Writing the backup…');
  });

  it('says what was made, and what was left out', () => {
    const built = {
      kind: 'full' as const,
      fileName: 'Listora full backup 2026-12-13.zip',
      byteCount: 412_500_000,
      photoCount: 1,
      photosLeftOut: 0,
      savedTo: 'downloads' as const,
    };
    expect(readyText(built)).toBe(
      'Listora full backup 2026-12-13.zip, 412.5 MB, 1 photo. Saved to your Downloads.',
    );
    expect(
      readyText({ ...built, byteCount: 1_820_000_000, photoCount: 240, photosLeftOut: 1 }),
    ).toBe(
      'Listora full backup 2026-12-13.zip, 1.82 GB, 240 photos. Saved to your Downloads. 1 photo was deleted meanwhile and is not in it.',
    );
    expect(readyText({ ...built, savedTo: 'chosen', photosLeftOut: 3 })).toBe(
      'Listora full backup 2026-12-13.zip, 412.5 MB, 1 photo. Saved where you chose. 3 photos were deleted meanwhile and are not in it.',
    );
    expect(
      readyText({
        ...built,
        kind: 'small',
        fileName: 'Listora records 2026-12-13.zip',
        byteCount: 13_400,
      }),
    ).toBe('Listora records 2026-12-13.zip, 13 KB. Saved to your Downloads.');
  });
});

it('plugs into the frame at /backups, in its place in the side list', () => {
  const set = collectFeatures({ '../features/backups/feature.ts': { feature } });
  expect(set.routes.map((route) => route.path)).toEqual(['backups']);
  expect(set.nav.map(({ label, to, order }) => ({ label, to, order }))).toEqual([
    { label: 'Backup', to: '/backups', order: NAV_ORDER.backups },
  ]);
});
