import type { ApiFeature } from '../features.ts';

import { registerConsignmentRoutes } from './routes.ts';

/** Consignment money: the deal's terms, each sale's split, statements, payouts, supplies, and take-home (docs/features/consignment.md). */
export const feature: ApiFeature = { registerRoutes: registerConsignmentRoutes };
