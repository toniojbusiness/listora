// "My own": the seller's own items, on the same page as a client's without the client's card.
import { ClientMark, Page } from '../../design/index.ts';
import { useDirectory } from './api.ts';
import { countOf } from './rules.ts';
import { ScopeItems } from './ScopeItems.tsx';

export function MyOwnPage() {
  const directory = useDirectory();
  return (
    <Page
      title="My own"
      subtitle={
        directory.hasLoaded
          ? `${countOf(directory.ownItemCount, 'item')} · Yours alone: no code, no split`
          : undefined
      }
      lead={<ClientMark color={null} icon="own" size="large" />}
    >
      <ScopeItems
        filter={{ kind: 'own' }}
        label="My own items"
        emptyMessage="None of your own items yet."
      />
    </Page>
  );
}
