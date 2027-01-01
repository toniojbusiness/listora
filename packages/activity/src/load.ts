/**
 * The activity timeline (docs/features/activity.md): one list, newest first, of everything the
 * records say happened to an item, an operation, a sale, or an account's marketplace, from the
 * server (operation steps, the sale intake, the auto-delist, tasks, item changes), the browser
 * runner and the phone (each browser session with its steps and their times), and the sale
 * checks (what each read). It is read from the records that already hold the truth, never
 * stored twice, and it shows only what they keep: redacted excerpts, step names, codes, and the
 * ids operators search the logs by, never page content, typed values, or buyer data.
 */
import { sql, type NotNull } from 'kysely';

import type { DbExecutor, JsonArray, JsonValue, Marketplace } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { ActivityEntry, ActivityStep } from './entry.ts';
import {
  browserSessionDetail,
  browserSessionOutcome,
  browserSessionTitle,
  dollars,
  hostSource,
  itemChangeTitle,
  operationEventError,
  operationEventMessage,
  operationEventOutcome,
  operationEventSource,
  operationTitle,
  orderDetail,
  orderPhotosDetail,
  soldElsewhereDetail,
  soldElsewhereTitle,
  orderSource,
  orderTitle,
  saleCheckDetail,
  saleCheckTitle,
  saleDetectionWords,
  taskTitle,
} from './words.ts';

/** What a timeline is about. Without an item, operation, or sale, it is the account's (or all). */
export interface ActivityFilter {
  /** Required for anything a seller sees; an operator's search may leave it out. */
  accountId?: string;
  itemId?: string;
  operationId?: string;
  saleId?: string;
  marketplace?: Marketplace;
  /** Entries at or after this time. */
  from?: Date;
  /** Entries before this time (the next page of a timeline starts at its last entry). */
  to?: Date;
  /** At most this many entries, newest first. */
  limit: number;
  /**
   * The seller's timeline: only what they did or can act on (item changes, marketplace actions,
   * sales, delists, tasks). Browser sessions, sale checks, and orders are Listora's own
   * diagnostics, for the operator's timeline (`admin activity`) only.
   */
  forSeller?: boolean;
}

type Scope = 'operation' | 'item' | 'sale' | 'all';

function scopeOf(filter: ActivityFilter): Scope {
  if (filter.operationId !== undefined) return 'operation';
  if (filter.itemId !== undefined) return 'item';
  if (filter.saleId !== undefined) return 'sale';
  return 'all';
}

/** The timeline the filter names, newest first. */
export async function loadActivity(
  db: DbExecutor,
  filter: ActivityFilter,
): Promise<ActivityEntry[]> {
  const scope = scopeOf(filter);
  const diagnostics = filter.forSeller !== true;
  const sources: Promise<ActivityEntry[]>[] = [operationEvents(db, filter), tasks(db, filter)];
  if (diagnostics) sources.push(browserSessions(db, filter, scope));
  if (scope !== 'operation') {
    sources.push(sales(db, filter), delistRuns(db, filter));
    if (diagnostics) sources.push(saleChecks(db, filter, scope));
    if (filter.marketplace === undefined || scope !== 'all') sources.push(itemChanges(db, filter));
    if (diagnostics && filter.marketplace === undefined) sources.push(deletedItems(db, filter));
  }
  if (diagnostics && (scope === 'sale' || scope === 'all')) sources.push(orders(db, filter));
  if (scope !== 'operation') sources.push(packages(db, filter), pulls(db, filter));
  const entries = (await Promise.all(sources)).flat();
  return entries
    .sort((a, b) => b.at.getTime() - a.at.getTime() || b.id.localeCompare(a.id))
    .slice(0, filter.limit);
}

/** Delist runs of the filter's sale, which its delist operations belong to. */
function saleDelistRuns(db: DbExecutor, filter: ActivityFilter) {
  return db
    .selectFrom('delist_run')
    .select('delist_run.id')
    .where('delist_run.sale_id', '=', filter.saleId ?? '')
    .$if(filter.accountId !== undefined, (query) =>
      query.where('delist_run.account_id', '=', filter.accountId ?? ''),
    );
}

