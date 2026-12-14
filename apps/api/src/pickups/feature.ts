import type { ApiFeature } from '../features.ts';

import { registerPickupRoutes } from './routes.ts';

/** The 90-day clock of a client's pickups, the Give back list, and giving an item back (docs/features/pickups.md). */
export const feature: ApiFeature = { registerRoutes: registerPickupRoutes };
