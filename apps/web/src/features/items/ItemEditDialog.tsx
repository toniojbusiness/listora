// Fixing an item's details at a keyboard: its title, price, and the other details she types.
// `replaceItem` replaces every detail at once, so what this form does not show is sent back as
// it was read, and the item's `version` goes with it: when the iPad or another tab changed the
// item first, the server refuses (`409`), and the form says so in the server's words and reads
// the item again instead of writing over the other change.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type SyntheticEvent } from 'react';

import { ApiProblem, problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
  Dialog,
  MoneyField,
  SelectField,
  Stack,
  TextArea,
  TextField,
  parseMoneyInput,
  toast,
} from '../../design/index.ts';
import { CONDITION_OPTIONS, type Item } from './words.ts';

/** What a field that holds text that is no amount says. */
const NOT_AN_AMOUNT = 'Type an amount, such as 12.50.';

type ItemDetails = Item['details'];
type Condition = NonNullable<ItemDetails['condition']>;

/** What the form holds. An amount is whole cents; null is no amount. */
export interface ItemForm {
  readonly title: string;
  readonly listPriceCents: number | null;
  readonly brand: string;
  readonly sizeLabel: string;
  readonly condition: Condition | '';
  readonly description: string;
  readonly costCents: number | null;
  readonly purchaseSource: string;
}

export function formOf(item: Item): ItemForm {
  const { details } = item;
  return {
    title: details.title ?? '',
    listPriceCents: details.listPrice?.amountCents ?? null,
    brand: details.brand ?? '',
    sizeLabel: details.sizeLabel ?? '',
    condition: details.condition ?? '',
    description: details.description ?? '',
    costCents: details.cost?.amountCents ?? null,
    purchaseSource: details.purchaseSource ?? '',
  };
}

/** The currency a new amount is in: the item's own, which is the account's. */
function currencyOf(details: ItemDetails) {
  return details.listPrice?.currency ?? details.cost?.currency ?? 'USD';
}

/**
 * The item's details with the form's fields in place. Every detail the form does not show is
 * kept as it was read; a field left empty has no value, so its property is left out. An item
 * in a haul keeps its cost, which only the haul changes.
 */
export function editedDetails(item: Item, form: ItemForm): ItemDetails {
  const currency = currencyOf(item.details);
  const text = (value: string): string | undefined => {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  };
  const amount = (cents: number | null) =>
    cents === null ? undefined : { amountCents: cents, currency };

  const details: ItemDetails = { ...item.details };
  const title = text(form.title);
  const listPrice = amount(form.listPriceCents);
  const brand = text(form.brand);
  const sizeLabel = text(form.sizeLabel);
  const purchaseSource = text(form.purchaseSource);
  delete details.title;
  delete details.listPrice;
  delete details.brand;
  delete details.sizeLabel;
  delete details.condition;
  delete details.description;
  delete details.purchaseSource;
  if (title !== undefined) details.title = title;
  if (listPrice !== undefined) details.listPrice = listPrice;
  if (brand !== undefined) details.brand = brand;
  if (sizeLabel !== undefined) details.sizeLabel = sizeLabel;
  if (form.condition !== '') details.condition = form.condition;
  // A description keeps its own line breaks and spacing; only an empty one has no value.
  if (form.description.trim() !== '') details.description = form.description;
  if (purchaseSource !== undefined) details.purchaseSource = purchaseSource;
  // An item in a haul keeps its cost, which only the haul changes.
  if (item.haul === undefined) {
    const cost = amount(form.costCents);
    delete details.cost;
    if (cost !== undefined) details.cost = cost;
  }
  return details;
}

/**
 * A `MoneyField` that also tells the form when what is typed is no amount. The design's field
 * hands back `null` both for an empty field and for text it cannot read, and saving the second
 * as "no price" would clear a price she never meant to clear.
 */
function AmountField({
  onUnreadable,
  ...field
}: Parameters<typeof MoneyField>[0] & {
  readonly onUnreadable: (unreadable: boolean) => void;
}) {
  return (
    <div
      onChange={(event: SyntheticEvent<HTMLDivElement>) => {
        const { target } = event;
        if (!(target instanceof HTMLInputElement)) return;
        onUnreadable(target.value.trim() !== '' && parseMoneyInput(target.value) === null);
      }}
    >
      <MoneyField {...field} />
    </div>
  );
}

/** The API's word on one field of the request (`details.title`), when it has one. */
function fieldError(problem: unknown, field: string): string | undefined {
  if (!(problem instanceof ApiProblem)) return undefined;
  return problem.fieldErrors.find((error) => error.field === `details.${field}`)?.message;
}

