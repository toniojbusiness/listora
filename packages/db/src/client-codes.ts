/**
 * Client codes (docs/features/clients.md): the code the seller sees on a client's item, the
 * client's letters and a number of the client's own, `JR044`. The account's system code
 * (`sku`, sku.ts) stays what the machines use.
 *
 * **The next code** of a client is the code after the highest one its items have, whatever
 * became of those items (for sale, sold, shipped, archived, given back). It is worked out from
 * the items each time, so it cannot run ahead of them: a code that leaves its item (the item
 * moved to another owner, deleted, or given another code) is the next code again when it was
 * the highest. A code already in use is never offered (`nextClientCodes`).
 *
 * **A next code the seller set** (`client.next_code_from`, `setClientNextCode` in the API) is
 * where the client's codes go on from instead: the next code is the first one not in use at or
 * after the number she set, and stays so until she sets another or takes it away.
 *
 * Every function that gives out a code takes the client's row lock first, so the codes of one
 * client are handed out one after another: unique, and gapless unless the seller types a code
 * that skips ahead.
 */
import { sql } from 'kysely';

import type { DbExecutor, DbTransaction } from './database.ts';
import { jsonb, type JsonObject } from './json.ts';
import {
  CLIENT_COLORS,
  type AuditActorKind,
  type ClientColor,
  type ItemOwnership,
  type ItemStatus,
  type ListingStatus,
  type Marketplace,
} from './values.ts';

/** The letters a client's codes start with: 2 to 4 capitals. */
export const CLIENT_CODE_LETTERS_PATTERN = /^[A-Z]{2,4}$/;
/** A whole code: the letters, then the number in 3 digits, or more without a leading zero. */
export const CLIENT_CODE_PATTERN = /^([A-Z]{2,4})([0-9]{3}|[1-9][0-9]{3,5})$/;
/** The last number a client's counter can give out. */
export const MAX_CLIENT_CODE_NUMBER = 999_999;
/** The last number an account's client counter can give out. */
export const MAX_CLIENT_NUMBER = 999_999;
/** An account has at most this many clients, so the list of them is always one answer. */
export const MAX_CLIENTS = 200;

export class ClientCodeAllocationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ClientCodeAllocationError';
  }
}

/** `JR` and 44 → `JR044`; `JR` and 1000 → `JR1000`. */
export function formatClientCode(letters: string, number: number): string {
  if (!CLIENT_CODE_LETTERS_PATTERN.test(letters)) {
    throw new RangeError(`Client code letters must be 2-4 capital letters, got ${letters}`);
  }
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_CLIENT_CODE_NUMBER) {
    throw new RangeError(
      `Client code number must be from 1 to ${String(MAX_CLIENT_CODE_NUMBER)}, got ${String(number)}`,
    );
  }
  return `${letters}${String(number).padStart(3, '0')}`;
}

/** `JR044` → `JR` and 44; undefined for anything that is not a code (`JR44`, `JR0044`, `JR000`). */
export function parseClientCode(code: string): { letters: string; number: number } | undefined {
  const match = CLIENT_CODE_PATTERN.exec(code);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const number = Number(match[2]);
  return number < 1 ? undefined : { letters: match[1], number };
}

/**
 * The code a search text names, when the whole text is a code as a seller types one: 2 to 4
 * letters in either case, an optional space or dash, and a number with or without its leading
 * zeros. `TO14`, `to 14`, `TO-014`, and `to0014` are all `TO014`. Undefined for anything else
 * (a word, a number alone, a code inside a sentence), so a search for words never becomes a
 * search for a code. Pure.
 */
export function typedClientCode(text: string): string | undefined {
  const match = /^([A-Za-z]{2,4})[\s-]*0*([1-9][0-9]{0,5})$/.exec(text.trim());
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return formatClientCode(match[1].toUpperCase(), Number(match[2]));
}

/**
 * Allocates the account's next client number ("Client 3"). It must run inside the transaction
 * that creates the client: the counter row stays locked until that transaction ends, and a
 * rollback returns the number. The counter only goes up, so a number is never given out twice,
 * even after its client is deleted.
 */
export async function allocateClientNumber(trx: DbTransaction, accountId: string): Promise<number> {
  let allocated: { next_number: number } | undefined;
  try {
    allocated = await trx
      .insertInto('client_sequence')
      .values({ account_id: accountId, next_number: 2 })
      .onConflict((conflict) =>
        conflict
          .column('account_id')
          .doUpdateSet((eb) => ({ next_number: eb('client_sequence.next_number', '+', 1) })),
      )
      .returning('next_number')
      .executeTakeFirst();
  } catch (error) {
    if (isCheckViolation(error, 'client_sequence_next_number_check')) {
      throw new ClientCodeAllocationError(
        `Account ${accountId} has used all ${String(MAX_CLIENT_NUMBER)} client numbers`,
        { cause: error },
      );
    }
    throw error;
  }
  if (allocated === undefined) {
    throw new ClientCodeAllocationError(`Account ${accountId} has no client counter`);
  }
  // The statement returns the incremented counter; the number just allocated is one less.
  return allocated.next_number - 1;
}

/**
 * A client as its next code is worked out: its id, the letters its codes start with, and the
 * number the seller set its next code to, when she set one.
 */
