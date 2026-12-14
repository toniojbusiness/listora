// The clients feature: Everyone, a client's page, adding and editing a client, To sort, Check
// codes, and the item sheet (docs/features/clients.md, "The screens"). The frame's side list
// has the rows that lead here: Everyone, each client, My own, and To sort.
import type { WebFeature } from '../../frame/feature.ts';

export const feature: WebFeature = {
  name: 'clients',
  routes: [
    {
      path: 'clients',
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
};
