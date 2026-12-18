/**
 * Pulling (docs/features/pack-check.md, "Pulling"): the stage before packing. At the shelf the
 * seller scans an item's sticker (or types its code) and is told at once whether it sold and
 * waits to ship. When it does, the scan records that the item is off the shelf for its order
 * (`sale_item_pull`); an order whose items are all pulled is ready to pack, and packing it then
 * needs only its shipping label (pack.ts, `usePulls`).
 *
 * A pull records only that: it never changes the item, its code, its bin, its listing, its
 * price, the sale, or anything on a shop. "Put it back" ends the pull and keeps the record of
 * it, so the item's and the sale's activity say who pulled what, and when.
 *
 * A pull, "Put it back", and packing all take the sale's row lock, so two devices at once can
 * never pull an item twice, or pack an order as pulled whose item was just put back.
 */
import { assertNever } from '@listora/shared';

import {
  typedClientCode,
  type DbExecutor,
  type DbTransaction,
  type ItemStatus,
  type LabelOrderState,
  type Marketplace,
  type SaleStatus,
} from '@listora/db';

import { describeItem } from './describe.ts';
import {
  loadPackOrders,
  loadPackOrdersById,
  openSaleOfItem,
  pullProgress,
  type PackItemRecord,
  type PackOrderRecord,
} from './orders.ts';
import { isPackCheckEnabled } from './settings.ts';
import { stickerSku } from './sticker.ts';
import { ago, type VerdictTone } from './verdict.ts';

/** What a bin's sticker holds before its code (docs/features/storage-bins.md). */
const BIN_STICKER_PREFIX = 'LISTORA-BIN:';

/** Item statuses of an item that is still hers to sell: on the shelf, not sold. */
const ON_THE_SHELF: readonly ItemStatus[] = ['draft', 'ready', 'listed'];

/** What a scanned or typed code at the shelf names. */
export type PullCode =
  /** An item sticker's system code (`LISTORA:<SKU>`, or the code alone). */
  | { kind: 'sku'; sku: string; clientCode: string | null }
  /** The code the seller reads on the sticker, however she typed it (`JR14` is `JR014`). */
  | { kind: 'client_code'; clientCode: string }
  | { kind: 'bin' }
  | { kind: 'unknown' };

/**
 * Reads what the camera read or the seller typed. A system code that also reads as a client
 * code (`JR-000014`) names both: the system code is looked up first.
 */
export function readPullCode(scanned: string): PullCode {
  const text = scanned.trim();
  if (text.toUpperCase().startsWith(BIN_STICKER_PREFIX)) return { kind: 'bin' };
  const sku = stickerSku(text);
  const clientCode = typedClientCode(text) ?? null;
  if (sku !== null) return { kind: 'sku', sku, clientCode };
  if (clientCode !== null) return { kind: 'client_code', clientCode };
  return { kind: 'unknown' };
}

/** The item's last sale, when no order of it waits to ship. */
export interface PullSale {
  marketplace: Marketplace;
  soldAt: Date;
}

export type PullVerdict =
  /** This scan pulled the item for its order. */
  | { verdict: 'pulled'; item: PackItemRecord; order: PackOrderRecord }
  /** Sold and waiting to ship, still on the shelf (a check only: nothing recorded). */
  | { verdict: 'to_pull'; item: PackItemRecord; order: PackOrderRecord }
  | { verdict: 'already_pulled'; item: PackItemRecord; order: PackOrderRecord }
  /** "Put it back": the pull is undone. */
  | { verdict: 'put_back'; item: PackItemRecord; order: PackOrderRecord }
  /** Its order is packed already. */
  | { verdict: 'packed'; item: PackItemRecord; order: PackOrderRecord }
  | { verdict: 'not_sold'; item: PackItemRecord }
  | { verdict: 'shipped'; item: PackItemRecord; sale: PullSale }
  /** Its sale was canceled, refunded, or returned. */
  | { verdict: 'canceled'; item: PackItemRecord; sale: PullSale }
  /** Sold, but Listora has no order of it that waits to ship. */
  | { verdict: 'not_waiting'; item: PackItemRecord; sale: PullSale | null }
  | { verdict: 'bin_sticker' }
  /** No item has this code; `typed` is the client code it read as, when it read as one. */
  | { verdict: 'unknown_code'; typed: string | null }
  /** Pack check is off. */
  | { verdict: 'off' };

