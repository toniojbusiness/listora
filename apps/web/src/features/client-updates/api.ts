// Reading and changing client updates: the five `client-updates` operations of the contract
// (docs/features/client-updates.md, "The API"). The words, the sums, and who is due come from the
// server; nothing here writes a sentence or counts a day.
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import type { Channel, ClientUpdate } from './words.ts';

const ROOT = 'client-updates';
const listKey = (timeZone: string) => [ROOT, 'list', timeZone] as const;
const updateKey = (clientId: string, timeZone: string) =>
  [ROOT, 'update', clientId, timeZone] as const;

/** Every client's update in one line, the ones due first. */
export function useClientUpdates() {
  const api = useApi();
  const timeZone = sellerTimeZone();
  return useQuery({
    queryKey: listKey(timeZone),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/client-updates', { params: { query: { timeZone } }, signal })),
  });
}

/** The update written for one client, as their sales and items are now. */
export function useClientUpdate(clientId: string) {
  const api = useApi();
  const timeZone = sellerTimeZone();
  return useQuery({
    queryKey: updateKey(clientId, timeZone),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/client-updates/{clientId}', {
          params: { path: { clientId }, query: { timeZone } },
          signal,
        }),
      ),
  });
}

/** Shows the update a change answered with at once, and reads the list of who is due again. */
function show(queryClient: QueryClient, clientId: string, timeZone: string, update: ClientUpdate) {
  queryClient.setQueryData(updateKey(clientId, timeZone), update);
  void queryClient.invalidateQueries({ queryKey: [ROOT, 'list'] });
}

/** Keeps a text or an email as how the client gets their update. */
export function useSetChannel(clientId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    // One at a time, in the order chosen: the way chosen last is the one the server ends with.
    scope: { id: `client-update-channel:${clientId}` },
    mutationFn: async (channel: Channel) => {
      const timeZone = sellerTimeZone();
      const update = unwrap(
        await api.PUT('/v1/client-updates/{clientId}/channel', {
          params: { path: { clientId }, query: { timeZone } },
          body: { channel },
        }),
      );
      return { update, timeZone };
    },
    onSuccess: ({ update, timeZone }) => {
      show(queryClient, clientId, timeZone, update);
    },
  });
}

/**
 * Adds today to the client's sent log. `idempotencyKey` is made when the seller presses the
 * button and sent again unchanged on a retry, so one update is logged once.
 */
export function useRecordSent(clientId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ idempotencyKey }: { readonly idempotencyKey: string }) => {
      const timeZone = sellerTimeZone();
      const update = unwrap(
        await api.POST('/v1/client-updates/{clientId}/sent', {
          params: {
            path: { clientId },
            query: { timeZone },
            header: { 'Idempotency-Key': idempotencyKey },
          },
          // Listora did not open a message that reported back, so the seller says it went: the
          // way the iPad logs an update that was copied, or opened through a `mailto:` link.
          body: { via: 'other' },
        }),
      );
      return { update, timeZone };
    },
    onSuccess: ({ update, timeZone }) => {
      show(queryClient, clientId, timeZone, update);
    },
  });
}

/** Takes a line off the sent log, for one marked by mistake. */
export function useRemoveSent(clientId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sentId: string) => {
      const answer = await api.DELETE('/v1/client-updates/{clientId}/sent/{sentId}', {
        params: { path: { clientId, sentId } },
      });
      // A line already gone is what was asked for; the read below shows the log as it is.
      if (answer.response.status !== 404) unwrap(answer);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: [ROOT] }),
  });
}
