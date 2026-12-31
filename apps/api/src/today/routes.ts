import type { ObjectStorage } from '@listora/storage';
import {
  InvalidSummarySettingsError,
  isTimeZone,
  loadSummarySettings,
  loadToday,
  saveSummarySettings,
} from '@listora/today';
import type { FastifyInstance } from 'fastify';

import { contractRoute, type RouteDependencies } from '../contract/routes.ts';
import { validationFailed } from '../errors.ts';
import { coverPhotoRows } from '../items/repository.ts';

import { loadTodayKeep } from './keep.ts';
import { summarySettingsView, todayView } from './views.ts';

export interface TodayRouteDependencies extends RouteDependencies {
  /** The cards' item photo URLs. */
  storage: ObjectStorage;
  now: () => Date;
}

/**
 * `getToday`: what needs the seller, computed on every request from plain queries
 * (`loadToday` in @listora/today; docs/features/today.md), on the seller's day in `timeZone`
 * for the cards about a client's pickup (docs/features/pickups.md), with what a seller with
 * clients keeps of each week's money (keep.ts). `getTodaySettings` and
 * `replaceTodaySettings`: the morning summary notification's setting.
 */
export function registerTodayRoutes(app: FastifyInstance, deps: TodayRouteDependencies): void {
  contractRoute(app, deps, 'getToday', async ({ tenant, db, query }) => {
    if (query.timeZone !== undefined && !isTimeZone(query.timeZone)) {
      throw validationFailed([
        { field: 'timeZone', message: 'must be a time zone, for example America/New_York' },
      ]);
    }
    const summary = await loadToday(db, tenant.accountId, deps.now(), {
      timeZone: query.timeZone,
    });
    const { toPack, toShip, completed } = summary.orders;
    const itemIds = [
      ...summary.cards.flatMap((card) => ('item' in card ? [card.item.id] : [])),
      ...[...toPack, ...toShip, ...completed].flatMap((order) =>
        order.items.map((item) => item.itemId),
      ),
      ...summary.issues.map((issue) => issue.item.id),
    ];
    const [covers, keep] = await Promise.all([
      coverPhotoRows(db, tenant, [...new Set(itemIds)]),
      loadTodayKeep(db, tenant, summary.money, query.timeZone),
    ]);
    return { status: 200, body: todayView(summary, covers, deps.storage, keep) };
  });

  contractRoute(app, deps, 'getTodaySettings', async ({ tenant, db }) => ({
    status: 200,
    body: summarySettingsView(await loadSummarySettings(db, tenant.accountId)),
  }));

  contractRoute(app, deps, 'replaceTodaySettings', async ({ tenant, db, body }) => {
    try {
      const saved = await saveSummarySettings(db, tenant.accountId, {
        enabled: body.enabled,
        localTime: body.time,
        timeZone: body.timeZone,
      });
      return { status: 200, body: summarySettingsView(saved) };
    } catch (error) {
      if (error instanceof InvalidSummarySettingsError) {
        throw validationFailed([
          { field: error.field === 'localTime' ? 'time' : 'timeZone', message: error.message },
        ]);
      }
      throw error;
    }
  });
}
