// Money (web piece W3): take-home, payday, a client's statement, the payout a site showed, Mark
// paid and Undo, and the supplies log. docs/features/consignment.md has the rules; every amount
// and sentence here is the server's.
import { icons } from '../../design/index.ts';
import type { WebFeature } from '../../frame/feature.ts';
import { NAV_ORDER } from '../../frame/nav-order.ts';
import { EveryoneMoneySection, MoneySection } from './MoneySection.tsx';
import { SaleSplitSection } from './SaleSplitSection.tsx';

export const feature: WebFeature = {
  name: 'money',
  routes: [
    {
      path: 'money',
      lazy: async () => ({ Component: (await import('./MoneyPage.tsx')).MoneyPage }),
    },
    {
      path: 'money/supplies',
      lazy: async () => ({ Component: (await import('./SuppliesPage.tsx')).SuppliesPage }),
    },
    {
      path: 'money/statements',
      lazy: async () => ({
        Component: (await import('./ClientStatementsPage.tsx')).ClientStatementsPage,
      }),
    },
    {
      path: 'money/statements/:statementId',
      lazy: async () => ({ Component: (await import('./StatementPage.tsx')).StatementPage }),
    },
  ],
  nav: [{ label: 'Money', to: '/money', order: NAV_ORDER.money, icon: icons.money }],
  clientSections: [{ id: 'money', title: 'Money', order: 20, Component: MoneySection }],
  // The split's place on a sale's page, under the sale's own fees and profit.
  saleSections: [
    { id: 'split', title: 'Split with your client', order: 20, Component: SaleSplitSection },
  ],
  everyoneSections: [{ id: 'money', title: 'Money', order: 20, Component: EveryoneMoneySection }],
};
