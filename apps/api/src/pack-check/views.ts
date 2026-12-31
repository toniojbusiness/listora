import type {
  PackItem,
  PackOrder,
  PackScan,
  PullBin,
  PullItem,
  PullList,
  PullScan,
  StatusDisplay,
} from '@listora/api-contract';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import {
  ago,
  describeItem,
  labelPageUrl,
  pullProgress,
  pullStatusWords,
  pullWords,
  shippingNote,
  soldWords,
  trackingTail,
  verdictWords,
  type CheckedScan,
  type PackItemRecord,
  type PackOrderRecord,
  type PullListRecord,
  type PullVerdict,
  type PullWordsContext,
} from '@listora/pack-check';
import type { ObjectStorage } from '@listora/storage';

import { photoFromRow, type PhotoRow } from '../photos/mapping.ts';

const CARRIER_NAMES = {
  usps: 'USPS',
  ups: 'UPS',
  fedex: 'FedEx',
  dhl: 'DHL',
  speedx: 'SpeedX',
  other: 'Label',
} as const;

export interface PackViewContext {
  covers: ReadonlyMap<string, PhotoRow>;
  storage: ObjectStorage;
  /** The package photos' signed read URLs, by key (`packPhotoUrls`). */
  packPhotoUrls: ReadonlyMap<string, string>;
  /** Whether a label read is waiting for the phone, per marketplace. */
  reading: ReadonlySet<string>;
  now: Date;
}

/** The contract's `PackItem`. */
export function packItemView(item: PackItemRecord, context: PackViewContext): PackItem {
  const cover = context.covers.get(item.itemId);
  const urls = cover === undefined ? undefined : photoFromRow(cover, context.storage).urls;
  const title = item.title?.trim() ?? '';
  const size = item.sizeLabel?.trim() ?? '';
  return {
    itemId: item.itemId,
    sku: item.sku,
    ...(item.clientCode === null ? {} : { clientCode: item.clientCode }),
    description: describeItem(item),
    ...(title === '' ? {} : { title: title.slice(0, 200) }),
    ...(size === '' ? {} : { sizeLabel: size.slice(0, 100) }),
    ...(item.location === null
      ? {}
      : {
          location: {
            code: item.location.code,
            ...(item.location.label === null ? {} : { label: item.location.label }),
          },
        }),
    ...(urls?.thumbnail === undefined ? {} : { thumbnailUrl: urls.thumbnail }),
    ...(urls?.listing === undefined ? {} : { photoUrl: urls.listing }),
    // Absent until the item is pulled, so an order nobody pulled reads as it did before pulls.
    ...(item.pulledAt === null ? {} : { pulledAt: item.pulledAt.toISOString() }),
  };
}

/** The contract's `PackOrder`. */
export function packOrderView(order: PackOrderRecord, context: PackViewContext): PackOrder {
  const items = order.items.map((item) => packItemView(item, context));
  const pack = order.pack;
  const packPhotoKey = pack?.photoKey ?? null;
  const packPhotoUrl = packPhotoKey === null ? undefined : context.packPhotoUrls.get(packPhotoKey);
  return {
    saleId: order.saleId,
    marketplace: order.marketplace,
    ...(order.externalOrderId === null
      ? {}
      : { orderNumber: displayOrderNumber(order.externalOrderId) }),
    soldAt: order.soldAt.toISOString(),
    ...(order.shipBy === null ? {} : { shipBy: order.shipBy.toISOString() }),
    description: order.description,
    ...(order.buyerFirstName === null ? {} : { buyerFirstName: order.buyerFirstName }),
    items,
    ...(order.label === null
      ? {}
      : {
          label: {
            trackingNumber: order.label.trackingNumber,
            carrier: order.label.carrier,
            source: order.label.source,
            ...(order.label.format === null ? {} : { format: order.label.format }),
            ...(order.label.fileUrl === null ? {} : { fileUrl: order.label.fileUrl }),
            ...(order.label.print === null
              ? {}
              : {
                  printed: {
                    printedAt: order.label.print.printedAt.toISOString(),
                    count: order.label.print.count,
                    label: `Label printed ${ago(order.label.print.printedAt, context.now)}`,
                  },
                }),
          },
        }),
    labelStatus: labelStatus(order, context),
    labelPageUrl: labelPageUrl(order.marketplace, order.externalOrderId),
    ...shippingNoteView(order),
    ...pullsView(order),
    ...(pack === null
      ? {}
      : {
          pack: {
            packedAt: pack.packedAt.toISOString(),
            // Required by the contract: empty for a package packed by hand.
            trackingNumber: pack.trackingNumber ?? '',
            matchedBy: pack.matchedBy,
            ...(pack.stickerSku === null ? {} : { stickerSku: pack.stickerSku }),
            labelMismatch: labelMismatch(order),
            ...(packPhotoUrl === undefined ? {} : { photoUrl: packPhotoUrl }),
            ...(pack.photoAddedAt === null
              ? {}
              : { photoAddedAt: pack.photoAddedAt.toISOString() }),
          },
        }),
    packStatus: packStatus(order, context.now),
  };
}

