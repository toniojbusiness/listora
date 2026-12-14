// The profit dashboard, as the iPad's: for a month or a year, the figure to lead with (the net
// profit or, for a seller with clients, what she keeps, in the server's words), the lines that
// make it up, the counts and averages, the period over time, her own totals on each marketplace
// (the server's fixed order, never ranked), the best and worst brands and categories, and dead
// stock today. Every amount and every count of days is the server's (`getProfit`).
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Card,
  ChoiceChips,
  DataTable,
  ErrorState,
  Fact,
  Facts,
  IconButton,
  LoadingState,
  Money,
  Page,
  Section,
  Stack,
  type TableColumn,
} from '../../design/index.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { Deducted, KeepParts, keepTitle, Result, Stat } from './amounts.tsx';
import {
  currentPeriod,
  isLatest,
  periodDays,
  periodMonth,
  stepPeriod,
  type Period,
  type PeriodRange,
} from './period.ts';
import {
  calendarDay,
  categoryName,
  itemName,
  marketplaceName,
  monthName,
  percent,
  plural,
  roi,
} from './words.ts';
import type { components } from '@listora/api-contract/types';

type Schemas = components['schemas'];
type ProfitReport = Schemas['ProfitReport'];
type ProfitSummary = Schemas['ProfitSummary'];
type ProfitBucket = Schemas['ProfitBucket'];
type MarketplaceProfit = Schemas['MarketplaceProfit'];
type ProfitGroup = Schemas['ProfitGroup'];
type ProfitRanking = Schemas['ProfitRanking'];
type DeadStock = Schemas['DeadStock'];
type DeadStockItem = Schemas['DeadStockItem'];

