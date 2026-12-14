import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import './frame/frame.css';
import { createApiClient } from './api/client.ts';
import { App } from './App.tsx';
import { createQueryClient, type AppServices } from './app-context.tsx';
import { loadConfig } from './config/config.ts';
import { discoverFeatures } from './frame/features.ts';
import { ErrorState, LoadingState } from './frame/states.tsx';
import { createDriver } from './session/create-driver.ts';
import { Session, watchIdle } from './session/session.ts';
import { tabStore } from './session/tab-store.ts';

// The design language, when it has landed: its entry imports its own CSS (docs/features/web.md).
import.meta.glob('./design/index.ts', { eager: true });

const MINUTE_MS = 60_000;

/** Reads the settings and builds what every screen uses. Nothing here asks the API anything. */
async function createServices(): Promise<AppServices> {
  const config = await loadConfig();
  const queryClient = createQueryClient();
  const session = new Session({
    driver: await createDriver(config),
    store: tabStore,
    idleMs: config.idleSignOutMinutes * MINUTE_MS,
    // Signing out leaves nothing of the session in the page: every cached answer goes.
    onEnd: () => {
      queryClient.clear();
    },
  });
  const api = createApiClient({ baseUrl: config.apiBaseUrl, session });
  return { config, session, api, queryClient };
}

/** Starts the app; a start that fails says why and offers to try again. */
async function start(root: Root): Promise<void> {
  root.render(<LoadingState label="Opening Listora" />);
  try {
    const features = discoverFeatures();
    const services = await createServices();
    watchIdle(services.session, window);
    root.render(
      <StrictMode>
        <App services={services} features={features} />
      </StrictMode>,
    );
    // This tab's kept sign-in, if it has one. Until it answers the app shows that it is opening.
    await services.session.restore();
  } catch (error) {
    root.render(
      <ErrorState
        problem={error}
        onRetry={() => {
          window.location.reload();
        }}
      />,
    );
  }
}

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no #root element');
void start(createRoot(container));