/** How far the order is pulled from the shelves; nothing while none of its items is. */
function pullsView(order: PackOrderRecord): Pick<PackOrder, 'pulls'> {
  const words = pullStatusWords(order);
  if (words === null) return {};
  const { pulled, total } = pullProgress(order);
  return { pulls: { pulled, total, ready: words.ready, label: words.label } };
}

/** How the marketplace has the order shipped, while it is still to ship. */
function shippingNoteView(order: PackOrderRecord): { shippingNote?: string } {
  if (order.saleStatus !== 'detected' && order.saleStatus !== 'confirmed') return {};
  const note = shippingNote(order.marketplace, order.label);
  return note === null ? {} : { shippingNote: note };
}

/** Poshmark's sale checks name an order by its listing (`listing:<id>`): show the id alone. */
function displayOrderNumber(externalOrderId: string): string {
  return externalOrderId.replace(/^listing:/, '').slice(0, 200);
}

/** The label the marketplace shows now differs from the one the package got. */
function labelMismatch(order: PackOrderRecord): boolean {
  const { pack, label } = order;
  if (pack === null || pack.trackingNumber === null) return false;
  if (label?.source !== 'marketplace') return false;
  return (
    !pack.trackingNumber.endsWith(label.trackingNumber) &&
    !label.trackingNumber.endsWith(pack.trackingNumber)
  );
}

/** The order's label in words: what Listora has, or where its read stands. */
function labelStatus(order: PackOrderRecord, context: PackViewContext): StatusDisplay {
  const name = MARKETPLACE_NAMES[order.marketplace];
  if (order.label !== null) {
    const carrier = CARRIER_NAMES[order.label.carrier];
    const kind = order.label.format === 'qr_code' ? ' QR code' : '';
    const from = order.label.source === 'marketplace' ? `from ${name}` : 'you scanned it';
    return {
      tone: 'neutral',
      label: `${carrier}${kind} ${trackingTail(order.label.trackingNumber)} (${from})`,
    };
  }
  if (context.reading.has(order.marketplace)) {
    return { tone: 'neutral', label: `Reading the label from ${name} in the Listora app...` };
  }
  switch (order.read?.status) {
    case 'no_label':
      return { tone: 'action_needed', label: `No label on ${name} yet` };
    case 'not_found':
      return {
        tone: 'action_needed',
        label: `Listora couldn't find this order on ${name} - scan its label`,
      };
    case 'failed':
      return { tone: 'action_needed', label: `Listora couldn't read ${name} - scan the label` };
    case 'read':
    case undefined:
      return { tone: 'neutral', label: 'No label yet - scan it when you pack' };
  }
}

function packStatus(order: PackOrderRecord, now: Date): StatusDisplay {
  const { pack } = order;
  if (pack === null) {
    // "Ready to pack" once every item is pulled, "1 of 3 pulled" on the way there.
    const pulls = pullStatusWords(order);
    if (pulls === null) return { tone: 'neutral', label: 'Not packed' };
    return { tone: pulls.ready ? 'success' : 'neutral', label: pulls.label };
  }
  if (labelMismatch(order)) {
    return {
      tone: 'failed',
      label: `Check this package: ${MARKETPLACE_NAMES[order.marketplace]} shows another label`,
    };
  }
  if (pack.matchedBy === 'hand') {
    return { tone: 'success', label: `Packed ${ago(pack.packedAt, now)}` };
  }
  const how =
    pack.matchedBy === 'sticker'
      ? 'label and sticker matched'
      : pack.matchedBy === 'label'
        ? 'label matched'
        : pack.matchedBy === 'pull'
          ? 'label matched, and you pulled what is in it'
          : 'you checked the photo';
  return { tone: 'success', label: `Packed ${ago(pack.packedAt, now)} (${how})` };
}

/** The contract's `PackScan`. */
export function packScanView(checked: CheckedScan, context: PackViewContext): PackScan {
  const { verdict } = checked;
  const words = verdictWords(verdict, context.now);
  const view = (saleId: string | undefined): PackOrder | undefined => {
    const record = saleId === undefined ? undefined : checked.orders.get(saleId);
    return record === undefined ? undefined : packOrderView(record, context);
  };
  let order: PackOrder | undefined;
  let expected: PackOrder | undefined;
  let packed: PackOrder | undefined;
  switch (verdict.verdict) {
    case 'match':
    case 'found':
      order = view(verdict.order.saleId);
      break;
    case 'wrong_order':
      order = view(verdict.order.saleId);
      expected = view(verdict.expected.saleId);
      break;
    case 'already_packed':
      packed = view(verdict.packed.order.saleId);
      expected = view(verdict.expected?.saleId);
      break;
    case 'sticker_mismatch':
      order = view(verdict.sticker?.saleId);
      expected = view(verdict.order.saleId);
      break;
    case 'unknown_label':
      expected = view(verdict.expected?.saleId);
      break;
    case 'sticker_scanned':
      order = view(verdict.order?.saleId);
      break;
    case 'not_a_label':
      break;
  }
  return {
    verdict: verdict.verdict,
    tone: words.tone,
    headline: words.headline.slice(0, 300),
    detail: words.detail.slice(0, 500),
    ...(checked.trackingNumber === null ? {} : { trackingNumber: checked.trackingNumber }),
    ...(order === undefined ? {} : { order }),
    ...(expected === undefined ? {} : { expectedOrder: expected }),
    ...(packed === undefined ? {} : { packedOrder: packed }),
    canPack: verdict.verdict === 'match',
    canPhotoCheck:
      verdict.verdict === 'unknown_label' &&
      verdict.expected !== null &&
      checked.trackingNumber !== null,
  };
}