export type PullVerdictKind = PullVerdict['verdict'];

/** The item was not pulled for that order (or is not the account's). */
export class PullNotFoundError extends Error {
  constructor() {
    super('That item is not pulled for that order.');
    this.name = 'PullNotFoundError';
  }
}

/** The order is packed: its items are in the package, not to put back. */
export class PullOrderPackedError extends Error {
  constructor() {
    super('This order is already packed. Unpack it first, then put the item back.');
    this.name = 'PullOrderPackedError';
  }
}

interface FoundItem {
  id: string;
  status: ItemStatus;
}

async function findItem(
  executor: DbExecutor,
  accountId: string,
  code: PullCode,
): Promise<FoundItem | undefined> {
  const by = (column: 'sku' | 'client_code', value: string) =>
    executor
      .selectFrom('inventory_item')
      .select(['id', 'status'])
      .where('account_id', '=', accountId)
      .where(column, '=', value)
      .executeTakeFirst();
  if (code.kind === 'sku') {
    const item = await by('sku', code.sku);
    if (item !== undefined || code.clientCode === null) return item;
    return by('client_code', code.clientCode);
  }
  if (code.kind === 'client_code') return by('client_code', code.clientCode);
  return undefined;
}

/** The item as a verdict shows it, where no order of it waits. */
async function loadItem(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
): Promise<PackItemRecord> {
  const row = await executor
    .selectFrom('inventory_item as item')
    .leftJoin('storage_location as location', (join) =>
      join
        .onRef('location.account_id', '=', 'item.account_id')
        .onRef('location.id', '=', 'item.storage_location_id'),
    )
    .select([
      'item.id',
      'item.sku',
      'item.client_code',
      'item.title',
      'item.brand',
      'item.category',
      'item.size_label',
      'item.colors',
      'location.code as location_code',
      'location.label as location_label',
    ])
    .where('item.account_id', '=', accountId)
    .where('item.id', '=', itemId)
    .executeTakeFirstOrThrow();
  return {
    itemId: row.id,
    sku: row.sku,
    clientCode: row.client_code,
    title: row.title,
    brand: row.brand,
    category: row.category,
    sizeLabel: row.size_label,
    colors: row.colors,
    location:
      row.location_code === null ? null : { code: row.location_code, label: row.location_label },
    pulledAt: null,
  };
}

/** The item's newest sale, and what its order page last said of it. */
async function lastSale(
  executor: DbExecutor,
  accountId: string,
  itemId: string,
): Promise<(PullSale & { status: SaleStatus; orderState: LabelOrderState | null }) | undefined> {
  const row = await executor
    .selectFrom('sale_item')
    .innerJoin('sale', (join) =>
      join
        .onRef('sale.account_id', '=', 'sale_item.account_id')
        .onRef('sale.id', '=', 'sale_item.sale_id'),
    )
    .leftJoin('sale_label as label', (join) =>
      join.onRef('label.account_id', '=', 'sale.account_id').onRef('label.sale_id', '=', 'sale.id'),
    )
    .select(['sale.marketplace', 'sale.sold_at', 'sale.status', 'label.order_state'])
    .where('sale_item.account_id', '=', accountId)
    .where('sale_item.item_id', '=', itemId)
    .orderBy('sale.sold_at', 'desc')
    .orderBy('sale.id', 'desc')
    .executeTakeFirst();
  return row === undefined
    ? undefined
    : {
        marketplace: row.marketplace,
        soldAt: row.sold_at,
        status: row.status,
        orderState: row.order_state,
      };
}

