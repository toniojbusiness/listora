/**
 * `client-codes` (docs/features/clients.md, "Where a next code comes from"): for one client of
 * an account, which code numbers are held and where. A client's next code is the number after
 * the highest one on its items, passing over a code that is in use, so a next code that looks
 * too high to the seller always has a reason: an item of the client she is not looking at (sold,
 * archived, given back), an item that is not the client's, or a listing that still carries the
 * code while no item has it. This command says which.
 *
 * `client-codes history` adds, for the client's items whose own listings carry another code
 * than the item has, what each item's history says of its code and owner: when, which change,
 * by a user or by Listora, and from which number to which.
 *
 * Both read only, in a read-only transaction. A client is another person and an item is the
 * seller's business: every line is a kind and code numbers. No title, text, name, price, or
 * letters are ever printed, and the client is named by its number.
 *
 * `client-codes take-listing-codes` is the one change: it gives each of those items the code
 * its own listings carry (`takeListingCodes` in @listora/db) and nothing else. Without
 * `--confirm` it says what it would do and writes nothing. It prints each item's number before
 * and after, and the change lands in each item's history and the operator log.
 */
import {
  clientCodeHistory,
  clientCodeHolders,
  inTransaction,
  itemsUnlikeTheirListings,
  nextClientCodes,
  parseClientCode,
  takeListingCodes,
  type ClientCodeHistoryLine,
  type ClientCodeHolder,
  type Db,
  type DbExecutor,
  type DbTransaction,
  type ItemUnlikeItsListings,
} from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';

type ClientCodesCommand = Extract<Command, { name: 'client-codes' | 'client-codes-history' }>;
type TakeListingCodesCommand = Extract<Command, { name: 'client-codes-take-listing-codes' }>;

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
      const read: ClientCodes[] = [];
      for (const client of await namedClients(trx, query)) {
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
      return (
        `${MARKETPLACE_NAMES[holder.marketplace]} listing, ${holder.listingStatus}, ` +
        `${holder.posted ? 'posted' : 'never posted'}; of ${item} (${holder.item.status}), ${code}`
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
  command: ClientCodesCommand | TakeListingCodesCommand,
  context: CommandContext,
): Promise<void> {
  if (command.name === 'client-codes-take-listing-codes') {
    await takeCodes(command, context);
    return;
  }
  if (command.name === 'client-codes-history') {
    await history(command, context);
    return;
  }
  const { db, write } = context;
  const read = await clientCodes(db, command);
  if (read.length === 0) throw noClient(command);
  if (command.json) {
    write(`${JSON.stringify(read, null, 2)}\n`);
    return;
  }
  write(`${read.map(report).join('\n\n')}\n`);
}

function noClient(command: { letters?: string | undefined }): CommandError {
  return new CommandError(
    command.letters === undefined
      ? 'No such client in this account.'
      : 'No client has these letters.',
  );
}

/** The number of a code, which is all of a code these commands print. */
const numberOf = (code: string): number => parseClientCode(code)?.number ?? 0;

/** An item whose listings carry another code than it has, and what its history says of it. */
export interface ItemCodeHistory {
  /** The number of the code the item has. */
  has: number;
  /** The number of the code its own listings carry. */
  carried: number;
  blocked: ItemUnlikeItsListings['blocked'] | null;
  lines: ClientCodeHistoryLine[];
}

/** Reads, for each client the command names, those items and their histories; nothing is written. */
export async function clientCodeHistories(
  db: Db,
  query: {
    accountId?: string | undefined;
    clientNumber?: number | undefined;
    letters?: string | undefined;
  },
): Promise<{ accountId: string; clientNumber: number; items: ItemCodeHistory[] }[]> {
  return db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => {
      const read = [];
      for (const client of await namedClients(trx, query)) {
        const unlike = await itemsUnlikeTheirListings(trx, client.account_id, client);
        const items: ItemCodeHistory[] = [];
        for (const item of unlike) {
          items.push({
            has: numberOf(item.has),
            carried: numberOf(item.carried),
            blocked: item.blocked ?? null,
            lines: await clientCodeHistory(trx, client.account_id, item.itemId),
          });
        }
        read.push({ accountId: client.account_id, clientNumber: client.number, items });
      }
      return read;
    });
}

