// One client's statement for a month: each item sold with its split, any return taken off, and
// the total owed. An open statement is marked paid here, once no line is still from estimated
// fees; a line that is says so and takes the payout its site showed. A paid statement shows how
// and when it was paid; its day and note can be corrected, and the payout can be undone.
// Listora moves no money: the seller pays the client.
import { useState } from 'react';
import { useParams } from 'react-router';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  Card,
  ClientMark,
  RemovalDialog,
  EmptyState,
  ErrorState,
  Fact,
  Facts,
  LoadingState,
  Money,
  Page,
  Row,
  Section,
  Stack,
  StatusBadge,
  formatMoney,
  toast,
} from '../../design/index.ts';
import { useClients } from '../../frame/Shell.tsx';
import { PayStatementDialog, SitePayoutDialog } from './dialogs.tsx';
import { PayoutEditDialog } from './PayoutEditDialog.tsx';
import { monthTitle, shortDayText, yearOf } from './month.ts';
import { StatementLine, colorOf, moneyPath, parseStatementId, takesPayout } from './parts.tsx';
import { useClientStatement, useMoneyActions } from './queries.ts';
import {
  blockerTitle,
  canPay,
  clientHeading,
  clientLabel,
  itemsText,
  marketplaceName,
  payoutMethodText,
  standing,
  type ClientStatement,
  type ConsignmentLine,
  type StatementPayout,
} from './words.ts';

import './money.css';

/**
 * The statement's lines added up: what sold, what came off first, what was left, and each
 * side's share of it. Each figure is the server's total.
 */
function TotalsCard({ statement }: { readonly statement: ClientStatement }) {
  const { totals } = statement;
  const label = clientLabel(statement.client);
  return (
    <Card>
      <Stack gap="sm">
        <Facts layout="split">
          <Fact label={`Sold (${itemsText(totals.lineCount)})`}>
            <Money amount={totals.salePrice} />
          </Fact>
          <Fact label="Fees and shipping, taken off first">
            <Money amount={totals.deductions} />
          </Fact>
          <Fact label="Left to share">
            <Money amount={totals.net} />
          </Fact>
          <Fact
            label={totals.estimatedCount > 0 ? `${label}'s share (estimated)` : `${label}'s share`}
            rule
          >
            <Money amount={totals.clientTotal} size="price" tone="brand" />
          </Fact>
          <Fact label="Your share">
            <Money amount={totals.sellerTotal} />
          </Fact>
        </Facts>
        {totals.carriedClientTotal.amountCents === 0 ? null : (
          <p className="money-note">
            {`${formatMoney(totals.carriedClientTotal)} of their share is carried over from earlier months.`}
          </p>
        )}
      </Stack>
    </Card>
  );
}

/**
 * How and when the statement was paid, with the way to correct its day or note and the way to
 * undo a payout marked by mistake.
 */
function PayoutCard({
  payout,
  onEdit,
  onUndo,
  busy,
}: {
  readonly payout: StatementPayout;
  readonly onEdit: () => void;
  readonly onUndo: () => void;
  readonly busy: boolean;
}) {
  const method = payoutMethodText(payout.method);
  return (
    <Section title="Payout">
      <Card>
        <Stack gap="sm">
          <Facts layout="split">
            <Fact
              label={`Paid ${shortDayText(payout.paidOn)}`}
              {...(method === undefined ? {} : { note: method })}
            >
              <Money amount={payout.amount} size="price" />
            </Fact>
          </Facts>
          {payout.note === undefined ? null : <p className="money-words">{payout.note}</p>}
          <Row gap="sm">
            <Button icon="edit" onClick={onEdit} disabled={busy}>
              Edit day or note
            </Button>
            <Button variant="destructiveText" icon="undo" onClick={onUndo} disabled={busy}>
              Undo payout
            </Button>
          </Row>
        </Stack>
      </Card>
    </Section>
  );
}

export function StatementPage() {
  const { statementId } = useParams();
  const named = parseStatementId(statementId);
  if (named === undefined) {
    return (
      <Page title="Statement" back={{ to: moneyPath(), label: 'Money' }} width="readable">
        <EmptyState
          title="This statement does not exist"
          detail="The address may be mistyped. Open a client's statement from Money."
          icon="receipt"
        />
      </Page>
    );
  }
  return <Statement clientId={named.clientId} month={named.month} />;
}

