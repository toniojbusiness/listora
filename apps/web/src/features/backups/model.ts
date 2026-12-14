// The Backup screen's model: the two backups of "Back up now", each idle, being made, made, or
// failed (`BackupModel` on the iPad). It lives as long as the sign-in, not the screen, so a
// backup keeps being made while she looks at another page and is stopped when she signs out.
import { saveFile } from '../../frame/download.ts';

import {
  BackupFailure,
  buildFullBackup,
  buildSmallBackup,
  failureBeforeWriting,
  neededBytes,
  noSpaceFailure,
  readBackup,
  type BackupProgress,
  type BuiltBackup,
} from './builder.ts';
import {
  backupFileName,
  NeedsClickError,
  type BackupDestination,
  type OpenBackupFile,
} from './destination.ts';
import type { Backup, BackupKind, BackupSource } from './source.ts';

export type BackupPhase =
  | { readonly status: 'idle' }
  | { readonly status: 'working'; readonly progress: BackupProgress }
  /** The full backup's records are read; the browser wants a click before it asks where to save. */
  | { readonly status: 'choosing' }
  | { readonly status: 'ready'; readonly built: BuiltBackup }
  | { readonly status: 'failed'; readonly message: string };

export interface BackupState {
  readonly small: BackupPhase;
  readonly full: BackupPhase;
  /** Whether this browser can write a full backup; when not, the screen points to the iPad. */
  readonly fullSupported: boolean;
}

export interface BackupModelOptions {
  readonly source: BackupSource;
  /** Where a full backup is written; undefined in a browser that can write none. */
  readonly destination: BackupDestination | undefined;
  /** Hands a finished small backup to Downloads. */
  readonly save?: (file: Blob, name: string) => void;
  readonly now?: () => Date;
}

const IDLE: BackupPhase = { status: 'idle' };

