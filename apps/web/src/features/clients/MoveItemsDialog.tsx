// Where items go: one of the clients, or the seller's own (the iPad's MoveItemsView and
// ItemMoveModel). To a client she also says how the items get their codes: the client's next
// ones, in the order shown, or the ones already written down, typed afterwards.
import { useRef, useState } from 'react';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Banner, Button, ChoiceChips, ClientMark, Dialog, Stack } from '../../design/index.ts';
import { firstBatch, moveItems, useChanged, useDirectory } from './api.ts';
import {
  clientLabel,
  colorOf,
  needsCode,
  type Client,
  type Destination,
  type ItemSummary,
} from './items.ts';
import { countOf, nextCodesText } from './rules.ts';

import './clients.css';

/** What a move did. */
export interface MoveOutcome {
  /** The items as they are now, in the order they were named. */
  readonly moved: readonly ItemSummary[];
  /** The client they went to; undefined for the seller's own. */
  readonly client: Client | undefined;
}

/** "3 items moved to Client 1", "1 item moved to My own". */
export function moveSummary(outcome: MoveOutcome): string {
  const where = outcome.client === undefined ? 'My own' : clientLabel(outcome.client);
  return `${countOf(outcome.moved.length, 'item')} moved to ${where}`;
}

/** The moved items that still wait for a code: she chose to type them. */
export function itemsNeedingCode(outcome: MoveOutcome): readonly ItemSummary[] {
  return outcome.moved.filter(needsCode);
}

const OWN = 'own';

export function MoveItemsDialog({
  open,
  items,
  onClose,
  onMoved,
}: {
  readonly open: boolean;
  /** The items to move, in the order they take their codes. */
  readonly items: readonly ItemSummary[];
  readonly onClose: () => void;
  readonly onMoved: (outcome: MoveOutcome) => void;
}) {
  const api = useApi();
  const changed = useChanged();
  const directory = useDirectory();
  const [choice, setChoice] = useState<string | undefined>(undefined);
  const [givesNextCodes, setGivesNextCodes] = useState(true);
  const [moving, setMoving] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // A move of many items goes a batch at a time: what is still to go, what went, and the key
  // of the batch being sent, kept until it goes through so a retry is the same request.
  const progress = useRef<{ moved: ItemSummary[]; done: number; key: string }>({
    moved: [],
    done: 0,
    key: newIdempotencyKey(),
  });

  const single = items.length === 1 ? items[0] : undefined;
  // Not where a single item already is.
  const clients = directory.clients.filter((client) => single?.client?.id !== client.id);
  const offersOwn = single?.ownership !== 'own';
  const destinationClient = choice === OWN ? undefined : directory.client(choice);
  const destination: Destination | undefined =
    choice === OWN
      ? { kind: 'own' }
      : destinationClient === undefined
        ? undefined
        : { kind: 'client', clientId: destinationClient.id };
  const title = `Move ${countOf(items.length, 'item')}`;
  const nextCodes =
    destinationClient === undefined
      ? undefined
      : nextCodesText(
          destinationClient.nextCode,
          destinationClient.codeLetters,
          items.filter(
            (item) => item.client?.id !== destinationClient.id || item.clientCode === undefined,
          ).length,
        );

  const move = async (): Promise<void> => {
    if (destination === undefined || moving) return;
    setMoving(true);
    setFailure(undefined);
    const state = progress.current;
    try {
      while (state.done < items.length) {
        const batch = firstBatch(items.slice(state.done));
        state.moved.push(
          ...(await moveItems(api, {
            itemIds: batch.map((item) => item.id),
            destination,
            assignCodes: givesNextCodes,
            idempotencyKey: state.key,
          })),
        );
        state.done += batch.length;
        state.key = newIdempotencyKey();
      }
    } catch (problem) {
      const { message } = problemWords(problem);
      setFailure(
        state.done === 0
          ? message
          : `${String(state.done)} moved, ${String(items.length - state.done)} still to go. ${message}`,
      );
      if (state.done > 0) await changed();
      setMoving(false);
      return;
    }
    // After the clients were read again, so the client's next code is the one that follows.
    await changed();
    setMoving(false);
    onMoved({ moved: state.moved, client: destinationClient });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      busy={moving}
      actions={
        <>
          <Button variant="tertiary" onClick={onClose} disabled={moving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={destination === undefined}
            loading={moving}
            onClick={() => {
              void move();
            }}
          >
            Move
          </Button>
        </>
      }
    >
      <Stack gap="lg">
        {failure === undefined ? null : (
          <Banner tone="danger" title="Couldn't move everything">
            {failure}
          </Banner>
        )}
        <fieldset className="clients-choices" disabled={moving}>
          <legend className="clients-choices-label">Move to</legend>
          {clients.map((client) => (
            <label key={client.id} className="clients-choice">
              <input
                type="radio"
                className="clients-choice-input"
                name="move-to"
                value={client.id}
                checked={choice === client.id}
                onChange={() => {
                  setChoice(client.id);
                }}
              />
              <ClientMark color={colorOf(client)} letters={client.codeLetters} size="row" />
              <span className="clients-choice-words">
                <span className="clients-choice-title">{clientLabel(client)}</span>
                <span className="clients-choice-detail">{client.name}</span>
              </span>
            </label>
          ))}
          {offersOwn ? (
            <label className="clients-choice">
              <input
                type="radio"
                className="clients-choice-input"
                name="move-to"
                value={OWN}
                checked={choice === OWN}
                onChange={() => {
                  setChoice(OWN);
                }}
              />
              <ClientMark color={null} icon="own" size="row" />
              <span className="clients-choice-words">
                <span className="clients-choice-title">My own</span>
                <span className="clients-choice-detail">Your own items: no code, no split</span>
              </span>
            </label>
          ) : null}
          {directory.clients.length === 0 ? (
            <p className="clients-text ds-type-footnote ds-text-secondary">
              Add a client first to move items to them.
            </p>
          ) : null}
        </fieldset>
        {destinationClient === undefined ? null : (
          <ChoiceChips
            label="Codes"
            hint={
              givesNextCodes
                ? 'Each item takes the next code, in the order shown.'
                : 'The items move without a code. You type each one next.'
            }
            options={[
              {
                value: 'next',
                label: nextCodes === undefined ? 'Next codes' : `Next codes: ${nextCodes}`,
              },
              { value: 'typed', label: "I'll type the codes I wrote down" },
            ]}
            value={givesNextCodes ? 'next' : 'typed'}
            onChange={(value) => {
              setGivesNextCodes(value === 'next');
            }}
            disabled={moving}
          />
        )}
      </Stack>
    </Dialog>
  );
}