function Statement({ clientId, month }: { readonly clientId: string; readonly month: string }) {
  const statementQuery = useClientStatement(clientId, month);
  const clients = useClients();
  const actions = useMoneyActions();
  const [paying, setPaying] = useState(false);
  // Each time a form opens it starts empty: its key changes, so its state is new.
  const [formKey, setFormKey] = useState(0);
  const [typingFor, setTypingFor] = useState<ConsignmentLine>();
  const [editingPayout, setEditingPayout] = useState(false);
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [notice, setNotice] = useState<string>();

  const back = { to: moneyPath(month), label: 'Money' };
  const statement = statementQuery.data;

  if (statement === undefined) {
    return (
      <Page title={monthTitle(month)} back={back} width="readable">
        {statementQuery.isError ? (
          <ErrorState
            problem={statementQuery.error}
            onRetry={() => {
              void statementQuery.refetch();
            }}
          />
        ) : (
          <LoadingState label="Loading statement" shape="cards" />
        )}
      </Page>
    );
  }

  const year = yearOf(statement.month);
  const color = colorOf(statement.client);
  const open = statement.status === 'open';
  const payable = canPay(statement);
  // How the client is paid now, as their profile says; the payout keeps its own once paid.
  const payoutMethod = payoutMethodText(
    clients.data?.data.find((client) => client.id === statement.client.id)?.payoutMethod,
  );

  const undo = (): void => {
    setUndoing(true);
    setNotice(undefined);
    actions
      .undoPayout(statement.client.id, statement.month)
      .then(
        () => {
          toast('Payout undone');
        },
        (problem: unknown) => {
          setNotice(problemWords(problem).message);
        },
      )
      .finally(() => {
        setUndoing(false);
        setConfirmingUndo(false);
      });
  };

  return (
    <Page
      title={clientHeading(statement.client)}
      subtitle={`${monthTitle(statement.month)} statement`}
      lead={<ClientMark color={color} letters={statement.client.codeLetters} size="large" />}
      back={back}
      width="readable"
    >
      <div>
        <StatusBadge status={standing(statement)} />
      </div>
      {notice === undefined ? null : (
        <Banner
          tone="danger"
          title="That didn't go through"
          onDismiss={() => {
            setNotice(undefined);
          }}
        >
          {notice}
        </Banner>
      )}
      {statementQuery.isError ? (
        <Banner
          tone="danger"
          title="Couldn't refresh"
          action={
            <Button
              onClick={() => {
                void statementQuery.refetch();
              }}
            >
              Retry
            </Button>
          }
        >
          {problemWords(statementQuery.error).message}
        </Banner>
      ) : null}
      {statement.payBlockerMessage === undefined ? null : (
        <Banner
          tone={statement.payBlocker === 'estimated_lines' ? 'warning' : 'neutral'}
          title={blockerTitle(statement.payBlocker)}
        >
          {statement.payBlockerMessage}
        </Banner>
      )}
      <TotalsCard statement={statement} />
      {payable ? (
        <Button
          variant="primary"
          size="large"
          fullWidth
          icon="check"
          onClick={() => {
            setFormKey((key) => key + 1);
            setPaying(true);
          }}
        >
          {`Mark paid · ${formatMoney(statement.totals.clientTotal)}`}
        </Button>
      ) : null}
      {statement.payout === undefined ? null : (
        <PayoutCard
          payout={statement.payout}
          busy={undoing}
          onEdit={() => {
            setFormKey((key) => key + 1);
            setEditingPayout(true);
          }}
          onUndo={() => {
            setConfirmingUndo(true);
          }}
        />
      )}
      {statement.lines.length === 0 ? null : (
        <Section title="Items" detail="Fees and shipping come off first, then the split.">
          <Card>
            <ul className="money-lines">
              {statement.lines.map((line, index) => (
                <StatementLine
                  // A line has no id of its own; its place on the statement is its key.
                  key={index}
                  line={line}
                  year={year}
                  color={color}
                  onTypePayout={
                    takesPayout(line, open)
                      ? () => {
                          setFormKey((key) => key + 1);
                          setTypingFor(line);
                        }
                      : undefined
                  }
                />
              ))}
            </ul>
          </Card>
        </Section>
      )}
      <PayStatementDialog
        key={`pay-${String(formKey)}`}
        open={paying}
        onClose={() => {
          setPaying(false);
        }}
        statement={statement}
        payoutMethod={payoutMethod}
      />
      <SitePayoutDialog
        key={`payout-${String(formKey)}`}
        open={typingFor !== undefined}
        onClose={() => {
          setTypingFor(undefined);
        }}
        saleId={typingFor?.saleId ?? ''}
        site={marketplaceName(typingFor?.marketplace ?? '')}
        currency={statement.totals.clientTotal.currency}
      />
      {statement.payout === undefined ? null : (
        <PayoutEditDialog
          key={`edit-${String(formKey)}`}
          open={editingPayout}
          onClose={() => {
            setEditingPayout(false);
          }}
          statement={statement}
          payout={statement.payout}
        />
      )}
      <RemovalDialog
        open={confirmingUndo}
        title="Undo this payout?"
        message="The statement is open again and follows the sales as they are now. The day you paid and your note leave Listora. Use this for a payout marked by mistake. Nothing is sent to your client."
        confirmLabel="Undo payout"
        keepLabel="Keep it paid"
        busy={undoing}
        onConfirm={undo}
        onCancel={() => {
          setConfirmingUndo(false);
        }}
      />
    </Page>
  );
}
