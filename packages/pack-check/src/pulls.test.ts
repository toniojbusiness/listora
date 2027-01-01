import { describe, expect, it } from 'vitest';

import type { PackItemRecord, PackOrderRecord } from './orders.ts';
import { pullStatusWords, pullWords, readPullCode, soldDay, type PullVerdict } from './pulls.ts';

const NOW = new Date('2026-12-16T20:00:00Z');
const context = {
  now: NOW,
  timeZone: 'America/Los_Angeles',
  shopName: (marketplace: string) => (marketplace === 'depop' ? 'Depop' : 'Poshmark'),
};

function item(overrides: Partial<PackItemRecord> = {}): PackItemRecord {
  return {
    itemId: 'item-tee',
    sku: 'AJ-000184',
    clientCode: 'JR014',
    title: 'Shaka Wear tee',
    brand: 'Shaka Wear',
    category: 'clothing/tops/t_shirts',
    sizeLabel: '2XL',
    colors: ['Black'],
    location: { code: 'B-12', label: 'Garage shelf 3' },
    pulledAt: null,
    ...overrides,
  };
}

function order(items: PackItemRecord[], overrides: Partial<PackOrderRecord> = {}): PackOrderRecord {
  return {
    saleId: 'sale-1',
    marketplace: 'depop',
    externalOrderId: '7000001',
    // 6:30 in the evening of December 15 in Los Angeles; December 16 already in UTC.
    soldAt: new Date('2026-12-16T02:30:00Z'),
    shipBy: null,
    saleStatus: 'detected',
    items,
    description: 'the black Shaka Wear tee, 2XL',
    buyerFirstName: 'Sarah',
    label: null,
    read: null,
    pack: null,
    ...overrides,
  };
}

const pulledAt = new Date(NOW.getTime() - 5 * 60_000);
const hoodie = item({
  itemId: 'item-hoodie',
  sku: 'AJ-000190',
  clientCode: 'JR015',
  title: 'Nike hoodie',
  brand: 'Nike',
  category: 'clothing/tops/hoodies_sweatshirts',
  sizeLabel: 'M',
  colors: ['Grey'],
  location: { code: 'B-3', label: null },
});

describe('readPullCode', () => {
  it("reads an item sticker's code, scanned or typed", () => {
    expect(readPullCode('LISTORA:AJ-000184')).toEqual({
      kind: 'sku',
      sku: 'AJ-000184',
      clientCode: null,
    });
    expect(readPullCode(' listora:aj-000184 ')).toMatchObject({ kind: 'sku', sku: 'AJ-000184' });
    // The link a sticker printed since Scan a sticker holds names the same item.
    expect(readPullCode('listora://item/AJ-000184')).toEqual({
      kind: 'sku',
      sku: 'AJ-000184',
      clientCode: null,
    });
    // A system code that also reads as a client code names both; the system code comes first.
    expect(readPullCode('JR-000014')).toEqual({
      kind: 'sku',
      sku: 'JR-000014',
      clientCode: 'JR014',
    });
  });

  it.each(['JR014', 'jr14', 'jr 14', 'JR-014', ' Jr0014 '])(
    'reads %j as the code JR014, however she types it',
    (typed) => {
      expect(readPullCode(typed)).toEqual({ kind: 'client_code', clientCode: 'JR014' });
    },
  );

  it("tells a bin's sticker and anything else from an item's", () => {
    expect(readPullCode('LISTORA-BIN:B-12')).toEqual({ kind: 'bin' });
    expect(readPullCode('9400111899223197428490')).toEqual({ kind: 'unknown' });
    expect(readPullCode('wool scarf')).toEqual({ kind: 'unknown' });
    expect(readPullCode('')).toEqual({ kind: 'unknown' });
  });
});

describe('soldDay', () => {
  it("names the day on the seller's own calendar, with the year once it is another", () => {
    const soldAt = new Date('2026-12-16T02:30:00Z');
    expect(soldDay(soldAt, context)).toBe('Dec 15');
    expect(soldDay(soldAt, { now: NOW, timeZone: 'UTC' })).toBe('Dec 16');
    expect(soldDay(new Date('2025-12-31T20:00:00Z'), context)).toBe('Dec 31, 2025');
  });
});