/** A pull's words need the seller's day and the shops' names. */
export function pullWordsContext(now: Date, timeZone: string): PullWordsContext {
  return { now, timeZone, shopName: (marketplace) => MARKETPLACE_NAMES[marketplace] };
}

/** The contract's `PullScan`. */
export function pullScanView(
  verdict: PullVerdict,
  context: PackViewContext,
  timeZone: string,
): PullScan {
  const words = pullWords(verdict, pullWordsContext(context.now, timeZone));
  const item = 'item' in verdict ? packItemView(verdict.item, context) : undefined;
  const order = 'order' in verdict ? packOrderView(verdict.order, context) : undefined;
  return {
    verdict: verdict.verdict,
    tone: words.tone,
    headline: words.headline.slice(0, 300),
    ...(words.detail === null ? {} : { detail: words.detail.slice(0, 500) }),
    ...(item === undefined ? {} : { item }),
    ...(order === undefined ? {} : { order }),
    canPull: verdict.verdict === 'to_pull',
    canPutBack: verdict.verdict === 'pulled' || verdict.verdict === 'already_pulled',
  };
}

/** "1 item", "3 items". */
function count(number: number, one: string, many: string): string {
  return number === 1 ? `1 ${one}` : `${String(number)} ${many}`;
}

/** The To pull list's one line: what is left, or that all is pulled, or how to turn it on. */
function pullSummary(list: PullListRecord): string {
  if (!list.enabled) {
    return 'Pack check is off. Turn it on in Settings, under Pack check, to pull your sold items.';
  }
  if (list.toPull === 0) {
    return list.readyOrders === 0
      ? 'Nothing to pull. When an item sells, it shows up here.'
      : `Everything is pulled. ${list.readyOrders === 1 ? '1 order is' : `${String(list.readyOrders)} orders are`} ready to pack.`;
  }
  const inBins = list.bins.filter((bin) => bin.location !== null).length;
  const where =
    inBins === 0
      ? ''
      : inBins === list.bins.length
        ? ` from ${count(inBins, 'bin', 'bins')}`
        : ` from ${count(inBins, 'bin', 'bins')} and the shelf`;
  const done = list.pulled === 0 ? '' : ` ${String(list.pulled)} pulled so far.`;
  return `${count(list.toPull, 'item', 'items')} to pull${where}.${done}`;
}

/** The contract's `PullList`. */
export function pullListView(
  list: PullListRecord,
  context: PackViewContext,
  timeZone: string,
): PullList {
  const words = pullWordsContext(context.now, timeZone);
  const entry = ({ item, order }: PullListRecord['pulledItems'][number]): PullItem => {
    const { pulled, total } = pullProgress(order);
    return {
      item: packItemView(item, context),
      saleId: order.saleId,
      marketplace: order.marketplace,
      soldAt: order.soldAt.toISOString(),
      sold: soldWords(order, words),
      orderItems: total,
      orderPulled: pulled,
    };
  };
  return {
    enabled: list.enabled,
    bins: list.bins.map((bin): PullBin => ({
      ...(bin.location === null
        ? {}
        : {
            code: bin.location.code,
            ...(bin.location.label === null ? {} : { label: bin.location.label }),
          }),
      title: bin.location === null ? 'Not in a bin' : `Bin ${bin.location.code}`,
      items: bin.items.map(entry),
    })),
    toPull: list.toPull,
    pulled: list.pulled,
    readyOrders: list.readyOrders,
    summary: pullSummary(list),
    pulledItems: list.pulledItems.map(entry),
    pulledSummary: pulledSummary(list),
    generatedAt: context.now.toISOString(),
  };
}

/** The Pulled list's one line: how many items are off the shelf, and that one can go back. */
function pulledSummary(list: PullListRecord): string {
  if (list.pulled === 0) return 'Nothing is pulled yet.';
  return list.pulled === 1
    ? '1 item is off the shelf for its order. Put it back if it should stay on the shelf.'
    : `${String(list.pulled)} items are off the shelf for their orders. Put one back if it should stay on the shelf.`;
}