/** Why an item no order waits for is not one to pull. */
async function closedVerdict(
  executor: DbExecutor,
  accountId: string,
  found: FoundItem,
): Promise<PullVerdict> {
  const [item, sale] = await Promise.all([
    loadItem(executor, accountId, found.id),
    lastSale(executor, accountId, found.id),
  ]);
  const onTheShelf = ON_THE_SHELF.includes(found.status);
  if (sale === undefined) {
    return onTheShelf
      ? { verdict: 'not_sold', item }
      : { verdict: 'not_waiting', item, sale: null };
  }
  const named: PullSale = { marketplace: sale.marketplace, soldAt: sale.soldAt };
  if (
    sale.status === 'canceled' ||
    sale.status === 'returned' ||
    (sale.status !== 'shipped' && sale.orderState === 'canceled')
  ) {
    // Back for sale since: it is simply an item that has not sold.
    return onTheShelf ? { verdict: 'not_sold', item } : { verdict: 'canceled', item, sale: named };
  }
  if (sale.status === 'shipped' || sale.orderState === 'shipped') {
    return { verdict: 'shipped', item, sale: named };
  }
  return { verdict: 'not_waiting', item, sale: named };
}

type Resolved =
  { open: false; verdict: PullVerdict } | { open: true; item: FoundItem; saleId: string };

/** The item the code names and the open order it sold in, or the verdict when there is none. */
async function resolve(
  executor: DbExecutor,
  accountId: string,
  scanned: string,
): Promise<Resolved> {
  if (!(await isPackCheckEnabled(executor, accountId))) {
    return { open: false, verdict: { verdict: 'off' } };
  }
  const code = readPullCode(scanned);
  if (code.kind === 'bin') return { open: false, verdict: { verdict: 'bin_sticker' } };
  const item = await findItem(executor, accountId, code);
  if (item === undefined) {
    const typed = code.kind === 'client_code' ? code.clientCode : null;
    return { open: false, verdict: { verdict: 'unknown_code', typed } };
  }
  const saleId = await openSaleOfItem(executor, accountId, item.id);
  if (saleId === undefined) {
    return { open: false, verdict: await closedVerdict(executor, accountId, item) };
  }
  return { open: true, item, saleId };
}

/** The open order and the item in it. */
async function orderOf(
  executor: DbExecutor,
  accountId: string,
  saleId: string,
  itemId: string,
): Promise<{ order: PackOrderRecord; item: PackItemRecord } | undefined> {
  const [order] = await loadPackOrdersById(executor, accountId, [saleId]);
  const item = order?.items.find((each) => each.itemId === itemId);
  return order === undefined || item === undefined ? undefined : { order, item };
}

/** Where an item of an open order stands, before anything is recorded. */
function standing(order: PackOrderRecord, item: PackItemRecord): PullVerdict {
  if (order.pack !== null) return { verdict: 'packed', item, order };
  if (item.pulledAt !== null) return { verdict: 'already_pulled', item, order };
  return { verdict: 'to_pull', item, order };
}

/**
 * What a scan at the shelf would do, without doing it: `to_pull` where `pullItem` would record
 * the pull. Only reads.
 */
export async function checkPull(
  executor: DbExecutor,
  accountId: string,
  scanned: string,
): Promise<PullVerdict> {
  const resolved = await resolve(executor, accountId, scanned);
  if (!resolved.open) return resolved.verdict;
  const found = await orderOf(executor, accountId, resolved.saleId, resolved.item.id);
  // The order closed between the two reads: say where the item stands now.
  if (found === undefined) return closedVerdict(executor, accountId, resolved.item);
  return standing(found.order, found.item);
}

export interface PullInput {
  /** What the camera read from the item's sticker, or the code the seller typed. */
  code: string;
  userId: string;
  now: Date;
}

/**
 * A scan at the shelf: when the item sold and its order waits to ship, records that it is off
 * the shelf for that order (`pulled`); every other verdict changes nothing and says why.
 */
