/**
 * The Today summary for one account: a handful of plain, indexed queries over the tables that
 * already hold the truth, turned into cards by the rules in cards.ts. No AI and no marketplace
 * call, so the app can ask for it every time it opens.
 */
import { loadDelistRuns, type DelistRunView } from '@listora/auto-delist';
import { listingSoldUnrecorded, saleMoney, SOLD_ITEM_COST } from '@listora/sales';
import type { DbExecutor } from '@listora/db';
import { isFeatureOn, loadFeatureGate, readsWaitForSeller } from '@listora/marketplaces';
import { stillForSaleOf } from '@listora/operations';
import {
  fulfillmentSaleIds,
  loadFulfillments,
  loadPackOrdersById,
  type Fulfillment,
  type PackOrderRecord,
} from '@listora/pack-check';
import type { CurrencyCode } from '@listora/shared';
import { sql } from 'kysely';

import {
  delistCard,
  orderCards,
  reconnectCard,
  reviewDraftsCard,
  salesUncheckedCard,
  shipCard,
  soldUnrecordedCard,
  type ConnectionFact,
  type DraftsFact,
  type SaleCheckFact,
  type ShipFact,
  type SoldUnrecordedFact,
  type TodayCard,
  type TodayItemRef,
} from './cards.ts';
import { askIssue, runIssues, type AskFact, type TodayIssue } from './issues.ts';
import { moneySummary, type MoneySummary, type SaleMoneyFact } from './money.ts';
import { pickupCards, type PickupCard } from './pickup-cards.ts';
import { dayIn, type Day } from './pickup-clock.ts';
import { loadPickupFacts } from './pickup-facts.ts';
import { loadSummarySettings } from './settings.ts';

/** Cards of one kind read at most; a seller with more sees the most urgent ones. */
export const MAX_CARDS_PER_KIND = 50;

const DAY_MS = 24 * 60 * 60_000;

/**
 * A sale a check handed over that still waits to be recorded holds back the question of where a
 * sold listing sold for this long: the worker records it within moments, and one that waits
 * longer is Listora's own problem, not a reason to keep quiet.
 */
const SALE_INTAKE_WAIT_MS = 60 * 60_000;

export interface TodaySummary {
  generatedAt: Date;
  /** Most urgent first (`orderCards`). */
  cards: TodayCard[];
  money: MoneySummary;
  /** The orders to pack, to ship, and just shipped (docs/features/today.md, "Sold items"). */
  orders: TodayOrders;
  /** Listings still for sale that Listora could not end after a sale (issues.ts). */
  issues: TodayIssue[];
}

export interface TodayOrders {
  toPack: TodayOrder[];
  toShip: TodayOrder[];
  completed: TodayOrder[];
}

/** One order as Today shows it: what to pack, where it sold, for how much, and where it stands. */
export interface TodayOrder extends PackOrderRecord {
  salePriceCents: number;
  currency: CurrencyCode;
  fulfillment: Fulfillment;
}

export interface TodayOptions {
  /**
   * The seller's time zone, which says what day it is for them (a pickup's days left). Without
   * one, the zone the morning summary's setting keeps, and UTC for an account that has none yet.
   */
  timeZone?: string | undefined;
}

export async function loadToday(
  executor: DbExecutor,
  accountId: string,
  now: Date,
  options: TodayOptions = {},
): Promise<TodaySummary> {
  const [ship, runs, unrecorded, connections, checks, drafts, sales, pickups, orders, asks] =
    await Promise.all([
      shipFacts(executor, accountId),
      openRuns(executor, accountId),
      soldUnrecordedFacts(executor, accountId, now),
      connectionFacts(executor, accountId),
      saleCheckFacts(executor, accountId),
      draftsFact(executor, accountId),
      saleMoneyFacts(executor, accountId, now),
      pickupCardsOn(executor, accountId, now, options.timeZone),
      todayOrders(executor, accountId, now),
      askFacts(executor, accountId),
    ]);
  const cards: TodayCard[] = [
    ...runs.flatMap(({ run, item }) => delistCard(run, item, now) ?? []),
    ...ship.map((fact) => shipCard(fact, now)),
    ...unrecorded.map(soldUnrecordedCard),
    ...connections.map(reconnectCard),
    ...checks.flatMap((fact) => salesUncheckedCard(fact, now) ?? []),
    ...pickups,
    ...[reviewDraftsCard(drafts)].filter((card) => card !== null),
  ];
  const retried = await retriedOperations(
    executor,
    accountId,
    runs.flatMap(({ run }) => run.results.map((result) => result.operationId)),
  );
  return {
    generatedAt: now,
    cards: orderCards(cards),
    money: moneySummary(sales, now),
    orders,
    issues: [
      ...runs.flatMap(({ run, item }) => runIssues(run, item, retried, now)),
      ...asks.map(askIssue),
    ],
  };
}

