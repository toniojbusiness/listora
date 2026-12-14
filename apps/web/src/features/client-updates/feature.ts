import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { ClientUpdateSection } from './ClientUpdateSection.tsx';

/**
 * Client updates (docs/features/client-updates.md): who is due one, the message the server wrote
 * as a text and as an email, Copy, the email opened in the mail program, and the sent log.
 * Listora sends nothing itself.
 */
export const feature: WebFeature = {
  name: 'client-updates',
  routes: [
    {
      path: 'client-updates',
      lazy: async () => ({
        Component: (await import('./ClientUpdatesPage.tsx')).ClientUpdatesPage,
      }),
    },
    {
      path: 'client-updates/:clientId',
      lazy: async () => ({
        Component: (await import('./ClientUpdatePage.tsx')).ClientUpdatePage,
      }),
    },
  ],
  nav: [
    {
      label: 'Client updates',
      to: '/client-updates',
      order: NAV_ORDER.clientUpdates,
      icon: icons.updates,
    },
  ],
  // After the client's items, pickups, and money, as on the iPad's client page.
  clientSections: [{ id: 'updates', title: 'Update', order: 40, Component: ClientUpdateSection }],
};
