// What a sold item's page leads with (docs/features/today.md, "The sold item's page"): what to
// pull and where it is kept, where the order stands, and its buttons; a short warning with Retry
// for a listing still for sale elsewhere; and, for an item with no sale in Listora, Mark as sold.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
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
import { OrderButtons } from '../../frame/orders/OrderButtons.tsx';
import { RetryButton } from '../../frame/orders/RetryButton.tsx';
import { MarkSoldDialog } from './MarkSoldDialog.tsx';
import { binLabel, itemTitle, marketplaceName, momentDayInWords, type Item } from './words.ts';

/** The listings of the item still for sale after it sold, each with what settles it. */
function StillForSale({ item }: { readonly item: Item }) {
  const open = (item.delistRun?.results ?? []).filter(
    (result) => result.state !== 'delisted' && result.state !== 'user_confirmed',
  );
  return (
    <>
      {open.map((result) => {
        const shop = marketplaceName(result.marketplace);
        const { statusDisplay } = result;
        const late = statusDisplay.tone === 'failed' || statusDisplay.tone === 'action_needed';
        return (
          <Banner
            key={result.listingId}
            tone={late ? 'warning' : 'neutral'}
            title={`Still for sale on ${shop}`}
            action={
              result.state === 'failed' ? (
                <RetryButton
                  operationId={result.operationId}
                  about={`${itemTitle(item.details.title)} on ${shop}`}
                />
              ) : undefined
            }
          >
            {statusDisplay.detail ?? statusDisplay.label}
          </Banner>
        );
      })}
    </>
  );
}

function SoldOrder({ item, saleId }: { readonly item: Item; readonly saleId: string }) {
  const api = useApi();
  const sale = useQuery({
    queryKey: ['sales', 'sale', saleId],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/sales/{saleId}', { params: { path: { saleId } }, signal })),
  });
  if (sale.isPending) return <LoadingState label="Loading the order" />;
  if (sale.isError) {
    return <ErrorState problem={sale.error} onRetry={() => void sale.refetch()} />;
  }
  const { data } = sale;
  const { fulfillment } = data;
  const others = data.items.length - 1;
  return (
    <Card>
      <Stack gap="md">
        {fulfillment === undefined ? null : (
          <div>
            <StatusBadge status={fulfillment.statusDisplay} />
          </div>
        )}
        <Facts layout="split">
          <Fact label="Code">{item.clientCode ?? item.sku}</Fact>
          <Fact label="Stored in">
            {item.storageLocation === undefined ? 'No bin' : binLabel(item.storageLocation)}
          </Fact>
          <Fact label="Sold on">{marketplaceName(data.marketplace)}</Fact>
          <Fact label="Sold">{momentDayInWords(data.soldAt)}</Fact>
          {data.shipBy === undefined || fulfillment?.stage === 'completed' ? null : (
            <Fact label="Ship by">{momentDayInWords(data.shipBy)}</Fact>
          )}
          <Fact label="Sold for">
            <Money
              amount={
                data.items.find((line) => line.itemId === item.id)?.salePrice ?? data.salePrice
              }
            />
          </Fact>
        </Facts>
        {others === 0 ? null : (
          <p className="items-note">
            {`This order has ${others === 1 ? '1 more item' : `${String(others)} more items`}. They ship together.`}
          </p>
        )}
        {fulfillment === undefined ? null : (
          <OrderButtons
            saleId={saleId}
            name={itemTitle(item.details.title)}
            fulfillment={fulfillment}
          />
        )}
      </Stack>
    </Card>
  );
}

export function SoldItem({ item }: { readonly item: Item }) {
  // Each opening of the form starts empty.
  const [marking, setMarking] = useState({ open: false, opened: 0 });
  const saleId = item.saleSummary?.saleId;
  return (
    <Section title={saleId === undefined ? 'Sale' : 'Order'}>
      <Stack gap="sm">
        {saleId === undefined ? (
          <Card>
            <Stack gap="sm">
              <p className="ds-type-emphasis">Listora has no sale for this item</p>
              <p className="items-note">
                Say where it sold and for how much, and it counts in Sales.
              </p>
              <div>
                <Button
                  variant="primary"
                  onClick={() => {
                    setMarking((current) => ({ open: true, opened: current.opened + 1 }));
                  }}
                >
                  Mark as sold
                </Button>
              </div>
            </Stack>
          </Card>
        ) : (
          <SoldOrder item={item} saleId={saleId} />
        )}
        <StillForSale item={item} />
      </Stack>
      <MarkSoldDialog
        key={marking.opened}
        item={item}
        open={marking.open}
        onClose={() => {
          setMarking((current) => ({ ...current, open: false }));
        }}
      />
    </Section>
  );
}
