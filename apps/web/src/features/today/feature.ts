// Today: the first page. One card per thing that needs the seller, most urgent first, and the
// week's money under them, as on the iPad (docs/features/today.md).
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

export const feature: WebFeature = {
  name: 'today',
  routes: [
    {
      index: true,
      lazy: async () => ({ Component: (await import('./TodayPage.tsx')).TodayPage }),
    },
  ],
  nav: [{ label: 'Today', to: '/', order: NAV_ORDER.today, icon: icons.today }],
};
