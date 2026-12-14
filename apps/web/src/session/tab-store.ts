// The one thing the web app keeps outside the page's memory: the refresh token, in this tab's
// session storage, so a reload keeps the session and closing the tab ends it. Nothing is ever
// put in local storage, IndexedDB, a cookie, or an address (docs/features/web.md, "Signing in").
// The lint rules allow `sessionStorage` in this file only.

const KEY = 'listora.session';

export interface KeptSession {
  readonly refreshToken: string;
  /** When the seller last used the app, in milliseconds since the epoch. */
  readonly lastActiveAt: number;
}

export interface TabStore {
  read(): KeptSession | undefined;
  write(kept: KeptSession): void;
  clear(): void;
}

/** The tab's session storage. A browser that refuses it keeps nothing: every load signs in. */
export const tabStore: TabStore = {
  read() {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (raw === null) return undefined;
      const value: unknown = JSON.parse(raw);
      if (typeof value !== 'object' || value === null) return undefined;
      const { refreshToken, lastActiveAt } = value as Record<string, unknown>;
      if (typeof refreshToken !== 'string' || typeof lastActiveAt !== 'number') return undefined;
      return { refreshToken, lastActiveAt };
    } catch {
      return undefined;
    }
  },
  write(kept) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      // Storage is full or refused: the session then lasts until the page is reloaded.
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      // Nothing was kept.
    }
  },
};
