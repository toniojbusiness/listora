import type { paths } from '@listora/api-contract/types';
import createClient, { type Client } from 'openapi-fetch';

import { SignInError } from '../session/driver.ts';
import { SignedOutError, type Session } from '../session/session.ts';
import { ApiProblem, unreachable } from './problem.ts';

/**
 * The typed API client: every path, parameter, body, and answer is the contract's
 * (`@listora/api-contract/types`), so a call that does not match the contract fails the type
 * check, as on the server.
 *
 *     const clients = unwrap(await api.GET('/v1/clients'));
 */
export type ApiClient = Client<paths>;

/** Answers are compressed only for a caller that asks (apps/api/src/compression.ts). */
const COMPRESSION_HEADER = 'x-listora-compression';

export interface ApiClientOptions {
  readonly baseUrl: string;
  readonly session: Pick<Session, 'bearer' | 'bearerAfterRefusal' | 'refused'>;
  readonly fetch?: (request: Request) => Promise<Response>;
}

/**
 * A key for one action of the seller's. Every POST must carry an `Idempotency-Key` (the
 * contract's types refuse a call without one): make the key when the action starts, and send the
 * same key again when the same action is retried, so it happens once.
 */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/**
 * The header a removal's request carries once the seller typed the word in the removal's
 * question (`RemovalDialog`): `Listora-Confirm: remove`, the API's `CONFIRM_HEADER`. The API
 * removes an item, a shop's link, a client, or the account, or ends a listing, only for a
 * request that carries it; one without it changes nothing and is answered with what it would
 * do (docs/features/shop-removal.md, "Before anything is removed"). Only a call made from that
 * question's own button sends it:
 *
 *     api.DELETE('/v1/clients/{clientId}', { params, headers: TYPED_REMOVAL })
 */
export const TYPED_REMOVAL = { 'Listora-Confirm': 'remove' } as const;

/**
 * The client, signed in as the session's seller. Each request:
 *
 * - carries the session's bearer token, renewed first when it is about to run out;
 * - is sent again once, with a renewed bearer, when the API answers `401`. A second `401` ends
 *   the session, and the page shows the sign-in;
 * - never sends a cookie, and is never kept by the browser's cache.
 *
 * A request that gets no answer throws an `ApiProblem` with the code `unreachable`; an answer
 * that is an error is returned to the caller, who reads it with `unwrap`.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const send = options.fetch ?? ((request: Request) => fetch(request));
  const { session } = options;

  const attempt = async (request: Request, bearer: string): Promise<Response> => {
    request.headers.set('authorization', `Bearer ${bearer}`);
    try {
      return await send(request);
    } catch {
      throw unreachable();
    }
  };

  const bearerOr = async (ask: () => Promise<string>): Promise<string> => {
    try {
      return await ask();
    } catch (error) {
      if (error instanceof SignedOutError) throw endedProblem();
      if (error instanceof SignInError) throw unreachable();
      throw error;
    }
  };

  return createClient<paths>({
    baseUrl: options.baseUrl,
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    fetch: async (request) => {
      request.headers.set(COMPRESSION_HEADER, 'accepted');
      // A body can be read once, so the second try is made from a copy taken before the first.
      const again = request.clone();
      const bearer = await bearerOr(() => session.bearer());
      const response = await attempt(request, bearer);
      if (response.status !== 401) return response;
      const renewed = await bearerOr(() => session.bearerAfterRefusal(bearer));
      const second = await attempt(again, renewed);
      if (second.status === 401) session.refused();
      return second;
    },
  });
}

function endedProblem(): ApiProblem {
  return new ApiProblem({
    status: 401,
    code: 'unauthenticated',
    message: 'Your session has ended. Sign in again.',
  });
}
