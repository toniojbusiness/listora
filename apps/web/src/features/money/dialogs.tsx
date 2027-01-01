// The money screens' three forms: the payout a site showed, marking a statement paid, and a
// supplies purchase. Each sends what was typed and shows a refusal in the API's own words.
import { useId, useRef, useState, type SyntheticEvent } from 'react';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Fact,
  Facts,
  Money,
  MoneyField,
  RemovalDialog,
  Stack,
  TextField,
  toast,
} from '../../design/index.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { monthOfDay, monthTitle, todayIn } from './month.ts';
import { useMoneyActions } from './queries.ts';
import {
  canPay,
  clientLabel,
  type ClientStatement,
  type Money as MoneyAmount,
  type SuppliesLog,
} from './words.ts';

import './money.css';

/**
 * The payout a marketplace showed for an order, typed by the seller while Listora has only an
 * estimate of the fees. It is the whole order's payout, after the site's fees, and it becomes
 * the sale's own fees, so the split is final and the statement can be marked paid.
 */
export function SitePayoutDialog({
  open,
  onClose,
  saleId,
  site,
  currency,
  current,
  clearable = false,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly saleId: string;
  /** The marketplace's name, as the seller reads it: "Poshmark". */
  readonly site: string;
  readonly currency: MoneyAmount['currency'];
  /** The payout typed before, to change. */
  readonly current?: MoneyAmount | undefined;
  /** Offers "Go back to the estimate" when a payout was typed before. */
  readonly clearable?: boolean;
}) {
  const actions = useMoneyActions();
  const formId = useId();
  const [cents, setCents] = useState<number | null>(current?.amountCents ?? null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  // "Go back to the estimate" asks first: it takes away the payout she typed.
  const [confirmsClear, setConfirmsClear] = useState(false);

  const run = async (change: () => Promise<void>, done: string): Promise<void> => {
    setSaving(true);
    setFailure(undefined);
    try {
      await change();
      toast(done, { tone: 'success' });
      onClose();
    } catch (problem) {
      setFailure(problemWords(problem).message);
    } finally {
      setSaving(false);
      setConfirmsClear(false);
    }
  };

  const save = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (cents === null || saving) return;
    void run(() => actions.setSitePayout(saleId, { amountCents: cents, currency }), 'Payout saved');
  };

  return (
    <>
      <RemovalDialog
        open={open && confirmsClear}
        title="Go back to the estimate?"
        message={`The payout you typed for this sale leaves Listora, and the sale's fees are Listora's estimate again. Nothing changes on ${site}.`}
        confirmLabel="Go back to the estimate"
        keepLabel="Keep the payout"
        busy={saving}
        onConfirm={() => {
          void run(() => actions.clearSitePayout(saleId), 'Back to the estimate');
        }}
        onCancel={() => {
          setConfirmsClear(false);
        }}
      />
      <Dialog
        open={open}
        onClose={onClose}
        title="Site's payout"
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
              disabled={cents === null}
            >
              Save payout
            </Button>
          </>
        }
      >
        <form id={formId} className="money-form" onSubmit={save} noValidate>
          <MoneyField
            label={`Payout ${site} showed`}
            hint={`What ${site} paid you for the whole order, after its fees. It is on the order in ${site}. Listora then uses it as the sale's fees everywhere.`}
            value={cents}
            onChange={setCents}
            currency={currency}
          />
          {failure === undefined ? null : (
            <Banner tone="danger" title="Not saved">
              {failure}
            </Banner>
          )}
          {clearable && current !== undefined ? (
            <div>
              <Button
                variant="destructiveText"
                disabled={saving}
                onClick={() => {
                  setConfirmsClear(true);
                }}
              >
                Go back to the estimate
              </Button>
            </div>
          ) : null}
        </form>
      </Dialog>
    </>
  );
}

/**
 * "Mark paid": the amount, the day the seller paid the client (today to start with, never
 * later), and an optional note. The amount is the statement's total as shown; if the statement
 * changed meanwhile the server refuses, the dialog says so, and the new total shows.
 */
