// The codes of the items just moved to a client, when she chose to type the codes already
// written down: a field per item, and the next codes for whatever is left (the iPad's
// ItemCodesView and ItemCodesModel).
import { useState } from 'react';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Banner, Button, Card, Dialog, Stack, Thumbnail } from '../../design/index.ts';
import { firstBatch, moveItems, useChanged, useDirectory } from './api.ts';
import { ItemCodeField } from './ItemCodeField.tsx';
import { ItemCodeTag } from './ItemLines.tsx';
import { clientLabel, displayTitle, thumbnailUrl, type Client, type ItemSummary } from './items.ts';

import './clients.css';

export function ItemCodesDialog({
  open,
  items: moved,
  client: owner,
  onClose,
}: {
  readonly open: boolean;
  /** The items that wait for a code, in the order they were moved. */
  readonly items: readonly ItemSummary[];
  readonly client: Client;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const changed = useChanged();
  const directory = useDirectory();
  // The client as they are now: their next code moves on as codes are given.
  const client = directory.client(owner.id) ?? owner;
  const [items, setItems] = useState(moved);
  const [assigning, setAssigning] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const waiting = items.filter((item) => item.clientCode === undefined);

  const adopt = (latest: readonly ItemSummary[]): void => {
    const byId = new Map(latest.map((item) => [item.id, item]));
    setItems((before) => before.map((item) => byId.get(item.id) ?? item));
  };

  /** Gives every item still without a code the client's next one, in the order shown. */
  const giveNextCodes = async (): Promise<void> => {
    if (assigning || waiting.length === 0) return;
    setAssigning(true);
    setFailure(undefined);
    let remaining = waiting;
    try {
      while (remaining.length > 0) {
        const batch = firstBatch(remaining);
        adopt(
          await moveItems(api, {
            itemIds: batch.map((item) => item.id),
            destination: { kind: 'client', clientId: client.id },
            assignCodes: true,
            idempotencyKey: newIdempotencyKey(),
          }),
        );
        remaining = remaining.slice(batch.length);
      }
    } catch (problem) {
      setFailure(problemWords(problem).message);
    }
    await changed();
    setAssigning(false);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Codes for ${clientLabel(client)}`}
      size="large"
      busy={assigning}
      actions={
        <>
          {waiting.length === 0 ? null : (
            <Button
              loading={assigning}
              onClick={() => {
                void giveNextCodes();
              }}
            >
              {waiting.length === 1 ? 'Give it the next code' : 'Give the rest the next codes'}
            </Button>
          )}
          <Button variant="primary" onClick={onClose} disabled={assigning}>
            Done
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <p className="clients-text ds-type-subheadline ds-text-secondary">
          Type the code you wrote down for each item, or give the rest {clientLabel(client)}&apos;s
          next codes.
        </p>
        {failure === undefined ? null : (
          <Banner tone="danger" title="Couldn't give the next codes">
            {failure}
          </Banner>
        )}
        {items.map((item) => (
          <Card key={item.id} variant="flat">
            <Stack gap="sm">
              <div className="clients-item-head">
                <Thumbnail src={thumbnailUrl(item)} />
                <div className="clients-item-head-words">
                  <div>
                    <ItemCodeTag item={item} />
                  </div>
                  <p className="clients-item-head-title ds-type-headline">{displayTitle(item)}</p>
                </div>
              </div>
              <ItemCodeField
                // A code given with the others, in one call, shows in the field.
                key={item.clientCode ?? ''}
                item={item}
                client={client}
                onSaved={(code) => {
                  adopt([{ ...item, clientCode: code }]);
                }}
              />
            </Stack>
          </Card>
        ))}
      </Stack>
    </Dialog>
  );
}
