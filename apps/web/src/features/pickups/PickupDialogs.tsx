// The two forms of the pickups screens: "New pickup" and "Change the day". Each is one date to
// type. The day offered and the latest day allowed are the server's today (the seller's calendar
// day the clock was read on), so the page never works out a date itself.
import { useId, useRef, useState, type SyntheticEvent } from 'react';

import { problemWords } from '../../api/problem.ts';
import { Banner, Button, Dialog, SelectField, TextField, toast } from '../../design/index.ts';
import type { Client } from '../../frame/feature.ts';
import { PickupKeys, useCreatePickup, useMovePickup } from './clock.ts';
import './pickups.css';
import { clientLabel, type ClockPickup } from './words.ts';

/** A dialog's open state, and a key that starts its form afresh each time it opens. */
export function useDialog(): {
  readonly open: boolean;
  readonly formKey: number;
  readonly show: () => void;
  readonly close: () => void;
} {
  const [state, setState] = useState({ open: false, formKey: 0 });
  return {
    ...state,
    show: () => {
      setState((before) => ({ open: true, formKey: before.formKey + 1 }));
    },
    close: () => {
      setState((before) => ({ ...before, open: false }));
    },
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with a typed pickup day, in words; undefined for one that can be sent. */
function dayProblem(day: string, today: string): string | undefined {
  if (!DAY.test(day)) return 'Choose the day you collected the bag.';
  // Two days as written, compared as written: no date is worked out here.
  if (day > today) return "A pickup day can't be after today.";
  return undefined;
}

function Refusal({ problem }: { readonly problem: unknown }) {
  return (
    <Banner tone="danger" title="That didn't go through">
      {problemWords(problem).message}
    </Banner>
  );
}

export interface NewPickupDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The seller's today, as the server said it: the day offered, and the latest one allowed. */
  readonly today: string;
  /** The client whose page this is; left out where the screen is every client's. */
  readonly clientId?: string | undefined;
  /** The clients to choose from where the screen is every client's. */
  readonly clients?: readonly Client[] | undefined;
}

/**
 * "New pickup": the day the seller collected a bag from a client, today unless she changes it.
 * Its 90 days count from that day. Where the screen is every client's, she also says whose bag
 * it is.
 */
export function NewPickupDialog({ open, onClose, today, clientId, clients }: NewPickupDialogProps) {
  const formId = useId();
  const [day, setDay] = useState(today);
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const [dayError, setDayError] = useState<string | undefined>(undefined);
  const keys = useRef(new PickupKeys());
  const create = useCreatePickup();
  const forClient = clientId ?? chosen ?? clients?.[0]?.id;

  const save = (event: SyntheticEvent): void => {
    event.preventDefault();
    const problem = dayProblem(day, today);
    setDayError(problem);
    if (problem !== undefined || forClient === undefined || create.isPending) return;
    create.mutate(
      {
        clientId: forClient,
        pickedUpOn: day,
        idempotencyKey: keys.current.keyFor(forClient, day),
      },
      {
        onSuccess: () => {
          toast('Pickup added');
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New pickup"
      busy={create.isPending}
      actions={
        <>
          <Button variant="tertiary" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            loading={create.isPending}
            disabled={forClient === undefined}
          >
            Save
          </Button>
        </>
      }
    >
      <form id={formId} className="pickups-form" onSubmit={save} noValidate>
        {create.isError ? <Refusal problem={create.error} /> : null}
        {clientId === undefined ? (
          <SelectField
            label="Client"
            value={forClient ?? ''}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
            hint={
              clients === undefined || clients.length === 0
                ? "Add a client first. A pickup is always one client's bag."
                : undefined
            }
          >
            {(clients ?? []).map((client) => (
              <option key={client.id} value={client.id}>
                {`${clientLabel(client)} - ${client.name}`}
              </option>
            ))}
          </SelectField>
        ) : null}
        <TextField
          label="Pickup day"
          type="date"
          required
          max={today}
          value={day}
          onChange={(event) => {
            setDay(event.target.value);
            setDayError(undefined);
          }}
          error={dayError}
          hint="The day you collected the bag. You have 2 weeks from it to list everything, and what hasn't sold goes back after 90 days."
        />
      </form>
    </Dialog>
  );
}

export interface ChangeDayDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly pickup: ClockPickup;
  /** The seller's today, as the server said it: the latest day allowed. */
  readonly today: string;
}

/** "Change the day": moves a pickup's day, and every date of its 90 days with it. */
export function ChangeDayDialog({ open, onClose, pickup, today }: ChangeDayDialogProps) {
  const formId = useId();
  const [day, setDay] = useState(pickup.pickedUpOn);
  const [dayError, setDayError] = useState<string | undefined>(undefined);
  const move = useMovePickup();

  const save = (event: SyntheticEvent): void => {
    event.preventDefault();
    const problem = dayProblem(day, today);
    setDayError(problem);
    if (problem !== undefined || move.isPending) return;
    if (day === pickup.pickedUpOn) {
      onClose();
      return;
    }
    move.mutate(
      { clientId: pickup.client.id, pickupId: pickup.id, pickedUpOn: day },
      {
        onSuccess: () => {
          toast('Pickup day changed');
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Change the day"
      size="small"
      busy={move.isPending}
      actions={
        <>
          <Button variant="tertiary" onClick={onClose} disabled={move.isPending}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={move.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id={formId} className="pickups-form" onSubmit={save} noValidate>
        {move.isError ? <Refusal problem={move.error} /> : null}
        <TextField
          label="Pickup day"
          type="date"
          required
          max={today}
          value={day}
          onChange={(event) => {
            setDay(event.target.value);
            setDayError(undefined);
          }}
          error={dayError}
          hint="Every date of this pickup's 90 days moves with it."
        />
      </form>
    </Dialog>
  );
}