/** The seller's calendar day at `now`: in `timeZone`, else in the zone their setting keeps. */
async function sellerToday(
  executor: DbExecutor,
  accountId: string,
  now: Date,
  timeZone: string | undefined,
): Promise<Day> {
  const zone = timeZone ?? (await loadSummarySettings(executor, accountId)).timeZone ?? 'UTC';
  return dayIn(zone, now);
}

/**
 * The cards of the pickups with items still out (docs/features/pickups.md), the pickup that
 * goes back soonest first, at most `MAX_CARDS_PER_KIND` of each kind.
 */
async function pickupCardsOn(
  executor: DbExecutor,
  accountId: string,
  now: Date,
  timeZone: string | undefined,
): Promise<PickupCard[]> {
  const facts = await loadPickupFacts(executor, accountId);
  const open = facts.filter((fact) => fact.tally.out > 0);
  if (open.length === 0) return [];
  const today = await sellerToday(executor, accountId, now, timeZone);
  const cards = open.flatMap((fact) => pickupCards(fact, today));
  return [...Map.groupBy(cards, (card) => card.kind).values()].flatMap((ofKind) =>
    ofKind.slice(0, MAX_CARDS_PER_KIND),
  );
}

/** Items sold in a sale that still stands, not shipped yet: soonest ship-by first. */
async function shipFacts(executor: DbExecutor, accountId: string): Promise<ShipFact[]> {
  const rows = await executor
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'sale_item.account_id')
        .onRef('item.id', '=', 'sale_item.item_id'),
    )
    .leftJoin('storage_location as location', (join) =>
      join
        .onRef('location.account_id', '=', 'item.account_id')
        .onRef('location.id', '=', 'item.storage_location_id'),
    )
    .select([
      'sale.id as sale_id',
      'sale_item.id as sale_item_id',
      'sale.marketplace',
      'sale.sold_at',
      'sale.ship_by',
      'item.id as item_id',
      'item.sku',
      'item.title',
      'location.code as location_code',
      'location.label as location_label',
    ])
    .where('sale_item.account_id', '=', accountId)
    .where('sale.status', 'in', ['detected', 'confirmed'])
    // A sale from the seller's sales history is recorded only: never one to ship.
    .where('sale.detection_source', '<>', 'history')
    .where('item.status', 'in', ['sold_pending_delist', 'sold'])
    .orderBy(sql`sale.ship_by asc nulls last`)
    .orderBy('sale.sold_at')
    .orderBy('sale_item.id')
    .limit(MAX_CARDS_PER_KIND)
    .execute();
  return rows.map((row) => ({
    saleId: row.sale_id,
    saleItemId: row.sale_item_id,
    marketplace: row.marketplace,
    soldAt: row.sold_at,
    shipBy: row.ship_by,
    item: { id: row.item_id, sku: row.sku, title: row.title },
    location:
      row.location_code === null ? null : { code: row.location_code, label: row.location_label },
  }));
}

/**
 * Listings their marketplace shows as sold with no sale to explain it, the longest sold first
 * (docs/features/today.md, "Sold, with no sale"). A listing is one when all of this holds:
 *
 * - a read of its own page found it sold while Listora had no sale of its item, it still says
 *   sold since, and no sale of the item was recorded since (`listingSoldUnrecorded`: the
 *   seller's Mark as sold answers it, and so does relisting it);
 * - its item is not sold, archived, or given back;
 * - the marketplace's own sales were looked at since: a sale check of the listing's connection
 *   that started after that read got through, and no sale of that marketplace still waits to be
 *   recorded. So a listing a buyer just bought there is never asked about: its sale is recorded
 *   first.
 */
