/**
 * Which items the one look takes for a second copy, and of which item (doubles.ts). Pure: the
 * match's own rules, set against the items made before on other shops. Every garment is
 * invented.
 */
import { describe, expect, it } from 'vitest';

import { doublePairs, type DoubleItem } from './doubles.ts';

/** A photograph, and the same one as another shop crops it: sixteen bits apart. */
const SQUARE = '0000000000000000';
const UPRIGHT = '000000000000ffff';
const OTHER = 'ffffffff00000000';

let made = 0;
function item(itemId: string, more: Partial<DoubleItem> = {}): DoubleItem {
  made += 1;
  return {
    itemId,
    createdAt: new Date(Date.UTC(2026, 11, 1) + made * 60_000),
    clientCode: null,
    listingCodes: [],
    title: null,
    brand: null,
    photoHashes: [],
    marketplaces: new Set(['depop']),
    secondCopyOn: null,
    ...more,
  };
}

const skirt = () => item('skirt', { title: 'Invented plaid wool skirt', photoHashes: [SQUARE] });
/** On Poshmark, made by an import, untouched: three of its four words, the photo upright. */
const copy = (more: Partial<DoubleItem> = {}) =>
  item('copy', {
    title: 'Plaid wool skirt lined',
    photoHashes: [UPRIGHT],
    marketplaces: new Set(['poshmark']),
    secondCopyOn: 'poshmark',
    ...more,
  });

describe('the second copies among an account’s items', () => {
  it('pairs a second copy with the item made before it on another shop, by what the match says', () => {
    expect(doublePairs([skirt(), copy()])).toEqual([
      { itemId: 'copy', candidates: [{ itemId: 'skirt', reason: 'near' }] },
    ]);
    // What the match would join by itself is asked about all the same.
    expect(
      doublePairs([skirt(), copy({ title: 'Invented plaid wool skirt', photoHashes: [SQUARE] })]),
    ).toEqual([{ itemId: 'copy', candidates: [{ itemId: 'skirt', reason: 'photo_and_title' }] }]);
    // Her code in both listings' text names it.
    expect(
      doublePairs([
        item('coded', { title: 'Something', listingCodes: ['JR001'] }),
        copy({ title: 'Something else', photoHashes: [OTHER], listingCodes: ['JR001'] }),
      ]),
    ).toEqual([{ itemId: 'copy', candidates: [{ itemId: 'coded', reason: 'sku' }] }]);
  });

  it('takes no item for a second copy that is not marked as one', () => {
    expect(doublePairs([skirt(), copy({ secondCopyOn: null })])).toEqual([]);
  });

  it('never sets it against an item of its own shop, one with no listing, or one made after it', () => {
    const second = copy();
    expect(
      doublePairs([
        { ...skirt(), marketplaces: new Set(['depop', 'poshmark']) },
        { ...skirt(), itemId: 'unlisted', marketplaces: new Set() },
        second,
        { ...skirt(), itemId: 'later' },
      ]),
    ).toEqual([]);
  });

  it('never pairs two items whose codes differ, and offers three items at most', () => {
    expect(
      doublePairs([{ ...skirt(), clientCode: 'JR001' }, copy({ clientCode: 'JR002' })]),
    ).toEqual([]);
    const many = ['a', 'b', 'c', 'd'].map((id) => ({ ...skirt(), itemId: id }));
    const [pair] = doublePairs([...many, copy()]);
    expect(pair?.candidates.map((candidate) => candidate.itemId)).toEqual(['a', 'b', 'c']);
  });
});
