import type { ApiFeature } from '../features.ts';

import { registerClientRoutes } from './routes.ts';

/** Clients: the people whose items the seller sells, their pickups, and whose each item is (docs/features/clients.md). */
export const feature: ApiFeature = { registerRoutes: registerClientRoutes };