export async function pullItem(
  trx: DbTransaction,
  accountId: string,
  input: PullInput,
): Promise<PullVerdict> {
  // The order is read again once its row is locked: it may have shipped, been packed, or been
  // canceled since, and then the item is looked up afresh (twice at most).
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const resolved = await resolve(trx, accountId, input.code);
    if (!resolved.open) return resolved.verdict;
    await lockSale(trx, accountId, resolved.saleId);
    if ((await openSaleOfItem(trx, accountId, resolved.item.id)) !== resolved.saleId) continue;
    const found = await orderOf(trx, accountId, resolved.saleId, resolved.item.id);
    if (found === undefined) continue;
    const verdict = standing(found.order, found.item);
    if (verdict.verdict !== 'to_pull') return verdict;
    await trx
      .insertInto('sale_item_pull')
      .values({
        account_id: accountId,
        sale_id: resolved.saleId,
        item_id: resolved.item.id,
        pulled_by_user_id: input.userId,
        pulled_at: input.now,
      })
      .execute();
    const pulled = await orderOf(trx, accountId, resolved.saleId, resolved.item.id);
    if (pulled === undefined)
      throw new Error('a pulled item left its order inside the transaction');
    return { verdict: 'pulled', item: pulled.item, order: pulled.order };
  }
  throw new Error('the item kept changing orders while it was pulled');
}

export interface PutBackInput {
  saleId: string;
  itemId: string;
  userId: string;
  now: Date;
}

/**
 * "Put it back": ends the item's pull for the order, so the order is no longer ready and the
 * item is to pull again. The record of the pull stays. Throws `PullOrderPackedError` once the
 * order is packed, and `PullNotFoundError` when the item is not pulled for it.
 */
export async function putBackItem(
  trx: DbTransaction,
  accountId: string,
  input: PutBackInput,
): Promise<PullVerdict> {
  if ((await lockSale(trx, accountId, input.saleId)) === undefined) throw new PullNotFoundError();
  const packed = await trx
    .selectFrom('sale_pack')
    .select('sale_id')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', input.saleId)
    .executeTakeFirst();
  const pull = await trx
    .selectFrom('sale_item_pull')
    .select('id')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', input.saleId)
    .where('item_id', '=', input.itemId)
    .where('put_back_at', 'is', null)
    .executeTakeFirst();
  if (pull === undefined) throw new PullNotFoundError();
  if (packed !== undefined) throw new PullOrderPackedError();
  await trx
    .updateTable('sale_item_pull')
    .set({ put_back_at: input.now, put_back_by_user_id: input.userId })
    .where('account_id', '=', accountId)
    .where('id', '=', pull.id)
    .execute();
  const found = await orderOf(trx, accountId, input.saleId, input.itemId);
  if (found === undefined) throw new PullNotFoundError();
  return { verdict: 'put_back', item: found.item, order: found.order };
}

async function lockSale(
  trx: DbTransaction,
  accountId: string,
  saleId: string,
): Promise<{ id: string } | undefined> {
  return trx
    .selectFrom('sale')
    .select('id')
    .where('account_id', '=', accountId)
    .where('id', '=', saleId)
    .forUpdate()
    .executeTakeFirst();
}

/** One bin's items to pull; `location` is `null` for the items in no bin. */
export interface PullBinRecord {
  location: { code: string; label: string | null } | null;
  items: { item: PackItemRecord; order: PackOrderRecord }[];
}

/** The To pull list. */
export interface PullListRecord {
  /** Whether Pack check is on; off, the list is empty. */
  enabled: boolean;
  /** The bins in walking order, then the items in no bin. */
  bins: PullBinRecord[];
  /** How many items are still on the shelf. */
  toPull: number;
  /** How many items are pulled for orders not packed yet. */
  pulled: number;
  /** How many orders wait with every item pulled. */
  readyOrders: number;
  /**
   * The items pulled for orders not packed yet, the one pulled last first: what is off the
   * shelf, each of which can be put back.
   */
  pulledItems: { item: PackItemRecord; order: PackOrderRecord }[];
}

const BY_CODE = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * The To pull list: the items of the to-ship list's orders (orders.ts) that are still on the
 * shelf, grouped by bin in walking order (bins by their code as people read it, `B-2` before
 * `B-12`, the items in no bin last), each bin's items by the code on their sticker. Only reads.
 */