export interface ClientCodeOwner {
  id: string;
  code_letters: string;
  next_code_from?: number | null;
}

/** A client's next code, and how it came about. */
export interface NextClientCode {
  /** The code the client's next item takes; none once the client's numbers are used up. */
  code: string | undefined;
  /**
   * The number the search for it began at: the one the seller set, or else the one after the
   * highest on the client's items.
   */
  from: number;
  /** Whether `from` is a number the seller set. */
  set: boolean;
  /**
   * How many of the codes passed over to reach `code` (from `from` up to the one before it) no
   * item has: a listing still carries each as its reference, and nothing else holds it.
   */
  onListingsOnly: number;
}

/** How many codes in a row are looked at for one that is free, after the first was in use. */
const FREE_CODE_WINDOW = 64;

/**
 * Each client's next code, by client id: the client's letters and the number after the highest
 * one on its items' codes (`001` for a client whose items have none), under whatever letters
 * those codes were given; or, for a client whose next code the seller set (`next_code_from`),
 * the client's letters and that number. A client whose numbers are used up has no entry.
 *
 * A code already in use is passed over, so the code offered is always one the client's next
 * item can take: the first one free at or after that number. In use is a code an item of the
 * account has (the client's own, one typed under letters the client had before, or one of a
 * client who had these letters before), and a code a listing still carries as its reference
 * (`marketplace_listing.external_sku`): a listing posted under a code keeps that line on the
 * marketplace after its item lost the code, and the scripts find the listing again by it
 * (docs/features/clients.md, "The code in a listing").
 *
 * What the client's page shows and what `allocateClientCode` gives out are both this, so they
 * never differ.
 */
export async function nextClientCodes(
  executor: DbExecutor,
  accountId: string,
  clients: readonly ClientCodeOwner[],
): Promise<Map<string, string>> {
  const next = new Map<string, string>();
  for (const [id, offer] of await nextClientCodeOffers(executor, accountId, clients)) {
    if (offer.code !== undefined) next.set(id, offer.code);
  }
  return next;
}

/** `nextClientCodes` with where each search began, for the words a client's page says of it. */
export async function nextClientCodeOffers(
  executor: DbExecutor,
  accountId: string,
  clients: readonly ClientCodeOwner[],
): Promise<Map<string, NextClientCode>> {
  const next = new Map<string, NextClientCode>();
  if (clients.length === 0) return next;
  // The highest code is only read for the clients whose next code follows it.
  const following = clients.filter((client) => (client.next_code_from ?? null) === null);
  const highest =
    following.length === 0
      ? []
      : await executor
          .selectFrom('inventory_item')
          .select([
            'client_id',
            sql<number>`max(substring(client_code from '[0-9]+$')::integer)`.as('number'),
          ])
          .where('account_id', '=', accountId)
          .where(
            'client_id',
            'in',
            following.map((client) => client.id),
          )
          .where('client_code', 'is not', null)
          .groupBy('client_id')
          .execute();
  const after = new Map(highest.map((row) => [row.client_id, row.number + 1]));
  const began = new Map(
    clients.map((client) => {
      const set = client.next_code_from ?? null;
      return [client.id, { from: set ?? after.get(client.id) ?? 1, set: set !== null }];
    }),
  );
  for (const [id, start] of began) {
    next.set(id, { code: undefined, ...start, onListingsOnly: 0 });
  }
  let waiting = clients.map((client) => ({ client, from: began.get(client.id)?.from ?? 1 }));
  // One code each at first, which is nearly always free; then a run of them at a time.
  for (let window = 1; waiting.length > 0; window = FREE_CODE_WINDOW) {
    const offered = waiting.map(({ client, from }) => ({
      client,
      from,
      codes: Array.from(
        { length: Math.max(0, Math.min(window, MAX_CLIENT_CODE_NUMBER - from + 1)) },
        (_, index) => formatClientCode(client.code_letters, from + index),
      ),
    }));
    const inUse = await clientCodesInUse(
      executor,
      accountId,
      offered.flatMap((offer) => offer.codes),
    );
    waiting = [];
    for (const { client, from, codes } of offered) {
      const free = codes.find((code) => !inUse.has(code));
      const start = began.get(client.id);
      if (free !== undefined && start !== undefined) {
        next.set(client.id, { code: free, ...start, onListingsOnly: 0 });
      }
      // None of them is free: on to the run after, unless the numbers end here.
      else if (codes.length === window) waiting.push({ client, from: from + window });
    }
  }
  // The codes passed over that no item has are on listings only: counted for the page's words.
  for (const client of clients) {
    const offer = next.get(client.id);
    const number = offer?.code === undefined ? undefined : parseClientCode(offer.code)?.number;
    if (offer === undefined || number === undefined || number <= offer.from) continue;
    const passed = Array.from(
      { length: Math.min(number - offer.from, PASSED_CODES_COUNTED) },
      (_, index) => formatClientCode(client.code_letters, offer.from + index),
    );
    const onItems = await executor
      .selectFrom('inventory_item')
      .select('client_code')
      .where('account_id', '=', accountId)
      .where('client_code', 'in', passed)
      .execute();
    next.set(client.id, { ...offer, onListingsOnly: passed.length - onItems.length });
  }
  return next;
}

