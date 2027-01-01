/**
 * Which sold items may be one garment, and which of the two she keeps (sold-pairs.ts). Pure.
 * Every garment is invented.
 */
import { describe, expect, it } from 'vitest';

import { sameSaleTwice, soldPairs, type SoldItem, type StandingSale } from './sold-pairs.ts';

const SQUARE = '0000000000000000';
const UPRIGHT = '000000000000ffff';

const sale = (more: Partial<StandingSale> = {}): StandingSale => ({
  lineId: 'line',
  saleId: 'sale',
  listingId: null,
  source: 'history',
  status: 'shipped',
  items: 1,
  paid: false,
  ...more,
});
const entered = sale({ source: 'manual', status: 'confirmed' });

/** Sold on Poshmark, with the shop's order. */
const bought = (more: Partial<SoldItem> = {}): SoldItem => ({
  itemId: 'bought',
  createdAt: new Date('2026-12-01T10:00:00Z'),
  title: 'Invented camel wool coat',
  brand: null,
  photoHashes: [UPRIGHT],
  listings: [{ marketplace: 'poshmark', status: 'sold', onShop: true }],
  sales: [sale()],
  touched: false,
  ownSince: null,
  ...more,
});
/** Marked as sold by hand on Depop, with no sale. */
const marked = (more: Partial<SoldItem> = {}): SoldItem => ({
  ...bought({ sales: [] }),
  itemId: 'marked',
  createdAt: new Date('2026-12-02T10:00:00Z'),
  title: 'Camel wool coat invented',
  photoHashes: [SQUARE],
  listings: [{ marketplace: 'depop', status: 'sold', onShop: true }],
  ...more,
});
const pairs = (items: SoldItem[], shop: 'depop' | 'poshmark' = 'depop', answered?: string[]) =>
  soldPairs(items, shop, new Set(answered)).map((pair) => [
    pair.itemId,
    ...pair.candidates.map((candidate) => candidate.itemId),
  ]);

describe('two sold items that look like one garment', () => {
  it('are a pair where the one she does not keep has its sold listing, and nowhere else', () => {
    expect(pairs([bought(), marked()])).toEqual([['marked', 'bought']]);
    expect(pairs([bought(), marked()], 'poshmark')).toEqual([]);
  });

  it('are not when nothing looks alike, or a shop has a listing of both, or one is still up', () => {
    expect(pairs([bought({ title: 'Green rain boots' }), marked()])).toEqual([]);
    const both = [
      { marketplace: 'poshmark', status: 'sold', onShop: true },
      { marketplace: 'depop', status: 'sold', onShop: true },
    ] as const;
    expect(pairs([bought({ listings: both }), marked()])).toEqual([]);
    const up = [
      ...marked().listings,
      { marketplace: 'mercari', status: 'active', onShop: true },
    ] as const;
    expect(pairs([bought(), marked({ listings: up })])).toEqual([]);
  });

  it('keep the one whose sale she entered, then the one she has touched, then the one with a sale, then the older', () => {
    // Her sale is on the later one: that one stays, and the shop's order is asked about.
    expect(pairs([bought({ touched: true }), marked({ sales: [entered] })], 'poshmark')).toEqual([
      ['bought', 'marked'],
    ]);
    expect(pairs([bought(), marked({ touched: true })], 'poshmark')).toEqual([
      ['bought', 'marked'],
    ]);
    expect(pairs([bought({ createdAt: new Date('2026-12-09') }), marked()])).toEqual([
      ['marked', 'bought'],
    ]);
    expect(pairs([bought({ sales: [] }), marked()])).toEqual([['marked', 'bought']]);
  });

  it('are never asked about again once answered, or when she said one is an item of its own with the other there', () => {
    expect(pairs([bought(), marked()], 'depop', ['marked:bought'])).toEqual([]);
    expect(pairs([bought(), marked()], 'depop', ['bought:marked'])).toEqual([]);
    expect(pairs([bought(), marked({ ownSince: new Date('2026-12-03') })])).toEqual([]);
    // She said so before the other came in: she was never asked about these two.
    expect(pairs([bought({ ownSince: new Date('2026-12-01T12:00:00Z') }), marked()])).toEqual([
      ['marked', 'bought'],
    ]);
  });

  it('with a sale each are a pair only when one is the sale she entered and the other the shop’s own order of that one garment, long settled', () => {
    expect(sameSaleTwice([entered], [sale()])).toBe(true);
    expect(sameSaleTwice([entered], [sale({ source: 'poll' })])).toBe(true);
    // Two buyers; two of hers; one still to ship; a bundle; one on a statement she paid.
    expect(sameSaleTwice([sale()], [sale()])).toBe(false);
    expect(sameSaleTwice([entered], [entered])).toBe(false);
    expect(sameSaleTwice([entered], [sale({ source: 'poll', status: 'detected' })])).toBe(false);
    expect(sameSaleTwice([entered], [sale({ items: 2 })])).toBe(false);
    expect(sameSaleTwice([entered], [sale({ paid: true })])).toBe(false);
    expect(pairs([bought(), marked({ sales: [sale({ source: 'poll' })] })])).toEqual([]);
  });

  it('a sale on a statement she paid stays on its item', () => {
    const paid = bought({ sales: [sale({ paid: true })] });
    expect(pairs([paid, marked({ touched: true })], 'poshmark')).toEqual([]);
    expect(pairs([paid, marked()])).toEqual([['marked', 'bought']]);
  });
});
