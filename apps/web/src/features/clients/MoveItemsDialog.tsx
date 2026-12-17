// Where items go: one of the clients, or the seller's own (the iPad's MoveItemsView and
// ItemMoveModel). To a client she also says how the items get their codes: the client's next
// ones, in the order shown, or the ones already written down, typed afterwards.
import { useRef, useState } from 'react';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  Button,
  ChoiceChips,
  ChoiceList,
  ClientMark,
  Dialog,
  RemovalDialog,
  Stack,
} from '../../design/index.ts';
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
  // A move that takes codes away asks first.
  const [confirmsCodes, setConfirmsCodes] = useState(false);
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
  // An item that changes hands loses the code it had from its client (`setItemsOwner`).
  const codesLost =
    destination === undefined
      ? []
      : items.flatMap((item) =>
          item.clientCode === undefined ||
          (destinationClient !== undefined && item.client?.id === destinationClient.id)
            ? []
            : [item.clientCode],
        );
  const whereTo = destinationClient === undefined ? 'My own' : clientLabel(destinationClient);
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
            // A move that takes codes away went through the question with the word typed.
            typedRemoval: codesLost.length > 0,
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
    <>
      <RemovalDialog
        open={open && confirmsCodes}
        title={
          codesLost.length === 1
            ? `Take the code ${codesLost[0] ?? ''} off this item?`
            : `Take ${String(codesLost.length)} codes off these items?`
        }
        message={`A code belongs to the client the item is with. Moving to ${whereTo} takes ${
          codesLost.length === 1
            ? `the code ${codesLost[0] ?? ''}`
            : `${String(codesLost.length)} codes (${codesLost.slice(0, 3).join(', ')}${codesLost.length > 3 ? ', and more' : ''})`
        } away for good, with the pickup the item came in and the day it was given back. A listing already on a shop keeps the code it was posted with. Nothing else changes on your shops.`}
        confirmLabel={
          codesLost.length === 1 ? 'Move and take the code off' : 'Move and take the codes off'
        }
        keepLabel={codesLost.length === 1 ? 'Keep the code' : 'Keep the codes'}
        busy={moving}
        onConfirm={() => {
          setConfirmsCodes(false);
          void move();
        }}
        onCancel={() => {
          setConfirmsCodes(false);
        }}
      />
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
                if (codesLost.length > 0) setConfirmsCodes(true);
                else void move();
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
          <ChoiceList
            label="Move to"
            options={[
              ...clients.map((client) => ({
                value: client.id,
                title: clientLabel(client),
                subtitle: client.name,
                leading: (
                  <ClientMark color={colorOf(client)} letters={client.codeLetters} size="row" />
                ),
              })),
              ...(offersOwn
                ? [
                    {
                      value: OWN,
                      title: 'My own',
                      subtitle: 'Your own items: no code, no split',
                      leading: <ClientMark color={null} icon="own" size="row" />,
                    },
                  ]
                : []),
            ]}
            value={choice ?? null}
            onChange={setChoice}
            disabled={moving}
          />
          {directory.clients.length === 0 ? (
            <p className="clients-text ds-type-footnote ds-text-secondary">
              Add a client first to move items to them.
            </p>
          ) : null}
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
    </>
  );
}
