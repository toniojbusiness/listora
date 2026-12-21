import type { ApiFeature } from '../features.ts';

import { registerFailedPostRoutes } from './routes.ts';

/** The listings that did not go through, each with its form as the shop got it. */
export const feature: ApiFeature = { registerRoutes: registerFailedPostRoutes };
