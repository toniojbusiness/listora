// The clients feature: Everyone, a client's page, adding and editing a client, To sort, Check
// codes, and the item sheet (docs/features/clients.md, "The screens").
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { icons } from '../../design/index.ts';
import { EVERYONE_PATH, MY_OWN_PATH, TO_SORT_PATH } from './paths.ts';

export const feature: WebFeature = {
  name: 'clients',
  routes: [
    {
      // The bare address is Everyone's.
      path: 'clients',
      lazy: async () => ({ Component: (await import('./ClientsIndex.tsx')).ClientsIndex }),
    },
    {
      path: 'clients/everyone',
      lazy: async () => ({ Component: (await import('./EveryonePage.tsx')).EveryonePage }),
    },
    {
      path: 'clients/my-own',
      lazy: async () => ({ Component: (await import('./MyOwnPage.tsx')).MyOwnPage }),
    },
    {
      path: 'clients/to-sort',
      lazy: async () => ({ Component: (await import('./SortingPage.tsx')).SortingPage }),
    },
    {
      path: 'clients/:clientId',
      lazy: async () => ({ Component: (await import('./ClientPage.tsx')).ClientPage }),
    },
    {
      path: 'clients/:clientId/codes',
      lazy: async () => ({ Component: (await import('./ClientPage.tsx')).ClientCodesPage }),
    },
  ],
  // The side list's rows that are no one client's; the frame lists the clients themselves.
  nav: [
    { label: 'Everyone', to: EVERYONE_PATH, order: NAV_ORDER.clients, icon: icons.everyone },
    { label: 'My own', to: MY_OWN_PATH, order: NAV_ORDER.clients + 1, icon: icons.own },
    { label: 'To sort', to: TO_SORT_PATH, order: NAV_ORDER.clients + 2, icon: icons.toSort },
  ],
};
