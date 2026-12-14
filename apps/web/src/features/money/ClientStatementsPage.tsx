// Every statement of a client, the newest month first. A row opens its statement.
import { useSearchParams } from 'react-router';

import {
  Card,
  ClientMark,
  EmptyState,
  ErrorState,
  LoadingState,
  Page,
  clientColorNamed,
} from '../../design/index.ts';
import { useClients } from '../../frame/Shell.tsx';
import { StatementRows } from './parts.tsx';
import { useClientStatements } from './queries.ts';
import { clientLabel } from './words.ts';

export function ClientStatementsPage() {
  const [search] = useSearchParams();
  const clientId = search.get('client') ?? '';
  const statements = useClientStatements(clientId);
  const clients = useClients();
  const client = clients.data?.data.find((candidate) => candidate.id === clientId);
  const back = { to: `/clients/${encodeURIComponent(clientId)}`, label: 'Client' };

  return (
    <Page
      title={
        client === undefined
          ? 'Statements'
          : `${clientLabel(client)} - ${client.name} - ${client.codeLetters}`
      }
      subtitle={client === undefined ? undefined : 'Statements'}
      lead={
        client === undefined ? undefined : (
          <ClientMark
            color={clientColorNamed(client.color, client.number)}
            letters={client.codeLetters}
            size="large"
          />
        )
      }
      back={back}
      width="readable"
    >
      {statements.data === undefined ? (
        statements.isError ? (
          <ErrorState
            problem={statements.error}
            onRetry={() => {
              void statements.refetch();
            }}
          />
        ) : (
          <LoadingState label="Loading statements" />
        )
      ) : statements.data.data.length === 0 ? (
        <EmptyState
          title="Nothing sold yet"
          detail="A statement starts with this client's first sale."
          icon="receipt"
        />
      ) : (
        <Card>
          <StatementRows statements={statements.data.data} label="Statements" />
        </Card>
      )}
    </Page>
  );
}
