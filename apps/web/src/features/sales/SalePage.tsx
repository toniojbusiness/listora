// One sale, as the iPad's sale screen: what sold, where, and for how much; each fee (estimated
// until the marketplace reports it); the payout and the profit; what other features hand over
// for a sale (Money's split of a client's item);
// and the delist on every other marketplace, exactly as the server words it. Edit corrects the
// sale's figures in Listora (`SaleEditDialog`). It leads with packing and shipping: what to pull,
// where the order stands, and its buttons. Confirming, canceling, a return, and putting an item
// back for sale stay on the iPad.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
  ButtonLink,
  Card,
  ErrorState,
  Fact,
  Facts,
  List,
  ListRow,
  LoadingState,
  Money,
  Page,
  Row,
  Section,
  Stack,
  StatusBadge,
  Thumbnail,
} from '../../design/index.ts';
import { ExternalLink } from '../../frame/ExternalLink.tsx';
import { OrderButtons } from '../../frame/orders/OrderButtons.tsx';
import { whereToFind } from '../../frame/orders/order-words.ts';
import { RetryButton } from '../../frame/orders/RetryButton.tsx';
import { Deducted, Result } from './amounts.tsx';
import { canEdit, feeNote, figuresNote, historyOf } from './correction.ts';
import { SaleEditDialog } from './SaleEditDialog.tsx';
import { SaleSections } from './SaleSections.tsx';
import {
  day,
  feeLabel,
  hasClientItem,
  isUndone,
  itemName,
  marketplaceName,
  roi,
  saleStatus,
  saleTitle,
  timestamp,
  type Sale,
} from './words.ts';

const BACK = { to: '/sales', label: 'Sales' } as const;

/** What to pull, where the order stands, and the buttons that move it on or take a step back. */
function OrderSection({ sale }: { readonly sale: Sale }) {
  const { fulfillment } = sale;
  if (fulfillment === undefined) return null;
  return (
    <Section title="Order">
      <Card>
        <Stack gap="md">
          <Row gap="sm">
            <StatusBadge status={fulfillment.statusDisplay} />
            {sale.shipBy === undefined || fulfillment.stage === 'completed' ? null : (
              <span className="sales-quiet-line">{`Ship by ${day(sale.shipBy)}`}</span>
            )}
          </Row>
          <Facts layout="split">
            {sale.items.map((item) => (
              <Fact key={item.itemId} label={itemName(item)}>
                {whereToFind({
                  sku: item.sku,
                  ...(item.clientCode === undefined ? {} : { clientCode: item.clientCode }),
                  ...(item.storageLocation === undefined
                    ? {}
                    : { location: { code: item.storageLocation.code } }),
                })}
              </Fact>
            ))}
          </Facts>
          <OrderButtons saleId={sale.id} name={saleTitle(sale)} fulfillment={fulfillment} />
        </Stack>
      </Card>
    </Section>
  );
}

/** The other marketplaces' delists, each in the server's own words. */
function DelistSection({ sale }: { readonly sale: Sale }) {
  return (
    <>
      {sale.delistRuns.map((run) => (
        <Section key={run.id} title="Other shops" detail={run.statusDisplay.label}>
          <Card>
            {run.results.length === 0 ? (
              <p className="sales-plain ds-type-body">It wasn&apos;t listed anywhere else.</p>
            ) : (
              <Facts layout="split">
                {run.results.map((result) => (
                  <Fact key={result.listingId} label={marketplaceName(result.marketplace)}>
                    <Row gap="sm">
                      <StatusBadge status={result.statusDisplay} showDetail />
                      {result.state === 'failed' ? (
                        <RetryButton
                          operationId={result.operationId}
                          about={`${saleTitle(sale)} on ${marketplaceName(result.marketplace)}`}
                        />
                      ) : null}
                    </Row>
                  </Fact>
                ))}
              </Facts>
            )}
          </Card>
        </Section>
      ))}
    </>
  );
}

