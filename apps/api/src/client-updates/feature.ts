import type { ApiFeature } from '../features.ts';

import { registerClientUpdatesRoutes } from './routes.ts';

/** Client updates: the update written for each client, who is due one, and the sent log (docs/features/client-updates.md). */
export const feature: ApiFeature = { registerRoutes: registerClientUpdatesRoutes };
