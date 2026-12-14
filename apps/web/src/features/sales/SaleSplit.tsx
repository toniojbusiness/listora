// The split of a sale's client items, as the iPad's `SaleSplitSection`: what was left after
// fees and shipping, the client's share with its rate and code, and her share. Every amount is
// the server's (`getSaleSplit`); this section reads. Typing the payout a site showed is Money's,
// which the banner links to.
import { useQuery } from '@tanstack/react-query';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  ButtonLink,
  Card,
  ErrorState,
  Fact,
  Facts,
  LoadingState,
  Money,
  Section,
  Stack,
  StatusBadge,
} from '../../design/index.ts';
import { Result } from './amounts.tsx';
import {
  calendarDay,
  itemName,
  marketplaceName,
  monthName,
  percent,
  sellerTimeZone,
  type ConsignmentLine,
  type Sale,
} from './words.ts';

function SplitLine({
  line,
  showsItem,
}: {
  readonly line: ConsignmentLine;
  /** True for a bundle, where each item is named. */
  readonly showsItem: boolean;
}) {
  const isReturn = line.kind === 'return';
  // A basis this build does not know is treated as not final, as the contract says.
  const estimated = line.basis !== 'marketplace' && line.basis !== 'entered';
  const name = itemName(line);
  return (
    <Stack gap="sm">
      {showsItem || isReturn ? (
        <h3 className="ds-type-headline">{isReturn ? `Returned: ${name}` : name}</h3>
      ) : null}
      <Facts layout="split">
        <Fact label={isReturn ? 'Taken back from what was shared' : 'Left after fees and shipping'}>
          <Money amount={line.net} />
        </Fact>
        <Fact
          label={`Client's share (${percent(line.clientShareBasisPoints)})`}
          {...(line.clientCode === undefined ? {} : { note: line.clientCode })}
        >
          <Money amount={line.clientShare} />
        </Fact>
        <Fact
          label={estimated && line.paidWith === undefined ? 'Your share (estimated)' : 'Your share'}
        >
          <Result amount={line.sellerShare} size="price" />
        </Fact>
      </Facts>
      {line.paidWith === undefined ? null : (
        <div>
          <StatusBadge
            status={{
              tone: 'success',
              label: `Paid ${calendarDay(line.paidWith.paidOn)} with ${monthName(line.paidWith.month)}'s statement`,
            }}
          />
        </div>
      )}
    </Stack>
  );
}

/** Drawn only for a sale with a client's item; a sale with no split line shows nothing. */
export function SaleSplitSection({ sale }: { readonly sale: Sale }) {
  const api = useApi();
  const split = useQuery({
    queryKey: ['sales', 'split', sale.id, sale.updatedAt],
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/consignment/sales/{saleId}/split', {
          params: { path: { saleId: sale.id }, query: { timeZone: sellerTimeZone() } },
          signal,
        }),
      ),
  });

  if (split.isPending) {
    return (
      <Section title="Split with your client">
        <LoadingState label="Loading the split" shape="cards" count={1} />
      </Section>
    );
  }
  if (split.isError) {
    return (
      <Section title="Split with your client">
        <ErrorState problem={split.error} onRetry={() => void split.refetch()} />
      </Section>
    );
  }
  const { lines, sitePayout, sitePayoutNeeded, sitePayoutAllowed } = split.data;
  if (lines.length === 0) return null;
  const site = marketplaceName(lines[0]?.marketplace ?? sale.marketplace);
  return (
    <Section
      title="Split with your client"
      detail="The profit above is the whole sale's. Fees and shipping come off first, then this is each side's share."
    >
      <Stack gap="sm">
        {sitePayoutNeeded ? (
          <Banner
            tone="warning"
            title={`Estimated until you type ${site}'s payout`}
            {...(sitePayoutAllowed
              ? { action: <ButtonLink to="/money">Type it in Money</ButtonLink> }
              : {})}
          >
            {`These shares use Listora's estimate of the fees. Type the payout ${site} showed for this order to make them final.`}
          </Banner>
        ) : null}
        <Card>
          <Stack gap="md">
            {lines.map((line, index) => (
              <SplitLine
                key={`${String(index)} ${line.itemId ?? ''} ${line.kind}`}
                line={line}
                showsItem={lines.length > 1}
              />
            ))}
            {sitePayout === undefined ? null : (
              <Facts layout="split">
                <Fact label="Payout you typed" rule>
                  <Money amount={sitePayout} />
                </Fact>
              </Facts>
            )}
          </Stack>
        </Card>
      </Stack>
    </Section>
  );
}
