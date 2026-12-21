// Items and codes (web screen 3): the inventory as a photo wall or a list, and an item's page.
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { FailedListings } from './FailedListings.tsx';

export const feature: WebFeature = {
  name: 'items',
  routes: [
    {
      path: 'items',
      lazy: async () => ({ Component: (await import('./InventoryPage.tsx')).InventoryPage }),
    },
    {
      path: 'items/:itemId',
      lazy: async () => ({ Component: (await import('./ItemPage.tsx')).ItemPage }),
    },
  ],
  nav: [{ label: 'Inventory', to: '/items', order: NAV_ORDER.items, icon: icons.inventory }],
  // A listing that did not go through opens its details over whichever screen is showing.
  frameParts: [{ id: 'failed-listings', Component: FailedListings }],
};
