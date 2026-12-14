/**
 * Every pickup of an account with its client and its items' tally (docs/features/pickups.md):
 * two plain queries, whatever the number of pickups. The Today cards and the pickups API both
 * read pickups here, and the rules that turn an item's columns into its place on the clock are
 * `pickup-clock.ts`'s alone, so the database only counts.
 */
import type { ClientColor, DbExecutor } from '@listora/db';
import { sql } from 'kysely';

import {
  EMPTY_TALLY,
  pickupItemState,
  tallied,
  type Day,
  type PickupTally,
} from './pickup-clock.ts';

/** A pickup, whose it is, and what became of its items. */
export interface PickupFact {
  pickupId: string;
  pickedUpOn: Day;
  clientId: string;
  /** "Client 1": lists name a client by number, never by name. */
  clientNumber: number;
  clientColor: ClientColor;
  tally: PickupTally;
}

export interface PickupFactFilter {
  /** Only this client's pickups. */
  clientId?: string | undefined;
}

/** The account's pickups, the oldest pickup day first (so the soonest to go back). */
export async function loadPickupFacts(
  executor: DbExecutor,
  accountId: string,
  filter: PickupFactFilter = {},
): Promise<PickupFact[]> {
  let pickups = executor
    .selectFrom('client_pickup as pickup')
    .innerJoin('client', (join) =>
      join
        .onRef('client.account_id', '=', 'pickup.account_id')
        .onRef('client.id', '=', 'pickup.client_id'),
    )
    .select([
      'pickup.id',
      'pickup.picked_up_on',
      'client.id as client_id',
      'client.number',
      'client.color',
    ])
    .where('pickup.account_id', '=', accountId);
  let counts = executor
    .selectFrom('inventory_item')
    .select([
      'pickup_id',
      'status',
      'pre_archive_status',
      sql<boolean>`returned_on is not null`.as('returned'),
      (eb) => eb.fn.countAll<string>().as('count'),
    ])
    .where('account_id', '=', accountId)
    .where('pickup_id', 'is not', null);
  if (filter.clientId !== undefined) {
    pickups = pickups.where('pickup.client_id', '=', filter.clientId);
    counts = counts.where('client_id', '=', filter.clientId);
  }
  const [pickupRows, countRows] = await Promise.all([
    pickups.orderBy('pickup.picked_up_on').orderBy('pickup.id').execute(),
    counts
      .groupBy(['pickup_id', 'status', 'pre_archive_status', sql`returned_on is not null`])
      .execute(),
  ]);
  const tallies = new Map<string, PickupTally>();
  for (const row of countRows) {
    if (row.pickup_id === null) continue;
    const state = pickupItemState({
      status: row.status,
      preArchiveStatus: row.pre_archive_status,
      // Only whether it went back matters to the tally, not the day.
      returnedOn: row.returned ? 'returned' : null,
    });
    tallies.set(
      row.pickup_id,
      tallied(tallies.get(row.pickup_id) ?? EMPTY_TALLY, state, Number(row.count)),
    );
  }
  return pickupRows.map((row) => ({
    pickupId: row.id,
    pickedUpOn: row.picked_up_on,
    clientId: row.client_id,
    clientNumber: row.number,
    clientColor: row.color,
    tally: tallies.get(row.id) ?? EMPTY_TALLY,
  }));
}
