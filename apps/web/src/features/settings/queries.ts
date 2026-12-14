// What Settings reads and saves. Each answer is cached under one key, so the Settings page and
// the page that edits it share it, and a save puts the server's answer straight into the cache.
import type { components } from '@listora/api-contract/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';

export type Profile = components['schemas']['Profile'];
export type ProfileReplace = components['schemas']['ProfileReplace'];
export type DescriptionStyle = components['schemas']['DescriptionStyle'];
export type DescriptionStyleLayout = components['schemas']['DescriptionStyleLayout'];
export type Connection = components['schemas']['Connection'];

export const PROFILE_QUERY_KEY = ['account', 'profile'] as const;
export const DESCRIPTION_STYLE_QUERY_KEY = ['account', 'description-style'] as const;
export const CONNECTIONS_QUERY_KEY = ['connections'] as const;

export function useProfile() {
  const api = useApi();
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: async ({ signal }) => unwrap(await api.GET('/v1/account/profile', { signal })),
  });
}

/** Saves both names; one left out of `body` is cleared, as the contract says. */
export function useSaveProfile() {
  const api = useApi();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (body: ProfileReplace) =>
      unwrap(await api.PUT('/v1/account/profile', { body })),
    onSuccess: (saved) => {
      cache.setQueryData(PROFILE_QUERY_KEY, saved);
    },
  });
}

export function useDescriptionStyle() {
  const api = useApi();
  return useQuery({
    queryKey: DESCRIPTION_STYLE_QUERY_KEY,
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/account/description-style', { signal })),
    // The page holds what she is typing: a read behind her back must not move it.
    refetchOnWindowFocus: false,
  });
}

/** Saves the layout's instructions as the seller's own. */
export function useSaveDescriptionStyle() {
  const api = useApi();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: async (depop: string) =>
      unwrap(await api.PUT('/v1/account/description-style', { body: { depop } })),
    onSuccess: (saved) => {
      cache.setQueryData(DESCRIPTION_STYLE_QUERY_KEY, saved);
    },
  });
}

/** Every marketplace and its connection, to read. The web links and changes none. */
export function useConnections() {
  const api = useApi();
  return useQuery({
    queryKey: CONNECTIONS_QUERY_KEY,
    queryFn: async ({ signal }) => unwrap(await api.GET('/v1/connections', { signal })),
  });
}
