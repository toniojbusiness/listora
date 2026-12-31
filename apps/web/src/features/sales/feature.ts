// Sales (web screen 7): the sales list, a sale with its split, and the profit dashboard.
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

export const feature: WebFeature = {
  name: 'sales',
  routes: [
    {
      path: 'sales',
      lazy: async () => ({ Component: (await import('./SalesPage.tsx')).SalesPage }),
    },
    {
      path: 'sales/profit',
      lazy: async () => ({ Component: (await import('./ProfitPage.tsx')).ProfitPage }),
    },
    {
      path: 'sales/ended-listings',
      lazy: async () => ({
        Component: (await import('./EndedListingsPage.tsx')).EndedListingsPage,
      }),
    },
    {
      path: 'sales/:saleId',
      lazy: async () => ({ Component: (await import('./SalePage.tsx')).SalePage }),
    },
  ],
  nav: [{ label: 'Sales', to: '/sales', order: NAV_ORDER.sales, icon: icons.sales }],
};