/** The most codes passed over that are looked at for what holds them. */
const PASSED_CODES_COUNTED = 500;

/** Which of these codes are in use: on an item of the account, or a listing's reference. */
async function clientCodesInUse(
  executor: DbExecutor,
  accountId: string,
  codes: readonly string[],
): Promise<Set<string>> {
  if (codes.length === 0) return new Set();
  const [items, listings] = await Promise.all([
    executor
      .selectFrom('inventory_item')
      .select('client_code')
      .where('account_id', '=', accountId)
      .where('client_code', 'in', codes)
      .execute(),
    executor
      .selectFrom('marketplace_listing')
      .select('external_sku')
      .where('account_id', '=', accountId)
      .where('external_sku', 'in', codes)
      .execute(),
  ]);
  return new Set([
    ...items.flatMap((row) => row.client_code ?? []),
    ...listings.flatMap((row) => row.external_sku ?? []),
  ]);
}

/**
 * Where one code number of a client's letters is held (`clientCodeHolders`). It carries the
 * number and what kind of thing holds it, and nothing of the thing itself: no title, text,
 * name, or price.
 */
export type ClientCodeHolder =
  | {
      /** An item of the client has the code. */
      readonly held: 'item';
      readonly number: number;
      /** The code is under letters the client had before, not the ones it has now. */
      readonly formerLetters: boolean;
      readonly status: ItemStatus;
      /** The status an archived item had before. */
      readonly statusBefore: ItemStatus | null;
      /** The item was given back to its client. */
      readonly returned: boolean;
    }
  | {
      /** An item that is not the client's has a code in the client's letters. */
      readonly held: 'other_item';
      readonly number: number;
      readonly status: ItemStatus;
      /** The number of the client whose item it is. */
      readonly clientNumber: number | null;
    }
  | {
      /** No item has the code; a listing carries it as its reference (`external_sku`). */
      readonly held: 'listing';
      readonly number: number;
      readonly marketplace: Marketplace;
      readonly listingStatus: ListingStatus;
      /** Whether a marketplace listing was ever named for it. */
      readonly posted: boolean;
      /**
       * Whether the listing's text, as the marketplace showed it at the last read Listora kept
       * (`remote_snapshot`), ended with the code's line; `null` when no read was kept. False
       * where the code is kept outside the text, as in Poshmark's own SKU field.
       */
      readonly lastReadShowedCode: boolean | null;
      /** The item the listing is of. */
      readonly item: {
        readonly ownership: ItemOwnership;
        /** It is an item of this client. */
        readonly sameClient: boolean;
        readonly status: ItemStatus;
        /** The number of the code the item has now, in whatever letters. */
        readonly codeNumber: number | null;
      };
    };

/**
 * Everything that holds a code of the client, which is everything its next code looks at
 * (`nextClientCodes`): the codes on the client's own items, whose highest number the next code
 * comes after; the codes in the client's letters on items that are not the client's; and the
 * codes in the client's letters that no item has and a listing still carries as its reference.
 * The last two are passed over when the next code reaches them. Ordered by number.
 *
 * For the operator's read (`npm run admin -- client-codes`), which shows where a next code
 * that looks too high comes from.
 */
export async function clientCodeHolders(
  executor: DbExecutor,
  accountId: string,
  client: ClientCodeOwner,
): Promise<ClientCodeHolder[]> {
  if (!CLIENT_CODE_LETTERS_PATTERN.test(client.code_letters)) return [];
  // A whole code in the client's letters (`CLIENT_CODE_PATTERN`), as the next code offers them.
  const ofLetters = `^${client.code_letters}([0-9]{3}|[1-9][0-9]{3,5})$`;
  const number = (code: string): number => Number(/[0-9]+$/.exec(code)?.[0]);
  const [own, others, listings] = await Promise.all([
    executor
      .selectFrom('inventory_item')
      .select(['client_code', 'status', 'pre_archive_status', 'returned_on'])
      .where('account_id', '=', accountId)
      .where('client_id', '=', client.id)
      .where('client_code', 'is not', null)
      .execute(),
    executor
      .selectFrom('inventory_item as item')
      .leftJoin('client as owner', (join) =>
        join
          .onRef('owner.account_id', '=', 'item.account_id')
          .onRef('owner.id', '=', 'item.client_id'),
      )
      .select(['item.client_code', 'item.status', 'owner.number as client_number'])
      .where('item.account_id', '=', accountId)
      .where((eb) =>
        eb.or([eb('item.client_id', 'is', null), eb('item.client_id', '<>', client.id)]),
      )
      .where(sql<boolean>`item.client_code ~ ${ofLetters}`)
      .execute(),
    executor
      .selectFrom('marketplace_listing as listing')
      .innerJoin('inventory_item as item', (join) =>
        join
          .onRef('item.account_id', '=', 'listing.account_id')
          .onRef('item.id', '=', 'listing.item_id'),
      )
      .select([
        'listing.external_sku',
        'listing.marketplace',
        'listing.status as listing_status',
        'listing.external_listing_id',
        'listing.pending_external_listing_id',
        sql<string | null>`listing.remote_snapshot->>'description'`.as('last_read_text'),
        sql<boolean>`listing.remote_snapshot is not null`.as('was_read'),
        'item.ownership',
        'item.client_id',
        'item.status as item_status',
        'item.client_code',
      ])
      .where('listing.account_id', '=', accountId)
      .where(sql<boolean>`listing.external_sku ~ ${ofLetters}`)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('inventory_item as holder')
              .select('holder.id')
              .whereRef('holder.account_id', '=', 'listing.account_id')
              .whereRef('holder.client_code', '=', 'listing.external_sku'),
          ),
        ),
      )
      .execute(),
  ]);
  const holders: ClientCodeHolder[] = [
    ...own.map((row) => ({
      held: 'item' as const,
      number: number(row.client_code ?? ''),
      formerLetters: !new RegExp(ofLetters).test(row.client_code ?? ''),
      status: row.status,
      statusBefore: row.pre_archive_status,
      returned: row.returned_on !== null,
    })),
    ...others.map((row) => ({
      held: 'other_item' as const,
      number: number(row.client_code ?? ''),
      status: row.status,
      clientNumber: row.client_number,
    })),
    ...listings.map((row) => ({
      held: 'listing' as const,
      number: number(row.external_sku ?? ''),
      marketplace: row.marketplace,
      listingStatus: row.listing_status,
      posted: row.external_listing_id !== null || row.pending_external_listing_id !== null,
      lastReadShowedCode: !row.was_read
        ? null
        : new RegExp(`(^|\\n)SKU: ${row.external_sku ?? ''}\\s*$`).test(row.last_read_text ?? ''),
      item: {
        ownership: row.ownership,
        sameClient: row.client_id === client.id,
        status: row.item_status,
        codeNumber: row.client_code === null ? null : number(row.client_code),
      },
    })),
  ];
  return holders.sort((a, b) => a.number - b.number);
}

