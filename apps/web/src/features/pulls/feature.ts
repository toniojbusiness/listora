// Pulling on the computer (docs/features/pack-check.md, "Pulling"): the To pull list, the sold
// items still on the shelf by bin, and marking one pulled by typing the code on its sticker. The
// camera screens are the iPad's.
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';

export const feature: WebFeature = {
  name: 'pulls',
  routes: [
    {
      path: 'to-pull',
      lazy: async () => ({ Component: (await import('./ToPullPage.tsx')).ToPullPage }),
    },
  ],
  // Right under Sales: what sold is what there is to pull.
  nav: [{ label: 'To pull', to: '/to-pull', order: NAV_ORDER.sales + 5, icon: icons.package }],
};
