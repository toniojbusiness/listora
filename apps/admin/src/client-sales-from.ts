/**
 * From when a client's sales count (docs/features/consignment.md, "From when a client's sales
 * count"): the operator reads each client's day and moves one client's, for a seller who asks
 * for it. A sale counts for a client only when it sold at or after that moment; for a client
 * the seller adds it is the moment the client was added, until it is moved here.
 *
 * A client is another person: these commands name one by number only ("Client 2") and print
 * days and counts, never a name, a code, an item, or an amount. The change lands in the
 * account's audit log and the operator log.
 */
import { ClientSalesFromError, listClientSalesFrom, setClientSalesFrom } from '@listora/db';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';
import { formatTable } from './format.ts';

type ClientSalesFromCommand = Extract<
  Command,
  { name: 'client-sales-from-list' | 'client-sales-from-set' }
>;

export async function runClientSalesFromCommand(
  command: ClientSalesFromCommand,
  context: CommandContext,
): Promise<void> {
  if (command.name === 'client-sales-from-list') {
    await list(command, context);
    return;
  }
  await set(command, context);
}

async function list(
  command: Extract<Command, { name: 'client-sales-from-list' }>,
  { db, write }: CommandContext,
): Promise<void> {
  const clients = await listClientSalesFrom(db, command.accountId);
  if (command.json) {
    write(
      `${JSON.stringify(
        clients.map((client) => ({
          clientNumber: client.clientNumber,
          day: client.day,
          at: client.at.toISOString(),
        })),
        null,
        2,
      )}\n`,
    );
    return;
  }
  if (clients.length === 0) {
    write('This account has no clients.\n');
    return;
  }
  write(
    `${formatTable(
      ['Client', 'Sales count from', 'Moment (UTC)'],
      clients.map((client) => [
        String(client.clientNumber),
        client.day ?? 'the moment it was added',
        client.at.toISOString(),
      ]),
    )}\n`,
  );
}

async function set(
  command: Extract<Command, { name: 'client-sales-from-set' }>,
  { db, write, logger }: CommandContext,
): Promise<void> {
  const { accountId, clientNumber, day, timeZone, change } = command;
  let moved;
  try {
    moved = await setClientSalesFrom(db, { accountId, clientNumber, day, timeZone, by: change });
  } catch (error) {
    if (error instanceof ClientSalesFromError) throw new CommandError(error.message);
    throw error;
  }
  const words = (when: { day: string | null }): string => when.day ?? 'the moment it was added';
  logger.info(
    {
      event: 'client_sales_from_changed',
      accountId,
      clientNumber,
      from: moved.before.day,
      to: moved.after.day,
      salesCountedBefore: moved.salesCounted.before,
      salesCountedAfter: moved.salesCounted.after,
      actor: change.actor,
      reason: change.reason,
    },
    "a client's sales count from another day",
  );
  write(
    `Client ${String(clientNumber)}: sales count from ${words(moved.after)} ` +
      `(${moved.after.at.toISOString()}), was ${words(moved.before)} ` +
      `(${moved.before.at.toISOString()}).\n` +
      `Sold items that count for the client: ${String(moved.salesCounted.after)}, ` +
      `was ${String(moved.salesCounted.before)}.\n`,
  );
}