export async function loadPullList(
  executor: DbExecutor,
  accountId: string,
  now: Date,
): Promise<PullListRecord> {
  if (!(await isPackCheckEnabled(executor, accountId))) {
    return { enabled: false, bins: [], toPull: 0, pulled: 0, readyOrders: 0, pulledItems: [] };
  }
  const waiting = (await loadPackOrders(executor, accountId, now)).filter(
    (order) => order.pack === null,
  );
  const bins = new Map<string, PullBinRecord>();
  let noBin: PullBinRecord | undefined;
  const pulledItems: PullListRecord['pulledItems'] = [];
  let toPull = 0;
  for (const order of waiting) {
    for (const item of order.items) {
      if (item.pulledAt !== null) {
        pulledItems.push({ item, order });
        continue;
      }
      toPull += 1;
      if (item.location === null) {
        noBin ??= { location: null, items: [] };
        noBin.items.push({ item, order });
      } else {
        const bin = bins.get(item.location.code) ?? { location: item.location, items: [] };
        bin.items.push({ item, order });
        bins.set(item.location.code, bin);
      }
    }
  }
  const sorted = [...bins.values()].sort((left, right) =>
    BY_CODE.compare(left.location?.code ?? '', right.location?.code ?? ''),
  );
  if (noBin !== undefined) sorted.push(noBin);
  for (const bin of sorted) {
    bin.items.sort(
      (left, right) =>
        // The items with a code she reads first, by that code; the rest by their name.
        Number(left.item.clientCode === null) - Number(right.item.clientCode === null) ||
        BY_CODE.compare(left.item.clientCode ?? '', right.item.clientCode ?? '') ||
        BY_CODE.compare(describeItem(left.item), describeItem(right.item)) ||
        left.item.itemId.localeCompare(right.item.itemId),
    );
  }
  // The one pulled last first: the pull she is most likely to want back is the latest.
  pulledItems.sort(
    (left, right) =>
      (right.item.pulledAt?.getTime() ?? 0) - (left.item.pulledAt?.getTime() ?? 0) ||
      left.item.itemId.localeCompare(right.item.itemId),
  );
  return {
    enabled: true,
    bins: sorted,
    toPull,
    pulled: pulledItems.length,
    readyOrders: waiting.filter((order) => pullProgress(order).ready).length,
    pulledItems,
  };
}

/** What the words need beside the verdict. */
export interface PullWordsContext {
  now: Date;
  /** The seller's time zone, for the day an item sold. */
  timeZone: string;
  /** A shop's name as the seller knows it ("Depop"). */
  shopName: (marketplace: Marketplace) => string;
}

/** What the app shows for a pull verdict, in the seller's words. */
export interface PullWords {
  tone: VerdictTone;
  /** The large plain line. */
  headline: string;
  /** The smaller line under it, when there is more to say. */
  detail: string | null;
}

/** "Dec 15", with the year once it is not this one ("Dec 15, 2025"), on the seller's calendar. */
export function soldDay(soldAt: Date, context: Pick<PullWordsContext, 'now' | 'timeZone'>): string {
  const year = (date: Date) =>
    new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: context.timeZone }).format(date);
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(year(soldAt) === year(context.now) ? {} : { year: 'numeric' }),
    timeZone: context.timeZone,
  }).format(soldAt);
}

/** "Sold on Depop on Dec 15". */
export function soldWords(sale: PullSale, context: PullWordsContext): string {
  return `Sold on ${context.shopName(sale.marketplace)} on ${soldDay(sale.soldAt, context)}`;
}

/** "in bin B-12", or nothing for an item in no bin. */
function inBin(item: PackItemRecord): string {
  return item.location === null ? '' : ` in bin ${item.location.code}`;
}

