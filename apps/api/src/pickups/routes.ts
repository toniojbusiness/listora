import type { ItemClient, PickupClockItem } from '@listora/api-contract';
import { inTransaction, type DbExecutor, type DbTransaction } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import {
  addDays,
  isOpenPickup,
  isStillOut,
  loadPickupFacts,
  PICKUP_RULES,
  type Day,
  type PickupFact,
} from '@listora/today';
import type { FastifyInstance } from 'fastify';

import { clientRowsById, findClient } from '../clients/repository.ts';
import { itemClientView } from '../clients/views.ts';
import { confirmRemoval, shopList } from '../confirm.ts';
import { contractRoute } from '../contract/routes.ts';
import { notFound } from '../errors.ts';
import type { ApiRouteContext } from '../features.ts';
import { coverPhotoRows } from '../items/repository.ts';
import type { ListingViewContext } from '../listings/views.ts';
import type { PublicUrls } from '../photos/mapping.ts';
import type { Tenant } from '../tenancy.ts';
import {
  findPickupById,
  itemsOfPickup,
  itemsPickedUpThrough,
  liveMarketplacesByItem,
  returnedItemsStillListed,
  type PickupItemRow,
} from './repository.ts';
import { returnItem, sellerToday, undoItemReturn } from './return.ts';
import {
  inClockOrder,
  pickupClockItemView,
  pickupClockPickupView,
  rowState,
  type PickupItemViewContext,
} from './views.ts';

/**
 * Pickups and the 90-day clock (docs/features/pickups.md): `getPickupClock` (every pickup's
 * dates, days left, and tally; the heads-up list, the Give back list, and items given back
 * that are still listed), `getPickupClockPickup` (one pickup and its items), `returnItem`
 * (the day an item went back, and End listing for its live listings), and `undoItemReturn`.
 * The pickups themselves are made and dated in ../clients. The clock's rules are
 * `@listora/today`'s, which Today's cards read too.
 */
export function registerPickupRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  const views: ListingViewContext = { adapters: deps.connections.adapters };

  contractRoute(app, deps, 'getPickupClock', async ({ tenant, db, query }) => {
    const today = sellerToday(query.timeZone, deps.now());
    const scope = { clientId: query.clientId };
    if (scope.clientId !== undefined && !(await findClient(db, tenant, scope.clientId))) {
      throw notFound('Client');
    }
    const [facts, giveBack, headsUp, stillListed] = await Promise.all([
      loadPickupFacts(db, tenant.accountId, scope),
      itemsPickedUpThrough(
        db,
        tenant,
        { through: addDays(today, -PICKUP_RULES.giveBackDay) },
        scope,
      ),
      itemsPickedUpThrough(
        db,
        tenant,
        {
          from: addDays(today, 1 - PICKUP_RULES.giveBackDay),
          through: addDays(today, -PICKUP_RULES.headsUpDay),
        },
        scope,
      ),
      returnedItemsStillListed(db, tenant, scope),
    ]);
    const stillOut = (rows: readonly PickupItemRow[]) =>
      rows.filter((row) => isStillOut(rowState(row)));
    const lists = [stillOut(giveBack), stillOut(headsUp), stillListed];
    const context = await itemViewContext(db, tenant, lists.flat(), facts, today, deps.storage);
    const [giveBackItems, headsUpItems, stillListedItems] = lists.map((rows) =>
      itemViews(rows, context),
    );
    return {
      status: 200,
      body: {
        today,
        pickups: pickupViews(facts, context.clients, today),
        headsUp: headsUpItems ?? [],
        giveBack: giveBackItems ?? [],
        stillListed: stillListedItems ?? [],
      },
    };
  });

  contractRoute(app, deps, 'getPickupClockPickup', async ({ tenant, db, params, query }) => {
    const today = sellerToday(query.timeZone, deps.now());
    const pickup = await findPickupById(db, tenant, params.pickupId);
    if (!pickup) throw notFound('Pickup');
    const [facts, rows] = await Promise.all([
      loadPickupFacts(db, tenant.accountId, { clientId: pickup.client_id }),
      itemsOfPickup(db, tenant, pickup.id),
    ]);
    const fact = facts.find((candidate) => candidate.pickupId === pickup.id);
    const context = await itemViewContext(db, tenant, rows, facts, today, deps.storage);
    const client = context.clients.get(pickup.client_id);
    if (fact === undefined || client === undefined) throw notFound('Pickup');
    return {
      status: 200,
      body: {
        today,
        pickup: pickupClockPickupView(fact, client, today),
        items: inClockOrder(itemViews(rows, context)),
      },
    };
  });

  contractRoute(app, deps, 'returnItem', async ({ tenant, db, params, query, body, request }) => {
    // An idempotent POST runs in the request's transaction, as every listing action does.
    if (!db.isTransaction) throw new Error("returnItem must run in the request's transaction");
    const result = await returnItem(
      db as DbTransaction,
      tenant,
      {
        itemId: params.itemId,
        returnedOn: body.returnedOn,
        today: sellerToday(query.timeZone, deps.now()),
        key: String(request.headers['idempotency-key']),
        // The first tap only says which listings the return ends; the same tap again does it.
        confirm: ({ name, shops }) =>
          confirmRemoval(deps, tenant, request, {
            action: 'return_item',
            target: params.itemId,
            says: `This gives ${name === 'This item' ? 'this item' : name} back to its client and ends its ${shops.length === 1 ? 'listing' : 'listings'} on ${shopList(shops.map((shop) => MARKETPLACE_NAMES[shop]))}: buyers can no longer buy it there.`,
          }),
      },
      views,
    );
    return { status: 200, body: result };
  });

  contractRoute(app, deps, 'undoItemReturn', async ({ tenant, db, params }) =>
    inTransaction(db, async (trx) => {
      await undoItemReturn(trx, tenant, params.itemId);
      return { status: 204 };
    }),
  );
}

/** The pickups that still need the seller, the soonest to go back first; then the finished ones, newest first. */
function pickupViews(
  facts: readonly PickupFact[],
  clients: ReadonlyMap<string, ItemClient>,
  today: Day,
) {
  const open = facts.filter((fact) => isOpenPickup(fact.tally));
  const finished = facts.filter((fact) => !isOpenPickup(fact.tally)).toReversed();
  return [...open, ...finished].flatMap((fact) => {
    const client = clients.get(fact.clientId);
    return client === undefined ? [] : [pickupClockPickupView(fact, client, today)];
  });
}

/** The clients, cover photos, and live marketplaces the rows' views need: three lookups. */
async function itemViewContext(
  db: DbExecutor,
  tenant: Tenant,
  rows: readonly PickupItemRow[],
  facts: readonly PickupFact[],
  today: Day,
  urls: PublicUrls,
): Promise<PickupItemViewContext> {
  const itemIds = [...new Set(rows.map((row) => row.id))];
  const clientIds = [
    ...new Set([
      ...facts.map((fact) => fact.clientId),
      ...rows.flatMap((row) => row.client_id ?? []),
    ]),
  ];
  const [clients, covers, liveOn] = await Promise.all([
    clientRowsById(db, tenant, clientIds),
    coverPhotoRows(db, tenant, itemIds),
    liveMarketplacesByItem(db, tenant, itemIds),
  ]);
  return {
    today,
    clients: new Map([...clients].map(([id, row]) => [id, itemClientView(row)])),
    covers,
    liveOn,
    urls,
  };
}

function itemViews(
  rows: readonly PickupItemRow[],
  context: PickupItemViewContext,
): PickupClockItem[] {
  return rows.flatMap((row) => pickupClockItemView(row, context) ?? []);
}
