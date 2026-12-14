// Reports (web screen 7): the year for taxes and bookkeeping, and the three spreadsheets.
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

export const feature: WebFeature = {
  name: 'reports',
  routes: [
    {
      path: 'reports',
      lazy: async () => ({ Component: (await import('./ReportsPage.tsx')).ReportsPage }),
    },
  ],
  nav: [{ label: 'Reports', to: '/reports', order: NAV_ORDER.reports, icon: icons.reports }],
};
