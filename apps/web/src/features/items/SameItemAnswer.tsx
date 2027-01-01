// Her "same item" answer about a listing, on its marketplace's card: what she said, and the
// button that undoes it (docs/features/shop-removal.md, "Undoing an answer"). The button first
// says in one sentence what goes back, and only then does it. Every word is the server's.
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Banner, Button, Dialog, Stack, toast } from '../../design/index.ts';
import { marketplaceName, type Item } from './words.ts';

type Answer = NonNullable<Item['sameItemAnswers']>[number];

export function SameItemAnswer({ answer }: { readonly answer: Answer }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const explanation = useId();
  const [asking, setAsking] = useState(false);
  // The same undo sent again after a failure is the same undo.
  const [key] = useState(newIdempotencyKey);
  const [undoing, setUndoing] = useState(false);
  const [failure, setFailure] = useState<string>();

  const undo = async (): Promise<void> => {
    if (undoing) return;
    setUndoing(true);
    setFailure(undefined);
    try {
      const { itemId } = unwrap(
        await api.POST('/v1/listings/{listingId}/different-item', {
          params: {
            path: { listingId: answer.listingId },
            header: { 'Idempotency-Key': key },
          },
        }),
      );
      setAsking(false);
      toast(`The ${marketplaceName(answer.marketplace)} listing is on its own item now`, {
        tone: 'success',
      });
      await queryClient.invalidateQueries();
      // The item the listing is on now is read afresh when she opens it.
      queryClient.removeQueries({ queryKey: ['items', 'item', itemId] });
    } catch (refusal) {
      setFailure(problemWords(refusal).message);
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div className="items-answer">
      <p className="items-note">{answer.words}</p>
      <Button
        variant="tertiary"
        onClick={() => {
          setFailure(undefined);
          setAsking(true);
        }}
      >
        {answer.undoLabel}
      </Button>
      <Dialog
        open={asking}
        onClose={() => {
          setAsking(false);
        }}
        title={`${answer.undoLabel}?`}
        size="small"
        busy={undoing}
        describedBy={explanation}
        actions={
          <>
            <Button
              variant="tertiary"
              disabled={undoing}
              onClick={() => {
                setAsking(false);
              }}
            >
              Keep it as the same item
            </Button>
            <Button
              variant="primary"
              loading={undoing}
              onClick={() => {
                void undo();
              }}
            >
              {answer.undoLabel}
            </Button>
          </>
        }
      >
        <Stack gap="md">
          <p id={explanation}>{answer.undoExplanation}</p>
          {failure === undefined ? null : (
            <Banner tone="danger" title="Nothing changed">
              {failure}
            </Banner>
          )}
        </Stack>
      </Dialog>
    </div>
  );
}
