/**
 * `contractRoute` registers a handler for one contract operation, looked up by operationId:
 * - the method and URL come from openapi.yaml, so a route cannot drift from the contract;
 * - the request is authenticated and resolved to a `Tenant` before the body is even read
 *   (only operations the contract secures can be registered, so none is public by mistake), and
 *   counted against its account's request limit (rate-limits.ts);
 * - an operation the contract marks device-only is refused to a sign-in from the web app, so a
 *   token taken from a browser can neither pose as the device that runs a seller's marketplaces
 *   nor hand over a marketplace session;
 * - path, query, and body are validated against the contract (bad path ids → 404, bad query or
 *   body → 422 `validation_failed` with `fieldErrors`);
 * - POSTs with an `Idempotency-Key` run through `runIdempotent`;
 * - input and reply types are the generated contract types for that operation.
 */
import type { operations } from '@listora/api-contract';
import type { Db, DbExecutor, JsonValue } from '@listora/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { AuthDriver, Identity } from '../auth/driver.ts';
import { ApiError, validationFailed } from '../errors.ts';
import { runIdempotent } from '../idempotency.ts';
import { limitAccount, type ApiRateLimiters } from '../rate-limits.ts';
import { authenticate, type SignUpPolicy, type Tenant } from '../tenancy.ts';
import { operationSpec } from './contract.ts';

export type OperationId = keyof operations;
type Operation<K extends OperationId> = operations[K];
type Responses<K extends OperationId> = Operation<K>['responses'];

type JsonBody<T> = T extends { content: { 'application/json': infer Body } } ? Body : never;

export type PathParams<K extends OperationId> = Operation<K>['parameters'] extends {
  path: infer Path;
}
  ? Path
  : Record<string, never>;

export type QueryParams<K extends OperationId> = Operation<K>['parameters'] extends {
  query?: infer Query;
}
  ? [Query] extends [never]
    ? Record<string, never>
    : NonNullable<Query>
  : Record<string, never>;

export type RequestBody<K extends OperationId> =
  Operation<K> extends { requestBody: infer Body } ? JsonBody<Body> : undefined;

type SuccessStatus<K extends OperationId> = Extract<keyof Responses<K>, 200 | 201 | 202 | 204>;

/** What a handler returns: one of the operation's success statuses and that status's body. */
export type ContractReply<K extends OperationId> = {
  [Status in SuccessStatus<K>]: Responses<K>[Status] extends {
    content: { 'application/json': infer Body };
  }
    ? { status: Status; body: Body }
    : { status: Status };
}[SuccessStatus<K>];

export interface ContractInput<K extends OperationId> {
  tenant: Tenant;
  /** The verified identity behind `tenant` (account deletion needs it). */
  identity: Identity;
  /** Use for every query. For an idempotent POST it is the request's transaction. */
  db: DbExecutor;
  params: PathParams<K>;
  query: QueryParams<K>;
  body: RequestBody<K>;
  request: FastifyRequest;
}

export type ContractHandler<K extends OperationId> = (
  input: ContractInput<K>,
) => Promise<ContractReply<K>>;

export interface RouteDependencies {
  db: Db;
  auth: AuthDriver;
  /** Who gets an account on their first sign-in. */
  signUp: SignUpPolicy;
  /** The per-account request limit, among the others (rate-limits.ts); none without it. */
  rateLimiters?: ApiRateLimiters | undefined;
}

/** Why a sign-in from the web app is refused an operation the contract marks device-only. */
export const DEVICE_ONLY_MESSAGE =
  'This can only be done in the Listora app on your iPad or iPhone, not in a browser.';

const IDEMPOTENCY_KEY = 'idempotency-key';
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

export function contractRoute<K extends OperationId>(
  app: FastifyInstance,
  deps: RouteDependencies,
  operationId: K,
  handler: ContractHandler<K>,
): void {
  const spec = operationSpec(operationId);
  if (!spec.secured) {
    throw new Error(
      `${operationId} is public in the contract; contractRoute serves only secured operations`,
    );
  }

  app.route({
    method: spec.method,
    url: spec.url,
    config: { rateLimit: 'account', operationId },
    // Before the body is parsed, so an unauthenticated client cannot make the server read it.
    onRequest: async (request) => {
      const { identity, tenant } = await authenticate(request, deps.auth, deps.db, deps.signUp);
      limitAccount(request, deps.rateLimiters, tenant.accountId);
      // Only a token the driver says is the app's: one it says nothing about is refused too.
      if (spec.deviceOnly && identity.client !== 'app') {
        throw new ApiError('forbidden', DEVICE_ONLY_MESSAGE);
      }
      request.identity = identity;
      request.tenant = tenant;
    },
    handler: async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant, identity } = request;
      if (!tenant || !identity) {
        throw new Error(`${operationId} reached its handler without a tenant`);
      }

      const path = spec.validatePath(request.params);
      // A malformed id names nothing that could exist.
      if (!path.ok)
        throw new ApiError(
          'not_found',
          "Listora can't find that. It may have been removed. Go back and pull down to refresh.",
        );
      const key = spec.idempotent ? idempotencyKey(request) : undefined;
      const query = spec.validateQuery(request.query);
      if (!query.ok) throw validationFailed(query.errors);
      let body: unknown;
      if (spec.validateBody) {
        if (request.body === undefined) {
          if (spec.bodyRequired) {
            throw new ApiError(
              'invalid_request',
              "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
            );
          }
        } else {
          const validated = spec.validateBody(request.body);
          if (!validated.ok) throw validationFailed(validated.errors);
          body = validated.value;
        }
      }

      const run = async (
        db: DbExecutor,
      ): Promise<{ status: number; body: JsonValue | undefined }> => {
        const result = await handler({
          tenant,
          identity,
          db,
          params: path.value as PathParams<K>,
          query: (query.value ?? {}) as QueryParams<K>,
          body: body as RequestBody<K>,
          request,
        });
        return {
          status: result.status,
          body: 'body' in result ? (result.body as JsonValue) : undefined,
        };
      };
      const response =
        key === undefined
          ? await run(deps.db)
          : await runIdempotent(
              deps.db,
              tenant,
              { key, operationId, request: { params: path.value, body } },
              run,
            );
      reply.code(response.status);
      return response.body === undefined ? reply.send() : reply.send(response.body);
    },
  });
}

function idempotencyKey(request: FastifyRequest): string {
  const value = request.headers[IDEMPOTENCY_KEY];
  if (typeof value !== 'string' || value === '') {
    throw new ApiError(
      'invalid_request',
      "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
    );
  }
  if (value.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ApiError(
      'invalid_request',
      "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
    );
  }
  return value;
}