async function operationEvents(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('operation_event as event')
    .innerJoin('marketplace_operation as op', (join) =>
      join
        .onRef('op.account_id', '=', 'event.account_id')
        .onRef('op.id', '=', 'event.operation_id'),
    )
    .leftJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'op.account_id')
        .onRef('listing.id', '=', 'op.listing_id'),
    )
    .leftJoin('deleted_listing as deleted', (join) =>
      join
        .onRef('deleted.account_id', '=', 'op.account_id')
        .onRef('deleted.id', '=', 'op.deleted_listing_id'),
    )
    .select((eb) => [
      eb.fn.coalesce('listing.id', 'deleted.id').as('listing_id'),
      eb.fn.coalesce('listing.item_id', 'deleted.item_id').as('item_id'),
      eb.fn.coalesce('listing.marketplace', 'deleted.marketplace').as('marketplace'),
    ])
    .$narrowType<{ listing_id: NotNull; item_id: NotNull; marketplace: NotNull }>()
    .select([
      'event.id',
      'event.from_status',
      'event.to_status',
      'event.attempt',
      'event.error_code',
      'event.detail',
      'event.created_at',
      'op.id as operation_id',
      'op.kind',
      'op.origin',
      'deleted.reason as history_only',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('event.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.forSeller === true, (q) => q.where('op.listing_id', 'is not', null))
    .$if(filter.operationId !== undefined, (q) => q.where('op.id', '=', filter.operationId ?? ''))
    .$if(filter.itemId !== undefined, (q) =>
      q.where(
        (eb) => eb.fn.coalesce('listing.item_id', 'deleted.item_id'),
        '=',
        filter.itemId ?? '',
      ),
    )
    .$if(filter.saleId !== undefined && filter.operationId === undefined, (q) =>
      q.where('op.delist_run_id', 'in', saleDelistRuns(db, filter)),
    )
    .$if(filter.marketplace !== undefined, (q) =>
      q.where(
        (eb) => eb.fn.coalesce('listing.marketplace', 'deleted.marketplace'),
        '=',
        filter.marketplace ?? 'ebay',
      ),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('event.created_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('event.created_at', '<', filter.to ?? new Date()))
    .orderBy('event.created_at', 'desc')
    .orderBy('event.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => {
    const message = operationEventMessage(row, row.marketplace);
    const errorMessage = operationEventError(row.detail);
    return {
      ...blank(`operation:${row.id}`, row.created_at),
      kind: 'operation',
      source: operationEventSource(row),
      outcome: operationEventOutcome(row.to_status),
      marketplace: row.marketplace,
      // Only the operator's timeline has these: the seller's leaves out untracked listings.
      title:
        row.history_only === 'unlinked'
          ? `${operationTitle(row.kind, row.origin, row.marketplace)} (shop no longer linked)`
          : operationTitle(row.kind, row.origin, row.marketplace),
      detail: message,
      itemId: row.item_id,
      listingId: row.listing_id,
      operationId: row.operation_id,
      error:
        row.error_code === null ? null : { code: row.error_code, message: errorMessage ?? message },
    };
  });
}

async function browserSessions(
  db: DbExecutor,
  filter: ActivityFilter,
  scope: Scope,
): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('automation_run as run')
    .leftJoin('marketplace_operation as op', (join) =>
      join.onRef('op.account_id', '=', 'run.account_id').onRef('op.id', '=', 'run.operation_id'),
    )
    .leftJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'op.account_id')
        .onRef('listing.id', '=', 'op.listing_id'),
    )
    .leftJoin('deleted_listing as deleted', (join) =>
      join
        .onRef('deleted.account_id', '=', 'op.account_id')
        .onRef('deleted.id', '=', 'op.deleted_listing_id'),
    )
    .select((eb) => [
      eb.fn.coalesce('listing.id', 'deleted.id').as('listing_id'),
      eb.fn.coalesce('listing.item_id', 'deleted.item_id').as('item_id'),
    ])
    .select([
      'run.id',
      'run.marketplace',
      'run.purpose',
      'run.script',
      'run.host',
      'run.started_at',
      'run.finished_at',
      'run.outcome',
      'run.failed_step',
      'run.error_code',
      'run.challenge_kind',
      'run.screenshot_key',
      'run.steps',
      'run.operation_id',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('run.account_id', '=', filter.accountId ?? ''),
    )
    // An item's, an operation's, or a sale's timeline shows the sessions of its operations;
    // the account's shows every session (sale checks and sign-in checks too).
    .$if(scope !== 'all', (q) => q.where('run.operation_id', 'is not', null))
    .$if(filter.operationId !== undefined, (q) =>
      q.where('run.operation_id', '=', filter.operationId ?? ''),
    )
    .$if(filter.itemId !== undefined, (q) =>
      q.where(
        (eb) => eb.fn.coalesce('listing.item_id', 'deleted.item_id'),
        '=',
        filter.itemId ?? '',
      ),
    )
    .$if(scope === 'sale', (q) => q.where('op.delist_run_id', 'in', saleDelistRuns(db, filter)))
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('run.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('run.started_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('run.started_at', '<', filter.to ?? new Date()))
    .orderBy('run.started_at', 'desc')
    .orderBy('run.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => {
    const steps = runSteps(row.steps);
    const durationMs =
      row.finished_at === null ? null : row.finished_at.getTime() - row.started_at.getTime();
    const failed = row.outcome !== null && row.outcome !== 'succeeded';
    return {
      ...blank(`browser_session:${row.id}`, row.started_at),
      kind: 'browser_session',
      source: hostSource(row.host),
      outcome: browserSessionOutcome(row.outcome),
      marketplace: row.marketplace,
      title: browserSessionTitle(row),
      detail: browserSessionDetail({ ...row, steps: steps.length, durationMs }),
      itemId: row.item_id,
      listingId: row.listing_id,
      operationId: row.operation_id,
      durationMs,
      steps,
      error:
        failed && (row.error_code !== null || row.challenge_kind !== null)
          ? {
              code: row.challenge_kind ?? row.error_code ?? 'failed',
              message: browserSessionDetail({ ...row, steps: steps.length, durationMs }),
            }
          : null,
      reference: { runId: row.id, saleCheckId: null, screenshot: row.screenshot_key !== null },
    };
  });
}

