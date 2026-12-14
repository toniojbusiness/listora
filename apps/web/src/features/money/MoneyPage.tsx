// Money, for one month at a time: the seller's take-home, what every client is owed (payday),
// and the supplies log. A client's row opens their statement, where it is marked paid. Every
// number is the server's.
import { useSearchParams } from 'react-router';

import {
  ButtonLink,
  Card,
  ClientMark,
  ErrorState,
  Fact,
  Facts,
  List,
  ListRow,
  LoadingState,
  Money,
  Page,
  Section,
  Stack,
  formatMoney,
} from '../../design/index.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { currentMonthIn, isMonth } from './month.ts';
import { MonthStepper, Standing, colorOf, statementPath, suppliesPath } from './parts.tsx';
import { usePayday, useSupplies, useTakeHome } from './queries.ts';
import {
  clientLabel,
  itemsText,
  paydayEstimatedText,
  payoutMethodText,
  restockPace,
  restocksText,
  type SuppliesLog,
} from './words.ts';

import type { components } from '@listora/api-contract/types';

import './money.css';

type TakeHome = components['schemas']['TakeHome'];
type Payday = components['schemas']['Payday'];
type PaydayClient = components['schemas']['PaydayClient'];

/**
 * The seller's take-home for the month: what they keep of the clients' items, plus the profit of
 * their own, minus supplies. The profit dashboard, Today, and Reports lead with the same figure
 * before supplies.
 */
function TakeHomeCard({ takeHome }: { readonly takeHome: TakeHome }) {
  return (
    <Section
      title="Your take-home"
      {...(takeHome.estimated
        ? { detail: 'Estimated: a sale this month still has estimated fees.' }
        : {})}
    >
      <Card>
        <Stack gap="sm">
          <Facts layout="split">
            <Fact
              label="Your share of clients' items"
              note={`${itemsText(takeHome.clientItemsSold)} sold`}
            >
              <Money amount={takeHome.sellerShare} />
            </Fact>
            <Fact label="Your own items" note={`${itemsText(takeHome.ownItemsSold)} sold`}>
              <Money amount={takeHome.ownProfit} />
            </Fact>
            <Fact label="Supplies, taken off">
              <Money amount={takeHome.supplies} />
            </Fact>
            <Fact label={takeHome.estimated ? 'Take-home (estimated)' : 'Take-home'} rule>
              <Money amount={takeHome.takeHome} size="price" />
            </Fact>
          </Facts>
          <p className="money-note">
            {`Your clients earned ${formatMoney(takeHome.clientShare)}. Profit, Today, and Reports show what you keep too, before supplies come off.`}
          </p>
        </Stack>
      </Card>
    </Section>
  );
}

/** "Client 1", their name and how they are paid, and where their statement stands. */
function PaydayRow({ row, month }: { readonly row: PaydayClient; readonly month: string }) {
  const subtitle = [row.client.name, payoutMethodText(row.payoutMethod)]
    .filter((part) => part !== undefined && part !== '')
    .join(' · ');
  return (
    <ListRow
      title={clientLabel(row.client)}
      to={statementPath(row.client.id, month)}
      leading={
        <ClientMark color={colorOf(row.client)} letters={row.client.codeLetters} size="row" />
      }
      subtitle={subtitle}
      trailing={<Standing statement={row.statement} />}
    />
  );
}

/** What every client is owed for the month, by client number; a row opens the statement. */
function PaydaySection({ payday }: { readonly payday: Payday }) {
  const estimated = paydayEstimatedText(payday.estimatedCount);
  return (
    <Section title="Payday" {...(estimated === undefined ? {} : { detail: estimated })}>
      <Card>
        <Stack gap="sm">
          <Facts layout="split">
            <Fact label="Owed to clients">
              <Money amount={payday.owedTotal} size="price" />
            </Fact>
            {payday.paidTotal.amountCents === 0 ? null : (
              <Fact label="Already paid">
                <Money amount={payday.paidTotal} />
              </Fact>
            )}
          </Facts>
          {payday.clients.length === 0 ? (
            <p className="money-words">
              No clients yet. Add a client, and what they are owed shows here.
            </p>
          ) : (
            <List label="Clients' statements">
              {payday.clients.map((row) => (
                <PaydayRow key={row.client.id} row={row} month={payday.month} />
              ))}
            </List>
          )}
        </Stack>
      </Card>
    </Section>
  );
}

/** The month's supplies in short: what was spent, on how many days, and the restock pace. */
export function SuppliesSummary({ supplies }: { readonly supplies: SuppliesLog }) {
  const pace = restockPace(supplies);
  return (
    <Stack gap="sm">
      <Facts layout="split">
        <Fact label="Spent on supplies" note={restocksText(supplies)}>
          <Money amount={supplies.total} size="price" />
        </Fact>
      </Facts>
      {pace === undefined ? null : <p className="money-note">{pace}</p>}
    </Stack>
  );
}

export function MoneyPage() {
  const currentMonth = currentMonthIn(sellerTimeZone());
  const [search, setSearch] = useSearchParams();
  const asked = search.get('month');
  // A month that is not one, or one after this month, shows this month: nothing is ahead of it.
  const month = isMonth(asked) && asked <= currentMonth ? asked : currentMonth;

  const takeHome = useTakeHome(month);
  const payday = usePayday(month);
  const supplies = useSupplies(month);
  const failed = [takeHome, payday, supplies].find((query) => query.isError && !query.data);

  return (
    <Page title="Money">
      <MonthStepper
        month={month}
        currentMonth={currentMonth}
        onChange={(next) => {
          setSearch(next === currentMonth ? {} : { month: next });
        }}
      />
      {failed !== undefined ? (
        <ErrorState
          problem={failed.error}
          onRetry={() => {
            void takeHome.refetch();
            void payday.refetch();
            void supplies.refetch();
          }}
        />
      ) : takeHome.data === undefined ||
        payday.data === undefined ||
        supplies.data === undefined ? (
        <LoadingState label="Loading money" shape="cards" />
      ) : (
        <div className="money-columns">
          <div className="money-take-home">
            <TakeHomeCard takeHome={takeHome.data} />
          </div>
          <div className="money-payday">
            <PaydaySection payday={payday.data} />
          </div>
          <div className="money-supplies">
            <Section
              title="Supplies"
              action={
                <ButtonLink to={suppliesPath(month)} variant="tertiary">
                  Supplies log
                </ButtonLink>
              }
            >
              <Card>
                <SuppliesSummary supplies={supplies.data} />
              </Card>
            </Section>
          </div>
        </div>
      )}
    </Page>
  );
}
