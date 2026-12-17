// The supplies log of a month: each purchase with its day and what was bought, oldest first;
// Add for a new one, Edit to change one, Delete for one recorded by mistake. A purchase is an
// expense under the log's category, so it also shows in Reports' expenses.
import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  Card,
  RemovalDialog,
  ErrorState,
  IconButton,
  List,
  ListRow,
  LoadingState,
  Money,
  Page,
  Row,
  Section,
  toast,
} from '../../design/index.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { AddSupplyDialog } from './dialogs.tsx';
import { SuppliesSummary } from './MoneyPage.tsx';
import { currentMonthIn, isMonth, monthTitle, shortDayText, yearOf } from './month.ts';
import { moneyPath } from './parts.tsx';
import { useMoneyActions, useSupplies } from './queries.ts';

import type { components } from '@listora/api-contract/types';

import './money.css';

type Expense = components['schemas']['Expense'];

export function SuppliesPage() {
  const currentMonth = currentMonthIn(sellerTimeZone());
  const [search] = useSearchParams();
  const asked = search.get('month');
  const month = isMonth(asked) && asked <= currentMonth ? asked : currentMonth;
  const supplies = useSupplies(month);
  const actions = useMoneyActions();
  const [adding, setAdding] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [editing, setEditing] = useState<Expense>();
  const [deleting, setDeleting] = useState<Expense>();
  const [removing, setRemoving] = useState(false);
  const [failure, setFailure] = useState<string>();

  const log = supplies.data;
  const year = yearOf(month);

  const remove = (entry: Expense): void => {
    setRemoving(true);
    setFailure(undefined);
    actions
      .deleteSupply(entry.id)
      .then(
        () => {
          toast('Supplies deleted');
        },
        (problem: unknown) => {
          setFailure(problemWords(problem).message);
        },
      )
      .finally(() => {
        setRemoving(false);
        setDeleting(undefined);
      });
  };

  return (
    <Page
      title={`Supplies, ${monthTitle(month)}`}
      back={{ to: moneyPath(month === currentMonth ? undefined : month), label: 'Money' }}
      width="readable"
    >
      {failure === undefined ? null : (
        <Banner
          tone="danger"
          title="Couldn't update"
          onDismiss={() => {
            setFailure(undefined);
          }}
        >
          {failure}
        </Banner>
      )}
      {log === undefined ? (
        supplies.isError ? (
          <ErrorState
            problem={supplies.error}
            onRetry={() => {
              void supplies.refetch();
            }}
          />
        ) : (
          <LoadingState label="Loading supplies" shape="cards" count={1} />
        )
      ) : (
        <>
          <Card>
            <SuppliesSummary supplies={log} />
          </Card>
          <Section
            title="Purchases"
            action={
              <Button
                variant="primary"
                icon="plus"
                onClick={() => {
                  setFormKey((key) => key + 1);
                  setAdding(true);
                }}
              >
                Add supplies
              </Button>
            }
          >
            {log.entries.length === 0 ? (
              <p className="money-words">
                {`No supplies bought in ${monthTitle(month)} yet. Add what you buy (mailers, tape, labels) to see how often you restock.`}
              </p>
            ) : (
              <Card>
                <List label="Supplies bought">
                  {log.entries.map((entry) => (
                    <ListRow
                      key={entry.id}
                      title={entry.description ?? entry.category}
                      subtitle={shortDayText(entry.incurredOn, year)}
                      trailing={
                        <Row gap="xs">
                          {entry.amount === undefined ? null : <Money amount={entry.amount} />}
                          <Button
                            variant="tertiary"
                            aria-label={`Edit ${entry.description ?? entry.category}, ${shortDayText(entry.incurredOn, year)}`}
                            onClick={() => {
                              setEditing(entry);
                            }}
                          >
                            Edit
                          </Button>
                          <IconButton
                            icon="delete"
                            label={`Delete ${entry.description ?? entry.category}, ${shortDayText(entry.incurredOn, year)}`}
                            onClick={() => {
                              setDeleting(entry);
                            }}
                          />
                        </Row>
                      }
                    />
                  ))}
                </List>
              </Card>
            )}
          </Section>
          <AddSupplyDialog
            key={formKey}
            open={adding}
            onClose={() => {
              setAdding(false);
            }}
            supplies={log}
          />
          {editing === undefined ? null : (
            <AddSupplyDialog
              key={editing.id}
              open
              onClose={() => {
                setEditing(undefined);
              }}
              supplies={log}
              editing={editing}
            />
          )}
        </>
      )}
      <RemovalDialog
        open={deleting !== undefined}
        title="Delete this purchase?"
        message="It is taken out of the supplies log, your take-home, and Reports' expenses, for good. Use this for one recorded by mistake."
        confirmLabel="Delete purchase"
        keepLabel="Keep it"
        busy={removing}
        onConfirm={() => {
          if (deleting !== undefined) remove(deleting);
        }}
        onCancel={() => {
          setDeleting(undefined);
        }}
      />
    </Page>
  );
}
