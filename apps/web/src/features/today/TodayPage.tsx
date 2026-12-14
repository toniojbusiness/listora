import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Card,
  EmptyState,
  ErrorState,
  Icon,
  IconButton,
  LoadingState,
  Page,
} from '../../design/index.ts';
import { cardContent } from './card-content.ts';
import { browserTimeZone } from './dates.ts';
import { moneyContent } from './money-content.ts';
import { MoneySummary } from './MoneySummary.tsx';
import './today.css';
import { TodayCardView } from './TodayCardView.tsx';

/** The query Today reads. The time zone says what day it is for her, which the server counts from. */
export function useToday() {
  const api = useApi();
  const timeZone = browserTimeZone();
  return useQuery({
    queryKey: ['today', timeZone ?? null],
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/today', {
          signal,
          params: { query: timeZone === undefined ? {} : { timeZone } },
        }),
      ),
  });
}

/** Nothing needs her, while the week still has money to show. */
function CaughtUp() {
  return (
    <Card tone="success">
      <div className="today-caught-up">
        <Icon name="success" size={28} />
        <div>
          <p className="ds-type-headline">You're all caught up</p>
          <p className="ds-type-subheadline ds-text-secondary">Nothing needs you right now.</p>
        </div>
      </div>
    </Card>
  );
}

/**
 * Today, the first page: what needs the seller, most urgent first as the server put it, and the
 * week's money. It is read again each time she opens it or comes back to the tab; a card is gone
 * once its work is done.
 */
export function TodayPage() {
  const today = useToday();
  const refresh = (
    <IconButton
      icon="refresh"
      label="Refresh"
      variant="outlined"
      disabled={today.isFetching}
      onClick={() => {
        void today.refetch();
      }}
    />
  );

  if (today.isPending) {
    return (
      <Page title="Today" width="readable">
        <LoadingState label="Loading today" shape="cards" count={3} />
      </Page>
    );
  }
  if (today.isError) {
    return (
      <Page title="Today" width="readable" actions={refresh}>
        <ErrorState
          problem={today.error}
          onRetry={() => {
            void today.refetch();
          }}
        />
      </Page>
    );
  }

  const options = { thisYear: new Date(today.data.generatedAt).getFullYear() };
  const cards = today.data.cards.map((card) => cardContent(card, options));
  const money = moneyContent(today.data.money);

  if (cards.length === 0 && !money.hasSales) {
    return (
      <Page title="Today" width="readable" actions={refresh}>
        <EmptyState
          icon="success"
          title="You're all caught up"
          detail="Nothing needs you right now. Items to ship, delists, and listings that could use a nudge show up here."
        />
      </Page>
    );
  }

  return (
    <Page
      title="Today"
      width="readable"
      actions={refresh}
      {...(cards.length === 0
        ? {}
        : {
            subtitle:
              cards.length === 1 ? '1 thing needs you' : `${String(cards.length)} things need you`,
          })}
    >
      {cards.length === 0 ? (
        <CaughtUp />
      ) : (
        <ul className="today-cards" aria-label="What needs you">
          {cards.map((card) => (
            <li key={card.id}>
              <TodayCardView card={card} />
            </li>
          ))}
        </ul>
      )}
      {money.hasSales ? <MoneySummary money={money} /> : null}
    </Page>
  );
}