async function soldUnrecordedFacts(
  executor: DbExecutor,
  accountId: string,
  now: Date,
): Promise<SoldUnrecordedFact[]> {
  const rows = await executor
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .select([
      'listing.id as listing_id',
      'listing.marketplace',
      'listing.connection_id',
      'listing.sold_unrecorded_at',
      'item.id as item_id',
      'item.sku',
      'item.title',
    ])
    .where('listing.account_id', '=', accountId)
    .where(listingSoldUnrecorded('listing'))
    .where('item.status', 'in', ['draft', 'ready', 'listed'])
    .where('item.returned_on', 'is', null)
    .orderBy('listing.sold_unrecorded_at')
    .orderBy('listing.id')
    .limit(MAX_CARDS_PER_KIND)
    .execute();
  const connectionIds = [
    ...new Set(rows.flatMap((row) => (row.connection_id === null ? [] : [row.connection_id]))),
  ];
  if (connectionIds.length === 0) return [];
  const [checks, waiting] = await Promise.all([
    executor
      .selectFrom('sale_check_run')
      .select((eb) => ['connection_id', eb.fn.max('started_at').as('started_at')])
      .where('account_id', '=', accountId)
      .where('connection_id', 'in', connectionIds)
      .where('kind', '=', 'scheduled')
      .where('outcome', '=', 'succeeded')
      .groupBy('connection_id')
      .execute(),
    executor
      .selectFrom('inbound_event')
      .select('marketplace')
      .distinct()
      .where('account_id', '=', accountId)
      .where('marketplace', 'in', [...new Set(rows.map((row) => row.marketplace))])
      .where('processed_at', 'is', null)
      .where('created_at', '>', new Date(now.getTime() - SALE_INTAKE_WAIT_MS))
      .execute(),
  ]);
  const checkedAt = new Map(checks.map((check) => [check.connection_id, check.started_at]));
  const awaited = new Set(waiting.map((event) => event.marketplace));
  return rows.flatMap((row) => {
    const checked = row.connection_id === null ? undefined : checkedAt.get(row.connection_id);
    if (checked === undefined || row.sold_unrecorded_at === null) return [];
    if (checked < row.sold_unrecorded_at || awaited.has(row.marketplace)) return [];
    return [
      {
        listingId: row.listing_id,
        marketplace: row.marketplace,
        item: { id: row.item_id, sku: row.sku, title: row.title },
      },
    ];
  });
}

/**
 * Delist runs not completed yet, oldest first, from their computed per-marketplace truth (the
 * stored status only narrows the read), each with its item.
 */
async function openRuns(
  executor: DbExecutor,
  accountId: string,
): Promise<{ run: DelistRunView; item: TodayItemRef }[]> {
  const open = await executor
    .selectFrom('delist_run')
    .select('id')
    .where('account_id', '=', accountId)
    .where('status', '<>', 'completed')
    .orderBy('created_at')
    .orderBy('id')
    .limit(MAX_CARDS_PER_KIND)
    .execute();
  const runs = await loadDelistRuns(executor, accountId, { runIds: open.map((run) => run.id) });
  if (runs.length === 0) return [];
  const items = await itemRefs(
    executor,
    accountId,
    runs.map((run) => run.itemId),
  );
  return runs.flatMap((run) => {
    const item = items.get(run.itemId);
    return item === undefined ? [] : [{ run, item }];
  });
}

/** Which of the operations the seller asked to try again after they failed. */
async function retriedOperations(
  executor: DbExecutor,
  accountId: string,
  operationIds: readonly string[],
): Promise<Set<string>> {
  if (operationIds.length === 0) return new Set();
  const rows = await executor
    .selectFrom('operation_event')
    .select('operation_id')
    .distinct()
    .where('account_id', '=', accountId)
    .where('operation_id', 'in', [...operationIds])
    .where('from_status', '=', 'failed')
    .where('to_status', '=', 'queued')
    .execute();
  return new Set(rows.map((row) => row.operation_id));
}

/** The open tasks that ask whether to end a listing whose item sold, the oldest first. */
async function askFacts(executor: DbExecutor, accountId: string): Promise<AskFact[]> {
  const rows = await executor
    .selectFrom('user_task as task')
    .innerJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'task.account_id')
        .onRef('listing.id', '=', 'task.listing_id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join.onRef('item.account_id', '=', 'task.account_id').onRef('item.id', '=', 'task.item_id'),
    )
    .select([
      'task.id',
      'task.payload',
      'task.sale_id',
      'listing.id as listing_id',
      'listing.marketplace',
      'item.id as item_id',
      'item.sku',
      'item.title',
    ])
    .where('task.account_id', '=', accountId)
    .where('task.status', '=', 'open')
    .where('task.kind', '=', 'delist_manually')
    .where('task.operation_id', 'is', null)
    .orderBy('task.created_at')
    .orderBy('task.id')
    .limit(MAX_CARDS_PER_KIND)
    .execute();
  return rows.flatMap((row) => {
    const ask = stillForSaleOf(row.payload);
    if (ask === undefined) return [];
    return [
      {
        taskId: row.id,
        listingId: row.listing_id,
        marketplace: row.marketplace,
        item: { id: row.item_id, sku: row.sku, title: row.title },
        saleId: row.sale_id,
        soldOn: ask.soldOn,
      },
    ];
  });
}

