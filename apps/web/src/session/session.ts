import { SignInError, type Challenge, type Grant, type SignInDriver } from './driver.ts';
import type { TabStore } from './tab-store.ts';

/** Why nobody is signed in, when the page has something to say about it. */
export type SignedOutReason =
  /** The seller pressed "Sign out". */
  | 'signed_out'
  /** The app was not used for the idle time. */
  | 'idle'
  /** The sign-in stopped working: it expired, was revoked, or was used in another tab. */
  | 'ended';

export type SessionState =
  /** The page just loaded and is finding out whether this tab is signed in. */
  | { readonly status: 'restoring' }
  | {
      readonly status: 'signed_out';
      readonly reason?: SignedOutReason;
      /** False when the sign-in service could not be told; the session then ends by itself. */
      readonly endedEverywhere: boolean;
    }
  | { readonly status: 'signed_in'; readonly email: string };

/** Nobody is signed in, so there is no token to send. The page is already showing the sign-in. */
export class SignedOutError extends Error {
  constructor() {
    super('Your session has ended. Sign in again.');
    this.name = 'SignedOutError';
  }
}

export interface SessionOptions {
  readonly driver: SignInDriver;
  readonly store: TabStore;
  /** How long without use before the session signs out by itself. */
  readonly idleMs: number;
  readonly now?: () => number;
  /** Called whenever a session ends, to drop everything that was read with it. */
  readonly onEnd?: () => void;
}

/** A bearer this close to its end is renewed before it is used. */
const REFRESH_MARGIN_MS = 60_000;
/** The last-used time is written to the tab at most this often. */
const KEEP_INTERVAL_MS = 10_000;

/**
 * Who is signed in, in this tab (docs/features/web.md, "Signing in").
 *
 * - The bearer token lives in this object, in the page's memory, and nowhere else.
 * - The refresh token is also kept in the tab's session storage, so a reload keeps the session
 *   and closing the tab ends it.
 * - Signing out, by the button or after the idle time, clears both and everything read with the
 *   session at once, and revokes the refresh token at the sign-in service.
 * - Token lifetimes are the app client's settings: the session reads each token's own expiry.
 */
export class Session {
  readonly #driver: SignInDriver;
  readonly #store: TabStore;
  readonly #idleMs: number;
  readonly #now: () => number;
  readonly #onEnd: () => void;
  readonly #listeners = new Set<() => void>();

  #state: SessionState = { status: 'restoring' };
  #grant: Grant | undefined;
  #refreshing: Promise<Grant> | undefined;
  #lastActiveAt = 0;
  #lastKeptAt = 0;

  constructor(options: SessionOptions) {
    this.#driver = options.driver;
    this.#store = options.store;
    this.#idleMs = options.idleMs;
    this.#now = options.now ?? Date.now;
    this.#onEnd = options.onEnd ?? (() => undefined);
  }