/** The words for a verdict (docs/features/pack-check.md, "Pulling"). */
export function pullWords(verdict: PullVerdict, context: PullWordsContext): PullWords {
  switch (verdict.verdict) {
    case 'pulled': {
      const { pulled, total, ready } = pullProgress(verdict.order);
      const sold = soldWords(verdict.order, context);
      if (ready) {
        return {
          tone: 'success',
          headline: `${sold}. Ready to pack.`,
          detail:
            total === 1
              ? 'Packing it needs only its shipping label.'
              : `All ${String(total)} items of this order are pulled. Packing it needs only its shipping label.`,
        };
      }
      const rest = verdict.order.items
        .filter((item) => item.pulledAt === null)
        .map((item) => `the ${describeItem(item)}${inBin(item)}`);
      return {
        tone: 'success',
        headline: `${sold}. ${String(pulled)} of ${String(total)} items of this order pulled.`,
        detail: `Still to pull: ${rest.join('; ')}.`,
      };
    }
    case 'to_pull':
      return {
        tone: 'action_needed',
        headline: `${soldWords(verdict.order, context)}. It needs to ship.`,
        detail:
          verdict.item.location === null
            ? 'Pull it from the shelf to get its order ready to pack.'
            : `Pull it from bin ${verdict.item.location.code} to get its order ready to pack.`,
      };
    case 'already_pulled': {
      const { pulled, total, ready } = pullProgress(verdict.order);
      const when =
        verdict.item.pulledAt === null ? '' : ` ${ago(verdict.item.pulledAt, context.now)}`;
      return {
        tone: 'neutral',
        headline: `This one was already pulled${when}.`,
        detail: ready
          ? 'Its order is ready to pack. Nothing changed.'
          : `${String(pulled)} of ${String(total)} items of its order are pulled. Nothing changed.`,
      };
    }
    case 'put_back':
      return {
        tone: 'neutral',
        headline: 'Put back. It is to pull again.',
        detail:
          verdict.item.location === null
            ? 'Its order is not ready to pack until you pull it again.'
            : `It goes back in bin ${verdict.item.location.code}. Its order is not ready to pack until you pull it again.`,
      };
    case 'packed':
      return {
        tone: 'neutral',
        headline: 'This one is already packed.',
        detail:
          verdict.order.pack === null
            ? 'Nothing changed.'
            : `Its order was packed ${ago(verdict.order.pack.packedAt, context.now)}. Nothing changed.`,
      };
    case 'not_sold':
      return {
        tone: 'failed',
        headline: 'This one has not sold. Leave it on the shelf.',
        detail: null,
      };
    case 'shipped':
      return {
        tone: 'neutral',
        headline: 'This one already shipped.',
        detail: `${soldWords(verdict.sale, context)}. Nothing to pull.`,
      };
    case 'canceled':
      return {
        tone: 'failed',
        headline: `Its sale on ${context.shopName(verdict.sale.marketplace)} was canceled or refunded. Leave it on the shelf.`,
        detail: 'If you pulled it before, put it back in its place.',
      };
    case 'not_waiting':
      return {
        tone: 'neutral',
        headline: 'Listora has no order waiting to ship for this one.',
        detail:
          verdict.sale === null
            ? 'It is marked as sold. Nothing changed.'
            : `${soldWords(verdict.sale, context)}. Nothing changed.`,
      };
    case 'bin_sticker':
      return {
        tone: 'action_needed',
        headline: "That is a bin's sticker.",
        detail: 'Scan the sticker on the item itself.',
      };
    case 'unknown_code':
      return verdict.typed === null
        ? {
            tone: 'action_needed',
            headline: 'That is not a Listora sticker.',
            detail: "Scan the sticker Listora printed for the item, or type the item's code.",
          }
        : {
            tone: 'action_needed',
            headline: `Listora has no item with the code ${verdict.typed}.`,
            detail: 'Check the code on the sticker and type it again.',
          };
    case 'off':
      return {
        tone: 'action_needed',
        headline: 'Pack check is off.',
        detail: 'Turn it on in Settings, under Pack check, to pull your sold items.',
      };
    default:
      return assertNever(verdict, 'pull verdict');
  }
}

/**
 * How far an order is pulled, in the words its card shows: "Ready to pack", or "1 of 3 pulled";
 * `null` while nothing of it is pulled, when the card says what it said before pulls.
 */
export function pullStatusWords(order: PackOrderRecord): { ready: boolean; label: string } | null {
  const { pulled, total, ready } = pullProgress(order);
  if (pulled === 0) return null;
  return { ready, label: ready ? 'Ready to pack' : `${String(pulled)} of ${String(total)} pulled` };
}