function ProfitRow({ sale, split }: { readonly sale: Sale; readonly split: boolean }) {
  if (isUndone(sale.status)) {
    return (
      <p className="sales-note">{`No profit: the sale was ${saleStatus(sale.status).label.toLowerCase()}.`}</p>
    );
  }
  if (sale.profit === undefined) {
    // A client's item has no cost of hers to add: Money's split says what each side gets.
    return split ? null : (
      <p className="sales-note">
        {sale.cost === undefined
          ? "Add the item's cost to see the profit."
          : 'The profit shows here once the fees are known.'}
      </p>
    );
  }
  const label = split ? 'Profit before the split' : 'Profit';
  return (
    <Facts layout="split">
      <Fact
        label={sale.feesEstimated === true ? `${label} (estimated)` : label}
        rule
        {...(sale.roiBasisPoints === undefined ? {} : { note: `${roi(sale.roiBasisPoints)} ROI` })}
      >
        <Result amount={sale.profit} size="price" />
      </Fact>
    </Facts>
  );
}

/** Each fee, the payout, and the profit, in the order the money moves. */
function MoneySection({ sale }: { readonly sale: Sale }) {
  const site = marketplaceName(sale.marketplace);
  const estimated = sale.feesEstimated === true;
  // Whose the figures are: the shop's, or the ones she corrected.
  const whose = figuresNote(sale);
  return (
    <Section
      title="Fees and profit"
      {...(estimated
        ? {
            detail: `Fees are estimated from ${site}'s published fees until it reports them.`,
          }
        : {})}
    >
      <Card>
        <Stack gap="sm">
          <Facts layout="split">
            <Fact label="Sale price">
              <Money amount={sale.salePrice} />
            </Fact>
            {sale.shippingCharged === undefined || sale.shippingCharged.amountCents === 0 ? null : (
              <Fact label="Shipping paid by buyer">
                <Money amount={sale.shippingCharged} />
              </Fact>
            )}
            {(sale.fees ?? []).map((fee, index) => (
              <Fact
                key={`${String(index)} ${fee.type}`}
                label={feeLabel(fee)}
                note={feeNote(fee, sale)}
              >
                <Deducted amount={fee.amount} />
              </Fact>
            ))}
            {sale.netProceeds === undefined ? null : (
              <Fact label={estimated ? 'Payout (estimated)' : 'Payout'} rule>
                <Money amount={sale.netProceeds} />
              </Fact>
            )}
            {sale.shippingCost === undefined ? null : (
              <Fact label="Shipping label">
                <Deducted amount={sale.shippingCost} />
              </Fact>
            )}
            {sale.cost === undefined ? null : (
              <Fact label="Cost">
                <Deducted amount={sale.cost} />
              </Fact>
            )}
          </Facts>
          <ProfitRow sale={sale} split={hasClientItem(sale)} />
          {whose === undefined ? null : <p className="sales-note">{whose}</p>}
        </Stack>
      </Card>
    </Section>
  );
}

/** A bundle's items, each with its price and its own profit. */
function ItemsSection({ sale }: { readonly sale: Sale }) {
  return (
    <Section title="Items" detail="Shipping and order fees are split by each item's price.">
      <Card variant="flat">
        <List label="Items of this sale">
          {sale.items.map((item) => (
            <ListRow
              key={item.itemId}
              title={itemName(item)}
              to={`/items/${encodeURIComponent(item.itemId)}`}
              leading={<Thumbnail src={item.thumbnailUrl} size="small" />}
              {...(item.clientCode === undefined ? {} : { subtitle: item.clientCode })}
              trailing={
                <>
                  <Money amount={item.salePrice} />
                  {item.profit === undefined || isUndone(sale.status) ? null : (
                    <span className="sales-quiet-line">
                      Profit <Money amount={item.profit} size="inherit" />
                    </span>
                  )}
                </>
              }
            />
          ))}
        </List>
      </Card>
    </Section>
  );
}

/** An item of the order had already sold: the steps to cancel one of the two, as the server wrote them. */
function DoubleSaleBanners({ sale }: { readonly sale: Sale }) {
  return (
    <>
      {sale.doubleSales.map((double) => (
        <Banner
          key={double.taskId}
          tone="warning"
          title={double.title}
          action={
            <ExternalLink href={double.cancelUrl}>
              {`Open ${marketplaceName(double.marketplace)}`}
            </ExternalLink>
          }
        >
          <ol className="sales-steps">
            {double.steps.map((step, index) => (
              <li key={`${String(index)} ${step}`}>{step}</li>
            ))}
          </ol>
        </Banner>
      ))}
    </>
  );
}