  /** For `useSyncExternalStore`. */
  readonly getState = (): SessionState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /**
   * On page load: this tab's kept sign-in, renewed, or signed out. Throws a retryable
   * `SignInError` when the sign-in service cannot be asked right now; the kept sign-in then
   * stays, and calling this again tries again.
   */
  async restore(): Promise<void> {
    const kept = this.#store.read();
    if (kept === undefined) {
      this.#set({ status: 'signed_out', endedEverywhere: true });
      return;
    }
    if (this.#now() - kept.lastActiveAt >= this.#idleMs) {
      this.#store.clear();
      this.#set({ status: 'signed_out', reason: 'idle', endedEverywhere: true });
      const ended = this.#state;
      if (!(await this.#revoke(kept.refreshToken)) && this.#state === ended) {
        this.#set({ status: 'signed_out', reason: 'idle', endedEverywhere: false });
      }
      return;
    }
    try {
      this.#begin(await this.#driver.refresh(kept.refreshToken), kept.lastActiveAt);
    } catch (error) {
      if (error instanceof SignInError && error.retryable) throw error;
      this.#store.clear();
      this.#set({ status: 'signed_out', reason: 'ended', endedEverywhere: true });
    }
  }

  requestCode(email: string): Promise<Challenge> {
    return this.#driver.requestCode(email.trim().toLowerCase());
  }

  async signIn(challenge: Challenge, code: string): Promise<void> {
    this.#begin(await this.#driver.signIn(challenge, code.trim()), this.#now());
  }

  /**
   * A bearer token that works now, renewed first when it is about to run out. Throws
   * `SignedOutError` when nobody is signed in or the idle time has passed.
   */
  async bearer(): Promise<string> {
    const grant = this.#grant;
    if (grant === undefined) throw new SignedOutError();
    if (this.#isIdle()) {
      void this.signOut('idle');
      throw new SignedOutError();
    }
    if (grant.expiresAt - this.#now() > REFRESH_MARGIN_MS) return grant.bearer;
    return (await this.#refresh()).bearer;
  }

  /**
   * A new bearer after the API refused `refused` with `401`: the one a refresh already put in
   * its place, or a fresh one. Throws `SignedOutError` when the sign-in no longer renews.
   */
  async bearerAfterRefusal(refused: string): Promise<string> {
    const grant = this.#grant;
    if (grant === undefined) throw new SignedOutError();
    if (grant.bearer !== refused) return grant.bearer;
    return (await this.#refresh()).bearer;
  }

  /** The API refused a bearer that was just renewed: the sign-in is over. */
  refused(): void {
    if (this.#grant !== undefined) this.#end('ended', true);
  }

  /** Signs out: everything is cleared at once, then the sign-in service is told. */
  async signOut(reason: 'signed_out' | 'idle' = 'signed_out'): Promise<void> {
    const grant = this.#grant;
    if (grant === undefined) return;
    this.#end(reason, true);
    const ended = this.#state;
    if (!(await this.#revoke(grant.refreshToken)) && this.#state === ended) {
      this.#set({ status: 'signed_out', reason, endedEverywhere: false });
    }
  }

  /** The seller did something: the idle time starts again. */
  touch(): void {
    if (this.#grant === undefined) return;
    if (this.#isIdle()) {
      void this.signOut('idle');
      return;
    }
    this.#lastActiveAt = this.#now();
    if (this.#lastActiveAt - this.#lastKeptAt >= KEEP_INTERVAL_MS) this.#keep(this.#grant);
  }

  /** Signs out when the idle time has passed; called on a timer and when the tab comes back. */
  checkIdle(): void {
    if (this.#grant !== undefined && this.#isIdle()) void this.signOut('idle');
  }

  #isIdle(): boolean {
    return this.#now() - this.#lastActiveAt >= this.#idleMs;
  }

  #begin(grant: Grant, lastActiveAt: number): void {
    this.#grant = grant;
    this.#lastActiveAt = lastActiveAt;
    this.#keep(grant);
    this.#set({ status: 'signed_in', email: grant.email });
  }

  #keep(grant: Grant): void {
    this.#lastKeptAt = this.#now();
    this.#store.write({ refreshToken: grant.refreshToken, lastActiveAt: this.#lastActiveAt });
  }

  #end(reason: SignedOutReason, endedEverywhere: boolean): void {
    this.#grant = undefined;
    this.#store.clear();
    this.#onEnd();
    this.#set({ status: 'signed_out', reason, endedEverywhere });
  }

  /** One refresh at a time: with rotation, a second one would use a token already spent. */
  #refresh(): Promise<Grant> {
    this.#refreshing ??= this.#renew().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  async #renew(): Promise<Grant> {
    const current = this.#grant;
    if (current === undefined) throw new SignedOutError();
    let grant: Grant;
    try {
      grant = await this.#driver.refresh(current.refreshToken);
    } catch (error) {
      // No answer, or a busy service: the sign-in may still be good, so it stays.
      if (error instanceof SignInError && error.retryable) throw error;
      if (this.#grant === current) this.#end('ended', true);
      throw new SignedOutError();
    }
    if (this.#grant !== current) {
      // Signed out while the refresh was on its way: the token it brought back ends too.
      void this.#revoke(grant.refreshToken);
      throw new SignedOutError();
    }
    this.#grant = grant;
    this.#keep(grant);
    if (this.#state.status === 'signed_in' && grant.email !== '' && this.#state.email === '') {
      this.#set({ status: 'signed_in', email: grant.email });
    }
    return grant;
  }

  /** Whether the sign-in service confirmed the token no longer works. */
  async #revoke(refreshToken: string): Promise<boolean> {
    try {
      await this.#driver.revoke(refreshToken);
      return true;
    } catch (error) {
      // A token the service no longer knows has already ended.
      return error instanceof SignInError && error.code === 'unauthenticated';
    }
  }

  #set(state: SessionState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

/**
 * Watches for use of the page and signs the session out after the idle time. A timer in a
 * background tab runs late and a sleeping computer runs none, so the time is also checked the
 * moment the tab is seen or used again, before anything is asked of the API. Returns what stops
 * the watch.
 */
export function watchIdle(session: Session, target: Window, intervalMs = 15_000): () => void {
  const used = (): void => {
    session.touch();
  };
  const seen = (): void => {
    session.checkIdle();
  };
  // Reading with the mouse in hand is use too. Each event only notes the time.
  const useEvents = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
  for (const name of useEvents) target.addEventListener(name, used, { passive: true });
  target.addEventListener('focus', seen);
  target.document.addEventListener('visibilitychange', seen);
  const timer = target.setInterval(seen, intervalMs);
  return () => {
    for (const name of useEvents) target.removeEventListener(name, used);
    target.removeEventListener('focus', seen);
    target.document.removeEventListener('visibilitychange', seen);
    target.clearInterval(timer);
  };
}
