// Edit on a paid statement's payout: the day the seller paid the client and the note,
// corrected without undoing the payout (`correctClientStatementPayout`). The amount is shown
// and cannot be changed here; only what differs from the payout is sent.
import { useId, useState, type SyntheticEvent } from 'react';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Fact,
  Facts,
  Money,
  Stack,
  TextField,
  toast,
} from '../../design/index.ts';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { todayIn } from './month.ts';
import { useMoneyActions } from './queries.ts';
import { payoutMethodText, type ClientStatement, type StatementPayout } from './words.ts';

import './money.css';

export function PayoutEditDialog({
  open,
  onClose,
  statement,
  payout,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The paid statement the payout is of. */
  readonly statement: ClientStatement;
  /** The payout as the page shows it now: the form opens with its day and note. */
  readonly payout: StatementPayout;
}) {
  const actions = useMoneyActions();
  const formId = useId();
  const today = todayIn(sellerTimeZone());
  const [paidOn, setPaidOn] = useState(payout.paidOn);
  const [note, setNote] = useState(payout.note ?? '');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [dayProblem, setDayProblem] = useState<string>();

  const trimmed = note.trim();
  const changed = {
    ...(paidOn === payout.paidOn ? {} : { paidOn }),
    // An emptied note is sent empty, which removes it.
    ...(trimmed === (payout.note ?? '') ? {} : { note: trimmed }),
  };
  const hasChanges = Object.keys(changed).length > 0;
  const method = payoutMethodText(payout.method);

  const save = (event: SyntheticEvent): void => {
    event.preventDefault();
    if (saving || !hasChanges) return;
    // Days as the contract writes them sort as text, so this compares without counting any.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > today) {
      setDayProblem('Choose the day you paid, today or earlier.');
      return;
    }
    setDayProblem(undefined);
    setSaving(true);
    setFailure(undefined);
    actions
      .correctPayout(statement.client.id, statement.month, changed)
      .then(
        () => {
          toast('Payout changed', { tone: 'success' });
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
      title="Edit payout"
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
            disabled={!hasChanges}
          >
            Save
          </Button>
        </>
      }
    >
      <form id={formId} className="money-form" onSubmit={save} noValidate>
        <Card variant="flat">
          <Stack gap="xs">
            <Facts layout="split">
              <Fact label="Paid" {...(method === undefined ? {} : { note: method })}>
                <Money amount={payout.amount} size="price" />
              </Fact>
            </Facts>
            <p className="money-note">
              The amount stays as you paid it. To change it, undo the payout and mark it paid again.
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
          <Banner tone="danger" title="Not saved">
            {failure}
          </Banner>
        )}
      </form>
    </Dialog>
  );
}
