/**
 * `client-codes` (docs/features/clients.md, "Where a next code comes from"): for one client of
 * an account, which code numbers are held and where. A client's next code is the number after
 * the highest one on its items, passing over a code that is in use, so a next code that looks
 * too high to the seller always has a reason: an item of the client she is not looking at (sold,
 * archived, given back), an item that is not the client's, or a listing that still carries the
 * code while no item has it. This command says which.
 *
 * It reads only, in a read-only transaction. A client is another person and an item is the
 * seller's business: every line is a kind and code numbers. No title, text, name, price, or
 * letters are ever printed, and the client is named by its number.
 */
import {
  clientCodeHolders,
  nextClientCodes,
  parseClientCode,
  type ClientCodeHolder,
  type Db,
} from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';

type ClientCodesCommand = Extract<Command, { name: 'client-codes' }>;

/** One client's code numbers, by where each is held. */
export interface ClientCodes {
  accountId: string;
  clientNumber: number;
  /** The highest number on the client's own items' codes; `null` when none has a code. */
  highestOnItems: number | null;
  /** The number of the code the client's next item takes; `null` when its numbers are used up. */
  nextNumber: number | null;
  /** Where each group of numbers is held, the client's own items first. */
  groups: { held: ClientCodeHolder['held']; where: string; numbers: number[] }[];
}

/** Reads the clients the command names; nothing is written. */
export async function clientCodes(
  db: Db,
  query: {
    accountId?: string | undefined;
    clientNumber?: number | undefined;
    letters?: string | undefined;
  },
): Promise<ClientCodes[]> {
  return db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => {
      let clients = trx
        .selectFrom('client')
        .select(['id', 'account_id', 'number', 'code_letters'])
        .orderBy('account_id')
        .orderBy('number');
      if (query.accountId !== undefined)
        clients = clients.where('account_id', '=', query.accountId);
      if (query.clientNumber !== undefined)
        clients = clients.where('number', '=', query.clientNumber);
      if (query.letters !== undefined) clients = clients.where('code_letters', '=', query.letters);
      const read: ClientCodes[] = [];
      for (const client of await clients.execute()) {
        const [holders, next] = await Promise.all([
          clientCodeHolders(trx, client.account_id, client),
          nextClientCodes(trx, client.account_id, [client]),
        ]);
        const nextCode = next.get(client.id);
        const onItems = holders.filter((holder) => holder.held === 'item');
        read.push({
          accountId: client.account_id,
          clientNumber: client.number,
          highestOnItems:
            onItems.length === 0 ? null : Math.max(...onItems.map((holder) => holder.number)),
          nextNumber: nextCode === undefined ? null : (parseClientCode(nextCode)?.number ?? null),
          groups: grouped(holders),
        });
      }
      return read;
    });
}

const HELD_ORDER: readonly ClientCodeHolder['held'][] = ['item', 'other_item', 'listing'];

/** The holders by where they are held, each group's numbers in order. */
function grouped(holders: readonly ClientCodeHolder[]): ClientCodes['groups'] {
  const groups = new Map<string, ClientCodes['groups'][number]>();
  for (const holder of holders) {
    const where = whereHeld(holder);
    const key = `${holder.held}\n${where}`;
    const group = groups.get(key) ?? { held: holder.held, where, numbers: [] };
    group.numbers.push(holder.number);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, numbers: group.numbers.sort((a, b) => a - b) }))
    .sort(
      (a, b) =>
        HELD_ORDER.indexOf(a.held) - HELD_ORDER.indexOf(b.held) ||
        (a.numbers[0] ?? 0) - (b.numbers[0] ?? 0),
    );
}

/** Where a number is held, in words that name no item, listing, or person. */
function whereHeld(holder: ClientCodeHolder): string {
  switch (holder.held) {
    case 'item':
      return [
        holder.status === 'archived' && holder.statusBefore !== null
          ? `archived (was ${holder.statusBefore})`
          : holder.status,
        ...(holder.returned ? ['given back to the client'] : []),
        ...(holder.formerLetters ? ['under letters the client had before'] : []),
      ].join(', ');
    case 'other_item':
      return `${holder.status}, ${
        holder.clientNumber === null
          ? 'an item of no client'
          : `an item of Client ${String(holder.clientNumber)}`
      }`;
    case 'listing': {
      const item = holder.item.sameClient
        ? "this client's item"
        : holder.item.ownership === 'client'
          ? "another client's item"
          : holder.item.ownership === 'own'
            ? "the seller's own item"
            : 'an unsorted item';
      const code =
        holder.item.codeNumber === null
          ? 'which has no code'
          : `whose code number is ${String(holder.item.codeNumber)}`;
      // Depop's read is kept without the code line, so its kept text says nothing of it.
      const text =
        holder.marketplace === 'depop'
          ? ''
          : holder.lastReadShowedCode === null
            ? ', no read of it kept'
            : holder.lastReadShowedCode
              ? ', its text showed the code at the last read'
              : ', its text did not show the code at the last read';
      return (
        `${MARKETPLACE_NAMES[holder.marketplace]} listing, ${holder.listingStatus}, ` +
        `${holder.posted ? 'with its id on the shop' : 'with no id on the shop'}${text}; ` +
        `of ${item} (${holder.item.status}), ${code}`
      );
    }
  }
}

/** `1-9, 11, 13-14`: the numbers with each run of neighbours as one range. */
export function numberRanges(numbers: readonly number[]): string {
  const ranges: string[] = [];
  let from: number | undefined;
  let to: number | undefined;
  const close = () => {
    if (from !== undefined && to !== undefined) {
      ranges.push(from === to ? String(from) : `${String(from)}-${String(to)}`);
    }
  };
  for (const number of numbers) {
    if (to !== undefined && number <= to + 1) {
      to = Math.max(to, number);
      continue;
    }
    close();
    from = number;
    to = number;
  }
  close();
  return ranges.join(', ');
}

const HELD_WORDS: Record<ClientCodeHolder['held'], string> = {
  item: "On the client's own items, by status",
  other_item: "In the client's letters, on items that are not the client's",
  listing: 'Listing text only: a listing carries the code and no item has it',
};

export async function runClientCodesCommand(
  command: ClientCodesCommand,
  { db, write }: CommandContext,
): Promise<void> {
  const read = await clientCodes(db, command);
  if (read.length === 0) {
    throw new CommandError(
      command.letters === undefined
        ? 'No such client in this account.'
        : 'No client has these letters.',
    );
  }
  if (command.json) {
    write(`${JSON.stringify(read, null, 2)}\n`);
    return;
  }
  write(`${read.map(report).join('\n\n')}\n`);
}

function report(client: ClientCodes): string {
  const lines = [
    `Account ${client.accountId}, Client ${String(client.clientNumber)}`,
    `Highest code number on its items: ${
      client.highestOnItems === null ? 'none' : String(client.highestOnItems)
    }`,
    `Next code number: ${client.nextNumber === null ? 'none left' : String(client.nextNumber)}`,
  ];
  for (const held of HELD_ORDER) {
    const groups = client.groups.filter((group) => group.held === held);
    lines.push('', `${HELD_WORDS[held]}:`);
    if (groups.length === 0) lines.push('  none');
    for (const group of groups) {
      lines.push(
        `  ${group.where}: ${numberRanges(group.numbers)} (${String(group.numbers.length)})`,
      );
    }
  }
  return lines.join('\n');
}
