// The states every screen has besides its content: loading, nothing yet, and something went
// wrong. Screens use these so that a wait, an empty list, and a failure look and read the same
// everywhere. They are the frame's own until the design language has its `EmptyState`, `Banner`,
// and skeletons (docs/features/web.md, "States").
import { useSyncExternalStore, type ReactNode } from 'react';

import { problemWords } from '../api/problem.ts';

/** A wait, as quiet placeholder bars instead of a spinner. `label` is what a screen reader hears. */
export function LoadingState({ label = 'Loading' }: { readonly label?: string }) {
  return (
    <div className="state state-loading" role="status">
      <span className="skeleton" />
      <span className="skeleton skeleton-short" />
      <span className="visually-hidden">{label}</span>
    </div>
  );
}

/**
 * Nothing here yet, and what would put something here. A page that is only this state passes
 * `heading="h1"`, so every page has its one main heading.
 */
export function EmptyState({
  title,
  detail,
  action,
  heading: Heading = 'h2',
}: {
  readonly title: string;
  readonly detail?: string;
  readonly action?: ReactNode;
  readonly heading?: 'h1' | 'h2';
}) {
  return (
    <div className="state state-empty">
      <Heading>{title}</Heading>
      {detail === undefined ? null : <p>{detail}</p>}
      {action}
    </div>
  );
}

/**
 * Something went wrong, in the API's own words. `problem` is whatever was thrown; a status
 * number, a code, or a stack is never shown. "Try again" appears when `onRetry` is given.
 */
export function ErrorState({
  problem,
  onRetry,
}: {
  readonly problem: unknown;
  readonly onRetry?: () => void;
}) {
  const words = problemWords(problem);
  return (
    <div className="state state-error" role="alert">
      <p>{words.message}</p>
      {words.advice === undefined ? null : <p>{words.advice}</p>}
      {onRetry === undefined ? null : (
        <button type="button" className="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

function subscribeToConnection(listener: () => void): () => void {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

/** Whether the browser says it has a connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeToConnection, () => navigator.onLine);
}

/** Says so when there is no connection. The web has no offline mode: nothing is saved or queued. */
export function OfflineBanner() {
  if (useOnline()) return null;
  return (
    <p className="banner banner-warning" role="status">
      No internet connection. Nothing can be loaded or changed until it is back.
    </p>
  );
}
