/**
 * Client updates in the database (docs/features/client-updates.md): how each client wants their
 * update, the sent log, and the item counts an update is written from. Every function takes the
 * request's `Tenant` and filters on its account.
 */
import type {
  ClientUpdateChannel,
  ClientUpdateSentTable,
  ClientUpdateSentVia,
  DbExecutor,
} from '@listora/db';
import { sql, type Selectable } from 'kysely';

import type { Tenant } from '../tenancy.ts';
import type { ItemCountRow } from './facts.ts';

export type SentRow = Selectable<ClientUpdateSentTable>;

/** The sent log shows at most this many lines of a client. */
export const SENT_LOG_LENGTH = 20;

/** Only this client's rows, when given. */
export interface ClientFilter {
  clientId?: string;
}

/** The clients' items counted by what became of them and the pickup they came in. */
export async function loadItemCounts(
  db: DbExecutor,
  tenant: Tenant,
  filter: ClientFilter = {},
): Promise<ItemCountRow[]> {
  let query = db
    .selectFrom('inventory_item as item')
    .leftJoin('client_pickup as pickup', (join) =>
      join
        .onRef('pickup.account_id', '=', 'item.account_id')
        .onRef('pickup.id', '=', 'item.pickup_id'),
    )
    .select([
      'item.client_id as clientId',
      'item.status',
      'item.pre_archive_status as preArchiveStatus',
      sql<boolean>`item.returned_on is not null`.as('returned'),
      'pickup.picked_up_on as pickedUpOn',
      (eb) => eb.fn.countAll<string>().as('count'),
    ])
    .where('item.account_id', '=', tenant.accountId)
    .where('item.client_id', 'is not', null);
  if (filter.clientId !== undefined) query = query.where('item.client_id', '=', filter.clientId);
  const rows = await query
    .groupBy([
      'item.client_id',
      'item.status',
      'item.pre_archive_status',
      sql`item.returned_on is not null`,
      'pickup.picked_up_on',
    ])
    .execute();
  return rows.flatMap((row) =>
    row.clientId === null ? [] : [{ ...row, clientId: row.clientId, count: Number(row.count) }],
  );
}

/** The way each client's update goes, for the clients the seller chose one for. */
export async function loadChannels(
  db: DbExecutor,
  tenant: Tenant,
  filter: ClientFilter = {},
): Promise<Map<string, ClientUpdateChannel>> {
  let query = db
    .selectFrom('client_update_preference')
    .select(['client_id', 'channel'])
    .where('account_id', '=', tenant.accountId);
  if (filter.clientId !== undefined) query = query.where('client_id', '=', filter.clientId);
  const rows = await query.execute();
  return new Map(rows.map((row) => [row.client_id, row.channel]));
}

export async function saveChannel(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
  channel: ClientUpdateChannel,
): Promise<void> {
  await db
    .insertInto('client_update_preference')
    .values({ account_id: tenant.accountId, client_id: clientId, channel })
    .onConflict((conflict) =>
      conflict.columns(['account_id', 'client_id']).doUpdateSet({ channel }),
    )
    .execute();
}

/** Each client's latest line of the sent log. */
export async function loadLatestSent(
  db: DbExecutor,
  tenant: Tenant,
): Promise<Map<string, SentRow>> {
  const rows = await db
    .selectFrom('client_update_sent')
    .distinctOn('client_id')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .orderBy('client_id')
    .orderBy('sent_on', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return new Map(rows.map((row) => [row.client_id, row]));
}

/** A client's sent log, the newest first. */
export async function loadSentLog(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
): Promise<SentRow[]> {
  return db
    .selectFrom('client_update_sent')
    .selectAll()
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .orderBy('sent_on', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(SENT_LOG_LENGTH)
    .execute();
}

export async function insertSent(
  db: DbExecutor,
  tenant: Tenant,
  sent: { clientId: string; sentOn: string; via: ClientUpdateSentVia },
): Promise<void> {
  await db
    .insertInto('client_update_sent')
    .values({
      account_id: tenant.accountId,
      client_id: sent.clientId,
      sent_on: sent.sentOn,
      via: sent.via,
    })
    .execute();
}

/** Deletes one line of the client's log; false when the client has no such line. */
export async function deleteSent(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
  sentId: string,
): Promise<boolean> {
  const result = await db
    .deleteFrom('client_update_sent')
    .where('account_id', '=', tenant.accountId)
    .where('client_id', '=', clientId)
    .where('id', '=', sentId)
    .executeTakeFirst();
  return result.numDeletedRows > 0n;
}
