// Mark as sold for a sold item with no sale in Listora, as the app's sheet (docs/features/
// sales.md, "Mark as sold"): where it sold, for how much, and the day. Recording the sale ends
// the item's listings on her other shops, which the form says before she saves.
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type SyntheticEvent } from 'react';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
  Dialog,
  MoneyField,
  SelectField,
  Stack,
  TextField,
  toast,
} from '../../design/index.ts';
import {
  isMarketplaceId,
  itemTitle,
  localDay,
  marketplaceName,
  MARKETPLACE_IDS,
  soldMoment,
  type Item,
} from './words.ts';

export function MarkSoldDialog({
  item,
  open,
  onClose,
}: {
  readonly item: Item;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const formId = useId();
  const today = localDay(new Date());
  // A shop whose listing says sold is most likely where it sold.
  const [shop, setShop] = useState<string>(
    () => item.listings.find((listing) => listing.status === 'sold')?.marketplace ?? '',
  );
  const [price, setPrice] = useState<number | null>(null);
  const [day, setDay] = useState(today);
  // The same sale sent again after a failure is the same sale.
  const [key] = useState(newIdempotencyKey);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const ready = isMarketplaceId(shop) && price !== null && day !== '' && day <= today;

  const save = async (): Promise<void> => {
    if (!isMarketplaceId(shop) || price === null || !ready || saving) return;
    setSaving(true);
    setFailure(undefined);
    try {
      const listing = item.listings.find((candidate) => candidate.marketplace === shop);
      unwrap(
        await api.POST('/v1/sales', {
          params: { header: { 'Idempotency-Key': key } },
          body: {
            marketplace: shop,
            items: [
              {
                itemId: item.id,
                ...(listing === undefined ? {} : { listingId: listing.id }),
                salePrice: { amountCents: price, currency: 'USD' },
              },
            ],
            soldAt: soldMoment(day, new Date()),
          },
        }),
      );
      await queryClient.invalidateQueries();
      toast('Sale recorded', { tone: 'success' });
      onClose();
    } catch (refusal) {
      setFailure(problemWords(refusal).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Mark as sold"
      busy={saving}
      actions={
        <>
          <Button variant="tertiary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={saving} disabled={!ready}>
            Mark as sold
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
          void save();
        }}
      >
        <Stack gap="md">
          <p className="items-note">
            {`Records the sale of ${itemTitle(item.details.title)}. If it is still for sale on another shop, Listora ends its listing there.`}
          </p>
          <SelectField
            label="Where it sold"
            value={shop}
            onChange={(event) => {
              setShop(event.target.value);
            }}
          >
            <option value="">Choose a shop</option>
            {MARKETPLACE_IDS.map((id) => (
              <option key={id} value={id}>
                {marketplaceName(id)}
              </option>
            ))}
          </SelectField>
          <MoneyField label="Sold for" value={price} onChange={setPrice} currency="USD" />
          <TextField
            label="Day it sold"
            type="date"
            max={today}
            value={day}
            onChange={(event) => {
              setDay(event.target.value);
            }}
          />
          {failure === undefined ? null : (
            <Banner tone="danger" title="Not saved">
              {failure}
            </Banner>
          )}
        </Stack>
      </form>
    </Dialog>
  );
}
