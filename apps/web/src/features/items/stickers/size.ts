// The size stickers are made in (docs/features/pack-check.md, "The sticker size"): one for the
// account, which the server keeps, so the website and the iPad app make the same sticker. Choosing
// another here changes it on the iPad too, and the other way round. No item changes.
import { useMutation, useQuery, useQueryClient, queryOptions } from '@tanstack/react-query';
import { useCallback } from 'react';

import type { ApiClient } from '../../../api/client.ts';
import { unwrap } from '../../../api/problem.ts';
import { useApi } from '../../../app-context.tsx';
import { DEFAULT_STICKER_FORMAT, STICKER_FORMATS, type StickerFormat } from './label.ts';

export const STICKER_SIZE_QUERY_KEY = ['account', 'sticker-size'] as const;

/** The size an answer names; the standard one for a size this build does not know. */
function formatOf(id: string): StickerFormat {
  return STICKER_FORMATS.find((format) => format.id === id) ?? DEFAULT_STICKER_FORMAT;
}

const stickerSizeQuery = (api: ApiClient) =>
  queryOptions({
    queryKey: STICKER_SIZE_QUERY_KEY,
    queryFn: async ({ signal }) =>
      formatOf(unwrap(await api.GET('/v1/pack-check/stickers', { signal })).format),
  });

export interface StickerSize {
  /** The size to show as chosen; undefined until the server has said. */
  readonly format: StickerFormat | undefined;
  /**
   * The size to make a sticker in: the one shown, or read now. It throws when it cannot be read,
   * so a sticker is never made in a size that may not be hers.
   */
  readonly read: () => Promise<StickerFormat>;
  readonly choose: (format: StickerFormat) => void;
  /** Why the size just chosen was not kept; null when it was. */
  readonly problem: Error | null;
}

export function useStickerSize(): StickerSize {
  const api = useApi();
  const cache = useQueryClient();
  const { data } = useQuery(stickerSizeQuery(api));
  const save = useMutation({
    mutationFn: async (format: StickerFormat) =>
      formatOf(
        unwrap(await api.PUT('/v1/pack-check/stickers', { body: { format: format.id } })).format,
      ),
    onMutate: async (format) => {
      // A read under way would put the last size back.
      await cache.cancelQueries({ queryKey: STICKER_SIZE_QUERY_KEY });
      const last = cache.getQueryData<StickerFormat>(STICKER_SIZE_QUERY_KEY);
      // Shown, and used for the next sticker, while the server takes it.
      cache.setQueryData(STICKER_SIZE_QUERY_KEY, format);
      return { last };
    },
    onSuccess: (format) => {
      cache.setQueryData(STICKER_SIZE_QUERY_KEY, format);
    },
    onError: (_error, _format, context) => {
      cache.setQueryData(STICKER_SIZE_QUERY_KEY, context?.last);
    },
  });
  const read = useCallback(
    () => cache.query({ ...stickerSizeQuery(api), staleTime: 'static' }),
    [cache, api],
  );
  return {
    format: data,
    read,
    choose: save.mutate,
    problem: save.error,
  };
}
