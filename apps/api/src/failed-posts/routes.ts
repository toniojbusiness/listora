import type { DbExecutor } from '@listora/db';
import type { FastifyInstance } from 'fastify';

import { contractRoute } from '../contract/routes.ts';
import type { ApiRouteContext } from '../features.ts';
import { decodeCursor, DEFAULT_PAGE_SIZE, encodeCursor } from '../pagination.ts';
import { failedPostRows } from './repository.ts';
import { failedPostViews, type FailedPostViewContext } from './views.ts';

/**
 * `listFailedPosts` (docs/features/failed-posts.md): the listings that did not go through, each
 * with the shop's form as the next try sends it. A read only: it writes nothing, so opening and
 * closing a failed listing's details leaves the item, the listing, and the change as they were.
 */
export function registerFailedPostRoutes(app: FastifyInstance, context: ApiRouteContext): void {
  const views: FailedPostViewContext = {
    adapters: context.connections.adapters,
    storage: context.storage,
  };

  contractRoute(app, context, 'listFailedPosts', async ({ tenant, db, query }) => {
    const limit = query.limit ?? DEFAULT_PAGE_SIZE;
    // One snapshot, so a listing that is tried again meanwhile is read whole or not at all.
    const read = async (snapshot: DbExecutor) => {
      const rows = await failedPostRows(snapshot, tenant, {
        itemId: query.itemId,
        listingId: query.listingId,
        beforeId: query.cursor === undefined ? undefined : decodeCursor(query.cursor),
        limit,
      });
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        data: await failedPostViews(snapshot, tenant, page, views),
        ...(rows.length > limit && last ? { nextCursor: encodeCursor(last.id) } : {}),
      };
    };
    const body = db.isTransaction
      ? await read(db)
      : await db.transaction().setIsolationLevel('repeatable read').execute(read);
    return { status: 200, body };
  });
}
