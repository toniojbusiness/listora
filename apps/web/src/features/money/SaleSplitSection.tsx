// The split on a sale's page: each client's item of the sale with what was left after fees and
// shipping, the client's share, and the seller's. While the fees are an estimate it says so and
// takes the payout the site showed; once a line is on a paid statement it shows as it was paid.
// A sale with no client's item says there is nothing to split.
//
// It is the `split` section of a sale's page (`saleSections` in feature.ts): the sales feature
// draws the heading and this draws what is under it, as the iPad's `saleSplit` slot.
import { useState } from 'react';

import { problemWords } from '../../api/problem.ts';

import {
  Banner,
  Button,
  Card,
  CodeChip,
  Fact,
  Facts,
  Money,
  Skeleton,
  Stack,
  StatusBadge,
} from '../../design/index.ts';
import { SitePayoutDialog } from './dialogs.tsx';
import { useSaleSplit } from './queries.ts';
import {
  isEstimated,
  isReturn,
  lineName,
  marketplaceName,
  paidWithText,
  rateText,
  type ConsignmentLine,
} from './words.ts';

import './money.css';

/** One client's item of the sale: what was left to share, the client's share, and the seller's. */
function SplitLine({
  line,
  showsItem,
}: {
  readonly line: ConsignmentLine;
  /** True for a bundle, where each item is named. */
  readonly showsItem: boolean;
}) {
  const returned = isReturn(line);
  return (
    <li className="money-line">
      {showsItem || returned ? (
        <p className="money-line-name">
          {returned ? `Returned: ${lineName(line)}` : lineName(line)}
        </p>
      ) : null}
      <Facts layout="split">
        <Fact label={returned ? 'Taken back from what was shared' : 'Left after fees and shipping'}>
          <Money amount={line.net} />
        </Fact>
        <Fact label={`Client's share (${rateText(line.clientShareBasisPoints)})`}>
          <Money amount={line.clientShare} />
          {line.clientCode === undefined ? null : <CodeChip code={line.clientCode} color={null} />}
        </Fact>
        <Fact
          label={
            isEstimated(line) && line.paidWith === undefined
              ? 'Your share (estimated)'
              : 'Your share'
          }
          rule
        >
          <Money amount={line.sellerShare} size="price" />
        </Fact>
      </Facts>
      {line.paidWith === undefined ? null : (
        <div className="money-line-marks">
          <StatusBadge status={{ label: paidWithText(line.paidWith), tone: 'success' }} />
        </div>
      )}
    </li>
  );
}

export function SaleSplitSection({ saleId }: { readonly saleId: string }) {
  const query = useSaleSplit(saleId);
  const [typing, setTyping] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const split = query.data;
  if (split === undefined) {
    return (
      <Card>
        {query.isError ? (
          <Stack gap="sm">
            <p className="money-words" role="alert">
              {problemWords(query.error).message}
            </p>
            <div>
              <Button
                onClick={() => {
                  void query.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          </Stack>
        ) : (
          <div role="status" aria-label="Loading the split">
            <Skeleton width="long" />
          </div>
        )}
      </Card>
    );
  }

  const first = split.lines[0];
  if (first === undefined) {
    // The sales page draws this section's heading for every sale, so one with no split says so.
    return (
      <p className="money-words">
        Nothing to split: this sale has no client&apos;s item, or it was canceled or returned before
        it was paid out.
      </p>
    );
  }

  const site = marketplaceName(first.marketplace);
  const type = (): void => {
    setFormKey((key) => key + 1);
    setTyping(true);
  };

  return (
    <>
      <Card>
        <Stack gap="sm">
          <p className="money-note">
            The sale&apos;s profit is the whole sale&apos;s. Fees and shipping come off first, then
            this is each side&apos;s share.
          </p>
          {split.sitePayoutNeeded ? (
            <Banner
              tone="warning"
              title={`Estimated until you type ${site}'s payout`}
              action={
                split.sitePayoutAllowed ? (
                  <Button icon="payout" onClick={type}>
                    Type the payout
                  </Button>
                ) : undefined
              }
            >
              {`These shares use Listora's estimate of the fees. Type the payout ${site} showed for this order to make them final.`}
            </Banner>
          ) : null}
          <ul className="money-lines">
            {split.lines.map((line, index) => (
              // A line has no id of its own; its place in the split is its key.
              <SplitLine key={index} line={line} showsItem={split.lines.length > 1} />
            ))}
          </ul>
          {split.sitePayout === undefined ? null : (
            <Facts layout="split">
              <Fact label="Payout you typed" rule>
                <Money amount={split.sitePayout} />
                {split.sitePayoutAllowed ? (
                  <Button variant="tertiary" onClick={type}>
                    Change
                  </Button>
                ) : null}
              </Fact>
            </Facts>
          )}
        </Stack>
      </Card>
      <SitePayoutDialog
        key={formKey}
        open={typing}
        onClose={() => {
          setTyping(false);
        }}
        saleId={saleId}
        site={site}
        currency={first.salePrice.currency}
        current={split.sitePayout}
        clearable
      />
    </>
  );
}
