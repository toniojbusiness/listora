// Reading the 90-day clock and changing a pickup, through the contract's operations
// (docs/features/pickups.md, "The API"). Every read sends the seller's time zone, so the server
// says what day it is for her and counts every day itself; the page counts none.
import type { components } from '@listora/api-contract/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { newIdempotencyKey } from '../../api/client.ts';
import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';

export type PickupClock = components['schemas']['PickupClock'];
export type PickupDetail = components['schemas']['PickupClockPickupDetail'];
export type ClientPickup = components['schemas']['ClientPickup'];

/**
 * The seller's time zone as this computer keeps it (`America/New_York`). The server reads her
 * calendar day in it; the page only passes it on.
 */
export function sellerTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Every query of this feature starts with this, so one change asks all of them again. */
const PICKUPS_KEY = ['pickups'] as const;

/** Every pickup's clock, or one client's with `clientId`. */
export function usePickupClock(clientId: string | undefined) {
  const api = useApi();
  const timeZone = sellerTimeZone();
  return useQuery({
    queryKey: [...PICKUPS_KEY, 'clock', clientId ?? 'everyone', timeZone],
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/pickup-clock', {
          params: { query: { timeZone, ...(clientId === undefined ? {} : { clientId }) } },
          signal,
        }),
      ),
  });
}

/** One pickup's clock and the items that came in it. */
export function usePickup(pickupId: string) {
  const api = useApi();
  const timeZone = sellerTimeZone();
  return useQuery({
    queryKey: [...PICKUPS_KEY, 'pickup', pickupId, timeZone],
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/pickup-clock/pickups/{pickupId}', {
          params: { path: { pickupId }, query: { timeZone } },
          signal,
        }),
      ),
  });
}

/**
 * The key of one "New pickup": the same client and day sent again (after a failure, or a second
 * press) carries the same key, so the pickup is made once; another client or day is another
 * action with a key of its own.
 */
export class PickupKeys {
  #action = '';
  #key = '';

  keyFor(clientId: string, pickedUpOn: string): string {
    const action = `${clientId} ${pickedUpOn}`;
    if (action !== this.#action) {
      this.#action = action;
      this.#key = newIdempotencyKey();
    }
    return this.#key;
  }
}

/** "New pickup": the day the seller collected a bag from a client. */
export function useCreatePickup() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      readonly clientId: string;
      readonly pickedUpOn: string;
      readonly idempotencyKey: string;
    }) =>
      unwrap(
        await api.POST('/v1/clients/{clientId}/pickups', {
          params: {
            path: { clientId: input.clientId },
            header: { 'Idempotency-Key': input.idempotencyKey },
          },
          body: { pickedUpOn: input.pickedUpOn },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PICKUPS_KEY }),
  });
}

/** Moves a pickup's day; every date of its 90 days follows, on the server. */
export function useMovePickup() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      readonly clientId: string;
      readonly pickupId: string;
      readonly pickedUpOn: string;
    }) =>
      unwrap(
        await api.PUT('/v1/clients/{clientId}/pickups/{pickupId}', {
          params: { path: { clientId: input.clientId, pickupId: input.pickupId } },
          body: { pickedUpOn: input.pickedUpOn },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PICKUPS_KEY }),
  });
}

/** Deletes a pickup nothing came in. The server refuses one that has items. */
export function useDeletePickup() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { readonly clientId: string; readonly pickupId: string }) => {
      // `204` has no body to hand back; a refusal is thrown in the API's words.
      unwrap(
        await api.DELETE('/v1/clients/{clientId}/pickups/{pickupId}', {
          params: { path: { clientId: input.clientId, pickupId: input.pickupId } },
        }),
      );
    },
    // The deleted pickup's own page is left before it is asked for again (PickupPage.tsx).
    onSuccess: (_data, input) => {
      queryClient.removeQueries({ queryKey: [...PICKUPS_KEY, 'pickup', input.pickupId] });
      return queryClient.invalidateQueries({ queryKey: [...PICKUPS_KEY, 'clock'] });
    },
  });
}
