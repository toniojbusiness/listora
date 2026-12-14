import { useEffect } from 'react';
import { useLocation } from 'react-router';

/** How long the part named by the address is kept in view while the page above it still grows. */
const FOLLOW_MS = 5000;

function partNamed(hash: string): HTMLElement | null {
  if (hash.length < 2) return null;
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    // Not an address this app wrote: a `%` that names no character.
    return null;
  }
}

/**
 * Brings the part of a page that the address names after `#` into view, such as the Pickups
 * section of a client's page (`/clients/<id>#pickups`; a section's id is its anchor,
 * feature.ts). A browser does this by itself only for a page that is whole when it opens; a
 * screen draws after it has read, so the screen says when its parts are there (`ready`).
 *
 * What stands above the part is often still being read and grows as it arrives, so the part is
 * kept in view for a few seconds, and let go the moment she scrolls, clicks, or presses a key.
 */
export function useAnchorInView(ready: boolean): void {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (!ready) return undefined;
    const part = partNamed(hash);
    // A test page (jsdom) lays nothing out, so it has nothing to scroll.
    if (part === null || typeof part.scrollIntoView !== 'function') return undefined;
    const show = (): void => {
      part.scrollIntoView({ block: 'start' });
    };
    show();
    if (typeof ResizeObserver === 'undefined') return undefined;

    const page = part.parentElement ?? part;
    const observer = new ResizeObserver(show);
    observer.observe(page);
    const hers = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const letGo = (): void => {
      observer.disconnect();
      window.clearTimeout(timer);
      for (const event of hers) window.removeEventListener(event, letGo);
    };
    const timer = window.setTimeout(letGo, FOLLOW_MS);
    for (const event of hers) window.addEventListener(event, letGo, { passive: true });
    return letGo;
    // `key` changes with every navigation, so the same link pressed again shows the part again.
  }, [ready, hash, key]);
}
