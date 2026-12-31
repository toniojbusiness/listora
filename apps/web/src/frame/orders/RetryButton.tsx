// Retry for a listing Listora could not end after a sale: on Today's marketplace issues and on
// the sold item's page. The shop is asked again; whether it worked shows in the server's words.
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { Button, toast } from '../../design/index.ts';

export function RetryButton({
  operationId,
  about,
}: {
  readonly operationId: string;
  /** What is tried again, for the button's full name: "Denim jacket on Depop". */
  readonly about: string;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST('/v1/operations/{operationId}/retry', {
          params: {
            path: { operationId },
            header: { 'Idempotency-Key': newIdempotencyKey() },
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries(),
    onError: (problem) => {
      toast(`${about}: ${problemWords(problem).message}`, { tone: 'danger' });
      void queryClient.invalidateQueries();
    },
  });
  return (
    <Button
      icon="refresh"
      aria-label={`Retry: ${about}`}
      loading={retry.isPending}
      onClick={() => {
        retry.mutate();
      }}
    >
      Retry
    </Button>
  );
}