/**
 * Allocates the client's next code (`nextClientCodes`). It must run inside the transaction
 * that puts the code on an item, and the code must be on its item before the next one is
 * allocated: the client's row stays locked until that transaction ends, which serializes the
 * client's codes, and the code is given out again only if it never reaches an item (a
 * rollback).
 *
 * For an item Listora already has (`itemId`), the code is first the one its own listing
 * carries: a listing of the item whose reference is a code in the client's letters that no
 * item has (`listingCarriedCode`). That garment already goes by that code on the marketplace,
 * so the item takes it and not a new one, and the code is no longer one nothing in Listora
 * shows.
 */
export async function allocateClientCode(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
  itemId?: string,
): Promise<string> {
  const client = await trx
    .selectFrom('client')
    .select(['id', 'code_letters', 'next_code_from'])
    .where('account_id', '=', accountId)
    .where('id', '=', clientId)
    .forUpdate()
    .executeTakeFirst();
  if (client === undefined) {
    throw new ClientCodeAllocationError(`Client ${clientId} does not exist`);
  }
  if (itemId !== undefined) {
    const carried = await listingCarriedCode(trx, accountId, client, itemId);
    if (carried !== undefined) return carried;
  }
  const code = (await nextClientCodes(trx, accountId, [client])).get(client.id);
  if (code === undefined) {
    throw new ClientCodeAllocationError(
      `Client ${clientId} has used all ${String(MAX_CLIENT_CODE_NUMBER)} code numbers`,
    );
  }
  return code;
}

/**
 * The code the item's own listings carry as their reference, when it is one code in the
 * client's letters and no item of the account has it. Two listings of the item that carry
 * different such codes name none.
 */
export async function listingCarriedCode(
  executor: DbExecutor,
  accountId: string,
  client: ClientCodeOwner,
  itemId: string,
): Promise<string | undefined> {
  const carried = await executor
    .selectFrom('marketplace_listing')
    .select('external_sku')
    .distinct()
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('external_sku', 'is not', null)
    .execute();
  const codes = carried.flatMap((row) =>
    row.external_sku !== null && parseClientCode(row.external_sku)?.letters === client.code_letters
      ? [row.external_sku]
      : [],
  );
  const [code] = codes;
  if (code === undefined || codes.length > 1) return undefined;
  const holder = await executor
    .selectFrom('inventory_item')
    .select('id')
    .where('account_id', '=', accountId)
    .where('client_code', '=', code)
    .executeTakeFirst();
  return holder === undefined ? code : undefined;
}

/** One line of an item's history that says something of its code or its owner. */
export interface ClientCodeHistoryLine {
  at: Date;
  action: string;
  actor: AuditActorKind;
  /** The numbers of the codes the line names, each with what it is of. */
  codes: { what: string; number: number }[];
  /** Kinds the line names, never a text: a marketplace, how a listing joined, an ownership. */
  kinds: string[];
}

/** The history actions that say something of an item's code or its owner. */
const CODE_HISTORY_ACTIONS = [
  'item.created',
  'item.imported',
  'listing.imported',
  'listing.recognised',
  'listing.changed_on_shop',
  'listing.code_line_set',
  'item.owner_changed',
  'item.code_changed',
  'item.joined',
] as const;