describe('pullWords', () => {
  const words = (verdict: PullVerdict) => pullWords(verdict, context);

  it('says a sold item is ready to pack, in green', () => {
    const pulled = item({ pulledAt });
    expect(words({ verdict: 'pulled', item: pulled, order: order([pulled]) })).toEqual({
      tone: 'success',
      headline: 'Sold on Depop on Dec 15. Ready to pack.',
      detail: 'Packing it needs only its shipping label.',
    });
  });

  it('counts an order of several items, names what is still on the shelf, and says when all are pulled', () => {
    const pulled = item({ pulledAt });
    expect(words({ verdict: 'pulled', item: pulled, order: order([pulled, hoodie]) })).toEqual({
      tone: 'success',
      headline: 'Sold on Depop on Dec 15. 1 of 2 items of this order pulled.',
      detail: 'Still to pull: the grey Nike sweatshirt, M in bin B-3.',
    });
    const both = [pulled, { ...hoodie, pulledAt }];
    expect(words({ verdict: 'pulled', item: pulled, order: order(both) })).toEqual({
      tone: 'success',
      headline: 'Sold on Depop on Dec 15. Ready to pack.',
      detail: 'All 2 items of this order are pulled. Packing it needs only its shipping label.',
    });
  });

  it('says an item that has not sold stays on the shelf, as a stop', () => {
    expect(words({ verdict: 'not_sold', item: item() })).toEqual({
      tone: 'failed',
      headline: 'This one has not sold. Leave it on the shelf.',
      detail: null,
    });
  });

  it('says plainly why nothing changed for every other scan', () => {
    const pulled = item({ pulledAt });
    const sale = { marketplace: 'depop' as const, soldAt: new Date('2026-12-16T02:30:00Z') };
    expect(words({ verdict: 'already_pulled', item: pulled, order: order([pulled]) })).toEqual({
      tone: 'neutral',
      headline: 'This one was already pulled 5 minutes ago.',
      detail: 'Its order is ready to pack. Nothing changed.',
    });
    expect(
      words({ verdict: 'already_pulled', item: pulled, order: order([pulled, hoodie]) }).detail,
    ).toBe('1 of 2 items of its order are pulled. Nothing changed.');
    const packed = order([pulled], {
      pack: {
        trackingNumber: '9400111899223197428490',
        matchedBy: 'pull',
        stickerSku: null,
        packedAt: new Date(NOW.getTime() - 2 * 3_600_000),
        photoKey: null,
        photoAddedAt: null,
      },
    });
    expect(words({ verdict: 'packed', item: pulled, order: packed })).toEqual({
      tone: 'neutral',
      headline: 'This one is already packed.',
      detail: 'Its order was packed 2 hours ago. Nothing changed.',
    });
    expect(words({ verdict: 'shipped', item: item(), sale })).toEqual({
      tone: 'neutral',
      headline: 'This one already shipped.',
      detail: 'Sold on Depop on Dec 15. Nothing to pull.',
    });
    expect(words({ verdict: 'canceled', item: item(), sale })).toEqual({
      tone: 'failed',
      headline: 'Its sale on Depop was canceled or refunded. Leave it on the shelf.',
      detail: 'If you pulled it before, put it back in its place.',
    });
    expect(words({ verdict: 'not_waiting', item: item(), sale })).toEqual({
      tone: 'neutral',
      headline: 'Listora has no order waiting to ship for this one.',
      detail: 'Sold on Depop on Dec 15. Nothing changed.',
    });
    expect(words({ verdict: 'not_waiting', item: item(), sale: null }).detail).toBe(
      'It is marked as sold. Nothing changed.',
    );
    expect(words({ verdict: 'bin_sticker' })).toEqual({
      tone: 'action_needed',
      headline: "That is a bin's sticker.",
      detail: 'Scan the sticker on the item itself.',
    });
    expect(words({ verdict: 'unknown_code', typed: null })).toEqual({
      tone: 'action_needed',
      headline: 'That is not a Listora sticker.',
      detail: "Scan the sticker Listora printed for the item, or type the item's code.",
    });
    expect(words({ verdict: 'unknown_code', typed: 'JR014' })).toEqual({
      tone: 'action_needed',
      headline: 'Listora has no item with the code JR014.',
      detail: 'Check the code on the sticker and type it again.',
    });
  });

  it('says where an item to pull is, how it is put back, and how to turn Pack check on', () => {
    expect(words({ verdict: 'to_pull', item: item(), order: order([item()]) })).toEqual({
      tone: 'action_needed',
      headline: 'Sold on Depop on Dec 15. It needs to ship.',
      detail: 'Pull it from bin B-12 to get its order ready to pack.',
    });
    expect(
      words({
        verdict: 'to_pull',
        item: item({ location: null }),
        order: order([item({ location: null })]),
      }).detail,
    ).toBe('Pull it from the shelf to get its order ready to pack.');
    expect(words({ verdict: 'put_back', item: item(), order: order([item()]) })).toEqual({
      tone: 'neutral',
      headline: 'Put back. It is to pull again.',
      detail: 'It goes back in bin B-12. Its order is not ready to pack until you pull it again.',
    });
    expect(words({ verdict: 'off' })).toEqual({
      tone: 'action_needed',
      headline: 'Pack check is off.',
      detail: 'Turn it on in Settings, under Pack check, to pull your sold items.',
    });
  });
});

describe('pullStatusWords', () => {
  it('says nothing until an item is pulled, then how many, then that the order is ready', () => {
    const pulled = item({ pulledAt });
    expect(pullStatusWords(order([item()]))).toBeNull();
    expect(pullStatusWords(order([pulled, hoodie]))).toEqual({
      ready: false,
      label: '1 of 2 pulled',
    });
    expect(pullStatusWords(order([pulled]))).toEqual({ ready: true, label: 'Ready to pack' });
  });
});
