// Pack, Already Shipped, and their undos, with one press each (docs/features/today.md, "Sold
// items"): the same buttons on Today, on a sale's page, and on a sold item's page. They change
// Listora's own record only, and nothing asks her to scan or to confirm: Undo is offered right
// after, and stays on the order.
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Button, dismissToasts, toast } from '../../design/index.ts';
import type { Fulfillment } from './order-words.ts';
import './orders.css';

type Step = 'pack' | 'ship' | 'unpack' | 'unship';

/** What a step says once it is done, and the step that takes it back. */
const DONE: Readonly<Record<Step, { readonly said: string; readonly undo?: Step }>> = {
  pack: { said: 'Packed', undo: 'unpack' },
  ship: { said: 'Shipped', undo: 'unship' },
  unpack: { said: 'Back in To Pack' },
  unship: { said: 'Not shipped after all' },
};

function useOrderStep(saleId: string, name: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  const step = useMutation({
    mutationFn: async (asked: Step) => {
      const params = {
        path: { saleId },
        header: { 'Idempotency-Key': newIdempotencyKey() },
      };
      switch (asked) {
        case 'pack':
          return unwrap(await api.POST('/v1/sales/{saleId}/pack', { params }));
        case 'unpack':
          return unwrap(await api.POST('/v1/sales/{saleId}/unpack', { params }));
        case 'ship':
          return unwrap(await api.POST('/v1/sales/{saleId}/ship', { params, body: {} }));
        case 'unship':
          return unwrap(await api.POST('/v1/sales/{saleId}/unship', { params }));
      }
    },
    onSuccess: async (sale, asked) => {
      queryClient.setQueryData(['sales', 'sale', saleId], sale);
      const { said, undo } = DONE[asked];
      // Working through many, only the last one is said: every order keeps its own Undo.
      dismissToasts();
      toast(`${said}: ${name}`, {
        tone: 'success',
        ...(undo === undefined
          ? {}
          : {
              action: {
                label: 'Undo',
                onAction: () => {
                  step.mutate(undo);
                },
              },
            }),
      });
      // Today, Sales, the item, and To pull all say where the order stands.
      await queryClient.invalidateQueries();
    },
    onError: (problem) => {
      toast(`${name}: ${problemWords(problem).message}`, { tone: 'danger' });
      void queryClient.invalidateQueries();
    },
  });
  return step;
}

export function OrderButtons({
  saleId,
  name,
  fulfillment,
}: {
  readonly saleId: string;
  /** What the order is, for the buttons' full names and what is said when one is done. */
  readonly name: string;
  readonly fulfillment: Fulfillment;
}) {
  const step = useOrderStep(saleId, name);
  const button = (
    asked: Step,
    words: string,
    variant: 'primary' | 'secondary' | 'tertiary',
    full = `${words}: ${name}`,
  ) => (
    <Button
      key={asked}
      variant={variant}
      aria-label={full}
      loading={step.isPending && step.variables === asked}
      disabled={step.isPending}
      onClick={() => {
        step.mutate(asked);
      }}
    >
      {words}
    </Button>
  );
  const { canPack, canShip, canUndoPack, canUndoShip } = fulfillment;
  if (!canPack && !canShip && !canUndoPack && !canUndoShip) return null;
  return (
    <div className="order-buttons">
      {canPack ? button('pack', 'Pack', 'primary') : null}
      {canShip ? button('ship', 'Already Shipped', canPack ? 'secondary' : 'primary') : null}
      {canUndoPack ? button('unpack', 'Undo', 'tertiary', `Undo packed: ${name}`) : null}
      {canUndoShip ? button('unship', 'Undo', 'tertiary', `Undo shipped: ${name}`) : null}
    </div>
  );
}