export class BackupModel {
  readonly #source: BackupSource;
  readonly #destination: BackupDestination | undefined;
  readonly #save: (file: Blob, name: string) => void;
  readonly #now: (() => Date) | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #running: Record<BackupKind, AbortController | undefined> = {
    small: undefined,
    full: undefined,
  };
  /** The full backup waiting for its click. The password is held here and nowhere else. */
  #waiting: { readonly contents: Backup; readonly password: string } | undefined;
  #state: BackupState;

  constructor(options: BackupModelOptions) {
    this.#source = options.source;
    this.#destination = options.destination;
    this.#save = options.save ?? saveFile;
    this.#now = options.now;
    this.#state = { small: IDLE, full: IDLE, fullSupported: options.destination !== undefined };
    void this.#prepare();
  }

  /**
   * Removes what a backup of an earlier visit left in the browser's private file area, and
   * finds out whether a file can be written here at all.
   */
  async #prepare(): Promise<void> {
    const destination = this.#destination;
    if (destination === undefined) return;
    if (await destination.ready()) {
      await destination.clear();
      return;
    }
    this.#state = { ...this.#state, fullSupported: false };
    for (const listener of this.#listeners) listener();
  }

  readonly getState = (): BackupState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(kind: BackupKind, phase: BackupPhase): void {
    this.#state = { ...this.#state, [kind]: phase };
    for (const listener of this.#listeners) listener();
  }

  #isBusy(kind: BackupKind): boolean {
    const { status } = this.#state[kind];
    return status === 'working' || status === 'choosing';
  }

  #start(kind: BackupKind): { readonly controller: AbortController; readonly options: Options } {
    const controller = new AbortController();
    this.#running[kind] = controller;
    return {
      controller,
      options: {
        source: this.#source,
        signal: controller.signal,
        progress: (progress) => {
          if (this.#running[kind] === controller) this.#set(kind, { status: 'working', progress });
        },
        ...(this.#now === undefined ? {} : { now: this.#now }),
      },
    };
  }

  /** Ends a run: its phase is shown only while it is still the run that counts. */
  #end(kind: BackupKind, controller: AbortController, phase: BackupPhase): void {
    if (this.#running[kind] !== controller) return;
    this.#running[kind] = undefined;
    this.#set(kind, phase);
  }

  #failed(error: unknown, signal: AbortSignal): BackupPhase {
    const failure = error instanceof BackupFailure ? error : failureBeforeWriting(error, signal);
    return { status: 'failed', message: failure.message };
  }

  /** Makes the small backup and hands it to Downloads. */
  async makeSmall(): Promise<void> {
    if (this.#isBusy('small')) return;
    const { controller, options } = this.#start('small');
    try {
      const contents = await readBackup('small', options);
      const { zip, built } = await buildSmallBackup(contents, options);
      if (this.#running.small !== controller) return;
      const fileName = backupFileName(contents.fileName);
      this.#save(zip, fileName);
      this.#end('small', controller, { status: 'ready', built: { ...built, fileName } });
    } catch (error) {
      this.#end('small', controller, this.#failed(error, controller.signal));
    }
  }

  /**
   * Makes the full backup, locked with `password`. Call it from the click that asked for it: a
   * browser that asks where to save does so only right after a click.
   */
  async makeFull(password: string): Promise<void> {
    if (!this.#state.fullSupported || this.#isBusy('full')) return;
    const { controller, options } = this.#start('full');
    let contents: Backup;
    try {
      contents = await readBackup('full', options);
    } catch (error) {
      this.#end('full', controller, this.#failed(error, controller.signal));
      return;
    }
    await this.#write(contents, password, controller, options);
  }

  /** The click the browser wanted: asks where to save, then writes the backup. */
  async chooseWhereToSave(): Promise<void> {
    const waiting = this.#waiting;
    const controller = this.#running.full;
    if (waiting === undefined || controller === undefined) return;
    this.#waiting = undefined;
    const options: Options = {
      source: this.#source,
      signal: controller.signal,
      progress: (progress) => {
        if (this.#running.full === controller) this.#set('full', { status: 'working', progress });
      },
      ...(this.#now === undefined ? {} : { now: this.#now }),
    };
    await this.#write(waiting.contents, waiting.password, controller, options);
  }

  async #write(
    contents: Backup,
    password: string,
    controller: AbortController,
    options: Options,
  ): Promise<void> {
    const destination = this.#destination;
    if (destination === undefined) return;
    let file: OpenBackupFile;
    try {
      file = await destination.open(contents.fileName);
    } catch (error) {
      if (error instanceof NeedsClickError && this.#running.full === controller) {
        this.#waiting = { contents, password };
        this.#set('full', { status: 'choosing' });
        return;
      }
      this.#end('full', controller, this.#failed(error, controller.signal));
      return;
    }
    try {
      // Asked after the file is open, so that nothing stands between her click and the
      // browser's question of where to save.
      const free = await destination.freeSpace();
      if (free !== undefined && free < neededBytes(contents)) {
        await file.discard();
        throw noSpaceFailure(contents);
      }
      const built = await buildFullBackup(contents, password, file, destination.kind, options);
      this.#end('full', controller, {
        status: 'ready',
        built: { ...built, fileName: backupFileName(contents.fileName) },
      });
    } catch (error) {
      this.#end('full', controller, this.#failed(error, controller.signal));
    }
  }

  /** Stops a backup that is being made. Nothing of it is left behind. */
  stop(kind: BackupKind): void {
    const controller = this.#running[kind];
    if (controller === undefined) return;
    if (kind === 'full') this.#waiting = undefined;
    controller.abort();
    this.#end(kind, controller, { status: 'failed', message: 'The backup was stopped.' });
  }

  /**
   * The sign-in ended, or the tab is closing: stops everything, forgets the password, and
   * removes what the browser's private file area holds.
   */
  reset(): void {
    for (const kind of ['small', 'full'] as const) {
      this.#running[kind]?.abort();
      this.#running[kind] = undefined;
    }
    this.#waiting = undefined;
    this.#state = { ...this.#state, small: IDLE, full: IDLE };
    for (const listener of this.#listeners) listener();
    void this.#destination?.clear();
  }
}

type Options = Parameters<typeof readBackup>[1];
