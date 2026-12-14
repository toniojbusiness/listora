// Settings: who is signed in, the profile, the listing layout (long text is easier at a
// keyboard), the marketplace connections to read, and sign out (docs/features/profile.md,
// description-style.md).
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

export const feature: WebFeature = {
  name: 'settings',
  routes: [
    {
      path: 'settings',
      lazy: async () => ({ Component: (await import('./SettingsPage.tsx')).SettingsPage }),
    },
    {
      path: 'settings/profile',
      lazy: async () => ({ Component: (await import('./ProfilePage.tsx')).ProfilePage }),
    },
    {
      path: 'settings/listing-layout',
      lazy: async () => ({
        Component: (await import('./ListingLayoutPage.tsx')).ListingLayoutPage,
      }),
    },
    {
      path: 'settings/marketplaces',
      lazy: async () => ({
        Component: (await import('./MarketplacesPage.tsx')).MarketplacesPage,
      }),
    },
  ],
  nav: [{ label: 'Settings', to: '/settings', order: NAV_ORDER.settings, icon: icons.settings }],
};