/**
 * What an item's history says of its code and its owner, oldest first: when, which action,
 * what kind of actor, and the numbers of the codes named. Nothing else of a line is read out:
 * no title, text, price, or name.
 */
export async function clientCodeHistory(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
): Promise<ClientCodeHistoryLine[]> {
  const rows = await executor
    .selectFrom('audit_log')
    .select(['created_at', 'action', 'actor_kind', 'changes'])
    .where('account_id', '=', accountId)
    .where('item_id', '=', itemId)
    .where('action', 'in', [...CODE_HISTORY_ACTIONS])
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  return rows.map((row) => {
    const codes: ClientCodeHistoryLine['codes'] = [];
    const kinds: string[] = [];
    const code = (what: string, value: unknown): void => {
      const parsed = typeof value === 'string' ? parseClientCode(value) : undefined;
      if (parsed !== undefined) codes.push({ what, number: parsed.number });
      else if (value === null) kinds.push(`${what}: none`);
    };
    const kind = (what: string, value: unknown): void => {
      if (typeof value === 'string' && /^[A-Za-z_]{1,40}$/.test(value))
        kinds.push(`${what}: ${value}`);
      else if (typeof value === 'number') kinds.push(`${what}: ${String(value)}`);
    };
    const object = (value: unknown): Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const changes = object(row.changes);
    const owner = object(changes['owner']);
    const typed = object(changes['clientCode']);
    if ('from' in typed || 'to' in typed) {
      code('from', typed['from']);
      code('to', typed['to']);
    } else {
      code('code', changes['clientCode']);
    }
    kind('ownership', changes['ownership']);
    kind('client', changes['clientNumber']);
    code('code taken by another item', changes['codeTaken']);
    for (const side of ['from', 'to'] as const) {
      const part = object(owner[side]);
      kind(`${side} ownership`, part['ownership']);
      kind(`${side} client`, part['clientNumber']);
      code(`${side} code`, part['clientCode']);
      code(`${side} code taken by another item`, part['codeTaken']);
    }
    const line = object(changes['codeLine']);
    code('code line from', line['from']);
    code('code line to', line['to']);
    if (Array.isArray(changes['changed'])) {
      for (const changed of changes['changed']) kind('changed on the shop', changed);
    }
    kind('marketplace', changes['marketplace']);
    kind('match', changes['match']);
    kind('by', changes['by']);
    if (changes['secondCopy'] === true) kinds.push('second copy');
    return { at: row.created_at, action: row.action, actor: row.actor_kind, codes, kinds };
  });
}

/** A listing of a client's item whose stored code line is not its item's code. */
export interface ListingUnlikeItsItem {
  listingId: string;
  itemId: string;
  marketplace: Marketplace;
  status: ListingStatus;
  /** Whether Listora has the listing's id on the shop. */
  hasShopId: boolean;
  /** The code the listing stores as its line. */
  stored: string;
  /** The code its item has. */
  itemCode: string;
  /**
   * Why the stored line is left as it is: an item has the code the listing stores, so the
   * listing may be that item's (`another_item`), a change of the listing is under way
   * (`change_under_way`), or nothing proves the listing is this item's garment
   * (`not_proven`, said by the caller of `setListingCodeLines`). Undefined when it can be set.
   */
  blocked?: 'another_item' | 'change_under_way' | 'not_proven';
}

/**
 * The listings of the client's items, on any marketplace, whose stored code line
 * (`external_sku`) is a code in the client's letters other than the code their own item has,
 * ordered by the item's code and the marketplace. A draft that was never posted is left out:
 * it follows its item's code by itself (`followItemCodes`).
 */
export async function listingsUnlikeTheirItems(
  executor: DbExecutor,
  accountId: string,
  client: ClientCodeOwner,
): Promise<ListingUnlikeItsItem[]> {
  if (!CLIENT_CODE_LETTERS_PATTERN.test(client.code_letters)) return [];
  const ofLetters = `^${client.code_letters}([0-9]{3}|[1-9][0-9]{3,5})$`;
  const rows = await executor
    .selectFrom('marketplace_listing as listing')
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'listing.account_id')
        .onRef('item.id', '=', 'listing.item_id'),
    )
    .select((eb) => [
      'listing.id',
      'listing.item_id',
      'listing.marketplace',
      'listing.status',
      'listing.external_listing_id',
      'listing.pending_external_listing_id',
      'listing.external_sku',
      'item.client_code',
      eb
        .exists(
          eb
            .selectFrom('inventory_item as holder')
            .select('holder.id')
            .whereRef('holder.account_id', '=', 'listing.account_id')
            .whereRef('holder.client_code', '=', 'listing.external_sku'),
        )
        .as('held_by_item'),
      eb
        .exists(
          eb
            .selectFrom('marketplace_operation as operation')
            .select('operation.id')
            .whereRef('operation.account_id', '=', 'listing.account_id')
            .whereRef('operation.listing_id', '=', 'listing.id')
            .where('operation.status', 'not in', ['succeeded', 'failed', 'canceled']),
        )
        .as('busy'),
    ])
    .where('listing.account_id', '=', accountId)
    .where('item.client_id', '=', client.id)
    .where('item.client_code', 'is not', null)
    .where(sql<boolean>`listing.external_sku ~ ${ofLetters}`)
    .whereRef('listing.external_sku', '<>', 'item.client_code')
    .where((eb) =>
      eb.not(
        eb.and([
          eb('listing.status', '=', 'draft'),
          eb('listing.external_listing_id', 'is', null),
          eb('listing.pending_external_listing_id', 'is', null),
        ]),
      ),
    )
    .execute();
  const number = (code: string): number => Number(/[0-9]+$/.exec(code)?.[0]);
  return rows
    .flatMap((row): ListingUnlikeItsItem[] =>
      row.external_sku === null || row.client_code === null
        ? []
        : [
            {
              listingId: row.id,
              itemId: row.item_id,
              marketplace: row.marketplace,
              status: row.status,
              hasShopId:
                row.external_listing_id !== null || row.pending_external_listing_id !== null,
              stored: row.external_sku,
              itemCode: row.client_code,
              ...(row.held_by_item
                ? { blocked: 'another_item' as const }
                : row.busy
                  ? { blocked: 'change_under_way' as const }
                  : {}),
            },
          ],
    )
    .sort(
      (a, b) =>
        number(a.itemCode) - number(b.itemCode) ||
        a.marketplace.localeCompare(b.marketplace) ||
        a.listingId.localeCompare(b.listingId),
    );
}