/** The clients a command names: one by its number, or every one with the letters. */
function namedClients(
  executor: DbExecutor,
  query: {
    accountId?: string | undefined;
    clientNumber?: number | undefined;
    letters?: string | undefined;
  },
) {
  let clients = executor
    .selectFrom('client')
    .select(['id', 'account_id', 'number', 'code_letters', 'next_code_from'])
    .orderBy('account_id')
    .orderBy('number');
  if (query.accountId !== undefined) clients = clients.where('account_id', '=', query.accountId);
  if (query.clientNumber !== undefined) clients = clients.where('number', '=', query.clientNumber);
  if (query.letters !== undefined) clients = clients.where('code_letters', '=', query.letters);
  return clients.execute();
}

async function history(command: ClientCodesCommand, { db, write }: CommandContext): Promise<void> {
  const read = await clientCodeHistories(db, command);
  if (read.length === 0) throw noClient(command);
  if (command.json) {
    write(`${JSON.stringify(read, null, 2)}\n`);
    return;
  }
  const blocks = read.map((client) => {
    const lines = [`Account ${client.accountId}, Client ${String(client.clientNumber)}`];
    if (client.items.length === 0) {
      lines.push('No item has another code than its own listings carry.');
    }
    for (const item of client.items) {
      lines.push(
        '',
        `The item with code number ${String(item.has)}, whose listings carry ${String(item.carried)}:`,
      );
      if (item.lines.length === 0) lines.push('  its history says nothing of its code');
      for (const line of item.lines) {
        const said = [
          ...line.codes.map((code) => `${code.what} ${String(code.number)}`),
          ...line.kinds,
        ].join(', ');
        lines.push(
          `  ${line.at.toISOString()}  ${line.action}  by ${line.actor}  ${said}`.trimEnd(),
        );
      }
    }
    return lines.join('\n');
  });
  write(`${blocks.join('\n\n')}\n`);
}

const BLOCKED_WORDS: Record<NonNullable<ItemUnlikeItsListings['blocked']>, string> = {
  another_item: 'left as it is: another item has that code',
  carried_twice: 'left as it is: the listings of two items carry that code',
};

async function takeCodes(
  command: TakeListingCodesCommand,
  { db, write, logger }: CommandContext,
): Promise<void> {
  const { accountId, clientNumber, confirm, change } = command;
  const work = async (trx: DbTransaction) => {
    const client = await trx
      .selectFrom('client')
      .select(['id', 'code_letters', 'next_code_from'])
      .where('account_id', '=', accountId)
      .where('number', '=', clientNumber)
      .executeTakeFirst();
    if (client === undefined) throw new CommandError('No such client in this account.');
    const next = async (): Promise<number | null> => {
      const code = (await nextClientCodes(trx, accountId, [client])).get(client.id);
      return code === undefined ? null : numberOf(code);
    };
    const before = await next();
    const items = confirm
      ? await takeListingCodes(trx, accountId, client.id, change)
      : await itemsUnlikeTheirListings(trx, accountId, client);
    return { items, before, after: await next() };
  };
  // Without --confirm nothing can be written: the look runs in a read-only transaction.
  const result = confirm
    ? await inTransaction(db, work)
    : await db
        .transaction()
        .setAccessMode('read only')
        .setIsolationLevel('repeatable read')
        .execute(work);
  const taken = result.items.filter((item) => item.blocked === undefined);
  if (confirm) {
    logger.info(
      {
        event: 'client_codes_taken_from_listings',
        accountId,
        clientNumber,
        items: taken.length,
        leftAsTheyAre: result.items.length - taken.length,
        actor: change.actor,
        reason: change.reason,
      },
      "a client's items took the codes their own listings carry",
    );
  }
  const lines = [`Account ${accountId}, Client ${String(clientNumber)}`];
  if (result.items.length === 0) {
    lines.push('No item has another code than its own listings carry. Nothing to change.');
  }
  for (const item of result.items) {
    const from = String(numberOf(item.has));
    const to = String(numberOf(item.carried));
    lines.push(
      item.blocked === undefined
        ? `  code number ${from} -> ${to}${confirm ? '' : ' (not changed yet)'}`
        : `  code number ${from}, whose listings carry ${to}: ${BLOCKED_WORDS[item.blocked]}`,
    );
  }
  const shown = (number: number | null): string => (number === null ? 'none left' : String(number));
  lines.push(
    confirm
      ? `Changed: ${String(taken.length)}. Next code number: ${shown(result.after)}, was ${shown(result.before)}.`
      : `Nothing was changed. With --confirm, ${String(taken.length)} would change. Next code number now: ${shown(result.before)}.`,
  );
  write(`${lines.join('\n')}\n`);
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
