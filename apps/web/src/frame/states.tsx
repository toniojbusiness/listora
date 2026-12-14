// The states every screen has besides its content: loading, nothing yet, and something went
// wrong. They are the design language's (src/design), handed on from here so that a wait, an
// empty list, and a failure look and read the same everywhere, and so that the frame's own
// (opening the app, the clients in the side list, a screen that failed) are the same ones
// (docs/features/web.md, "States").
import { useSyncExternalStore } from 'react';

import { Banner } from '../design/index.ts';

export { EmptyState, ErrorState, LoadingState } from '../design/index.ts';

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
    <div className="frame-offline">
      <Banner tone="warning">
        No internet connection. Nothing can be loaded or changed until it is back.
      </Banner>
    </div>
  );
}
