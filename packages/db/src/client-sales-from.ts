/**
 * Moving the day a client's sales count from (docs/features/consignment.md, "From when a
 * client's sales count"). A sale is a client's only when it sold at or after the moment the
 * client's sales count from: for a client the seller adds, the moment it was added. This sets
 * another day, or puts the client back to the moment it was added.
 *
 * Nothing else changes: no sale, item, statement, or payout is written. The statements are
 * computed from the sales each time they are read, so the sales from that day on show on the
 * client's open statements at the next read, and the ones before it stop showing there.
 *
 * One move is refused: to a day after a sale that was already paid out to the client. That
 * payout was made for a sale the client would no longer have, and its return could not come
 * off their statement. Undoing the payout first lifts it.
 */
import { dayStartIn, isCalendarDay, isTimeZone } from '@listora/shared';

import { inTransaction, type DbExecutor } from './database.ts';
import { jsonb } from './json.ts';

export type ClientSalesFromRefusal = 'no_client' | 'not_a_day' | 'unknown_time_zone' | 'paid_out';

/** Why the day was not moved, in the operator's words. */
export class ClientSalesFromError extends Error {
  readonly code: ClientSalesFromRefusal;

  constructor(code: ClientSalesFromRefusal, message: string) {
    super(message);
    this.name = 'ClientSalesFromError';
    this.code = code;
  }
}

export interface ClientSalesFromRequest {
  accountId: string;
  /** "Client 2": the client's number in the account. */
  clientNumber: number;
  /**
   * The day its sales count from, `YYYY-MM-DD` in `timeZone`; `null` puts the client back to
   * the moment it was added.
   */
  day: string | null;
  /** The seller's IANA time zone, which says when that day begins; needed with a day. */
  timeZone?: string | undefined;
  /** Who moved it and why, for the account's record. */
  by?: { actor: string; reason: string };
}

/** From when a client's sales count: the moment, and the day when one was set. */
export interface ClientSalesFrom {
  /** `null`: from the moment the client was added. */
  day: string | null;
  at: Date;
}

export interface ClientSalesFromChange {
  clientNumber: number;
  before: ClientSalesFrom;
  after: ClientSalesFrom;
  /** The client's sold items whose sale stands and counts for the client, before and after. */
  salesCounted: { before: number; after: number };
}

/** Sets the day, and says what it was and how many of the client's sales count now. */
export async function setClientSalesFrom(
  executor: DbExecutor,
  request: ClientSalesFromRequest,
): Promise<ClientSalesFromChange> {
  const { accountId, clientNumber, day } = request;
  let moment: Date | null = null;
  if (day !== null) {
    if (!isCalendarDay(day)) {
      throw new ClientSalesFromError('not_a_day', `${day} is not a day written YYYY-MM-DD.`);
    }
    const zone = request.timeZone ?? '';
    if (!isTimeZone(zone)) {
      throw new ClientSalesFromError(
        'unknown_time_zone',
        zone === ''
          ? 'A day needs the time zone it begins in, such as America/New_York.'
          : `${zone} is not a time zone Listora knows.`,
      );
    }
    moment = dayStartIn(zone, day);
  }
  return inTransaction(executor, async (trx) => {
    // The client's row lock, which marking a statement paid takes first too.
    const client = await trx
      .selectFrom('client')
      .select(['id', 'created_at', 'sales_count_from', 'sales_count_from_day'])
      .where('account_id', '=', accountId)
      .where('number', '=', clientNumber)
      .forUpdate()
      .executeTakeFirst();
    if (client === undefined) {
      throw new ClientSalesFromError(
        'no_client',
        `This account has no client ${String(clientNumber)}.`,
      );
    }
    const before: ClientSalesFrom = {
      day: client.sales_count_from_day,
      at: client.sales_count_from ?? client.created_at,
    };
    const after: ClientSalesFrom = { day, at: moment ?? client.created_at };
    const paidOutBefore = await trx
      .selectFrom('consignment_statement_line as line')
      .innerJoin('sale', (join) =>
        join.onRef('sale.account_id', '=', 'line.account_id').onRef('sale.id', '=', 'line.sale_id'),
      )
      .select('line.id')
      .where('line.account_id', '=', accountId)
      .where('line.client_id', '=', client.id)
      .where('line.kind', '=', 'sale')
      .where('sale.sold_at', '<', after.at)
      .limit(1)
      .executeTakeFirst();
    if (paidOutBefore !== undefined) {
      throw new ClientSalesFromError(
        'paid_out',
        `Client ${String(clientNumber)} was already paid for a sale from before that day, ` +
          'so its sales cannot start counting later. Undo that payout first.',
      );
    }
    const counted = async (from: Date): Promise<number> => {
      const row = await trx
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
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('sale_item.account_id', '=', accountId)
        .where('item.client_id', '=', client.id)
        .where('sale.status', 'in', ['detected', 'confirmed', 'shipped'])
        .where('sale.sold_at', '>=', from)
        .executeTakeFirstOrThrow();
      return Number(row.count);
    };
    const salesCounted = { before: await counted(before.at), after: await counted(after.at) };
    await trx
      .updateTable('client')
      .set({ sales_count_from: moment, sales_count_from_day: day })
      .where('account_id', '=', accountId)
      .where('id', '=', client.id)
      .execute();
    // The account's own record of it: the client by number, and days only.
    await trx
      .insertInto('audit_log')
      .values({
        account_id: accountId,
        actor_kind: 'system',
        action: 'client.sales_count_from_changed',
        changes: jsonb({
          clientNumber,
          from: before.day,
          to: after.day,
          ...(request.by === undefined
            ? {}
            : { actor: request.by.actor, reason: request.by.reason }),
        }),
      })
      .execute();
    return { clientNumber, before, after, salesCounted };
  });
}

/** From when each of the account's clients' sales count, by client number. */
export async function listClientSalesFrom(
  executor: DbExecutor,
  accountId: string,
): Promise<(ClientSalesFrom & { clientNumber: number })[]> {
  const rows = await executor
    .selectFrom('client')
    .select(['number', 'created_at', 'sales_count_from', 'sales_count_from_day'])
    .where('account_id', '=', accountId)
    .orderBy('number')
    .execute();
  return rows.map((row) => ({
    clientNumber: row.number,
    day: row.sales_count_from_day,
    at: row.sales_count_from ?? row.created_at,
  }));
}
