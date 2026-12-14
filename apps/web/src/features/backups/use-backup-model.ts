import { useSyncExternalStore } from 'react';

import { useApi, useConfig, useSession } from '../../app-context.tsx';
import type { Session } from '../../session/session.ts';

import { fullBackupDestination } from './destination.ts';
import { BackupModel, type BackupState } from './model.ts';
import { createBackupSource } from './source.ts';

// One model per sign-in session of this page, so a backup being made outlives the screen.
const models = new WeakMap<Session, BackupModel>();

/** The Backup screen's model for the signed-in seller, and its state, drawn again as it changes. */
export function useBackupModel(given?: BackupModel): {
  readonly model: BackupModel;
  readonly state: BackupState;
} {
  const api = useApi();
  const config = useConfig();
  const session = useSession();
  let model = given ?? models.get(session);
  if (model === undefined) {
    const made = new BackupModel({
      source: createBackupSource({ api, photoBaseUrl: config.photoBaseUrl }),
      destination: fullBackupDestination(),
    });
    models.set(session, made);
    // The sign-in ended (the button, the idle time, a refused token): nothing of a backup stays.
    session.subscribe(() => {
      if (session.getState().status === 'signed_out') made.reset();
    });
    // The tab is closing or reloading: the private copy of a full backup goes with it.
    window.addEventListener('pagehide', () => {
      made.reset();
    });
    model = made;
  }
  return { model, state: useSyncExternalStore(model.subscribe, model.getState) };
}
