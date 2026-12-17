// The To pull list and its two changes, through the contract's operations
// (docs/features/pack-check.md, "Pulling"). Every call sends the seller's time zone, so the
// server names the day an item sold on her calendar; the page words and counts nothing itself.
import type { components } from '@listora/api-contract/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { newIdempotencyKey } from '../../api/client.ts';
import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import { sellerTimeZone } from '../../frame/time-zone.ts';

export type PullList = components['schemas']['PullList'];
export type PullBin = components['schemas']['PullBin'];
export type PullItem = components['schemas']['PullItem'];
export type PullScan = components['schemas']['PullScan'];

const PULLS_KEY = ['pulls'] as const;

/** The sold items still on the shelf, by bin. */
export function usePullList() {
  const api = useApi();
  const timeZone = sellerTimeZone();
  return useQuery({
    queryKey: [...PULLS_KEY, 'list', timeZone],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/pack-check/pulls', { params: { query: { timeZone } }, signal })),
  });
}

/**
 * The key of one "Mark as pulled": the same code sent again after a failure carries the same
 * key, so the answer is the first one's; once it was answered, the next press is a new scan.
 */
export class PullKeys {
  #code = '';
  #key = '';

  keyFor(code: string): string {
    if (code !== this.#code || this.#key === '') {
      this.#code = code;
      this.#key = newIdempotencyKey();
    }
    return this.#key;
  }

  /** The scan was answered: the same code typed again is asked afresh. */
  answered(): void {
    this.#key = '';
  }
}

/** A code typed at the shelf: what it means, and the item marked pulled when it sold. */
export function usePullItem() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { readonly code: string; readonly idempotencyKey: string }) =>
      unwrap(
        await api.POST('/v1/pack-check/pulls', {
          params: {
            query: { timeZone: sellerTimeZone() },
            header: { 'Idempotency-Key': input.idempotencyKey },
          },
          body: { code: input.code },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PULLS_KEY }),
  });
}

/** "Put it back": the item is to pull again. */
export function usePutBack() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { readonly saleId: string; readonly itemId: string }) =>
      unwrap(
        await api.DELETE('/v1/pack-check/orders/{saleId}/pulls/{itemId}', {
          params: {
            path: { saleId: input.saleId, itemId: input.itemId },
            query: { timeZone: sellerTimeZone() },
          },
        }),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PULLS_KEY }),
  });
}

/** Turns Pack check on, which pulling needs. */
export function useTurnPackCheckOn() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(await api.PUT('/v1/pack-check/settings', { body: { enabled: true } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PULLS_KEY }),
  });
}
