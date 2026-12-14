import { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';

import type { ApiClient } from './api/client.ts';
import { ApiProblem } from './api/problem.ts';
import type { WebConfig } from './config/config.ts';
import type { Session, SessionState } from './session/session.ts';

/** What every screen reaches through a hook: the settings, the session, and the API client. */
export interface AppServices {
  readonly config: WebConfig;
  readonly session: Session;
  readonly api: ApiClient;
  readonly queryClient: QueryClient;
}

export const AppContext = createContext<AppServices | undefined>(undefined);

function useServices(): AppServices {
  const services = useContext(AppContext);
  if (services === undefined) throw new Error('This component is drawn outside the app.');
  return services;
}

/** The typed API client, signed in as the seller: `unwrap(await api.GET('/v1/clients'))`. */
export function useApi(): ApiClient {
  return useServices().api;
}

/** The app's settings (`config.json`): the photo host, the idle time. */
export function useConfig(): WebConfig {
  return useServices().config;
}

export function useSession(): Session {
  return useServices().session;
}

/** Who is signed in, drawn again whenever it changes. */
export function useSessionState(): SessionState {
  const session = useSession();
  return useSyncExternalStore(session.subscribe, session.getState);
}

const MAX_RETRIES = 2;

/**
 * Answers are cached in the page's memory only, and the whole cache is dropped when the session
 * ends (main.tsx). Nothing is persisted: no saved answers, no offline mode.
 *
 * - A read is asked again when the seller comes back to the tab, since the iPad may have
 *   changed it meanwhile; there is no live sync.
 * - A read that failed is tried again, up to twice, only when the API said the same request can
 *   work later, and never after "too many requests".
 * - A change is never sent twice by itself: the seller presses again, and the screen sends the
 *   same `Idempotency-Key`.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: true,
        retry: (failures, error) =>
          failures < MAX_RETRIES &&
          error instanceof ApiProblem &&
          error.retryable &&
          error.status !== 429,
      },
      mutations: { retry: false },
    },
  });
}