export function ItemEditDialog({
  item,
  refreshing,
  open,
  onClose,
}: {
  /** The item as last read. A newer read replaces what the form holds only when she asks. */
  readonly item: Item;
  /** The item is being read again. */
  readonly refreshing: boolean;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const formId = useId();
  // The item the form was filled from: its version is what the change is checked against.
  const [base, setBase] = useState(item);
  const [form, setForm] = useState(() => formOf(item));
  const set = (change: Partial<ItemForm>): void => {
    setForm((current) => ({ ...current, ...change }));
  };
  // The amount fields that hold text that is no amount: nothing is saved while one does.
  const [unreadable, setUnreadable] = useState({ listPrice: false, cost: false });
  const [refused, setRefused] = useState(false);

  const save = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.PUT('/v1/items/{itemId}', {
          params: { path: { itemId: base.id } },
          body: { expectedVersion: base.version, details: editedDetails(base, form) },
        }),
      ),
    onSuccess: (saved) => {
      queryClient.setQueryData(['items', 'item', saved.id], saved);
      void queryClient.invalidateQueries({ queryKey: ['items', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['items', 'activity', saved.id] });
      toast('Saved', { tone: 'success' });
      onClose();
    },
    onError: (problem) => {
      // Someone changed the item first: read it again, so the page behind shows what is true.
      if (problem instanceof ApiProblem && problem.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['items', 'item', base.id] });
      }
    },
  });

  const stale = save.error instanceof ApiProblem && save.error.status === 409;
  /** Fills the form from the item as it is now; what she typed over the old one is dropped. */
  const reload = (): void => {
    setBase(item);
    setForm(formOf(item));
    setUnreadable({ listPrice: false, cost: false });
    setRefused(false);
    save.reset();
  };

  const inHaul = base.haul !== undefined;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit item"
      size="large"
      busy={save.isPending}
      actions={
        <>
          <Button variant="tertiary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            loading={save.isPending}
            disabled={stale}
          >
            Save
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event: SyntheticEvent) => {
          event.preventDefault();
          if (stale || save.isPending) return;
          if (unreadable.listPrice || unreadable.cost) {
            setRefused(true);
            return;
          }
          save.mutate();
        }}
      >
        <Stack gap="md">
          {save.error === null ? null : stale ? (
            <Banner
              tone="danger"
              title={problemWords(save.error).message}
              action={
                <Button onClick={reload} loading={refreshing} icon="refresh">
                  Reload the item
                </Button>
              }
            >
              Nothing was saved. Reload the item to see it as it is now, then make your change
              again.
            </Banner>
          ) : (
            <Banner tone="danger" title={problemWords(save.error).message} />
          )}
          <TextField
            label="Title"
            maxLength={200}
            value={form.title}
            error={fieldError(save.error, 'title')}
            onChange={(event) => {
              set({ title: event.target.value });
            }}
          />
          <AmountField
            label="List price"
            value={form.listPriceCents}
            currency={currencyOf(base.details)}
            error={
              refused && unreadable.listPrice ? NOT_AN_AMOUNT : fieldError(save.error, 'listPrice')
            }
            onUnreadable={(listPrice) => {
              setUnreadable((current) => ({ ...current, listPrice }));
            }}
            hint="Changing it here never changes a live listing."
            onChange={(cents) => {
              set({ listPriceCents: cents });
            }}
          />
          <TextField
            label="Brand"
            maxLength={120}
            value={form.brand}
            error={fieldError(save.error, 'brand')}
            onChange={(event) => {
              set({ brand: event.target.value });
            }}
          />
          <TextField
            label="Size"
            maxLength={32}
            value={form.sizeLabel}
            error={fieldError(save.error, 'sizeLabel')}
            hint="As printed on the tag, such as M or 32x30."
            onChange={(event) => {
              set({ sizeLabel: event.target.value });
            }}
          />
          <SelectField
            label="Condition"
            value={form.condition}
            error={fieldError(save.error, 'condition')}
            onChange={(event) => {
              const chosen = CONDITION_OPTIONS.find(
                (option) => option.value === event.target.value,
              );
              set({ condition: chosen?.value ?? '' });
            }}
          >
            <option value="">Not set</option>
            {CONDITION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <TextArea
            label="Description"
            rows={8}
            maxLength={10000}
            value={form.description}
            error={fieldError(save.error, 'description')}
            onChange={(event) => {
              set({ description: event.target.value });
            }}
          />
          <AmountField
            label="Cost"
            value={form.costCents}
            currency={currencyOf(base.details)}
            disabled={inHaul}
            error={refused && unreadable.cost ? NOT_AN_AMOUNT : fieldError(save.error, 'cost')}
            onUnreadable={(cost) => {
              setUnreadable((current) => ({ ...current, cost }));
            }}
            hint={inHaul ? 'Its share of a haul, which only the haul changes.' : undefined}
            onChange={(cents) => {
              set({ costCents: cents });
            }}
          />
          <TextField
            label="Bought at"
            maxLength={200}
            value={form.purchaseSource}
            error={fieldError(save.error, 'purchaseSource')}
            onChange={(event) => {
              set({ purchaseSource: event.target.value });
            }}
          />
        </Stack>
      </form>
    </Dialog>
  );
}
