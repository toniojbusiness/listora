// Pickups and the 90-day clock on the computer (docs/features/pickups.md): every client's
// pickups, one pickup with its items, "New pickup", and the Pickups section of a client's page.
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { PickupsSection } from './PickupsSection.tsx';

export const feature: WebFeature = {
  name: 'pickups',
  routes: [
    {
      path: 'pickups',
      lazy: async () => ({ Component: (await import('./PickupsPage.tsx')).PickupsPage }),
    },
    {
      path: 'pickups/:pickupId',
      lazy: async () => ({ Component: (await import('./PickupPage.tsx')).PickupPage }),
    },
  ],
  nav: [{ label: 'Pickups', to: '/pickups', order: NAV_ORDER.pickups, icon: icons.pickups }],
  // After a client's items, before their money, as on the iPad's client page.
  clientSections: [{ id: 'pickups', title: 'Pickups', order: 10, Component: PickupsSection }],
};
