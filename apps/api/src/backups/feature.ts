import type { ApiFeature } from '../features.ts';

import { registerBackupRoutes } from './routes.ts';

/** Backups: the small backup to email and the full one to lock and save (docs/features/backups.md). */
export const feature: ApiFeature = { registerRoutes: registerBackupRoutes };
