import type { ApiFeature } from '../features.ts';

import { registerSaleCorrectionRoutes } from './corrections.ts';
import { registerSaleRoutes } from './routes.ts';

/**
 * The sales feed, with each sale's delist runs and double-sale incidents, and correcting a
 * recorded sale's figures.
 */
export const feature: ApiFeature = {
  registerRoutes: (app, deps) => {
    registerSaleRoutes(app, deps);
    registerSaleCorrectionRoutes(app, deps);
  },
};
