import type {
  Today,
  TodayCard as ContractCard,
  TodayIssue,
  TodayItem,
  TodayMoneyPeriod,
  TodayOrder as ContractOrder,
  TodayShipment,
  TodaySummarySettings,
} from '@listora/api-contract';
import { assertNever } from '@listora/shared';
import type {
  MoneyPeriod,
  TodayCard,
  TodayIssue as Issue,
  TodayItemRef,
  TodayOrder,
  TodaySummary,
  TodaySummarySettings as Settings,
} from '@listora/today';

import { photoFromRow, type PhotoRow, type PublicUrls } from '../photos/mapping.ts';
import { keepView, type KeepTotals } from '../profit/keep.ts';
import { fulfillmentView } from '../sales/views.ts';
import type { TodayKeep } from './keep.ts';

/**
 * The contract's `Today`; `covers` holds the cards' items' cover photos, and `keep` what a
 * seller with clients keeps of each week (null for a seller without).
 */
export function todayView(
  summary: TodaySummary,
  covers: ReadonlyMap<string, PhotoRow>,
  urls: PublicUrls,
  keep: TodayKeep | null = null,
): Today {
  const currency = summary.money.currency;
  const period = (value: MoneyPeriod, kept: KeepTotals | undefined): TodayMoneyPeriod => ({
    start: value.start.toISOString(),
    end: value.end.toISOString(),
    sales: value.sales,
    itemsSold: value.itemsSold,
    salesTotal: { amountCents: value.salesCents, currency },
    ...(value.profitCents === null ? {} : { profit: { amountCents: value.profitCents, currency } }),
    profitPendingSales: value.profitPendingSales,
    ...(kept === undefined ? {} : { keep: keepView(kept) }),
  });
  return {
    generatedAt: summary.generatedAt.toISOString(),
    cards: summary.cards.map((card) => cardView(card, covers, urls)),
    money: {
      thisWeek: period(summary.money.thisWeek, keep?.thisWeek),
      lastWeek: period(summary.money.lastWeek, keep?.lastWeek),
    },
    orders: {
      toPack: summary.orders.toPack.map((order) => orderView(order, covers, urls)),
      toShip: summary.orders.toShip.map((order) => orderView(order, covers, urls)),
      completed: summary.orders.completed.map((order) => orderView(order, covers, urls)),
    },
    issues: summary.issues.map((issue) => issueView(issue, covers, urls)),
  };
}

/** The contract's `TodayOrder`: only what packing it needs. */
function orderView(
  order: TodayOrder,
  covers: ReadonlyMap<string, PhotoRow>,
  urls: PublicUrls,
): ContractOrder {
  return {
    saleId: order.saleId,
    marketplace: order.marketplace,
    soldAt: order.soldAt.toISOString(),
    ...(order.shipBy === null ? {} : { shipBy: order.shipBy.toISOString() }),
    salePrice: { amountCents: order.salePriceCents, currency: order.currency },
    items: order.items.map((item) => {
      const size = item.sizeLabel?.trim() ?? '';
      return {
        ...itemView({ id: item.itemId, sku: item.sku, title: item.title }, covers, urls),
        ...(item.clientCode === null ? {} : { clientCode: item.clientCode }),
        ...(size === '' ? {} : { sizeLabel: size.slice(0, 100) }),
        ...locationView(item.location),
      };
    }),
    fulfillment: fulfillmentView(order.fulfillment),
  };
}

/** The contract's `TodayIssue`. */
function issueView(
  issue: Issue,
  covers: ReadonlyMap<string, PhotoRow>,
  urls: PublicUrls,
): TodayIssue {
  return {
    id: issue.id,
    item: itemView(issue.item, covers, urls),
    ...(issue.saleId === null ? {} : { saleId: issue.saleId }),
    ...(issue.soldOn === null ? {} : { soldOn: issue.soldOn }),
    listingId: issue.listingId,
    marketplace: issue.marketplace,
    title: issue.title,
    detail: issue.detail.slice(0, 1000),
    statusDisplay: issue.status,
    action: issue.action,
    ...(issue.operationId === null ? {} : { operationId: issue.operationId }),
    ...(issue.taskId === null ? {} : { taskId: issue.taskId }),
  };
}

