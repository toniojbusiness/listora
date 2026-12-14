// The split on a sale's page: each client's item of the sale with what was left after fees and
// shipping, the client's share, and the seller's. While the fees are an estimate it says so and
// takes the payout the site showed; once a line is on a paid statement it shows as it was paid.
// A sale with no client's item draws nothing.
//
// The sales feature draws this on a sale's page (the iPad's `saleSplit` slot):
//
//     <SaleSplitSection saleId={sale.id} />
import { useState } from 'react';

import {
  Banner,
  Button,
  Card,
  CodeChip,
  Fact,
  Facts,
  Money,
  Section,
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
  const split = useSaleSplit(saleId).data;
  const [typing, setTyping] = useState(false);
  const [formKey, setFormKey] = useState(0);

  // A sale with no client's item, or one still loading, shows no split: the sale's own page
  // says what failed to load.
  const first = split?.lines[0];
  if (split === undefined || first === undefined) return null;

  const site = marketplaceName(first.marketplace);
  const type = (): void => {
    setFormKey((key) => key + 1);
    setTyping(true);
  };

  return (
    <Section
      title="Split with your client"
      detail="The profit above is the whole sale's. Fees and shipping come off first, then this is each side's share."
    >
      <Card>
        <Stack gap="sm">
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
    </Section>
  );
}
