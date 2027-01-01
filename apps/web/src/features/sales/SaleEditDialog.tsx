// Edit on a sale, as the iPad's sheet (docs/features/sales.md, "Correcting a sale"): what each
// item sold for, the shipping the buyer paid, the day, the fees, the label cost, and, on a sale
// she marked sold herself, where it sold. It opens as the sale is and sends only what she
// changed; only Listora's record changes. A sale on a paid statement is answered with the
// server's sentence saying by how much the client's share would differ from what was paid: it
// is asked with the typed word, and the same change is then sent with it.
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type SyntheticEvent } from 'react';

import { TYPED_REMOVAL } from '../../api/client.ts';
import { ApiProblem, problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
  Dialog,
  MoneyField,
  RemovalDialog,
  SelectField,
  TextField,
  toast,
} from '../../design/index.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import {
  SHOPS,
  canChangeShop,
  dayIn,
  feesHint,
  figuresOf,
  formOf,
  problemIn,
  type SaleForm,
} from './correction.ts';
import { itemName, marketplaceName, type Sale } from './words.ts';

/** The field the API names its question under: its confirmation header. */
const CONFIRM_FIELD = 'listora-confirm';

export function SaleEditDialog({
  open,
  onClose,
  sale,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The sale as the page shows it now: the form opens with its figures. */
  readonly sale: Sale;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const formId = useId();
  const timeZone = sellerTimeZone();
  const today = dayIn(timeZone, new Date());
  const [form, setForm] = useState<SaleForm>(() => formOf(sale, timeZone));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  // The server's question for a sale on a paid statement, until she answers it.
  const [asking, setAsking] = useState<string>();

  const shop = marketplaceName(sale.marketplace);
  const { currency } = sale.salePrice;
  const figures = figuresOf(sale, form, timeZone);
  const problem = problemIn(sale, form, today);
  const set = (change: Partial<SaleForm>): void => {
    setForm((current) => ({ ...current, ...change }));
  };

  const send = async (typed: boolean): Promise<void> => {
    if (figures === undefined || problem !== undefined || saving) return;
    setSaving(true);
    setFailure(undefined);
    try {
      const saved = unwrap(
        await api.PATCH('/v1/sales/{saleId}', {
          params: { path: { saleId: sale.id }, query: { timeZone } },
          body: figures,
          ...(typed ? { headers: TYPED_REMOVAL } : {}),
        }),
      );
      // The sale's page shows the answer at once; every other read (the list, Money, a
      // client's statement) is out of date and is asked again.
      queryClient.setQueryData(['sales', 'sale', sale.id], saved);
      queryClient.removeQueries({ type: 'inactive' });
      await queryClient.invalidateQueries();
      setAsking(undefined);
      toast('Sale changed', { tone: 'success' });
      onClose();
    } catch (refusal) {
      if (!typed && refusal instanceof ApiProblem && refusal.code === 'confirmation_required') {
        // The question itself, without the server's words on how a client asks it again.
        const question = refusal.fieldErrors.find((entry) => entry.field === CONFIRM_FIELD);
        setAsking(question?.message ?? refusal.message);
      } else {
        setAsking(undefined);
        setFailure(problemWords(refusal).message);
      }
    } finally {
      setSaving(false);
    }
  };

  const save = (event: SyntheticEvent): void => {
    event.preventDefault();
    void send(false);
  };

  const only =
    "This changes the sale in Listora only. Nothing changes on a shop, and each change is kept in the sale's history.";

  return (
    <>
      <RemovalDialog
        open={open && asking !== undefined}
        title="Save the change to a paid sale?"
        message={asking ?? ''}
        confirmLabel="Save the change"
        keepLabel="Keep the sale as it is"
        busy={saving}
        onConfirm={() => {
          void send(true);
        }}
        onCancel={() => {
          setAsking(undefined);
        }}
      />
      <Dialog
        open={open}
        onClose={onClose}
        title="Edit sale"
        busy={saving}
        actions={
          <>
            <Button variant="tertiary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              icon="check"
              type="submit"
              form={formId}
              loading={saving}
              disabled={figures === undefined || problem !== undefined}
            >
              Save
            </Button>
          </>
        }
      >
        <form id={formId} className="sales-form" onSubmit={save} noValidate>
          <Banner tone="neutral" title="Listora only">
            {canChangeShop(sale)
              ? only
              : `${only} ${shop} reported this sale, so change a figure only where ${shop}'s own page shows something else.`}
          </Banner>
          {sale.items.map((item) => (
            <MoneyField
              key={item.itemId}
              label={sale.items.length === 1 ? 'Sold for' : `Sold for: ${itemName(item)}`}
              value={form.prices[item.itemId] ?? null}
              onChange={(cents) => {
                set({ prices: { ...form.prices, [item.itemId]: cents } });
              }}
              currency={currency}
            />
          ))}
          <MoneyField
            label="Shipping the buyer paid"
            value={form.shippingCharged}
            onChange={(cents) => {
              set({ shippingCharged: cents });
            }}
            currency={currency}
          />
          <TextField
            label="Day it sold"
            type="date"
            max={today}
            value={form.soldOn}
            onChange={(event) => {
              set({ soldOn: event.target.value });
            }}
          />
          <MoneyField
            label="Fees"
            hint={feesHint(sale)}
            value={form.fees}
            onChange={(cents) => {
              set({ fees: cents });
            }}
            currency={currency}
          />
          <MoneyField
            label="Label cost"
            hint="What you paid to ship it, outside the payout."
            value={form.labelCost}
            onChange={(cents) => {
              set({ labelCost: cents });
            }}
            currency={currency}
          />
          {canChangeShop(sale) ? (
            <SelectField
              label="Where it sold"
              hint="Changes the sale's record only. Your listings stay exactly as they are."
              value={form.marketplace}
              onChange={(event) => {
                set({ marketplace: event.target.value });
              }}
            >
              {SHOPS.map((id) => (
                <option key={id} value={id}>
                  {marketplaceName(id)}
                </option>
              ))}
            </SelectField>
          ) : (
            <p className="sales-note">
              {`Where it sold: ${shop}. Listora read this sale from ${shop}, so this stays.`}
            </p>
          )}
          {problem === undefined ? null : (
            <p className="sales-problem" role="alert">
              {problem}
            </p>
          )}
          {failure === undefined ? null : (
            <Banner tone="danger" title="Not saved">
              {failure}
            </Banner>
          )}
        </form>
      </Dialog>
    </>
  );
}