/**
 * Sets the stored code line of each listing of the client whose line is not its item's code
 * (`listingsUnlikeTheirItems`) to the code its own item has, and answers what it did. Only
 * `marketplace_listing.external_sku` of those rows changes, each with a
 * `listing.code_line_set` line in its item's history that names who asked and why. No item, no
 * client, no other listing, and nothing on a marketplace changes. A listing that is `blocked`
 * is left as it is, and so is one `proven` does not answer for: the caller says whether a
 * listing is known to be its item's garment.
 *
 * It must run in a transaction: the client's row is locked first, then the listings' in id
 * order.
 */
export async function setListingCodeLines(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
  by: { actor: string; reason: string },
  proven?: (listing: ListingUnlikeItsItem) => Promise<boolean>,
): Promise<ListingUnlikeItsItem[]> {
  const client = await trx
    .selectFrom('client')
    .select(['id', 'code_letters'])
    .where('account_id', '=', accountId)
    .where('id', '=', clientId)
    .forUpdate()
    .executeTakeFirst();
  if (client === undefined) {
    throw new ClientCodeAllocationError(`Client ${clientId} does not exist`);
  }
  const found = await listingsUnlikeTheirItems(trx, accountId, client);
  if (found.length === 0) return found;
  await trx
    .selectFrom('marketplace_listing')
    .select('id')
    .where('account_id', '=', accountId)
    .where(
      'id',
      'in',
      found.map((listing) => listing.listingId),
    )
    .orderBy('id')
    .forUpdate()
    .execute();
  // Read again under the locks: what is changed is what is true now, and only what is proven.
  const unlike: ListingUnlikeItsItem[] = [];
  for (const listing of await listingsUnlikeTheirItems(trx, accountId, client)) {
    unlike.push(
      listing.blocked === undefined && proven !== undefined && !(await proven(listing))
        ? { ...listing, blocked: 'not_proven' }
        : listing,
    );
  }
  for (const listing of unlike) {
    if (listing.blocked !== undefined) continue;
    await trx
      .updateTable('marketplace_listing')
      .set({ external_sku: listing.itemCode })
      .where('account_id', '=', accountId)
      .where('id', '=', listing.listingId)
      .execute();
    const changes: JsonObject = {
      marketplace: listing.marketplace,
      codeLine: { from: listing.stored, to: listing.itemCode },
      by: 'operator',
      actor: by.actor,
      reason: by.reason,
    };
    await trx
      .insertInto('audit_log')
      .values({
        account_id: accountId,
        item_id: listing.itemId,
        actor_kind: 'system',
        action: 'listing.code_line_set',
        changes: jsonb(changes),
      })
      .execute();
  }
  return unlike;
}

/** Whether an item of the account already has this code. */
export async function clientCodeTaken(
  trx: DbTransaction,
  accountId: string,
  code: string,
  exceptItemId?: string,
): Promise<boolean> {
  let query = trx
    .selectFrom('inventory_item')
    .select('id')
    .where('account_id', '=', accountId)
    .where('client_code', '=', code);
  if (exceptItemId !== undefined) query = query.where('id', '<>', exceptItemId);
  return (await query.executeTakeFirst()) !== undefined;
}

/** The shade the fewest of the account's clients have, the list's first among equals. */
export function leastUsedClientColor(clients: readonly { color: ClientColor }[]): ClientColor {
  const used = Map.groupBy(clients, (client) => client.color);
  let best: ClientColor = CLIENT_COLORS[0];
  for (const color of CLIENT_COLORS) {
    if ((used.get(color)?.length ?? 0) < (used.get(best)?.length ?? 0)) best = color;
  }
  return best;
}

/**
 * Brings the reference of these items' listings that were never posted in step with the items'
 * codes, after a code changed (docs/features/clients.md, "The code in a listing"): the client
 * code, else the system code. A listing is never posted while it is a `draft` no marketplace
 * listing was ever named for, and none of its operations but canceled ones exists (a canceled
 * one never reached the marketplace). Every other listing keeps the reference it was posted
 * with, whatever happens to the item's code: that line is how the scripts find it again, so
 * changing it could post the item twice.
 */