/** The orders to pack, to ship, and shipped within the day, each with what it sold for. */
async function todayOrders(
  executor: DbExecutor,
  accountId: string,
  now: Date,
): Promise<TodayOrders> {
  const { open, completed } = await fulfillmentSaleIds(executor, accountId, now);
  const saleIds = [...open, ...completed];
  if (saleIds.length === 0) return { toPack: [], toShip: [], completed: [] };
  const [records, fulfillments, prices] = await Promise.all([
    loadPackOrdersById(executor, accountId, saleIds),
    loadFulfillments(executor, accountId, saleIds, now),
    executor
      .selectFrom('sale_item')
      .select((eb) => [
        'sale_id',
        'currency',
        eb.fn.sum<number | string>('sale_price_cents').as('cents'),
      ])
      .where('account_id', '=', accountId)
      .where('sale_id', 'in', saleIds)
      .groupBy(['sale_id', 'currency'])
      .execute(),
  ]);
  const priceOf = new Map(prices.map((price) => [price.sale_id, price]));
  const orders = records.flatMap((record): TodayOrder[] => {
    const fulfillment = fulfillments.get(record.saleId);
    const price = priceOf.get(record.saleId);
    if (fulfillment === undefined || price === undefined) return [];
    return [
      {
        ...record,
        salePriceCents: Number(price.cents),
        currency: price.currency,
        fulfillment,
      },
    ];
  });
  const at = (stage: Fulfillment['stage']): TodayOrder[] =>
    orders.filter((order) => order.fulfillment.stage === stage);
  return { toPack: at('to_pack'), toShip: at('to_ship'), completed: at('completed') };
}

async function connectionFacts(executor: DbExecutor, accountId: string): Promise<ConnectionFact[]> {
  const rows = await executor
    .selectFrom('marketplace_connection')
    .select(['id', 'marketplace', 'display_name', 'status'])
    .where('account_id', '=', accountId)
    .where('status', 'in', ['reauth_required', 'revoked'])
    .orderBy('marketplace')
    .orderBy('id')
    .limit(MAX_CARDS_PER_KIND)
    .execute();
  return rows.flatMap((row) =>
    row.status === 'reauth_required' || row.status === 'revoked'
      ? [
          {
            id: row.id,
            marketplace: row.marketplace,
            displayName: row.display_name,
            status: row.status,
          },
        ]
      : [],
  );
}

/**
 * The working shops whose sales Listora checks, each with when a check last got through
 * (docs/features/today.md, "Sales not checked for a day"), in marketplace order. Listora's
 * records only (`sale_check_schedule`): nothing is read on a marketplace and no check is asked
 * for. A shop is one when:
 *
 * - it is linked by signing in (an automation connection): eBay through its API is polled on the
 *   server and keeps no record per connection (docs/features/sync.md);
 * - it works (`connected`, `degraded`): one only the seller can fix has its reconnect card;
 * - its sale checks are shown to this seller (docs/features/verified-features.md): a marketplace
 *   whose sales Listora does not check has none to be late, nor has a connection whose reads
 *   still wait for the seller to ask for them (`readsWaitForSeller`).
 *
 * Read-only or not: a sale check only reads, so a read-only shop is checked like any other.
 */
async function saleCheckFacts(executor: DbExecutor, accountId: string): Promise<SaleCheckFact[]> {
  const [gate, rows] = await Promise.all([
    loadFeatureGate(executor, accountId),
    executor
      .selectFrom('marketplace_connection as connection')
      .leftJoin('sale_check_schedule as schedule', (join) =>
        join
          .onRef('schedule.account_id', '=', 'connection.account_id')
          .onRef('schedule.connection_id', '=', 'connection.id'),
      )
      .select([
        'connection.id',
        'connection.marketplace',
        'connection.created_at',
        'connection.reads_asked_at',
        'schedule.last_succeeded_at',
      ])
      .where('connection.account_id', '=', accountId)
      .where('connection.mode', '=', 'automation')
      .where('connection.status', 'in', ['connected', 'degraded'])
      .orderBy('connection.marketplace')
      .orderBy('connection.id')
      .limit(MAX_CARDS_PER_KIND)
      .execute(),
  ]);
  return rows
    .filter((row) => isFeatureOn(row.marketplace, 'sale_checks', gate) && !readsWaitForSeller(row))
    .map((row) => ({
      connectionId: row.id,
      marketplace: row.marketplace,
      linkedAt: row.created_at,
      lastCheckedAt: row.last_succeeded_at,
    }));
}

