// Reports, as the iPad's: a year's totals (led, for a seller with clients, by what she keeps in
// the server's words), each month with a sale, her own totals on each marketplace (the server's
// fixed order, never ranked), the year's expenses, and the three spreadsheets. A number the
// server could not compute reliably is shown as not known, with why; none is worked out here.
// Adding an expense and setting the mileage rate stay on the iPad: this page reads.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Card,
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
import { Deducted, KeepFigure, KeepParts, keepTitle, Result } from '../sales/amounts.tsx';
import { marketplaceName, monthName, plural, salesCounts } from '../sales/words.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { ExportSection } from './ExportSection.tsx';
import {
  costNote,
  feesNote,
  mileageDetail,
  NOT_KNOWN,
  PROFIT_NOTE,
  rowResult,
  type ReportTotals,
  type YearReport,
} from './words.ts';

const FIRST_YEAR = 2000;

/** The year's totals: the figure to lead with, then the lines that make it. */
function YearTotals({ year, totals }: { readonly year: number; readonly totals: ReportTotals }) {
  const { keep } = totals;
  return (
    <Card padding="lg">
      <Stack gap="sm">
        <div>
          <p className="sales-eyebrow">
            {`${String(year)} ${keep === undefined ? 'revenue' : keepTitle(keep).toLowerCase()}`}
          </p>
          {keep === undefined ? (
            <p className="sales-figure">
              <Money amount={totals.revenue} size="priceLarge" />
            </p>
          ) : (
            <KeepFigure keep={keep} />
          )}
          <p className="sales-note">{salesCounts(totals.salesCount, totals.itemsSold)}</p>
        </div>
        <Facts layout="split">
          {keep === undefined ? null : (
            <Fact label="Revenue" rule>
              <Money amount={totals.revenue} />
            </Fact>
          )}
          <Fact
            label="Fees"
            rule={keep === undefined}
            {...(totals.fees === undefined ? { note: feesNote(totals) } : {})}
          >
            {totals.fees === undefined ? NOT_KNOWN : <Deducted amount={totals.fees} />}
          </Fact>
          <Fact label="Shipping">
            <Deducted amount={totals.shipping} />
          </Fact>
          <Fact
            label="Cost of goods"
            {...(totals.costOfGoods === undefined ? { note: costNote(totals) } : {})}
          >
            {totals.costOfGoods === undefined ? (
              NOT_KNOWN
            ) : (
              <Deducted amount={totals.costOfGoods} />
            )}
          </Fact>
          {keep === undefined ? (
            <Fact
              label="Profit"
              rule
              {...(totals.netProfit === undefined ? { note: PROFIT_NOTE } : {})}
            >
              {totals.netProfit === undefined ? (
                NOT_KNOWN
              ) : (
                <Result amount={totals.netProfit} size="price" />
              )}
            </Fact>
          ) : null}
        </Facts>
        {keep === undefined ? null : <KeepParts keep={keep} />}
      </Stack>
    </Card>
  );
}

interface TotalsRow {
  readonly key: string;
  readonly name: string;
  readonly totals: ReportTotals;
}

/** Months or marketplaces as a table, read across: the counts, the revenue, and the result. */
function TotalsTable({
  caption,
  heading,
  rows,
  resultHeading,
}: {
  readonly caption: string;
  readonly heading: string;
  readonly rows: readonly TotalsRow[];
  readonly resultHeading: string;
}) {
  const columns: TableColumn<TotalsRow>[] = [
    { id: 'name', header: heading, rowHeader: true, cell: (row) => row.name },
    {
      id: 'sales',
      header: 'Sales',
      cell: (row) => (
        <span className="sales-amount">
          {salesCounts(row.totals.salesCount, row.totals.itemsSold)}
        </span>
      ),
    },
    {
      id: 'revenue',
      header: 'Revenue',
      align: 'end',
      cell: (row) => <Money amount={row.totals.revenue} />,
    },
    { id: 'result', header: resultHeading, align: 'end', cell: (row) => rowResult(row.totals) },
  ];
  return <DataTable caption={caption} columns={columns} rows={rows} rowKey={(row) => row.key} />;
}

