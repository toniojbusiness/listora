import type { ApiFeature } from '../features.ts';

import { registerDescriptionStyleRoutes } from './routes.ts';

/** The account's listing layout in Settings (`getDescriptionStyle`, `replaceDescriptionStyle`). */
export const feature: ApiFeature = { registerRoutes: registerDescriptionStyleRoutes };
