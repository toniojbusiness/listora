import {
  Card,
  ClientMark,
  clientColorNamed,
  EmptyState,
  ErrorState,
  Icon,
  List,
  ListRow,
  LoadingState,
  Page,
  Stack,
} from '../../design/index.ts';
import { useClientUpdates } from './api.ts';
import './client-updates.css';
import { DueLabel } from './UpdateStanding.tsx';
import { clientLabel, dueHeading, type ClientUpdateSummary } from './words.ts';

/**
 * Clients as rows, each opening that client's written update: the client by number with their
 * color, the update in one line, and whether one is due. The order is the server's: the ones due
 * first, the longest due on top.
 */
export function ClientUpdateRows({
  clients,
}: {
  readonly clients: readonly ClientUpdateSummary[];
}) {
  return (
    <List label="Client updates">
      {clients.map(({ client, summary, due }) => (
        <ListRow
          key={client.id}
          title={clientLabel(client)}
          to={`/client-updates/${client.id}`}
          leading={
            <ClientMark
              color={clientColorNamed(client.color, client.number)}
              letters={client.codeLetters}
              size="row"
            />
          }
          subtitle={
            <Stack gap="xxs">
              <span>{summary}</span>
              <DueLabel due={due} />
            </Stack>
          }
          trailing={<Icon name="chevronRight" size={18} />}
        />
      ))}
    </List>
  );
}

/** Client updates: every client with their update in one line, the ones due first. */
export function ClientUpdatesPage() {
  const query = useClientUpdates();
  const list = query.data;
  return (
    <Page title="Client updates" width="readable">
      {list === undefined ? (
        query.isError ? (
          <ErrorState problem={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingState label="Loading client updates" shape="rows" />
        )
      ) : list.data.length === 0 ? (
        <EmptyState
          icon="updates"
          title="No clients to write to yet"
          detail="Add a client under Clients, with their phone number or email address. Their update is then written here, weekly or before payday, for you to send."
        />
      ) : (
        <Stack gap="md">
          <h2 className="ds-type-title3 cu-line">{dueHeading(list.dueCount)}</h2>
          <Card>
            <ClientUpdateRows clients={list.data} />
          </Card>
          <p className="ds-type-footnote ds-text-secondary cu-line">
            Each update is written for you. You send it from your own number or mail; Listora never
            sends anything itself.
          </p>
        </Stack>
      )}
    </Page>
  );
}
