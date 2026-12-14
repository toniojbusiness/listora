import {
  Banner,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Page,
  Section,
  StatusBadge,
} from '../../design/index.ts';
import { marketplaceName, MODE_NOTES, modeLabel } from './marketplaces.ts';
import { useConnections, type Connection } from './queries.ts';
import './settings.css';

/** One marketplace: its name, how Listora works with it, and the server's status in full. */
function MarketplaceCard({ connection }: { readonly connection: Connection }) {
  const mode = modeLabel(connection.mode);
  return (
    <Card>
      <div className="settings-marketplace">
        <div className="settings-marketplace-head">
          <h3 className="settings-marketplace-name">{marketplaceName(connection.marketplace)}</h3>
          {mode === undefined ? null : <span className="settings-mode">{mode}</span>}
        </div>
        <StatusBadge status={connection.statusDisplay} showDetail />
        {connection.displayName === undefined ? null : (
          <p className="ds-type-subheadline ds-text-secondary">
            Signed in as {connection.displayName}.
          </p>
        )}
      </div>
    </Card>
  );
}

/**
 * The marketplace connections, to read. Linking, reconnecting, and checking a marketplace are
 * done on the iPad or iPhone, where the marketplace's sign-in lives; the web changes none.
 */
export function MarketplacesPage() {
  const connections = useConnections();
  return (
    <Page title="Marketplaces" width="readable" back={{ to: '/settings', label: 'Settings' }}>
      <Banner tone="info" title="Marketplaces are linked on your iPad or iPhone">
        This page shows each connection as it is now. To link, reconnect, or check one, open Listora
        on your iPad or iPhone.
      </Banner>
      <Card>
        <dl className="settings-notes">
          {MODE_NOTES.map((note) => (
            <div key={note.title}>
              <dt>{note.title}</dt>
              <dd>{note.detail}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Section title="Your marketplaces">
        {connections.isPending ? (
          <LoadingState label="Loading your marketplaces" shape="cards" count={3} />
        ) : connections.isError ? (
          <ErrorState
            problem={connections.error}
            onRetry={() => {
              void connections.refetch();
            }}
          />
        ) : connections.data.data.length === 0 ? (
          <EmptyState
            icon="store"
            title="No marketplaces yet"
            detail="Link one in Listora on your iPad or iPhone, and it shows here."
          />
        ) : (
          <ul className="settings-marketplaces">
            {connections.data.data.map((connection) => (
              <li key={connection.marketplace}>
                <MarketplaceCard connection={connection} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </Page>
  );
}