const RANGES: readonly { readonly value: PeriodRange; readonly label: string }[] = [
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

function periodTitle(period: Period): string {
  return period.range === 'year' ? String(period.year) : monthName(periodMonth(period), true);
}

function SummaryCard({ summary }: { readonly summary: ProfitSummary }) {
  const { keep } = summary;
  const title =
    keep === undefined
      ? summary.feesEstimated
        ? 'Net profit (estimated)'
        : 'Net profit'
      : keepTitle(keep);
  const figure = keep?.amount ?? summary.netProfit;
  const note =
    keep === undefined
      ? summary.feesEstimated
        ? 'Some fees are estimated until the marketplace reports them.'
        : undefined
      : keep.note;
  return (
    <Card padding="lg">
      <Stack gap="sm">
        <div>
          <p className="sales-eyebrow">{title}</p>
          <p className="sales-figure">
            <span className={figure.amountCents < 0 ? 'sales-loss' : undefined}>
              <Money amount={figure} size="priceLarge" />
            </span>
          </p>
          {summary.roiBasisPoints === undefined ? null : (
            <p className="sales-note">{`${roi(summary.roiBasisPoints)} ROI`}</p>
          )}
          {note === undefined ? null : <p className="sales-note">{note}</p>}
        </div>
        <Facts layout="split">
          <Fact label="Revenue" rule>
            <Money amount={summary.revenue} />
          </Fact>
          <Fact label="Fees">
            <Deducted amount={summary.fees} />
          </Fact>
          <Fact label="Shipping">
            <Deducted amount={summary.shipping} />
          </Fact>
          <Fact label="Cost of goods">
            <Deducted amount={summary.costOfGoods} />
          </Fact>
        </Facts>
        {keep === undefined ? null : <KeepParts keep={keep} />}
      </Stack>
    </Card>
  );
}

function Stats({ summary }: { readonly summary: ProfitSummary }) {
  return (
    <div className="sales-stats">
      <Stat label="Sales">{String(summary.salesCount)}</Stat>
      <Stat label="Items sold">{String(summary.itemsSold)}</Stat>
      <Stat label="Avg. sale price">
        {summary.averageSalePrice === undefined ? (
          '–'
        ) : (
          <Money amount={summary.averageSalePrice} size="inherit" />
        )}
      </Stat>
      <Stat label="Avg. profit per item">
        {summary.averageProfitPerItem === undefined ? (
          '–'
        ) : (
          <Money amount={summary.averageProfitPerItem} size="inherit" />
        )}
      </Stat>
      <Stat label="Avg. days to sell">
        {summary.averageDaysToSell === undefined
          ? '–'
          : plural(summary.averageDaysToSell, 'day', 'days')}
      </Stat>
      <Stat label="Sell-through">
        {summary.sellThroughBasisPoints === undefined
          ? '–'
          : percent(summary.sellThroughBasisPoints)}
      </Stat>
    </div>
  );
}

const GRANULARITY: Readonly<Record<string, string>> = {
  day: 'By day',
  week: 'By week',
  month: 'By month',
};

function bucketName(bucket: ProfitBucket, granularity: string): string {
  if (granularity === 'month') return monthName(bucket.start.slice(0, 7), true);
  const start = calendarDay(bucket.start);
  return granularity === 'week' ? `Week of ${start}` : start;
}

/** The period over time, as a table: the buckets the server made, the ones with a sale. */
function OverTime({ report }: { readonly report: ProfitReport }) {
  const { granularity } = report.period;
  const withKeep = report.summary.keep !== undefined;
  const buckets = report.series.filter((bucket) => bucket.itemsSold > 0);
  const columns: TableColumn<ProfitBucket>[] = [
    {
      id: 'start',
      header: 'When',
      rowHeader: true,
      cell: (bucket) => bucketName(bucket, granularity),
    },
    { id: 'items', header: 'Items sold', align: 'end', cell: (bucket) => bucket.itemsSold },
    {
      id: 'revenue',
      header: 'Revenue',
      align: 'end',
      cell: (bucket) => <Money amount={bucket.revenue} />,
    },
    {
      id: 'result',
      header: withKeep ? (report.summary.keep?.label ?? 'You keep') : 'Net profit',
      align: 'end',
      cell: (bucket) => <Result amount={bucket.keep ?? bucket.netProfit} />,
    },
  ];
  return (
    <Section
      title="Over time"
      detail={
        (Object.hasOwn(GRANULARITY, granularity) ? GRANULARITY[granularity] : undefined) ??
        'By period'
      }
    >
      {buckets.length === 0 ? (
        <p className="sales-note">No sales in this period yet.</p>
      ) : (
        <DataTable
          caption="The period over time"
          columns={columns}
          rows={buckets}
          rowKey={(bucket) => bucket.start}
        />
      )}
    </Section>
  );
}

function Marketplaces({ report }: { readonly report: ProfitReport }) {
  const withKeep = report.summary.keep !== undefined;
  const columns: TableColumn<MarketplaceProfit>[] = [
    {
      id: 'marketplace',
      header: 'Marketplace',
      rowHeader: true,
      cell: (row) => marketplaceName(row.marketplace),
    },
    { id: 'sales', header: 'Sales', align: 'end', cell: (row) => row.salesCount },
    {
      id: 'revenue',
      header: 'Revenue',
      align: 'end',
      cell: (row) => <Money amount={row.revenue} />,
    },
    { id: 'fees', header: 'Fees', align: 'end', cell: (row) => <Money amount={row.fees} /> },
    {
      id: 'shipping',
      header: 'Shipping',
      align: 'end',
      cell: (row) => <Money amount={row.shipping} />,
    },
    {
      id: 'result',
      header: withKeep ? (report.summary.keep?.label ?? 'You keep') : 'Net profit',
      align: 'end',
      cell: (row) => <Result amount={row.keep ?? row.netProfit} />,
    },
  ];
  return (
    <Section title="By marketplace" detail="Your own totals on each marketplace you sold on.">
      {report.marketplaces.length === 0 ? (
        <p className="sales-note">No sales in this period yet.</p>
      ) : (
        <DataTable
          caption="Your totals by marketplace"
          columns={columns}
          rows={report.marketplaces}
          rowKey={(row) => row.marketplace}
        />
      )}
    </Section>
  );
}

function groupDetails(group: ProfitGroup): string {
  const parts = [plural(group.itemsSold, 'sold', 'sold')];
  if (group.roiBasisPoints !== undefined) parts.push(`${roi(group.roiBasisPoints)} ROI`);
  if (group.averageDaysToSell !== undefined) {
    parts.push(`${plural(group.averageDaysToSell, 'day', 'days')} to sell`);
  }
  return parts.join(' · ');
}

function GroupTable({
  caption,
  groups,
  name,
}: {
  readonly caption: string;
  readonly groups: readonly ProfitGroup[];
  readonly name: (key: string) => string;
}) {
  const columns: TableColumn<ProfitGroup>[] = [
    { id: 'key', header: caption, rowHeader: true, cell: (group) => name(group.key) },
    { id: 'details', header: 'Sold', cell: groupDetails },
    {
      id: 'profit',
      header: 'Net profit',
      align: 'end',
      cell: (group) => <Result amount={group.netProfit} />,
    },
  ];
  return (
    <DataTable caption={caption} columns={columns} rows={groups} rowKey={(group) => group.key} />
  );
}

/** The best brands or categories, and the worst below, in the server's ranking. */
function Ranking({
  title,
  ranking,
  empty,
  name = (key) => key,
}: {
  readonly title: string;
  readonly ranking: ProfitRanking;
  readonly empty: string;
  /** How a group's key reads; a brand reads as sent. */
  readonly name?: (key: string) => string;
}) {
  return (
    <Section title={title} detail="Ranked by net profit.">
      {ranking.best.length === 0 && ranking.worst.length === 0 ? (
        <p className="sales-note">{empty}</p>
      ) : (
        <Stack gap="md">
          {ranking.best.length === 0 ? null : (
            <GroupTable caption={`Best ${title.toLowerCase()}`} groups={ranking.best} name={name} />
          )}
          {ranking.worst.length === 0 ? null : (
            <GroupTable
              caption={`Worst ${title.toLowerCase()}`}
              groups={ranking.worst}
              name={name}
            />
          )}
        </Stack>
      )}
    </Section>
  );
}

function DeadStockSection({ deadStock }: { readonly deadStock: DeadStock }) {
  const tiles = [
    ['Over 60 days', deadStock.over60Days],
    ['Over 90 days', deadStock.over90Days],
  ] as const;
  const columns: TableColumn<DeadStockItem>[] = [
    { id: 'item', header: 'Oldest', rowHeader: true, cell: itemName },
    {
      id: 'code',
      header: 'Code',
      cell: (item) => (item.title === undefined ? '' : (item.clientCode ?? '')),
    },
    { id: 'age', header: 'Age', align: 'end', cell: (item) => `${String(item.ageDays)} days` },
    {
      id: 'cost',
      header: 'Cost',
      align: 'end',
      cell: (item) => (item.cost === undefined ? 'No cost' : <Money amount={item.cost} />),
    },
  ];
  return (
    <Section title="Dead stock" detail="Unsold items by how long you've had them, as of today.">
      <Stack gap="md">
        {deadStock.over60Days.itemCount === 0 ? (
          <p className="sales-note">Nothing has sat unsold for over 60 days.</p>
        ) : (
          <div className="sales-stats">
            {tiles.map(([label, bucket]) => (
              <Card key={label} variant="flat">
                <p className="sales-plain ds-type-subheadline ds-text-secondary">{label}</p>
                <p className="sales-plain ds-type-number">
                  {plural(bucket.itemCount, 'item', 'items')}
                </p>
                <p className="sales-plain sales-quiet-line">
                  <Money amount={bucket.cost} size="inherit" /> tied up
                </p>
                {bucket.missingCostCount === 0 ? null : (
                  <p className="sales-plain sales-quiet-line">{`${String(bucket.missingCostCount)} without a cost`}</p>
                )}
              </Card>
            ))}
          </div>
        )}
        {deadStock.oldest.length === 0 ? null : (
          <DataTable
            caption="The oldest unsold items"
            columns={columns}
            rows={deadStock.oldest}
            rowKey={(item) => item.itemId}
          />
        )}
      </Stack>
    </Section>
  );
}

function Report({ report }: { readonly report: ProfitReport }) {
  const { summary } = report;
  return (
    <Stack gap="lg">
      {summary.missingCostCount === 0 ? null : (
        <Banner
          tone="warning"
          title={
            summary.missingCostCount === 1
              ? '1 sold item has no cost'
              : `${String(summary.missingCostCount)} sold items have no cost`
          }
        >
          Their cost counts as $0, so the profit is higher than it really is. Add the cost on each
          item.
        </Banner>
      )}
      <div className="sales-columns">
        <SummaryCard summary={summary} />
        <Stack gap="sm">
          <Stats summary={summary} />
          {report.wholeShopNote === undefined ? null : (
            <p className="sales-note">{report.wholeShopNote}</p>
          )}
        </Stack>
      </div>
      <OverTime report={report} />
      <Marketplaces report={report} />
      <Ranking
        title="Brands"
        ranking={report.brands}
        empty="Add brands to your items to see which ones earn the most."
      />
      <Ranking
        title="Categories"
        ranking={report.categories}
        empty="Add categories to your items to see which ones earn the most."
        name={categoryName}
      />
      <DeadStockSection deadStock={report.deadStock} />
    </Stack>
  );
}

export function ProfitPage() {
  const api = useApi();
  const [period, setPeriod] = useState<Period>(() => currentPeriod('month'));
  const days = periodDays(period);
  const timeZone = sellerTimeZone();
  const report = useQuery({
    queryKey: ['sales', 'profit', days.from, days.to, timeZone],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/profit', { params: { query: { ...days, timeZone } }, signal })),
  });
  const rangeWord = period.range;

  return (
    <Page title="Profit" back={{ to: '/sales', label: 'Sales' }}>
      <Stack gap="sm">
        <ChoiceChips
          label="Period"
          hideLabel
          options={RANGES}
          value={period.range}
          onChange={(range) => {
            setPeriod(currentPeriod(range));
          }}
        />
        <div className="sales-stepper">
          <IconButton
            icon="back"
            label={`Previous ${rangeWord}`}
            variant="outlined"
            onClick={() => {
              setPeriod(stepPeriod(period, -1));
            }}
          />
          <p className="sales-stepper-label" aria-live="polite">
            {periodTitle(period)}
          </p>
          <IconButton
            icon="chevronRight"
            label={`Next ${rangeWord}`}
            variant="outlined"
            disabled={isLatest(period)}
            onClick={() => {
              setPeriod(stepPeriod(period, 1));
            }}
          />
        </div>
      </Stack>
      {report.isPending ? (
        <LoadingState label="Loading profit" shape="cards" />
      ) : report.isError ? (
        <ErrorState problem={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <Report report={report.data} />
      )}
    </Page>
  );
}
