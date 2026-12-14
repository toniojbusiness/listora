// "Export for taxes": the three spreadsheets as downloads. The server writes each file (its
// text, its row count, and its name); the page hands it to the browser's Downloads under that
// name, cleaned (`saveFile`). Nothing of a file is kept in the page afterwards.
import { useMutation } from '@tanstack/react-query';

import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Banner, Button, Card, List, ListRow, Section, Stack } from '../../design/index.ts';
import { cleanFileName, saveFile } from '../../frame/download.ts';
import { sellerTimeZone } from '../sales/words.ts';
import { exportDone, type CsvExport } from './words.ts';

const FALLBACK_NAME = 'listora-export.csv';

function ExportRow({
  title,
  subtitle,
  load,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly load: () => Promise<CsvExport>;
}) {
  const download = useMutation({
    mutationFn: async () => {
      const file = await load();
      // The name she is told is the name the file was saved under: the server's, cleaned.
      const name = cleanFileName(file.fileName, FALLBACK_NAME);
      saveFile(new Blob([file.content], { type: 'text/csv;charset=utf-8' }), name, FALLBACK_NAME);
      return { name, rowCount: file.rowCount };
    },
  });
  const failed = download.isError ? problemWords(download.error) : undefined;
  return (
    <ListRow
      title={title}
      subtitle={
        <Stack gap="xs">
          <span>{subtitle}</span>
          {download.isSuccess ? (
            <span role="status">
              {`Downloaded ${exportDone(download.data.name, download.data.rowCount)}`}
            </span>
          ) : null}
          {failed === undefined ? null : (
            <Banner tone="danger" title={`Couldn't download ${title}`}>
              {[failed.message, failed.advice].filter(Boolean).join(' ')}
            </Banner>
          )}
        </Stack>
      }
      trailing={
        <Button
          icon="download"
          loading={download.isPending}
          aria-label={`${failed === undefined ? 'Download' : 'Try again:'} ${title}`}
          onClick={() => {
            download.mutate();
          }}
        >
          {failed === undefined ? 'Download' : 'Try again'}
        </Button>
      }
    />
  );
}

export function ExportSection({
  year,
  hasClients,
}: {
  readonly year: number;
  /** A seller with clients gets the client's share and what she keeps in the sales file. */
  readonly hasClients: boolean;
}) {
  const api = useApi();
  const timeZone = sellerTimeZone();
  return (
    <Section title="Export for taxes" detail="CSV files for a spreadsheet or your accountant">
      <Card variant="flat" padding="none">
        {/* A year's rows are their own: a download's line never outlives the year it was for. */}
        <List label="Spreadsheets to download" key={year}>
          <ExportRow
            title={`Sales in ${String(year)}`}
            subtitle={
              hasClients
                ? "Each item sold: price, fees, shipping, cost, the client's share, and what you keep"
                : 'Each item sold: price, fees, shipping, cost, and profit'
            }
            load={async () =>
              unwrap(
                await api.GET('/v1/reports/sales-export', {
                  params: { query: { year, timeZone } },
                }),
              )
            }
          />
          <ExportRow
            title={`Expenses in ${String(year)}`}
            subtitle="Each expense: day, category, miles and their deduction, and amount"
            load={async () =>
              unwrap(await api.GET('/v1/reports/expenses-export', { params: { query: { year } } }))
            }
          />
          <ExportRow
            title="Inventory today"
            subtitle="Each item: status, purchase, cost, and price"
            load={async () =>
              unwrap(
                await api.GET('/v1/reports/inventory-export', { params: { query: { timeZone } } }),
              )
            }
          />
        </List>
      </Card>
      <p className="sales-note">
        A downloaded file stays in this computer&apos;s Downloads folder until you delete it.
      </p>
    </Section>
  );
}