async function saleChecks(
  db: DbExecutor,
  filter: ActivityFilter,
  scope: Scope,
): Promise<ActivityEntry[]> {
  // An item's or a sale's timeline shows the checks that saw its sales; the account's, all.
  const sawSale = db
    .selectFrom('sale')
    .select('sale.sale_check_run_id')
    .where('sale.sale_check_run_id', 'is not', null)
    .$if(filter.accountId !== undefined, (q) =>
      q.where('sale.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.saleId !== undefined, (q) => q.where('sale.id', '=', filter.saleId ?? ''))
    .$if(filter.itemId !== undefined, (q) =>
      q.where('sale.id', 'in', (eb) =>
        eb
          .selectFrom('sale_item')
          .select('sale_item.sale_id')
          .where('sale_item.item_id', '=', filter.itemId ?? ''),
      ),
    );
  const rows = await db
    .selectFrom('sale_check_run as check')
    .select([
      'check.id',
      'check.marketplace',
      'check.kind',
      'check.host',
      'check.started_at',
      'check.finished_at',
      'check.outcome',
      'check.orders_seen',
      'check.new_orders',
      'check.error_code',
      'check.error_message',
      'check.automation_run_id',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('check.account_id', '=', filter.accountId ?? ''),
    )
    .$if(scope !== 'all', (q) => q.where('check.id', 'in', sawSale))
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('check.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('check.started_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('check.started_at', '<', filter.to ?? new Date()))
    .orderBy('check.started_at', 'desc')
    .orderBy('check.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => ({
    ...blank(`sale_check:${row.id}`, row.started_at),
    kind: 'sale_check',
    source: hostSource(row.host),
    outcome:
      row.outcome === null ? 'in_progress' : row.outcome === 'succeeded' ? 'succeeded' : 'failed',
    marketplace: row.marketplace,
    title: saleCheckTitle(row),
    detail: saleCheckDetail(row),
    durationMs:
      row.finished_at === null ? null : row.finished_at.getTime() - row.started_at.getTime(),
    error:
      row.error_code === null
        ? null
        : { code: row.error_code, message: row.error_message ?? 'It failed.' },
    reference: { runId: row.automation_run_id, saleCheckId: row.id, screenshot: false },
  }));
}

async function orders(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('inbound_event as event')
    .select([
      'event.id',
      'event.source',
      'event.marketplace',
      'event.payload',
      'event.result',
      'event.error_message',
      'event.created_at',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('event.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.saleId !== undefined, (q) =>
      q.where('event.id', 'in', (eb) =>
        eb
          .selectFrom('sale')
          .select('sale.inbound_event_id')
          .where('sale.id', '=', filter.saleId ?? '')
          .where('sale.inbound_event_id', 'is not', null),
      ),
    )
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('event.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('event.created_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('event.created_at', '<', filter.to ?? new Date()))
    .orderBy('event.created_at', 'desc')
    .orderBy('event.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => {
    const orderId = payloadString(row.payload, 'externalOrderId');
    const purpose = payloadString(row.payload, 'purpose');
    return {
      ...blank(`order:${row.id}`, row.created_at),
      kind: 'order',
      source: orderSource(row.source),
      outcome: row.result === null ? 'in_progress' : row.result === 'failed' ? 'failed' : 'info',
      marketplace: row.marketplace,
      // A listing sold with no order is no order (sold-elsewhere.ts in @listora/automation).
      title:
        purpose === 'sold_elsewhere'
          ? soldElsewhereTitle(row.marketplace)
          : orderTitle(row.source, row.marketplace, orderId),
      detail:
        purpose === 'photos'
          ? orderPhotosDetail(row.result, row.error_message)
          : purpose === 'sold_elsewhere'
            ? soldElsewhereDetail(row.result, row.error_message)
            : orderDetail(row.result, row.error_message),
      error:
        row.result === 'failed'
          ? { code: 'order_unreadable', message: row.error_message ?? "Listora couldn't read it." }
          : null,
      reference:
        payloadString(row.payload, 'saleCheckRunId') === null
          ? null
          : {
              runId: null,
              saleCheckId: payloadString(row.payload, 'saleCheckRunId'),
              screenshot: false,
            },
    };
  });
}

async function sales(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('sale')
    .select((eb) => [
      'sale.id',
      'sale.marketplace',
      'sale.external_order_id',
      'sale.detection_source',
      'sale.sold_at',
      'sale.created_at',
      'sale.sale_check_run_id',
      eb
        .selectFrom('sale_item')
        .select(sql<number>`coalesce(sum(sale_item.sale_price_cents), 0)::bigint`.as('total'))
        .whereRef('sale_item.account_id', '=', 'sale.account_id')
        .whereRef('sale_item.sale_id', '=', 'sale.id')
        .as('total_cents'),
      eb
        .selectFrom('sale_item')
        .select('sale_item.item_id')
        .whereRef('sale_item.account_id', '=', 'sale.account_id')
        .whereRef('sale_item.sale_id', '=', 'sale.id')
        .orderBy('sale_item.id')
        .limit(1)
        .as('first_item_id'),
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('sale.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.saleId !== undefined, (q) => q.where('sale.id', '=', filter.saleId ?? ''))
    .$if(filter.itemId !== undefined, (q) =>
      q.where('sale.id', 'in', (eb) =>
        eb
          .selectFrom('sale_item')
          .select('sale_item.sale_id')
          .where('sale_item.item_id', '=', filter.itemId ?? ''),
      ),
    )
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('sale.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('sale.created_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('sale.created_at', '<', filter.to ?? new Date()))
    .orderBy('sale.created_at', 'desc')
    .orderBy('sale.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => {
    const total = row.total_cents ?? 0;
    const order = row.external_order_id === null ? '' : ` (order ${row.external_order_id})`;
    return {
      ...blank(`sale:${row.id}`, row.created_at),
      kind: 'sale',
      source: row.detection_source === 'manual' ? 'you' : 'marketplace',
      outcome: 'info',
      marketplace: row.marketplace,
      title: `Sold on ${MARKETPLACE_NAMES[row.marketplace]} for ${dollars(total)}${order}`,
      detail: saleDetectionWords(row.detection_source, row.marketplace),
      itemId: filter.itemId ?? row.first_item_id ?? null,
      saleId: row.id,
      reference:
        row.sale_check_run_id === null
          ? null
          : { runId: null, saleCheckId: row.sale_check_run_id, screenshot: false },
    };
  });
}

const MATCH_WORDS = {
  sticker: "The label and the item's sticker matched this order.",
  label: "The label's tracking number matched this order.",
  photo: "Listora didn't know this label; you checked the item against its photo.",
  pull: "The label's tracking number matched this order, and its items had been pulled from the shelf for it.",
  hand: 'You marked it packed.',
} as const;

/** Packages Pack check packed (docs/features/pack-check.md), and their photos. */
async function packages(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('sale_pack as pack')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'pack.account_id').onRef('sale.id', '=', 'pack.sale_id'),
    )
    .select([
      'pack.sale_id',
      'pack.tracking_number',
      'pack.matched_by',
      'pack.packed_at',
      'pack.photo_key',
      'pack.photo_added_at',
      'sale.marketplace',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('pack.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.saleId !== undefined, (q) => q.where('pack.sale_id', '=', filter.saleId ?? ''))
    .$if(filter.itemId !== undefined, (q) =>
      q.where('pack.sale_id', 'in', (eb) =>
        eb
          .selectFrom('sale_item')
          .select('sale_item.sale_id')
          .where('sale_item.item_id', '=', filter.itemId ?? ''),
      ),
    )
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('sale.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('pack.packed_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('pack.packed_at', '<', filter.to ?? new Date()))
    .orderBy('pack.packed_at', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.flatMap((row) => {
    const base = {
      kind: 'package' as const,
      source: 'you' as const,
      outcome: 'succeeded' as const,
      marketplace: row.marketplace,
      itemId: filter.itemId ?? null,
      saleId: row.sale_id,
    };
    const packed: ActivityEntry = {
      ...blank(`package:${row.sale_id}`, row.packed_at),
      ...base,
      // Past buyer data retention the package keeps no tracking number.
      title:
        row.tracking_number === null
          ? 'Packed'
          : `Packed with the label ending ${row.tracking_number.slice(-4)}`,
      detail: MATCH_WORDS[row.matched_by],
    };
    if (row.photo_key === null || row.photo_added_at === null) return [packed];
    return [
      packed,
      {
        ...blank(`package_photo:${row.sale_id}`, row.photo_added_at),
        ...base,
        title: 'Package photo added',
        detail: 'A photo of the open package with its label, kept for a claim.',
        photoKey: row.photo_key,
      },
    ];
  });
}

/**
 * Items pulled from the shelf for the order that sold them, and put back (docs/features/
 * pack-check.md, "Pulling"): who took what, from which bin, and when, on the item's timeline and
 * on the sale's.
 */
async function pulls(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('sale_item_pull as pull')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'pull.account_id').onRef('sale.id', '=', 'pull.sale_id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join.onRef('item.account_id', '=', 'pull.account_id').onRef('item.id', '=', 'pull.item_id'),
    )
    .leftJoin('storage_location as location', (join) =>
      join
        .onRef('location.account_id', '=', 'item.account_id')
        .onRef('location.id', '=', 'item.storage_location_id'),
    )
    .leftJoin('app_user as puller', 'puller.id', 'pull.pulled_by_user_id')
    .leftJoin('app_user as returner', 'returner.id', 'pull.put_back_by_user_id')
    .select([
      'pull.id',
      'pull.sale_id',
      'pull.item_id',
      'pull.pulled_at',
      'pull.put_back_at',
      'sale.marketplace',
      'item.client_code',
      'item.title',
      'location.code as bin',
      'puller.display_name as pulled_by',
      'returner.display_name as put_back_by',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('pull.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.saleId !== undefined, (q) => q.where('pull.sale_id', '=', filter.saleId ?? ''))
    .$if(filter.itemId !== undefined, (q) => q.where('pull.item_id', '=', filter.itemId ?? ''))
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('sale.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where((eb) =>
        eb.or([
          eb('pull.pulled_at', '>=', filter.from ?? new Date(0)),
          eb('pull.put_back_at', '>=', filter.from ?? new Date(0)),
        ]),
      ),
    )
    .$if(filter.to !== undefined, (q) => q.where('pull.pulled_at', '<', filter.to ?? new Date()))
    .orderBy('pull.pulled_at', 'desc')
    .orderBy('pull.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows
    .flatMap((row) => {
      const title = row.title?.trim() ?? '';
      const what =
        row.client_code === null
          ? title === ''
            ? 'the item'
            : title
          : title === ''
            ? row.client_code
            : `${row.client_code} (${title})`;
      const who = (name: string | null) => (name === null || name.trim() === '' ? 'You' : name);
      const base = {
        kind: 'package' as const,
        source: 'you' as const,
        marketplace: row.marketplace,
        itemId: row.item_id,
        saleId: row.sale_id,
      };
      const pulled: ActivityEntry = {
        ...blank(`pull:${row.id}`, row.pulled_at),
        ...base,
        outcome: 'succeeded',
        title: `Pulled for its ${MARKETPLACE_NAMES[row.marketplace]} order`,
        detail:
          row.bin === null
            ? `${who(row.pulled_by)} took ${what} off the shelf.`
            : `${who(row.pulled_by)} took ${what} from bin ${row.bin}.`,
      };
      if (row.put_back_at === null) return [pulled];
      return [
        pulled,
        {
          ...blank(`pull_back:${row.id}`, row.put_back_at),
          ...base,
          outcome: 'info' as const,
          title: 'Put back',
          detail: `${who(row.put_back_by)} put ${what} back${row.bin === null ? ' on the shelf' : ` in bin ${row.bin}`}. It is to pull again.`,
        },
      ];
    })
    .filter(
      (entry) =>
        (filter.from === undefined || entry.at >= filter.from) &&
        (filter.to === undefined || entry.at < filter.to),
    );
}

async function delistRuns(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  if (
    filter.marketplace !== undefined &&
    filter.itemId === undefined &&
    filter.saleId === undefined
  )
    return [];
  const rows = await db
    .selectFrom('delist_run as run')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'run.account_id').onRef('sale.id', '=', 'run.sale_id'),
    )
    .select([
      'run.id',
      'run.item_id',
      'run.sale_id',
      'run.status',
      'run.created_at',
      'run.completed_at',
      'run.realerted_at',
      'run.escalated_at',
      'sale.marketplace',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('run.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.itemId !== undefined, (q) => q.where('run.item_id', '=', filter.itemId ?? ''))
    .$if(filter.saleId !== undefined, (q) => q.where('run.sale_id', '=', filter.saleId ?? ''))
    .$if(filter.from !== undefined, (q) =>
      q.where('run.created_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('run.created_at', '<', filter.to ?? new Date()))
    .orderBy('run.created_at', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.flatMap((row) => {
    const name = MARKETPLACE_NAMES[row.marketplace];
    const base = { itemId: row.item_id, saleId: row.sale_id, marketplace: row.marketplace };
    const entries: ActivityEntry[] = [
      {
        ...blank(`delist:${row.id}`, row.created_at),
        ...base,
        kind: 'delist',
        source: 'listora',
        outcome: row.status === 'completed' ? 'info' : 'in_progress',
        title: 'Ending its other listings',
        detail: `It sold on ${name}, so Listora started ending its listings on your other shops.`,
      },
    ];
    for (const [at, id, title] of [
      [row.realerted_at, 'realert', 'Still for sale on another shop: Listora reminded you'],
      [row.escalated_at, 'escalate', 'Still for sale on another shop after 30 minutes'],
    ] as const) {
      if (at === null) continue;
      entries.push({
        ...blank(`delist:${row.id}:${id}`, at),
        ...base,
        kind: 'delist',
        source: 'listora',
        outcome: 'waiting',
        title,
        detail: null,
      });
    }
    if (row.completed_at !== null) {
      entries.push({
        ...blank(`delist:${row.id}:done`, row.completed_at),
        ...base,
        kind: 'delist',
        source: 'listora',
        outcome: 'succeeded',
        title: 'Ended on all your other shops',
        detail: null,
      });
    }
    return entries.filter(
      (entry) =>
        (filter.from === undefined || entry.at >= filter.from) &&
        (filter.to === undefined || entry.at < filter.to),
    );
  });
}

async function tasks(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('user_task as task')
    .leftJoin('marketplace_listing as listing', (join) =>
      join
        .onRef('listing.account_id', '=', 'task.account_id')
        .onRef('listing.id', '=', 'task.listing_id'),
    )
    .select([
      'task.id',
      'task.kind',
      'task.status',
      'task.item_id',
      'task.listing_id',
      'task.operation_id',
      'task.sale_id',
      'task.created_at',
      'task.completed_at',
      'task.updated_at',
      'listing.marketplace',
    ])
    .$if(filter.accountId !== undefined, (q) =>
      q.where('task.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.operationId !== undefined, (q) =>
      q.where('task.operation_id', '=', filter.operationId ?? ''),
    )
    .$if(filter.itemId !== undefined, (q) => q.where('task.item_id', '=', filter.itemId ?? ''))
    .$if(filter.saleId !== undefined && filter.operationId === undefined, (q) =>
      q.where((eb) =>
        eb.or([
          eb('task.sale_id', '=', filter.saleId ?? ''),
          eb('task.delist_run_id', 'in', saleDelistRuns(db, filter)),
        ]),
      ),
    )
    .$if(filter.marketplace !== undefined, (q) =>
      q.where('listing.marketplace', '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('task.updated_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('task.created_at', '<', filter.to ?? new Date()))
    .orderBy('task.created_at', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.flatMap((row) => {
    const base = {
      kind: 'task' as const,
      marketplace: row.marketplace,
      itemId: row.item_id,
      listingId: row.listing_id,
      operationId: row.operation_id,
      saleId: row.sale_id,
    };
    const entries: ActivityEntry[] = [
      {
        ...blank(`task:${row.id}`, row.created_at),
        ...base,
        source: 'listora',
        outcome: row.status === 'open' ? 'waiting' : 'info',
        title: taskTitle(row.kind, row.marketplace),
        detail: null,
      },
    ];
    if (row.status !== 'open') {
      entries.push({
        ...blank(`task:${row.id}:${row.status}`, row.completed_at ?? row.updated_at),
        ...base,
        source: 'you',
        outcome: row.status === 'done' ? 'succeeded' : 'info',
        title: row.status === 'done' ? 'You did it' : 'You dismissed it',
        detail: taskTitle(row.kind, row.marketplace).replace('Waiting for you: ', ''),
      });
    }
    return entries.filter(
      (entry) =>
        (filter.from === undefined || entry.at >= filter.from) &&
        (filter.to === undefined || entry.at < filter.to),
    );
  });
}

async function itemChanges(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  const rows = await db
    .selectFrom('audit_log as audit')
    .select([
      'audit.id',
      'audit.item_id',
      'audit.actor_kind',
      'audit.action',
      'audit.changes',
      'audit.created_at',
    ])
    .where('audit.item_id', 'is not', null)
    .$if(filter.accountId !== undefined, (q) =>
      q.where('audit.account_id', '=', filter.accountId ?? ''),
    )
    .$if(filter.itemId !== undefined, (q) => q.where('audit.item_id', '=', filter.itemId ?? ''))
    .$if(filter.saleId !== undefined, (q) =>
      q.where(sql<string>`audit.changes->>'saleId'`, '=', filter.saleId ?? ''),
    )
    .$if(filter.marketplace !== undefined, (q) =>
      q.where(sql<string>`audit.changes->>'marketplace'`, '=', filter.marketplace ?? 'ebay'),
    )
    .$if(filter.from !== undefined, (q) =>
      q.where('audit.created_at', '>=', filter.from ?? new Date(0)),
    )
    .$if(filter.to !== undefined, (q) => q.where('audit.created_at', '<', filter.to ?? new Date()))
    .orderBy('audit.created_at', 'desc')
    .orderBy('audit.id', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => {
    const marketplace = row.changes['marketplace'];
    const saleId = row.changes['saleId'];
    return {
      ...blank(`item:${row.id}`, row.created_at),
      kind: 'item',
      source:
        row.actor_kind === 'user'
          ? 'you'
          : row.actor_kind === 'marketplace'
            ? 'marketplace'
            : 'listora',
      outcome: 'info',
      marketplace:
        typeof marketplace === 'string' && marketplace in MARKETPLACE_NAMES
          ? (marketplace as Marketplace)
          : null,
      title: itemChangeTitle(row.action, row.changes),
      detail: null,
      itemId: row.item_id,
      saleId: typeof saleId === 'string' ? saleId : null,
    };
  });
}

/**
 * Items the seller deleted, or that went when the marketplace that imported them was unlinked,
 * by the id and title they had (`deleted_item`): their marketplace history stays on the
 * operator's timeline, and only there.
 */
async function deletedItems(db: DbExecutor, filter: ActivityFilter): Promise<ActivityEntry[]> {
  if (filter.saleId !== undefined) return [];
  const rows = await db
    .selectFrom('deleted_item')
    .select(['id', 'sku', 'title', 'deleted_at', 'reason'])
    .$if(filter.accountId !== undefined, (q) => q.where('account_id', '=', filter.accountId ?? ''))
    .$if(filter.itemId !== undefined, (q) => q.where('id', '=', filter.itemId ?? ''))
    .$if(filter.from !== undefined, (q) => q.where('deleted_at', '>=', filter.from ?? new Date(0)))
    .$if(filter.to !== undefined, (q) => q.where('deleted_at', '<', filter.to ?? new Date()))
    .orderBy('deleted_at', 'desc')
    .limit(filter.limit)
    .execute();
  return rows.map((row) => ({
    ...blank(`deleted_item:${row.id}`, row.deleted_at),
    kind: 'item',
    source: 'you',
    title: row.reason === 'unlinked' ? 'Item removed when its shop was unlinked' : 'Item deleted',
    detail: row.title === null ? row.sku : `${row.sku}: ${row.title}`,
    itemId: row.id,
  }));
}

/** An entry with nothing but its id and time; each source fills in the rest. */
function blank(id: string, at: Date): ActivityEntry {
  return {
    id,
    at,
    kind: 'item',
    source: 'listora',
    outcome: 'info',
    marketplace: null,
    title: '',
    detail: null,
    itemId: null,
    listingId: null,
    operationId: null,
    saleId: null,
    durationMs: null,
    steps: null,
    error: null,
    reference: null,
    photoKey: null,
  };
}

/** A browser session's steps, as `automation_run.steps` keeps them. */
export function runSteps(value: JsonArray | null): ActivityStep[] {
  if (value === null) return [];
  return value.flatMap((step) => {
    if (typeof step !== 'object' || step === null || Array.isArray(step)) return [];
    const { name, ms, seen } = step;
    if (typeof name !== 'string') return [];
    return [
      {
        name,
        durationMs: typeof ms === 'number' ? ms : null,
        ...(typeof seen === 'object' && seen !== null && !Array.isArray(seen) ? { seen } : {}),
      },
    ];
  });
}

function payloadString(payload: JsonValue, key: string): string | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}
