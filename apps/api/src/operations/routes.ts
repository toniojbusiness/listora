import {
  cancelOperation,
  ConcurrentOperationChangeError,
  IdempotencyConflictError,
  InvalidOperationError,
  InvalidTransitionError,
  OperationNotFoundError,
  ReadOnlyConnectionError,
  retryOperation,
  SupersededOperationError,
  tryOperationNow,
} from '@listora/operations';
import type { OperationStatus } from '@listora/db';
import type { FastifyInstance } from 'fastify';

import { contractRoute } from '../contract/routes.ts';
import { ApiError, notFound } from '../errors.ts';
import type { ApiRouteContext } from '../features.ts';
import { currentListingContent } from '../listings/actions.ts';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor } from '../pagination.ts';
import type { Tenant } from '../tenancy.ts';
import { findOperation, listEventRows, listOperationRows } from './repository.ts';
import { eventView, operationView } from './views.ts';

/**
 * Marketplace operations and their history (docs/features/operations.md): `listOperations`,
 * `getOperation`, `listOperationEvents`, and the Retry, Try now, and Cancel actions, which go
 * through the operation engine's own commands so its rules (fresh attempts that read back first;
 * only a waiting attempt moved to now; never cancel what may have been sent) hold for every
 * client. The engine asks the API for a failed listing's content as it is now, which only the
 * API can build (the item, its photos' addresses, the listing's own text).
 */
export function registerOperationRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  contractRoute(app, deps, 'listOperations', async ({ tenant, db, query }) => {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const rows = await listOperationRows(db, tenant, {
      itemId: query.itemId,
      listingId: query.listingId,
      statuses: query.status,
      beforeId: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
      limit,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      status: 200,
      body: {
        data: page.map((row) => operationView(row, row)),
        ...(rows.length > limit && last ? { nextCursor: encodeCursor(last.id) } : {}),
      },
    };
  });

  contractRoute(app, deps, 'getOperation', async ({ tenant, db, params }) => {
    const row = await findOperation(db, tenant, params.operationId);
    if (!row) throw notFound('Change');
    return { status: 200, body: operationView(row, row) };
  });

  contractRoute(app, deps, 'listOperationEvents', async ({ tenant, db, params, query }) => {
    const operation = await findOperation(db, tenant, params.operationId);
    if (!operation) throw notFound('Change');
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    const rows = await listEventRows(db, tenant, operation.id, {
      afterId: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
      limit,
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      status: 200,
      body: {
        data: page.map((row) => eventView(row, operation)),
        ...(rows.length > limit && last ? { nextCursor: encodeCursor(last.id) } : {}),
      },
    };
  });

  contractRoute(app, deps, 'retryOperation', async ({ tenant, db, params }) => {
    const operation = await engineCommand(() =>
      retryOperation(db, target(tenant, params.operationId), {
        // A failed listing that left nothing on the shop goes again as the item and the listing
        // are now, so what she corrected after the failure is what the shop gets
        // (docs/features/failed-posts.md).
        currentContent: (trx, failed) =>
          currentListingContent(
            trx,
            tenant,
            failed.listing_id,
            failed.kind === 'relist' ? 'put back for sale' : 'listed',
            deps,
          ),
      }),
    );
    const row = await findOperation(db, tenant, operation.id);
    if (!row) throw notFound('Change');
    return { status: 202, body: operationView(row, row) };
  });

  contractRoute(app, deps, 'tryOperationNow', async ({ tenant, db, params }) => {
    const operation = await engineCommand(() =>
      tryOperationNow(db, target(tenant, params.operationId)),
    );
    const row = await findOperation(db, tenant, operation.id);
    if (!row) throw notFound('Change');
    return { status: 200, body: operationView(row, row) };
  });

  contractRoute(app, deps, 'cancelOperation', async ({ tenant, db, params }) => {
    const operation = await engineCommand(() =>
      cancelOperation(db, target(tenant, params.operationId)),
    );
    const row = await findOperation(db, tenant, operation.id);
    if (!row) throw notFound('Change');
    return { status: 200, body: operationView(row, row) };
  });
}

function target(tenant: Tenant, operationId: string) {
  return { accountId: tenant.accountId, operationId };
}

/**
 * Runs an operation engine command, turning the engine's refusals into the contract's errors.
 * The engine filters by account, so another account's operation is not found.
 */
export async function engineCommand<T>(command: () => Promise<T>): Promise<T> {
  try {
    return await command();
  } catch (error) {
    throw engineError(error) ?? error;
  }
}

export function engineError(error: unknown): ApiError | undefined {
  if (error instanceof OperationNotFoundError) return notFound('Change');
  if (error instanceof ReadOnlyConnectionError) {
    return new ApiError('connection_read_only', error.message, { cause: error });
  }
  if (error instanceof SupersededOperationError) {
    return new ApiError(
      'invalid_state_transition',
      'You changed this listing again after this, so this older change can no longer be tried again.',
      { cause: error },
    );
  }
  if (error instanceof InvalidTransitionError) {
    const state = STATE_WORDS[error.from];
    return new ApiError(
      'invalid_state_transition',
      error.to === 'canceled'
        ? `This change is ${state}, so it can no longer be canceled.`
        : error.to === 'running'
          ? `Only a change that is waiting to try again can be tried now. This one is ${state}.`
          : `Only a change that didn't go through can be tried again. This one is ${state}.`,
      { cause: error },
    );
  }
  if (error instanceof ConcurrentOperationChangeError) {
    return new ApiError(
      'invalid_state_transition',
      'This change just moved on. Pull down to refresh, then try again.',
      { cause: error },
    );
  }
  if (error instanceof IdempotencyConflictError) {
    return new ApiError('idempotency_key_reused', error.message, { cause: error });
  }
  if (error instanceof InvalidOperationError) {
    return new ApiError('invalid_state_transition', error.message, { cause: error });
  }
  return undefined;
}

const STATE_WORDS = {
  queued: 'waiting to start',
  running: 'under way',
  retrying: 'waiting to try again',
  verifying: 'being checked',
  succeeded: 'done',
  failed: 'failed',
  needs_user_action: 'waiting for you',
  canceled: 'canceled',
} as const satisfies Record<OperationStatus, string>;