async function draftsFact(executor: DbExecutor, accountId: string): Promise<DraftsFact> {
  const row = await executor
    .selectFrom('inventory_item')
    .select((eb) => [eb.fn.countAll<string>().as('count'), eb.fn.min('created_at').as('oldest')])
    .where('account_id', '=', accountId)
    .where('status', '=', 'draft')
    // A draft given back to its client is no longer one to review (docs/features/pickups.md).
    .where('returned_on', 'is', null)
    .executeTakeFirstOrThrow();
  return { count: Number(row.count), oldestCreatedAt: row.oldest };
}

/**
 * Every sale of the last two weeks that was not canceled or returned, with its money computed
 * exactly as the Sales tab computes it (`saleMoney` in @listora/sales), so the two never differ.
 */
async function saleMoneyFacts(
  executor: DbExecutor,
  accountId: string,
  now: Date,
): Promise<SaleMoneyFact[]> {
  const since = new Date(now.getTime() - 14 * DAY_MS);
  const sales = await executor
    .selectFrom('sale')
    .select(['id', 'sold_at', 'shipping_charged_cents', 'shipping_cost_cents'])
    .where('account_id', '=', accountId)
    .where('status', 'not in', ['canceled', 'returned'])
    .where('sold_at', '>=', since)
    .where('sold_at', '<', now)
    .execute();
  if (sales.length === 0) return [];
  const saleIds = sales.map((sale) => sale.id);
  const [items, fees] = await Promise.all([
    executor
      .selectFrom('sale_item')
      .innerJoin('sale', (join) =>
        join
          .onRef('sale.account_id', '=', 'sale_item.account_id')
          .onRef('sale.id', '=', 'sale_item.sale_id'),
      )
      .innerJoin('inventory_item as item', (join) =>
        join
          .onRef('item.account_id', '=', 'sale_item.account_id')
          .onRef('item.id', '=', 'sale_item.item_id'),
      )
      .leftJoin('client', (join) =>
        join
          .onRef('client.account_id', '=', 'item.account_id')
          .onRef('client.id', '=', 'item.client_id'),
      )
      .select([
        'sale_item.id',
        'sale_item.sale_id',
        'sale_item.item_id',
        'sale_item.sale_price_cents',
        // An item sold for a client is sold at a cost of zero, so its sale has a profit.
        SOLD_ITEM_COST.as('cost_cents'),
      ])
      .where('sale_item.account_id', '=', accountId)
      .where('sale_item.sale_id', 'in', saleIds)
      .execute(),
    executor
      .selectFrom('fee_line')
      .select(['sale_id', 'sale_item_id', 'amount_cents', 'source'])
      .where('account_id', '=', accountId)
      .where('sale_id', 'in', saleIds)
      .execute(),
  ]);
  const itemsOf = Map.groupBy(items, (item) => item.sale_id);
  const feesOf = Map.groupBy(fees, (fee) => fee.sale_id);
  return sales.flatMap((sale) => {
    const lines = itemsOf.get(sale.id) ?? [];
    if (lines.length === 0) return [];
    const money = saleMoney({
      shippingChargedCents: sale.shipping_charged_cents,
      shippingCostCents: sale.shipping_cost_cents,
      items: lines.map((line) => ({
        saleItemId: line.id,
        itemId: line.item_id,
        salePriceCents: line.sale_price_cents,
        costCents: line.cost_cents,
      })),
      fees: (feesOf.get(sale.id) ?? []).map((fee) => ({
        saleItemId: fee.sale_item_id,
        amountCents: fee.amount_cents,
        source: fee.source,
      })),
    });
    return [
      {
        saleId: sale.id,
        soldAt: sale.sold_at,
        itemsSold: lines.length,
        priceCents: money.salePriceCents,
        profitCents: money.profitCents,
      },
    ];
  });
}

async function itemRefs(
  executor: DbExecutor,
  accountId: string,
  ids: readonly string[],
): Promise<Map<string, TodayItemRef>> {
  if (ids.length === 0) return new Map();
  const rows = await executor
    .selectFrom('inventory_item')
    .select(['id', 'sku', 'title'])
    .where('account_id', '=', accountId)
    .where('id', 'in', [...new Set(ids)])
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}