function Expenses({ report }: { readonly report: YearReport }) {
  const { expenses } = report;
  return (
    <Section title="Expenses" detail="Miles and sourcing spend, for your taxes">
      <Card>
        <Facts layout="split">
          <Fact label="Mileage" note={mileageDetail(expenses.mileage)}>
            {expenses.mileage.deduction === undefined ? (
              NOT_KNOWN
            ) : (
              <Money amount={expenses.mileage.deduction} />
            )}
          </Fact>
          {expenses.categories.map((category) => (
            <Fact
              key={category.category}
              label={category.category}
              note={plural(category.count, 'expense', 'expenses')}
            >
              <Money amount={category.spent} />
            </Fact>
          ))}
          <Fact
            label="Total expenses"
            rule
            {...(expenses.total === undefined
              ? { note: 'Shown once the year has a mileage rate' }
              : {})}
          >
            {expenses.total === undefined ? (
              NOT_KNOWN
            ) : (
              <Money amount={expenses.total} size="price" />
            )}
          </Fact>
          {report.netAfterExpenses === undefined ? null : (
            // For a seller with clients the expenses come off what she keeps.
            <Fact label={`${report.total.keep?.label ?? 'Profit'} after expenses`}>
              <Result amount={report.netAfterExpenses} size="price" />
            </Fact>
          )}
        </Facts>
      </Card>
      <p className="sales-note">Add an expense or set the mileage rate on your iPad.</p>
    </Section>
  );
}

function Year({ report }: { readonly report: YearReport }) {
  const resultHeading = report.total.keep?.label ?? 'Profit';
  const months = report.months
    .filter((month) => month.totals.itemsSold > 0)
    .map((month) => ({ key: month.month, name: monthName(month.month), totals: month.totals }));
  const marketplaces = report.marketplaces.map((row) => ({
    key: row.marketplace,
    name: marketplaceName(row.marketplace),
    totals: row.totals,
  }));
  return (
    <div className="sales-columns">
      <Stack gap="lg">
        <YearTotals year={report.year} totals={report.total} />
        <Expenses report={report} />
      </Stack>
      <Stack gap="lg">
        {report.total.itemsSold === 0 ? (
          <p className="sales-note">{`No sales in ${String(report.year)}.`}</p>
        ) : (
          <>
            <Section title="By month">
              <TotalsTable
                caption={`${String(report.year)} by month`}
                heading="Month"
                rows={months}
                resultHeading={resultHeading}
              />
            </Section>
            <Section title="By marketplace">
              <TotalsTable
                caption={`${String(report.year)} by marketplace`}
                heading="Marketplace"
                rows={marketplaces}
                resultHeading={resultHeading}
              />
            </Section>
          </>
        )}
        <ExportSection year={report.year} hasClients={report.total.keep !== undefined} />
      </Stack>
    </div>
  );
}

export function ReportsPage() {
  const api = useApi();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const timeZone = sellerTimeZone();
  const report = useQuery({
    queryKey: ['reports', 'year', year, timeZone],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/reports/year', { params: { query: { year, timeZone } }, signal })),
  });

  return (
    <Page title="Reports">
      <div className="sales-stepper">
        <IconButton
          icon="back"
          label="Previous year"
          variant="outlined"
          disabled={year <= FIRST_YEAR}
          onClick={() => {
            setYear(year - 1);
          }}
        />
        <p className="sales-stepper-label" aria-live="polite">
          {String(year)}
        </p>
        <IconButton
          icon="chevronRight"
          label="Next year"
          variant="outlined"
          disabled={year >= thisYear}
          onClick={() => {
            setYear(year + 1);
          }}
        />
      </div>
      {report.isPending ? (
        <LoadingState label="Loading reports" shape="cards" />
      ) : report.isError ? (
        <ErrorState problem={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <Year report={report.data} />
      )}
    </Page>
  );
}