export async function followItemCodes(
  trx: DbTransaction,
  accountId: string,
  itemIds: readonly string[],
): Promise<void> {
  if (itemIds.length === 0) return;
  await trx
    .updateTable('marketplace_listing')
    .set({
      external_sku: (eb) =>
        eb
          .selectFrom('inventory_item')
          .select(
            sql<string>`coalesce(inventory_item.client_code, inventory_item.sku)`.as('reference'),
          )
          .whereRef('inventory_item.account_id', '=', 'marketplace_listing.account_id')
          .whereRef('inventory_item.id', '=', 'marketplace_listing.item_id'),
    })
    .where('account_id', '=', accountId)
    .where('item_id', 'in', itemIds)
    .where('status', '=', 'draft')
    .where('external_listing_id', 'is', null)
    .where('pending_external_listing_id', 'is', null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('marketplace_operation as operation')
            .select('operation.id')
            .whereRef('operation.account_id', '=', 'marketplace_listing.account_id')
            .whereRef('operation.listing_id', '=', 'marketplace_listing.id')
            .where('operation.status', '<>', 'canceled'),
        ),
      ),
    )
    .execute();
}

/**
 * The marketplaces whose listings carry Listora's reference as the last line of their text
 * (`SKU: JR044`, adapter/sku-line.ts in @listora/automation), and whose list of listings shows
 * the whole text: there the line the shop shows is the listing's reference, and a text
 * without one has none. Poshmark keeps Listora's reference in its own SKU field, which no list
 * shows, so a Poshmark text without a line says nothing of it.
 */
export const REFERENCE_IN_TEXT: ReadonlySet<Marketplace> = new Set<Marketplace>(['depop']);

/** The `ask` of the task that says a shop's description still shows an item's old code. */
export const CORRECT_CODE_LINE = 'correct_code_line';

/** What such a task holds: the code the shop still shows, and the item's code now. */
export interface CodeLineTaskPayload {
  ask: typeof CORRECT_CODE_LINE;
  /** The code the listing's description on the shop still shows. */
  shows: string;
  /** The code the item has now; `null` when it has none any more. */
  code: string | null;
}

/** The task's payload when it is such an ask, else `undefined`. */
export function codeLineTaskOf(payload: unknown): CodeLineTaskPayload | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const { ask, shows, code } = payload as Record<string, unknown>;
  if (ask !== CORRECT_CODE_LINE || typeof shows !== 'string') return undefined;
  return { ask, shows, code: typeof code === 'string' ? code : null };
}

/** The SKU the last line of a listing's text names, as the shop showed it. */
function shownCodeLine(text: string | null): string | null {
  return /(?:^|\r?\n)SKU: (\S{1,64})\s*$/.exec(text ?? '')?.[1] ?? null;
}

/**
 * After the seller changed an item's code (or it lost its code with its owner), the code
 * Listora stores for the item's listings follows, where that stored code is Listora's own
 * record (docs/features/clients.md, "When an item's code changes"). `from` is the code the
 * item had before; a listing is looked at only when it still stores exactly that code.
 *
 * - **A listing that was never posted** follows as before (`followItemCodes`).
 * - **A listing Listora's record alone names the code for** follows at once: one on a shop
 *   whose text does not show the code (Poshmark, where Listora keeps it in the shop's own SKU
 *   field), one that is sold or ended, and one the seller posted by hand and confirmed, of
 *   which Listora has no id on the shop and no read. The old code is then no listing's, and
 *   free for the client's next item.
 * - **A listing whose text on the shop shows the old code** keeps it, since Listora stores
 *   what the shop shows: a Depop listing with its id on the shop, and any listing whose text
 *   ended with that code line at the last read. The seller gets one task for it that names the
 *   shop (`CORRECT_CODE_LINE`), which closes by itself once a read shows another line
 *   (`closeCodeLineTasks`). Until then the old code stays in use.
 * - **A listing with a change under way** (an unfinished operation, an id no read-back
 *   confirmed, or a create that did not succeed and may have reached the shop) is left as it
 *   is: the scripts find it again by the line it was sent with.
 *
 * Only `marketplace_listing.external_sku` and tasks change. It must run in the transaction of
 * the code change, after the item's row was written.
 */