export function PayStatementDialog({
  open,
  onClose,
  statement,
  payoutMethod,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The statement as the page shows it now: its total is the amount sent. */
  readonly statement: ClientStatement;
  /** How the client is paid ("Venmo @jane"), when known. */
  readonly payoutMethod?: string | undefined;
}) {
  const actions = useMoneyActions();
  const formId = useId();
  const today = todayIn(sellerTimeZone());
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [dayProblem, setDayProblem] = useState<string>();
  // One key per payment as filled in, so a retry after a lost answer pays once, and a payment
  // that was changed (another day, another total) is a new one.
  const keyed = useRef<{ readonly signature: string; readonly key: string }>(undefined);

  const total = statement.totals.clientTotal;
  const payable = canPay(statement);

  const pay = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (saving || !payable) return;
    // Days as the contract writes them sort as text, so this compares without counting any.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today) {
      setDayProblem('Choose the day you paid, today or earlier.');
      return;
    }
    setDayProblem(undefined);
    const trimmed = note.trim();
    const signature = JSON.stringify([paidOn, trimmed, total.amountCents, total.currency]);
    if (keyed.current?.signature !== signature) {
      keyed.current = { signature, key: actions.newKey() };
    }
    const { key } = keyed.current;
    setSaving(true);
    setFailure(undefined);
    actions
      .payStatement(
        statement.client.id,
        statement.month,
        { paidOn, expectedTotal: total, ...(trimmed === '' ? {} : { note: trimmed }) },
        key,
      )
      .then(
        () => {
          toast('Marked as paid', { tone: 'success' });
          onClose();
        },
        (problem: unknown) => {
          setFailure(problemWords(problem).message);
        },
      )
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Mark paid"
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
            disabled={!payable}
          >
            Mark paid
          </Button>
        </>
      }
    >
      <form id={formId} className="money-form" onSubmit={pay} noValidate>
        <Card variant="flat">
          <Stack gap="xs">
            <Facts layout="split">
              <Fact
                label={`Pay ${clientLabel(statement.client)}`}
                {...(payoutMethod === undefined ? {} : { note: payoutMethod })}
              >
                <Money amount={total} size="price" tone="brand" />
              </Fact>
            </Facts>
            <p className="money-note">
              {`Listora moves no money. Pay ${statement.client.name} yourself, then mark it here.`}
            </p>
          </Stack>
        </Card>
        <TextField
          label="Paid on"
          type="date"
          max={today}
          value={paidOn}
          error={dayProblem}
          onChange={(event) => {
            setPaidOn(event.target.value);
          }}
        />
        <TextField
          label="Note (optional)"
          placeholder="For your own records"
          maxLength={500}
          autoComplete="off"
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
        {failure === undefined ? null : (
          <Banner tone="danger" title="Not marked paid">
            {failure}
          </Banner>
        )}
      </form>
    </Dialog>
  );
}

/**
 * A supplies purchase, new or one she opened to change: the day (within the month shown, never
 * after today), what was bought, and what it cost. It is recorded as an expense under the
 * log's category; changing one changes Listora's records only, and the form says so.
 */
export function AddSupplyDialog({
  open,
  onClose,
  supplies,
  editing,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The log the purchase goes into: its month, its category, its currency. */
  readonly supplies: SuppliesLog;
  /** The purchase being changed; left out for a new one. */
  readonly editing?: SuppliesLog['entries'][number];
}) {
  const actions = useMoneyActions();
  const formId = useId();
  const today = todayIn(sellerTimeZone());
  const { month } = supplies;
  // The purchase's own day, what, and cost when one is being changed. For a new one: today for
  // the month that contains today; else the seller picks the day of that month.
  const [day, setDay] = useState(
    editing === undefined ? (monthOfDay(today) === month ? today : '') : editing.incurredOn,
  );
  const [what, setWhat] = useState(editing?.description ?? '');
  const [cents, setCents] = useState<number | null>(editing?.amount?.amountCents ?? null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [dayProblem, setDayProblem] = useState<string>();
  // One key per form as opened, so a retry after a lost answer records the purchase once.
  const [key] = useState(actions.newKey);

  // Nothing to save until there is an amount and, for a purchase being changed, a change.
  const changed =
    day !== editing?.incurredOn ||
    what.trim() !== (editing.description ?? '') ||
    cents !== (editing.amount?.amountCents ?? null);
  const ready = cents !== null && cents > 0 && changed;

  const save = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (saving || cents === null || cents <= 0 || !changed) return;
    // A day in the month shown and not after today, compared as text: no day is counted.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || monthOfDay(day) !== month || day > today) {
      setDayProblem(`Choose a day in ${monthTitle(month)}, today or earlier.`);
      return;
    }
    setDayProblem(undefined);
    const description = what.trim();
    setSaving(true);
    setFailure(undefined);
    const purchase = {
      incurredOn: day,
      category: supplies.category,
      amount: { amountCents: cents, currency: supplies.total.currency },
      ...(description === '' ? {} : { description }),
    };
    (editing === undefined
      ? actions.addSupply(purchase, key)
      : actions.changeSupply(editing.id, purchase)
    )
      .then(
        () => {
          toast(editing === undefined ? 'Supplies added' : 'Supplies changed', { tone: 'success' });
          onClose();
        },
        (problem: unknown) => {
          setFailure(problemWords(problem).message);
        },
      )
      .finally(() => {
        setSaving(false);
      });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing === undefined ? 'Add supplies' : 'Edit supplies'}
      busy={saving}
      actions={
        <>
          <Button variant="tertiary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={editing === undefined ? 'plus' : 'check'}
            type="submit"
            form={formId}
            loading={saving}
            disabled={!ready}
          >
            {editing === undefined ? 'Add supplies' : 'Save changes'}
          </Button>
        </>
      }
    >
      <form id={formId} className="money-form" onSubmit={save} noValidate>
        <TextField
          label="Bought on"
          type="date"
          min={`${month}-01`}
          {...(monthOfDay(today) === month ? { max: today } : {})}
          value={day}
          error={dayProblem}
          onChange={(event) => {
            setDay(event.target.value);
          }}
        />
        <TextField
          label="What you bought"
          placeholder="Poly mailers, tape, labels"
          maxLength={500}
          autoComplete="off"
          value={what}
          onChange={(event) => {
            setWhat(event.target.value);
          }}
        />
        <MoneyField
          label="Amount"
          value={cents}
          onChange={setCents}
          currency={supplies.total.currency}
        />
        {editing === undefined ? null : (
          <p className="money-words">
            Saving changes this purchase in your Listora records and your take-home. Nothing changes
            on a shop.
          </p>
        )}
        {failure === undefined ? null : (
          <Banner tone="danger" title="Not saved">
            {failure}
          </Banner>
        )}
      </form>
    </Dialog>
  );
}