function locationView(
  location: { code: string; label: string | null } | null,
): Pick<TodayShipment, 'location'> {
  if (location === null) return {};
  return {
    location: {
      code: location.code,
      ...(location.label === null ? {} : { label: location.label }),
    },
  };
}

function itemView(
  ref: TodayItemRef,
  covers: ReadonlyMap<string, PhotoRow>,
  urls: PublicUrls,
): TodayItem {
  const cover = covers.get(ref.id);
  const thumbnail = cover === undefined ? undefined : photoFromRow(cover, urls).urls?.thumbnail;
  return {
    id: ref.id,
    sku: ref.sku,
    ...(ref.title === null || ref.title.trim() === '' ? {} : { title: ref.title.slice(0, 200) }),
    ...(thumbnail === undefined ? {} : { thumbnailUrl: thumbnail }),
  };
}

function cardView(
  card: TodayCard,
  covers: ReadonlyMap<string, PhotoRow>,
  urls: PublicUrls,
): ContractCard {
  const base: ContractCard = {
    id: card.id,
    kind: card.kind,
    urgency: card.urgency,
    title: card.title,
    ...(card.detail === null ? {} : { detail: card.detail }),
    action: {
      label: card.action.label,
      destination: card.action.destination,
      ...(card.action.itemId === null ? {} : { itemId: card.action.itemId }),
      ...(card.action.saleId === null ? {} : { saleId: card.action.saleId }),
      ...(card.action.connectionId === null ? {} : { connectionId: card.action.connectionId }),
      ...(card.action.clientId === null ? {} : { clientId: card.action.clientId }),
    },
  };
  const item = (ref: TodayItemRef): TodayItem => itemView(ref, covers, urls);
  switch (card.kind) {
    case 'ship':
      return {
        ...base,
        item: item(card.item),
        shipment: {
          saleId: card.saleId,
          marketplace: card.marketplace,
          soldAt: card.soldAt.toISOString(),
          ...(card.shipBy === null ? {} : { shipBy: card.shipBy.toISOString() }),
          ...locationView(card.location),
        },
      };
    case 'delist':
      return {
        ...base,
        item: item(card.item),
        delist: {
          saleId: card.saleId,
          delistRunId: card.delistRunId,
          soldOn: card.soldOn,
          statusDisplay: card.status,
          remaining: card.remaining,
        },
      };
    case 'sold_unrecorded':
      // Its title and detail say the rest: no property of its own, so an app built before the
      // card shows it as it is.
      return { ...base, item: item(card.item) };
    case 'reconnect':
      return {
        ...base,
        connection: {
          connectionId: card.connectionId,
          marketplace: card.marketplace,
          ...(card.displayName === null ? {} : { displayName: card.displayName }),
          status: card.status,
        },
      };
    case 'sales_unchecked':
      // Its title and detail say it all, and its action names the connection: no property of
      // its own, so an app built before the card shows it as it is (docs/features/today.md,
      // "Sales not checked for a day").
      return base;
    case 'review_drafts':
      return {
        ...base,
        drafts: { count: card.count, oldestCreatedAt: card.oldestCreatedAt.toISOString() },
      };
    case 'give_back':
    case 'finish_listing':
    case 'pickup_heads_up':
      return { ...base, pickup: card.pickup };
    default:
      return assertNever(card, 'Today card');
  }
}

export function summarySettingsView(settings: Settings): TodaySummarySettings {
  return {
    enabled: settings.enabled,
    time: settings.localTime,
    ...(settings.timeZone === null ? {} : { timeZone: settings.timeZone }),
  };
}