/** When each thing happened to the sale. */
function DatesSection({ sale }: { readonly sale: Sale }) {
  const moments: readonly (readonly [string, string | undefined])[] = [
    ['Sold', sale.soldAt],
    ['Ship by', sale.shipBy],
    ['Confirmed', sale.confirmedAt],
    ['Shipped', sale.shippedAt],
    ['Canceled', sale.canceledAt],
    ['Returned', sale.returnedAt],
  ];
  const [only] = sale.items;
  return (
    <Section
      title="Dates"
      {...(sale.items.length === 1 && only !== undefined
        ? {
            action: (
              <ButtonLink to={`/items/${encodeURIComponent(only.itemId)}`} variant="tertiary">
                Open the item
              </ButtonLink>
            ),
          }
        : {})}
    >
      <Card>
        <Facts layout="split">
          {sale.externalOrderId === undefined ? null : (
            <Fact label="Order number">{sale.externalOrderId}</Fact>
          )}
          {moments.map(([label, moment]) =>
            moment === undefined ? null : (
              <Fact key={label} label={label}>
                {timestamp(moment)}
              </Fact>
            ),
          )}
        </Facts>
      </Card>
    </Section>
  );
}

/**
 * The sale's history, once she corrected one of its figures: each change in the server's
 * words (what it was, what it is now) and when, newest first. Asked for only then.
 */
function HistorySection({ sale }: { readonly sale: Sale }) {
  const api = useApi();
  const corrected = (sale.correctedFigures ?? []).length > 0;
  const explanation = useQuery({
    queryKey: ['sales', 'sale', sale.id, 'explanation'],
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/sales/{saleId}/explanation', {
          params: { path: { saleId: sale.id } },
          signal,
        }),
      ),
    enabled: corrected,
  });
  if (!corrected || explanation.isPending) return null;
  if (explanation.isError) {
    return (
      <Section title="History">
        <ErrorState problem={explanation.error} onRetry={() => void explanation.refetch()} />
      </Section>
    );
  }
  const entries = historyOf(explanation.data, sale);
  if (entries.length === 0) return null;
  return (
    <Section title="History" detail="What changed on this sale in Listora, newest first.">
      <Card>
        <ul className="sales-history">
          {entries.map((entry) => (
            <li key={entry.id}>
              <span>{entry.title}</span>
              <span className="sales-quiet-line">{timestamp(entry.at)}</span>
            </li>
          ))}
        </ul>
      </Card>
    </Section>
  );
}

export function SalePage() {
  const api = useApi();
  const { saleId = '' } = useParams();
  const sale = useQuery({
    queryKey: ['sales', 'sale', saleId],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/sales/{saleId}', { params: { path: { saleId } }, signal })),
  });
  const [editing, setEditing] = useState(false);
  // Each time the form opens it starts from the sale as it is now: its key changes.
  const [formKey, setFormKey] = useState(0);

  if (sale.isPending) {
    return (
      <Page title="Sale" back={BACK}>
        <LoadingState label="Loading sale" shape="cards" />
      </Page>
    );
  }
  if (sale.isError) {
    return (
      <Page title="Sale" back={BACK}>
        <ErrorState problem={sale.error} onRetry={() => void sale.refetch()} />
      </Page>
    );
  }
  const found = sale.data;
  return (
    <Page
      title={saleTitle(found)}
      back={BACK}
      subtitle={
        <Row gap="xs">
          <span>{`Sold on ${marketplaceName(found.marketplace)} · ${day(found.soldAt)}`}</span>
          <StatusBadge status={saleStatus(found.status)} />
        </Row>
      }
      actions={
        <Row gap="sm">
          <Money amount={found.salePrice} size="priceLarge" tone="brand" />
          {canEdit(found) ? (
            <Button
              icon="edit"
              onClick={() => {
                setFormKey((key) => key + 1);
                setEditing(true);
              }}
            >
              Edit
            </Button>
          ) : null}
        </Row>
      }
    >
      <DoubleSaleBanners sale={found} />
      <OrderSection sale={found} />
      {found.items.length > 1 ? <ItemsSection sale={found} /> : null}
      <DelistSection sale={found} />
      <MoneySection sale={found} />
      <DatesSection sale={found} />
      <HistorySection sale={found} />
      {/* What other features hand over for a sale (the split, from Money). */}
      <SaleSections saleId={found.id} />
      <SaleEditDialog
        key={`edit-${String(formKey)}`}
        open={editing}
        onClose={() => {
          setEditing(false);
        }}
        sale={found}
      />
    </Page>
  );
}