export async function followItemCodeChanges(
  trx: DbTransaction,
  accountId: string,
  changes: readonly { itemId: string; from: string | null }[],
): Promise<void> {
  if (changes.length === 0) return;
  await followItemCodes(
    trx,
    accountId,
    changes.map((change) => change.itemId),
  );
  for (const { itemId, from } of changes) {
    if (from === null) continue;
    const item = await trx
      .selectFrom('inventory_item')
      .select(['client_code', 'sku'])
      .where('account_id', '=', accountId)
      .where('id', '=', itemId)
      .executeTakeFirst();
    if (item === undefined) continue;
    const to = item.client_code ?? item.sku;
    const listings = await trx
      .selectFrom('marketplace_listing as listing')
      .select((eb) => [
        'listing.id',
        'listing.marketplace',
        'listing.status',
        'listing.external_listing_id',
        'listing.pending_external_listing_id',
        'listing.external_url',
        'listing.external_sku',
        sql<string | null>`listing.remote_snapshot->>'description'`.as('shown'),
        eb
          .exists(
            eb
              .selectFrom('marketplace_operation as operation')
              .select('operation.id')
              .whereRef('operation.account_id', '=', 'listing.account_id')
              .whereRef('operation.listing_id', '=', 'listing.id')
              .where('operation.status', 'not in', ['succeeded', 'failed', 'canceled']),
          )
          .as('busy'),
        // The newest create or relist that was not canceled: how the listing reached its shop.
        eb
          .selectFrom('marketplace_operation as posted')
          .select('posted.status')
          .whereRef('posted.account_id', '=', 'listing.account_id')
          .whereRef('posted.listing_id', '=', 'listing.id')
          .where('posted.kind', 'in', ['create', 'relist'])
          .where('posted.status', '<>', 'canceled')
          .orderBy('posted.created_at', 'desc')
          .orderBy('posted.id', 'desc')
          .limit(1)
          .as('posted'),
      ])
      .where('listing.account_id', '=', accountId)
      .where('listing.item_id', '=', itemId)
      .orderBy('listing.id')
      .forUpdate('listing')
      .execute();
    for (const listing of listings) {
      const open = await openCodeLineTask(trx, accountId, listing.id);
      // Her item now has the code the shop shows: nothing is left to correct there.
      if (listing.external_sku === to) {
        if (open !== undefined) await settleCodeLineTask(trx, accountId, open.id);
        continue;
      }
      // The task about this listing names the item's code: it names the new one from now on.
      if (listing.external_sku === open?.payload.shows) {
        await trx
          .updateTable('user_task')
          .set({ payload: jsonb({ ...open.payload, code: item.client_code }) })
          .where('account_id', '=', accountId)
          .where('id', '=', open.id)
          .execute();
        continue;
      }
      if (listing.external_sku !== from) continue;
      if (listing.busy || listing.pending_external_listing_id !== null) continue;
      const onShop = listing.external_listing_id !== null;
      const forSale = listing.status !== 'ended' && listing.status !== 'sold';
      // Without an id on the shop only a listing she posted by hand and confirmed is known to
      // be there with no change of Listora's to find again.
      if (!onShop && listing.posted !== 'succeeded') continue;
      const shopShows =
        onShop &&
        forSale &&
        (REFERENCE_IN_TEXT.has(listing.marketplace) || shownCodeLine(listing.shown) === from);
      if (!shopShows) {
        await trx
          .updateTable('marketplace_listing')
          .set({ external_sku: to })
          .where('account_id', '=', accountId)
          .where('id', '=', listing.id)
          .execute();
        continue;
      }
      const payload: CodeLineTaskPayload = {
        ask: CORRECT_CODE_LINE,
        shows: from,
        code: item.client_code,
      };
      // An open task about a line the listing no longer stores is over; this one takes its place.
      if (open !== undefined) await settleCodeLineTask(trx, accountId, open.id);
      await trx
        .insertInto('user_task')
        .values({
          account_id: accountId,
          kind: 'edit_manually',
          item_id: itemId,
          listing_id: listing.id,
          deep_link: listing.external_url,
          payload: jsonb({ ...payload }),
        })
        .execute();
    }
  }
}

/** The open task about the listing's code line, when there is one. */
async function openCodeLineTask(
  trx: DbTransaction,
  accountId: string,
  listingId: string,
): Promise<{ id: string; payload: CodeLineTaskPayload } | undefined> {
  const tasks = await trx
    .selectFrom('user_task')
    .select(['id', 'payload'])
    .where('account_id', '=', accountId)
    .where('listing_id', '=', listingId)
    .where('kind', '=', 'edit_manually')
    .where('operation_id', 'is', null)
    .where('status', '=', 'open')
    .orderBy('id')
    .execute();
  for (const task of tasks) {
    const payload = codeLineTaskOf(task.payload);
    if (payload !== undefined) return { id: task.id, payload };
  }
  return undefined;
}

async function settleCodeLineTask(
  trx: DbTransaction,
  accountId: string,
  taskId: string,
): Promise<void> {
  await trx
    .updateTable('user_task')
    .set({ status: 'done', completed_at: sql<Date>`now()` })
    .where('account_id', '=', accountId)
    .where('id', '=', taskId)
    .where('status', '=', 'open')
    .execute();
}

/**
 * Closes the listing's open task about its code line once the shop no longer shows the code
 * the task names: a read of the listing took another line in, or none (`stored` is what
 * Listora stores for the listing now). Nothing to do while the shop still shows it.
 */
export async function closeCodeLineTasks(
  trx: DbTransaction,
  accountId: string,
  listingId: string,
  stored: string | null,
): Promise<void> {
  const open = await openCodeLineTask(trx, accountId, listingId);
  if (open?.payload.shows !== undefined && open.payload.shows !== stored) {
    await settleCodeLineTask(trx, accountId, open.id);
  }
}

function isCheckViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23514' &&
    'constraint' in error &&
    error.constraint === constraint
  );
}
