// The Sales page, as the iPad's Sales tab: all her sales in total and on each marketplace, the
// ways to the profit dashboard and to Reports, and the sales in the order she picks, each with
// what it sold for and its profit. Recording, confirming, shipping, canceling, and relisting a
// sale stay on the iPad: this page reads.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Fact,
  Facts,
  List,
  ListRow,
  LoadingState,
  Money,
  Page,
  Section,
  SelectField,
  Stack,
  StatusBadge,
  Thumbnail,
} from '../../design/index.ts';
import { Result } from './amounts.tsx';
import {
  day,
  hasClientItem,
  isSaleSort,
  isUndone,
  marketplaceName,
  plural,
  SALE_SORTS,
  salesCounts,
  saleStatus,
  saleTitle,
  type Sale,
  type SalesSummary,
} from './words.ts';

const PAGE_SIZE = 50;

/** All her sales on one card: the total, then each marketplace in the server's fixed order. */
function SummaryCard({ summary }: { readonly summary: SalesSummary }) {
  return (
    <Card padding="lg">
      <Stack gap="sm">
        <div>
          <p className="sales-eyebrow">All your sales</p>
          <p className="sales-figure">
            <Money amount={summary.total.revenue} size="priceLarge" />
          </p>
          <p className="sales-note">
            {salesCounts(summary.total.salesCount, summary.total.itemsSold, summary.firstSoldAt)}
          </p>
        </div>
        {summary.marketplaces.length === 0 ? null : (
          <Facts layout="split">
            {summary.marketplaces.map((row, index) => (
              <Fact
                key={row.marketplace}
                label={marketplaceName(row.marketplace)}
                rule={index === 0}
                note={
                  row.salesCount > 0 ? salesCounts(row.salesCount, row.itemsSold) : 'No sales yet'
                }
              >
                <Money amount={row.revenue} size="price" />
              </Fact>
            ))}
          </Facts>
        )}
      </Stack>
    </Card>
  );
}

/** A sale's profit under its price, in the iPad's words. */
function ProfitLine({ sale }: { readonly sale: Sale }) {
  if (isUndone(sale.status)) return <span className="sales-quiet-line">No profit</span>;
  if (sale.profit === undefined) {
    // A client's item has no cost of hers to add: its shares are on the sale's page.
    return hasClientItem(sale) ? null : (
      <span className="sales-quiet-line">Add cost for profit</span>
    );
  }
  // A client's sale shows the whole sale's profit: her share is on the sale's page.
  const estimated = sale.feesEstimated === true;
  const words = hasClientItem(sale)
    ? estimated
      ? 'Est. before split'
      : 'Before split'
    : estimated
      ? 'Est. profit'
      : 'Profit';
  return (
    <span className="sales-profit-line">
      <Result amount={sale.profit} label={words} />
    </span>
  );
}

function SaleRow({ sale }: { readonly sale: Sale }) {
  return (
    <ListRow
      title={saleTitle(sale)}
      to={`/sales/${encodeURIComponent(sale.id)}`}
      leading={<Thumbnail src={sale.items[0]?.thumbnailUrl} />}
      subtitle={
        <>
          <span>{`${marketplaceName(sale.marketplace)} · ${day(sale.soldAt)}`}</span>
          {sale.status === 'detected' ? null : (
            <>
              {' '}
              <StatusBadge status={saleStatus(sale.status)} variant="inline" />
            </>
          )}
        </>
      }
      trailing={
        <>
          <Money amount={sale.salePrice} />
          <ProfitLine sale={sale} />
        </>
      }
    />
  );
}

export function SalesPage() {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const asked = params.get('sort') ?? '';
  const sort = isSaleSort(asked) ? asked : 'sold_newest';

  const summary = useQuery({
    queryKey: ['sales', 'summary'],
    queryFn: async ({ signal }) => unwrap(await api.GET('/v1/sales/summary', { signal })),
  });
  const sales = useInfiniteQuery({
    queryKey: ['sales', 'list', sort],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      unwrap(
        await api.GET('/v1/sales', {
          params: {
            query: {
              sort,
              limit: PAGE_SIZE,
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
          signal,
        }),
      ),
    getNextPageParam: (last) => last.nextCursor,
  });

  const rows = sales.data?.pages.flatMap((page) => page.data) ?? [];

  let list;
  if (sales.isPending) {
    list = <LoadingState label="Loading sales" shape="rows" count={4} />;
  } else if (sales.isError && rows.length === 0) {
    list = <ErrorState problem={sales.error} onRetry={() => void sales.refetch()} />;
  } else if (rows.length === 0) {
    list = (
      <EmptyState
        icon="sales"
        title="No sales yet"
        detail="When an item sells, Listora delists it everywhere else and shows the sale and its profit here. Sold somewhere Listora doesn't see? Open the item on your iPad and tap Mark as sold."
      />
    );
  } else {
    list = (
      <Stack gap="sm">
        <List label="Sales">
          {rows.map((sale) => (
            <SaleRow key={sale.id} sale={sale} />
          ))}
        </List>
        {sales.isFetchNextPageError ? (
          <ErrorState problem={sales.error} onRetry={() => void sales.fetchNextPage()} />
        ) : null}
        {sales.hasNextPage ? (
          <div>
            <Button loading={sales.isFetchingNextPage} onClick={() => void sales.fetchNextPage()}>
              Show more sales
            </Button>
          </div>
        ) : null}
      </Stack>
    );
  }

  const shown = plural(rows.length, 'sale', 'sales');
  return (
    <Page title="Sales">
      <div className="sales-columns">
        <Stack gap="md">
          {summary.isPending ? (
            <LoadingState label="Loading your sales' totals" shape="cards" count={1} />
          ) : summary.isError ? (
            <ErrorState problem={summary.error} onRetry={() => void summary.refetch()} />
          ) : summary.data.total.salesCount > 0 ? (
            <SummaryCard summary={summary.data} />
          ) : null}
          <Card variant="flat">
            <List label="More about your sales">
              <ListRow
                title="Profit dashboard"
                to="/sales/profit"
                subtitle="Revenue, fees, profit, and dead stock by month or year"
              />
              <ListRow
                title="Reports and exports"
                to="/reports"
                subtitle="Your year by month and marketplace, and CSV files for taxes"
              />
              <ListRow
                title="Ended after a sale"
                to="/sales/ended-listings"
                subtitle="What Listora ended on your other shops, when, and why"
              />
            </List>
          </Card>
        </Stack>
        <Section
          title="Sales"
          detail={rows.length === 0 ? undefined : sales.hasNextPage ? `${shown} shown` : shown}
          action={
            <SelectField
              label="Sort"
              value={sort}
              onChange={(event) => {
                const next = event.target.value;
                setParams(next === 'sold_newest' ? {} : { sort: next }, { replace: true });
              }}
            >
              {SALE_SORTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </SelectField>
          }
        >
          {list}
        </Section>
      </div>
    </Page>
  );
}
