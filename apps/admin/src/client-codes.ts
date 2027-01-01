/**
 * `client-codes` (docs/features/clients.md, "Where a next code comes from"): for one client of
 * an account, which code numbers are held and where. A client's next code is the number after
 * the highest one on its items, passing over a code that is in use, so a next code that looks
 * too high to the seller always has a reason: an item of the client she is not looking at (sold,
 * archived, given back), an item that is not the client's, or a listing that still carries the
 * code while no item has it. This command says which.
 *
 * `client-codes listings` adds, for each listing of the client's items whose stored code is
 * not its item's code, how the listing came to be and what was read of it since: when its row
 * was made, the changes Listora made on the shop for it, the imports that named it, when it
 * was last read, whether the stored text is what that read showed, and what its item's history
 * says of its code.
 *
 * Both read only, in a read-only transaction. A client is another person and an item is the
 * seller's business: every line is a kind, a time, and code numbers. No title, text, name,
 * price, or letters are ever printed, and the client is named by its number.
 *
 * `client-codes set-listing-codes` is the one change: it sets the stored code of each of those
 * listings to its own item's code (`setListingCodeLines` in @listora/db) and nothing else.
 * Without `--confirm` it runs in a read-only transaction and says what it would do. It prints
 * each listing's number before and after, and the change lands in each item's history and the
 * operator log.
 */
import {
  clientCodeHistory,
  clientCodeHolders,
  inTransaction,
  listingsUnlikeTheirItems,
  nextClientCodes,
  parseClientCode,
  setListingCodeLines,
  type ClientCodeHistoryLine,
  type ClientCodeHolder,
  type Db,
  type DbExecutor,
  type DbTransaction,
  type ListingUnlikeItsItem,
} from '@listora/db';
import { listingClientCode } from '@listora/imports';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import { sql } from 'kysely';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';

type ClientCodesCommand = Extract<Command, { name: 'client-codes' | 'client-codes-listings' }>;
type SetListingCodesCommand = Extract<Command, { name: 'client-codes-set-listing-codes' }>;
type ItemsCommand = Extract<Command, { name: 'client-codes-items' }>;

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

