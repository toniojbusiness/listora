// The `money` section of one client's page: what they are owed now, and their statements, the
// newest month first. A statement opens to its lines, where it is marked paid.
import { Button, ButtonLink, Card, Fact, Facts, Money, Skeleton } from '../../design/index.ts';
import { problemWords } from '../../api/problem.ts';
import type { Client } from '../../frame/feature.ts';
import { StatementRows, statementsPath } from './parts.tsx';
import { useClientStatements } from './queries.ts';
import { clientLabel, type Money as MoneyAmount, type StatementSummary } from './words.ts';

import './money.css';

/** How many statements the page shows before "All statements". */
const PREVIEW_COUNT = 4;

/**
 * What the client is owed across the open statements. The newest open statement carries
 * everything unpaid before it, so it alone is the amount: the server's total, shown as it is
 * when something is owed, and as nothing owed otherwise. Undefined when no statement is open.
 */
export function owedNow(statements: readonly StatementSummary[]): MoneyAmount | undefined {
  const total = statements.find((statement) => statement.status === 'open')?.totals.clientTotal;
  if (total === undefined) return undefined;
  return total.amountCents > 0 ? total : { amountCents: 0, currency: total.currency };
}

export function MoneySection({ client }: { readonly client: Client }) {
  const statements = useClientStatements(client.id);
  const label = clientLabel(client);

  if (statements.data === undefined) {
    return (
      <Card>
        {statements.isError ? (
          <>
            <p className="money-words" role="alert">
              {problemWords(statements.error).message}
            </p>
            <div>
              <Button
                onClick={() => {
                  void statements.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          </>
        ) : (
          <div role="status" aria-label="Loading statements">
            <Skeleton width="long" />
          </div>
        )}
      </Card>
    );
  }

  const all = statements.data.data;
  const owed = owedNow(all) ?? { amountCents: 0, currency: 'USD' };
  return (
    <Card>
      <p className="money-note">Fees and shipping come off each sale first, then the split.</p>
      <Facts layout="split">
        <Fact label={`Owed to ${label} now`}>
          <Money amount={owed} size="price" tone="brand" />
        </Fact>
      </Facts>
      {all.length === 0 ? (
        <p className="money-words">
          {`Nothing sold yet. A statement starts with ${label}'s first sale.`}
        </p>
      ) : (
        <StatementRows statements={all.slice(0, PREVIEW_COUNT)} label={`${label}'s statements`} />
      )}
      {all.length > PREVIEW_COUNT ? (
        <div>
          <ButtonLink to={statementsPath(client.id)} variant="tertiary">
            {`All ${String(all.length)} statements`}
          </ButtonLink>
        </div>
      ) : null}
    </Card>
  );
}
