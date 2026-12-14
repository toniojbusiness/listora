// Today: the first page. One card per thing that needs the seller, most urgent first, and the
// week's money under them, as on the iPad (docs/features/today.md).
import { redirect } from 'react-router';

import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

export const feature: WebFeature = {
  name: 'today',
  routes: [
    {
      path: 'today',
      lazy: async () => ({ Component: (await import('./TodayPage.tsx')).TodayPage }),
    },
    // Today is the first page: the app's root opens it, under its own address.
    { index: true, loader: () => redirect('/today') },
  ],
  nav: [{ label: 'Today', to: '/today', order: NAV_ORDER.today, icon: icons.today }],
};