export async function runClientCodesCommand(
  command: ClientCodesCommand | SetListingCodesCommand | ItemsCommand,
  context: CommandContext,
): Promise<void> {
  if (command.name === 'client-codes-items') {
    await itemsRead(command, context);
    return;
  }
  if (command.name === 'client-codes-set-listing-codes') {
    await setCodes(command, context);
    return;
  }
  if (command.name === 'client-codes-listings') {
    await listings(command, context);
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

/** What Listora knows of how one listing came to be and what was read of it. */
export interface ListingFacts {
  marketplace: ListingUnlikeItsItem['marketplace'];
  status: ListingUnlikeItsItem['status'];
  hasShopId: boolean;
  /** Whether it is on a linked shop's connection. */
  onConnection: boolean;
  /** The number of the code the listing stores, and of the code its item has. */
  storedNumber: number;
  itemNumber: number;
  madeAt: string;
  /** How many listings of the account were made in the same second: a copy makes many at once. */
  madeWithOthers: number;
  listedAt: string | null;
  lastReadAt: string | null;
  changedAt: string;
  /** How an import joined it to its item, when one did. */
  joinedBy: string | null;
  /** Whether a change made in Listora has not reached the shop. */
  changeNotSent: boolean;
  /** Whether a read of it is kept, and whether the stored text is the text that read showed. */
  readKept: boolean;
  storedTextIsLastRead: boolean | null;
  /** Whether the stored text, and the kept read's text, hold the stored code anywhere. */
  storedTextHoldsCode: boolean;
  lastReadHoldsCode: boolean | null;
  /** Each change Listora made on the shop for it, oldest first. */
  changes: { at: string; kind: string; status: string; origin: string; proof: string | null }[];
  /** Each import that named it, oldest first. */
  imports: { at: string | null; outcome: string; match: string | null }[];
  /** What its item's history says of its code and its listings. */
  history: ClientCodeHistoryLine[];
}

/** Reads, for each client the command names, those listings and their facts; nothing is written. */
export async function clientListingFacts(
  db: Db,
  query: {
    accountId?: string | undefined;
    clientNumber?: number | undefined;
    letters?: string | undefined;
  },
): Promise<{ accountId: string; clientNumber: number; listings: ListingFacts[] }[]> {
  return db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => {
      const read = [];
      for (const client of await namedClients(trx, query)) {
        const unlike = await listingsUnlikeTheirItems(trx, client.account_id, client);
        const facts: ListingFacts[] = [];
        for (const listing of unlike) facts.push(await factsOf(trx, client.account_id, listing));
        read.push({ accountId: client.account_id, clientNumber: client.number, listings: facts });
      }
      return read;
    });
}

async function factsOf(
  trx: DbTransaction,
  accountId: string,
  listing: ListingUnlikeItsItem,
): Promise<ListingFacts> {
  const row = await trx
    .selectFrom('marketplace_listing')
    .select([
      'connection_id',
      'created_at',
      'listed_at',
      'last_verified_at',
      'updated_at',
      'joined_by',
      'desired_version',
      'applied_version',
      'description',
      'remote_snapshot',
    ])
    .where('account_id', '=', accountId)
    .where('id', '=', listing.listingId)
    .executeTakeFirstOrThrow();
  const [together, changes, imports, history] = await Promise.all([
    trx
      .selectFrom('marketplace_listing')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('account_id', '=', accountId)
      .where('id', '<>', listing.listingId)
      .where(
        sql<boolean>`date_trunc('second', created_at) = date_trunc('second', ${row.created_at}::timestamptz)`,
      )
      .executeTakeFirstOrThrow(),
    trx
      .selectFrom('marketplace_operation')
      .select(['created_at', 'kind', 'status', 'origin', 'success_evidence'])
      .where('account_id', '=', accountId)
      .where('listing_id', '=', listing.listingId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    trx
      .selectFrom('listing_import_entry')
      .select(['settled_at', 'outcome', 'match'])
      .where('account_id', '=', accountId)
      .where('listing_id', '=', listing.listingId)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    clientCodeHistory(trx, accountId, listing.itemId),
  ]);
  const lastRead =
    row.remote_snapshot !== null && typeof row.remote_snapshot['description'] === 'string'
      ? row.remote_snapshot['description']
      : null;
  return {
    marketplace: listing.marketplace,
    status: listing.status,
    hasShopId: listing.hasShopId,
    onConnection: row.connection_id !== null,
    storedNumber: numberOf(listing.stored),
    itemNumber: numberOf(listing.itemCode),
    madeAt: row.created_at.toISOString(),
    madeWithOthers: Number(together.count),
    listedAt: row.listed_at?.toISOString() ?? null,
    lastReadAt: row.last_verified_at?.toISOString() ?? null,
    changedAt: row.updated_at.toISOString(),
    joinedBy: row.joined_by,
    changeNotSent: row.desired_version !== row.applied_version,
    readKept: row.remote_snapshot !== null,
    storedTextIsLastRead:
      lastRead === null ? null : (row.description ?? '').trim() === lastRead.trim(),
    storedTextHoldsCode: (row.description ?? '').includes(listing.stored),
    lastReadHoldsCode: lastRead === null ? null : lastRead.includes(listing.stored),
    changes: changes.map((change) => ({
      at: change.created_at.toISOString(),
      kind: change.kind,
      status: change.status,
      origin: change.origin,
      proof: change.success_evidence,
    })),
    imports: imports.map((entry) => ({
      at: entry.settled_at?.toISOString() ?? null,
      outcome: entry.outcome,
      match: entry.match,
    })),
    history,
  };
}

async function listings(command: ClientCodesCommand, { db, write }: CommandContext): Promise<void> {
  const read = await clientListingFacts(db, command);
  if (read.length === 0) throw noClient(command);
  if (command.json) {
    write(`${JSON.stringify(read, null, 2)}\n`);
    return;
  }
  const yesNo = (value: boolean | null): string =>
    value === null ? 'not known' : value ? 'yes' : 'no';
  const blocks = read.map((client) => {
    const lines = [`Account ${client.accountId}, Client ${String(client.clientNumber)}`];
    if (client.listings.length === 0) {
      lines.push("No listing stores another code than its own item's.");
    }
    for (const listing of client.listings) {
      lines.push(
        '',
        `${MARKETPLACE_NAMES[listing.marketplace]} listing of the item with code number ${String(listing.itemNumber)}, stored code ${String(listing.storedNumber)}:`,
        `  ${listing.status}, ${listing.hasShopId ? 'with its id on the shop' : 'with no id on the shop'}, ${listing.onConnection ? 'on a linked shop' : 'on no linked shop'}${listing.joinedBy === null ? '' : `, joined by ${listing.joinedBy}`}${listing.changeNotSent ? ', with a change not sent yet' : ''}`,
        `  row made ${listing.madeAt}, with ${String(listing.madeWithOthers)} other listings in the same second; listed ${listing.listedAt ?? 'not recorded'}; row last changed ${listing.changedAt}`,
        `  last read ${listing.lastReadAt ?? 'never'}; a read is kept: ${yesNo(listing.readKept)}; the stored text is what that read showed: ${yesNo(listing.storedTextIsLastRead)}`,
        `  the stored code is in the stored text: ${yesNo(listing.storedTextHoldsCode)}; in the text of the kept read: ${yesNo(listing.lastReadHoldsCode)}`,
        listing.changes.length === 0
          ? '  changes Listora made on the shop for it: none on this server'
          : '  changes Listora made on the shop for it:',
        ...listing.changes.map(
          (change) =>
            `    ${change.at}  ${change.kind}  ${change.status}  by ${change.origin}${change.proof === null ? '' : `  proof: ${change.proof}`}`,
        ),
        listing.imports.length === 0 ? '  imports that named it: none' : '  imports that named it:',
        ...listing.imports.map(
          (entry) =>
            `    ${entry.at ?? 'not settled'}  ${entry.outcome}${entry.match === null ? '' : `  match: ${entry.match}`}`,
        ),
        listing.history.length === 0
          ? "  its item's history of codes and listings: nothing"
          : "  its item's history of codes and listings:",
        ...listing.history.map((line) => {
          const said = [
            ...line.codes.map((code) => `${code.what} ${String(code.number)}`),
            ...line.kinds,
          ].join(', ');
          return `    ${line.at.toISOString()}  ${line.action}  by ${line.actor}  ${said}`.trimEnd();
        }),
      );
    }
    return lines.join('\n');
  });
  write(`${blocks.join('\n\n')}\n`);
}

/** How one item of a client came to be, and its listings. */
export interface ItemOrigin {
  /** The number of the item's code. */
  code: number;
  status: string;
  madeAt: string;
  history: ClientCodeHistoryLine[];
  listings: {
    marketplace: ListingUnlikeItsItem['marketplace'];
    status: string;
    hasShopId: boolean;
    /** The number of the code the listing stores; `null` when it stores no client code. */
    storedNumber: number | null;
    madeAt: string;
    joinedBy: string | null;
    /** Each posting Listora made for it, oldest first. */
    postings: { at: string; kind: string; status: string; proof: string | null }[];
    /** The first import that named it, and how many did. */
    firstImport: { at: string | null; outcome: string; match: string | null } | null;
    imports: number;
  }[];
}

/** Reads how the client's items from a code number on came to be; nothing is written. */
export async function clientItemOrigins(
  db: Db,
  query: { accountId: string; clientNumber: number; from: number },
): Promise<ItemOrigin[] | undefined> {
  return db
    .transaction()
    .setAccessMode('read only')
    .setIsolationLevel('repeatable read')
    .execute(async (trx) => {
      const [client] = await namedClients(trx, query);
      if (client === undefined) return undefined;
      const rows = await trx
        .selectFrom('inventory_item')
        .select(['id', 'client_code', 'status', 'created_at'])
        .where('account_id', '=', query.accountId)
        .where('client_id', '=', client.id)
        .where('client_code', 'is not', null)
        .execute();
      const origins: ItemOrigin[] = [];
      for (const row of rows) {
        const code = numberOf(row.client_code ?? '');
        if (code < query.from) continue;
        const listings = await trx
          .selectFrom('marketplace_listing')
          .select([
            'id',
            'marketplace',
            'status',
            'external_listing_id',
            'pending_external_listing_id',
            'external_sku',
            'created_at',
            'joined_by',
          ])
          .where('account_id', '=', query.accountId)
          .where('item_id', '=', row.id)
          .orderBy('created_at')
          .orderBy('id')
          .execute();
        const facts: ItemOrigin['listings'] = [];
        for (const listing of listings) {
          const [postings, imports] = await Promise.all([
            trx
              .selectFrom('marketplace_operation')
              .select(['created_at', 'kind', 'status', 'success_evidence'])
              .where('account_id', '=', query.accountId)
              .where('listing_id', '=', listing.id)
              .where('kind', 'in', ['create', 'relist'])
              .orderBy('created_at')
              .orderBy('id')
              .execute(),
            trx
              .selectFrom('listing_import_entry')
              .select(['settled_at', 'outcome', 'match'])
              .where('account_id', '=', query.accountId)
              .where('listing_id', '=', listing.id)
              .orderBy('created_at')
              .orderBy('id')
              .execute(),
          ]);
          const [first] = imports;
          const stored = parseClientCode(listing.external_sku ?? '')?.number ?? null;
          facts.push({
            marketplace: listing.marketplace,
            status: listing.status,
            hasShopId:
              listing.external_listing_id !== null || listing.pending_external_listing_id !== null,
            storedNumber: stored,
            madeAt: listing.created_at.toISOString(),
            joinedBy: listing.joined_by,
            postings: postings.map((posting) => ({
              at: posting.created_at.toISOString(),
              kind: posting.kind,
              status: posting.status,
              proof: posting.success_evidence,
            })),
            firstImport:
              first === undefined
                ? null
                : {
                    at: first.settled_at?.toISOString() ?? null,
                    outcome: first.outcome,
                    match: first.match,
                  },
            imports: imports.length,
          });
        }
        origins.push({
          code,
          status: row.status,
          madeAt: row.created_at.toISOString(),
          history: await clientCodeHistory(trx, query.accountId, row.id),
          listings: facts,
        });
      }
      return origins.sort((a, b) => a.code - b.code || a.madeAt.localeCompare(b.madeAt));
    });
}

async function itemsRead(command: ItemsCommand, { db, write }: CommandContext): Promise<void> {
  const origins = await clientItemOrigins(db, command);
  if (origins === undefined) throw new CommandError('No such client in this account.');
  if (command.json) {
    write(`${JSON.stringify(origins, null, 2)}\n`);
    return;
  }
  const lines = [`Account ${command.accountId}, Client ${String(command.clientNumber)}`];
  if (origins.length === 0) lines.push('No item has a code number that high.');
  for (const item of origins) {
    lines.push(
      '',
      `The item with code number ${String(item.code)} (${item.status}), made ${item.madeAt}:`,
    );
    for (const line of item.history) {
      const said = [
        ...line.codes.map((code) => `${code.what} ${String(code.number)}`),
        ...line.kinds,
      ].join(', ');
      lines.push(`  ${line.at.toISOString()}  ${line.action}  by ${line.actor}  ${said}`.trimEnd());
    }
    if (item.listings.length === 0) lines.push('  no listing');
    for (const listing of item.listings) {
      lines.push(
        `  ${MARKETPLACE_NAMES[listing.marketplace]} listing, ${listing.status}, ` +
          `${listing.hasShopId ? 'with its id on the shop' : 'with no id on the shop'}, ` +
          `stored code ${listing.storedNumber === null ? 'none' : String(listing.storedNumber)}, ` +
          `row made ${listing.madeAt}${listing.joinedBy === null ? '' : `, joined by ${listing.joinedBy}`}`,
      );
      for (const posting of listing.postings) {
        lines.push(
          `    ${posting.at}  ${posting.kind}  ${posting.status}${posting.proof === null ? '' : `  proof: ${posting.proof}`}`,
        );
      }
      if (listing.firstImport !== null) {
        lines.push(
          `    first named by an import ${listing.firstImport.at ?? 'not settled'}: ${listing.firstImport.outcome}` +
            `${listing.firstImport.match === null ? '' : `, match: ${listing.firstImport.match}`}; ` +
            `${String(listing.imports)} in all`,
        );
      }
    }
  }
  write(`${lines.join('\n')}\n`);
}

const BLOCKED_WORDS: Record<
  Exclude<NonNullable<ListingUnlikeItsItem['blocked']>, 'not_proven'>,
  string
> = {
  another_item: "an item has that code, so the listing may be that item's",
  change_under_way: 'a change of the listing is under way',
};

/** Whether a listing is known to be its item's garment, and what says so. */
export interface ListingProof {
  pass: boolean;
  why: string;
}

/**
 * What ties a listing to its item, before its stored code is set to the item's
 * (docs/features/clients.md, "Listings whose stored code is not their item's"). The codes are
 * printed on the garments' stickers, so a stored code is corrected only on a listing known to
 * be that item's garment, read from the records:
 *
 * - **Depop**: the text the shop showed for the listing at the last read names the item's
 *   code. A Depop listing never read, or whose text names no code or another, fails.
 * - **Any other shop**: the shop's text names the item's code; or Listora posted the listing
 *   from this very item (a create or relist of this listing that succeeded); or the item's
 *   own history shows it had the code the listing stores, so the listing went up as this item.
 * - **Never** a listing whose id on the shop another listing row has too.
 *
 * A read: nothing is written.
 */
export async function listingProof(
  trx: DbExecutor,
  accountId: string,
  listing: ListingUnlikeItsItem,
): Promise<ListingProof> {
  const row = await trx
    .selectFrom('marketplace_listing')
    .select(['external_listing_id', 'remote_snapshot'])
    .where('account_id', '=', accountId)
    .where('id', '=', listing.listingId)
    .executeTakeFirstOrThrow();
  if (row.external_listing_id !== null) {
    const twin = await trx
      .selectFrom('marketplace_listing')
      .select('id')
      .where('account_id', '=', accountId)
      .where('marketplace', '=', listing.marketplace)
      .where('external_listing_id', '=', row.external_listing_id)
      .where('id', '<>', listing.listingId)
      .executeTakeFirst();
    if (twin !== undefined) {
      return { pass: false, why: 'another listing row has the same id on the shop' };
    }
  }
  const text = (key: string): string | null => {
    const value = row.remote_snapshot?.[key];
    return typeof value === 'string' ? value : null;
  };
  const shown =
    row.remote_snapshot === null
      ? undefined
      : (listingClientCode({ title: text('title'), description: text('description'), sku: null })
          ?.code ?? null);
  if (shown === listing.itemCode) {
    return { pass: true, why: "the shop's text at the last read names the item's code" };
  }
  const read =
    shown === undefined
      ? 'no read of the listing on the shop is kept'
      : shown === null
        ? "the shop's text at the last read names no code"
        : `the shop's text at the last read names another code, number ${String(numberOf(shown))}`;
  if (listing.marketplace === 'depop') return { pass: false, why: read };
  const posted = await trx
    .selectFrom('marketplace_operation')
    .select('id')
    .where('account_id', '=', accountId)
    .where('listing_id', '=', listing.listingId)
    .where('kind', 'in', ['create', 'relist'])
    .where('status', '=', 'succeeded')
    .executeTakeFirst();
  if (posted !== undefined) {
    return { pass: true, why: 'Listora posted this listing from this item' };
  }
  const stored = numberOf(listing.stored);
  const history = await clientCodeHistory(trx, accountId, listing.itemId);
  const had = history.some((line) =>
    line.codes.some(
      (code) => code.number === stored && !code.what.includes('taken by another item'),
    ),
  );
  if (had) {
    return {
      pass: true,
      why: "the item's history shows it had the code the listing stores, so the listing went up as this item",
    };
  }
  return {
    pass: false,
    why: `${read}, Listora did not post it on this server, and the item's history never shows the stored code`,
  };
}

async function setCodes(
  command: SetListingCodesCommand,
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
    // Each listing's proof is read before anything is written, and decides what is written.
    const proofs = new Map<string, ListingProof>();
    for (const listing of await listingsUnlikeTheirItems(trx, accountId, client)) {
      proofs.set(listing.listingId, await listingProof(trx, accountId, listing));
    }
    const rows = confirm
      ? await setListingCodeLines(trx, accountId, client.id, change, (listing) =>
          Promise.resolve(proofs.get(listing.listingId)?.pass === true),
        )
      : (await listingsUnlikeTheirItems(trx, accountId, client)).map(
          (listing): ListingUnlikeItsItem =>
            listing.blocked === undefined && proofs.get(listing.listingId)?.pass !== true
              ? { ...listing, blocked: 'not_proven' }
              : listing,
        );
    return { rows, proofs, before, after: await next() };
  };
  // Without --confirm nothing can be written: the look runs in a read-only transaction.
  const result = confirm
    ? await inTransaction(db, work)
    : await db
        .transaction()
        .setAccessMode('read only')
        .setIsolationLevel('repeatable read')
        .execute(work);
  const set = result.rows.filter((row) => row.blocked === undefined);
  if (confirm) {
    logger.info(
      {
        event: 'client_listing_code_lines_set',
        accountId,
        clientNumber,
        listings: set.length,
        leftAsTheyAre: result.rows.length - set.length,
        actor: change.actor,
        reason: change.reason,
      },
      "a client's listings were given their own items' codes as their stored code",
    );
  }
  const lines = [`Account ${accountId}, Client ${String(clientNumber)}`];
  if (result.rows.length === 0) {
    lines.push("No listing stores another code than its own item's. Nothing to change.");
  }
  for (const row of result.rows) {
    const proof = result.proofs.get(row.listingId);
    const what =
      `code ${String(numberOf(row.itemCode))}  ${MARKETPLACE_NAMES[row.marketplace]} listing ` +
      `(${row.status}, ${row.hasShopId ? 'with its id on the shop' : 'with no id on the shop'}), ` +
      `stored code ${String(numberOf(row.stored))}`;
    if (row.blocked === undefined) {
      lines.push(
        `  PASS  ${what} -> ${String(numberOf(row.itemCode))}${confirm ? '' : ' (not changed yet)'}: ${proof?.why ?? ''}`,
      );
    } else {
      const why = row.blocked === 'not_proven' ? (proof?.why ?? '') : BLOCKED_WORDS[row.blocked];
      lines.push(`  FAIL  ${what}, left as it is: ${why}`);
    }
  }
  const shown = (number: number | null): string => (number === null ? 'none left' : String(number));
  lines.push(
    confirm
      ? `Changed: ${String(set.length)}. Left as they are: ${String(result.rows.length - set.length)}. Next code number: ${shown(result.after)}, was ${shown(result.before)}.`
      : `Nothing was changed. With --confirm, ${String(set.length)} would change and ${String(result.rows.length - set.length)} would be left as they are. Next code number now: ${shown(result.before)}.`,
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
