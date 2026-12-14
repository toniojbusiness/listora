import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

/** Backups (docs/features/backups.md): the small file to email and the full locked one. */
export const feature: WebFeature = {
  name: 'backups',
  routes: [
    {
      path: 'backups',
      lazy: async () => ({ Component: (await import('./BackupsPage.tsx')).BackupsPage }),
    },
  ],
  nav: [{ label: 'Backup', to: '/backups', order: NAV_ORDER.backups, icon: icons.backups }],
};
