/**
 * The client a code read from a listing belongs to (docs/features/imports.md, "Client codes"):
 * the account's client with the code's letters, or one the import makes on the spot.
 *
 * A client the import makes has only what the code says of it: its letters. Those are its name
 * until the seller says who it is (`details_needed`); Listora never guesses a name. It takes the
 * account's next number and the color the fewest clients have, like one the seller adds.
 *
 * **From when its sales count.** A sale is a client's only when it sold at or after the moment
 * the client's sales count from (`SOLD_FOR_CLIENT` in @listora/sales). For a client the seller
 * adds that is the moment it was added. A client the import makes counts from the start of the
 * month it is made in, in the seller's time zone (`sales_count_from`, and the day in
 * `sales_count_from_day`): the month's sales of its items count for it, and every earlier
 * month stays the seller's own, as it was settled before Listora knew the client. A client
 * that exists keeps what it has, whoever added it.
 */
import {
  allocateClientNumber,
  leastUsedClientColor,
  MAX_CLIENTS,
  type DbExecutor,
  type DbTransaction,
} from '@listora/db';
import { isTimeZone, monthStartIn } from '@listora/shared';


/** A client as the import needs it. */
export interface ImportClient {
  id: string;
  /** "Client 3". */
  number: number;
  /** The import made it in this call. */
  made: boolean;
}

/**
 * The seller's time zone: the one the app reports with the Today screen and the morning
 * summary's setting keeps (docs/features/today.md), the same zone Today counts the seller's
 * day in. UTC for an account that has reported none.
 */
export async function sellerTimeZone(executor: DbExecutor, accountId: string): Promise<string> {
  const row = await executor
    .selectFrom('today_summary_setting')
    .select('time_zone')
    .where('account_id', '=', accountId)
    .executeTakeFirst();
  const zone = row?.time_zone ?? null;
  return zone !== null && isTimeZone(zone) ? zone : 'UTC';
}

/**
 * The account's client with these letters, its row locked until the transaction ends (the lock
 * every change to a client's codes takes first, docs/features/clients.md); the import makes the
 * client when the account has none. `null` when the account already has every client it can
 * have.
 */
export async function clientForLetters(
  trx: DbTransaction,
  accountId: string,
  letters: string,
  now: Date = new Date(),
): Promise<ImportClient | null> {
  const locked = await lockClientWithLetters(trx, accountId, letters);
  if (locked !== undefined) return { ...locked, made: false };
  const clients = await trx
    .selectFrom('client')
    .select('color')
    .where('account_id', '=', accountId)
    .execute();
  if (clients.length >= MAX_CLIENTS) return null;
  const start = monthStartIn(await sellerTimeZone(trx, accountId), now);
  const number = await allocateClientNumber(trx, accountId);
  const made = await trx
    .insertInto('client')
    .values({
      account_id: accountId,
      number,
      name: letters,
      code_letters: letters,
      color: leastUsedClientColor(clients),
      details_needed: true,
      sales_count_from: start.at,
      sales_count_from_day: start.day,
    })
    // The seller added a client with these letters at this very moment: that one is it.
    .onConflict((conflict) => conflict.columns(['account_id', 'code_letters']).doNothing())
    .returning(['id', 'number'])
    .executeTakeFirst();
  if (made !== undefined) return { ...made, made: true };
  const theirs = await lockClientWithLetters(trx, accountId, letters);
  if (theirs === undefined) throw new Error(`client ${letters} vanished while it was made`);
  return { ...theirs, made: false };
}

function lockClientWithLetters(trx: DbTransaction, accountId: string, letters: string) {
  return trx
    .selectFrom('client')
    .select(['id', 'number'])
    .where('account_id', '=', accountId)
    .where('code_letters', '=', letters)
    .forUpdate()
    .executeTakeFirst();
}
