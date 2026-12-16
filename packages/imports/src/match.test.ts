import { describe, expect, it } from 'vitest';

import {
  candidateCode,
  carriesAnotherCode,
  closestPhotos,
  codeHolders,
  matchListing,
  titleSimilarity,
  titleWords,
  type MatchCandidate,
} from './match.ts';

const PHOTO = 'f0f0f0f0f0f0f0f0';
/** Two bits from PHOTO: the same photo, re-encoded. */
const SAME_PHOTO = 'f0f0f0f0f0f0f0f3';
/** Ten bits from PHOTO: another shot of the same item. */
const ALIKE_PHOTO = 'f0f0f0f0f0f0ffcf';
const OTHER_PHOTO = '0f0f0f0f0f0f0f0f';

function candidate(overrides: Partial<MatchCandidate> = {}): MatchCandidate {
  return {
    itemId: 'item-1',
    sku: 'AJ-000001',
    title: "Levi's 501 jeans",
    brand: "Levi's",
    listingSkus: [],
    photoHashes: [PHOTO],
    ...overrides,
  };
}

describe('matchListing', () => {
  it("finds the item its SKU line names, as the item's SKU or another listing's line", () => {
    const items = [
      candidate(),
      candidate({ itemId: 'item-2', sku: 'AJ-000002', listingSkus: ['X-9'] }),
    ];
    const listing = { sku: 'aj-000002', title: 'Anything', brand: null, photoHashes: [] };
    expect(matchListing(listing, items)).toEqual({ type: 'match', itemId: 'item-2', match: 'sku' });
    expect(matchListing({ ...listing, sku: 'X-9' }, items)).toEqual({
      type: 'match',
      itemId: 'item-2',
      match: 'sku',
    });
  });

  it('finds the item with the client code the listing carries, whatever the two look like', () => {
    const items = [
      candidate({ clientCode: 'JR001' }),
      candidate({
        itemId: 'item-2',
        title: 'Wool scarf',
        photoHashes: [OTHER_PHOTO],
        clientCode: 'JR002',
      }),
    ];
    const listing = {
      sku: null,
      clientCode: 'JR002',
      title: 'Anything',
      brand: null,
      photoHashes: [],
    };
    expect(matchListing(listing, items)).toEqual({
      type: 'match',
      itemId: 'item-2',
      match: 'code',
    });
    // Listora's own SKU line still names its item first.
    expect(matchListing({ ...listing, sku: 'AJ-000001' }, items)).toEqual({
      type: 'match',
      itemId: 'item-1',
      match: 'sku',
    });
  });

  it('never matches a listing with a code to an item with another code, however alike', () => {
    const same = {
      sku: null,
      title: "Levi's 501 jeans",
      brand: "Levi's",
      photoHashes: [SAME_PHOTO],
    };
    const other = [candidate({ clientCode: 'TW003' })];
    // Without a code the photo and the title make it the same item.
    expect(matchListing(same, other)).toEqual({
      type: 'match',
      itemId: 'item-1',
      match: 'title_photos',
    });
    // The seller's codes say they are two items: neither merged nor asked about.
    expect(matchListing({ ...same, clientCode: 'JR001' }, other)).toEqual({ type: 'new' });
    // An item without a code can still be the one the listing is.
    expect(
      matchListing({ ...same, clientCode: 'JR001' }, [candidate({ clientCode: null })]),
    ).toEqual({
      type: 'match',
      itemId: 'item-1',
      match: 'title_photos',
    });
  });

  it('merges only when the photo and the title both say it is the same item', () => {
    const items = [
      candidate(),
      candidate({ itemId: 'item-2', title: 'Wool scarf', photoHashes: [OTHER_PHOTO] }),
    ];
    expect(
      matchListing(
        { sku: null, title: "Levi's 501 jeans 32x30", brand: "Levi's", photoHashes: [SAME_PHOTO] },
        items,
      ),
    ).toEqual({ type: 'match', itemId: 'item-1', match: 'title_photos' });
    // A nearly identical title and photos that look alike.
    expect(
      matchListing(
        { sku: null, title: "Levi's 501 jeans", brand: null, photoHashes: [ALIKE_PHOTO] },
        items,
      ),
    ).toEqual({ type: 'match', itemId: 'item-1', match: 'title_photos' });
  });

  it('asks when only the photo or only the title points to an item', () => {
    const items = [candidate()];
    expect(
      matchListing(
        { sku: null, title: 'Black denim jacket', brand: null, photoHashes: [SAME_PHOTO] },
        items,
      ),
    ).toEqual({ type: 'unsure', candidates: [{ itemId: 'item-1', reason: 'photo' }] });
    expect(
      matchListing(
        { sku: null, title: "Levi's 501 jeans", brand: null, photoHashes: [OTHER_PHOTO] },
        items,
      ),
    ).toEqual({ type: 'unsure', candidates: [{ itemId: 'item-1', reason: 'title' }] });
  });

  it('asks, best first, when two items are both the same as the listing', () => {
    const items = [
      candidate({ itemId: 'item-a', photoHashes: [ALIKE_PHOTO] }),
      candidate({ itemId: 'item-b', photoHashes: [SAME_PHOTO] }),
    ];
    const result = matchListing(
      { sku: null, title: "Levi's 501 jeans", brand: null, photoHashes: [PHOTO] },
      items,
    );
    expect(result).toEqual({
      type: 'unsure',
      candidates: [
        { itemId: 'item-b', reason: 'photo_and_title' },
        { itemId: 'item-a', reason: 'photo_and_title' },
      ],
    });
  });

  it('never merges items of different brands, and asks instead', () => {
    expect(
      matchListing(
        { sku: null, title: "Levi's 501 jeans", brand: 'Wrangler', photoHashes: [SAME_PHOTO] },
        [candidate()],
      ),
    ).toEqual({ type: 'unsure', candidates: [{ itemId: 'item-1', reason: 'photo' }] });
  });

  it('is a new item when nothing is alike', () => {
    expect(
      matchListing({ sku: null, title: 'Wool scarf', brand: null, photoHashes: [OTHER_PHOTO] }, [
        candidate(),
      ]),
    ).toEqual({ type: 'new' });
    expect(
      matchListing({ sku: 'AJ-999', title: null, brand: null, photoHashes: [] }, [candidate()]),
    ).toEqual({
      type: 'new',
    });
  });
});

describe('the code an item is found by', () => {
  const coded = { sku: null, title: 'Anything', brand: null, photoHashes: [] };

  it('finds an item by the code its own listings carry when the seller set none on it', () => {
    const items = [
      candidate({ itemId: 'jacket', title: 'Blue denim jacket', listingCodes: ['JR001'] }),
      candidate({ itemId: 'scarf', title: 'Wool scarf', listingCodes: ['JR002'] }),
    ];
    // Whatever the two look like.
    expect(
      matchListing({ ...coded, clientCode: 'JR002', photoHashes: [OTHER_PHOTO] }, items),
    ).toEqual({ type: 'match', itemId: 'scarf', match: 'code' });
    expect(candidateCode(items[0] ?? candidate())).toBe('JR001');
  });

  it('lets the code the seller set on an item win over the same code in listing text', () => {
    const items = [
      // Its listing says JR002; she typed JR001 on it.
      candidate({ itemId: 'typed', clientCode: 'JR001', listingCodes: ['JR002'] }),
      // Its listing says JR001, and it has no code.
      candidate({ itemId: 'text', listingCodes: ['JR001'] }),
    ];
    expect(matchListing({ ...coded, clientCode: 'JR001' }, items)).toEqual({
      type: 'match',
      itemId: 'typed',
      match: 'code',
    });
    expect(codeHolders('JR001', items).map((item) => item.itemId)).toEqual(['typed']);
    // The code her item's listing carries names nothing while the item has another set.
    expect(candidateCode(items[0] ?? candidate())).toBe('JR001');
    expect(codeHolders('JR002', items)).toEqual([]);
  });

  it('asks when one code names several items, and names none by listings that carry two codes', () => {
    const twice = [
      candidate({ itemId: 'b', listingCodes: ['JR005'] }),
      candidate({ itemId: 'a', listingCodes: ['JR005'] }),
    ];
    expect(matchListing({ ...coded, clientCode: 'JR005' }, twice)).toEqual({
      type: 'unsure',
      candidates: [
        { itemId: 'a', reason: 'sku' },
        { itemId: 'b', reason: 'sku' },
      ],
    });
    const mixed = candidate({ itemId: 'mixed', listingCodes: ['JR005', 'TW009'] });
    expect(candidateCode(mixed)).toBeNull();
    expect(codeHolders('JR005', [mixed])).toEqual([]);
  });

  it('asks, and never joins on looks, when the item it looks like carries another code in its own listing', () => {
    // Her item's Depop listing says JR001; a Poshmark listing that looks the same says TW003.
    const item = candidate({ listingCodes: ['JR001'] });
    const alike = {
      sku: null,
      clientCode: 'TW003',
      title: "Levi's 501 jeans",
      brand: "Levi's",
      photoHashes: [SAME_PHOTO],
    };
    expect(matchListing(alike, [item])).toEqual({
      type: 'unsure',
      candidates: [{ itemId: 'item-1', reason: 'photo_and_title' }],
    });
    expect(carriesAnotherCode(item, 'TW003')).toBe(true);
    // The same code, in one of its listings or as the only one: no other code stands against it.
    expect(carriesAnotherCode(candidate({ listingCodes: ['JR001', 'TW003'] }), 'TW003')).toBe(
      false,
    );
    // No code in its listings, or none on the new listing: joined on looks, as before.
    expect(matchListing(alike, [candidate()])).toEqual({
      type: 'match',
      itemId: 'item-1',
      match: 'title_photos',
    });
    expect(matchListing({ ...alike, clientCode: null }, [item])).toEqual({
      type: 'match',
      itemId: 'item-1',
      match: 'title_photos',
    });
  });
});

describe('titles and photos', () => {
  it("compares titles' telling words, ignoring case, punctuation, and filler", () => {
    expect([...titleWords("NWT Women's Levi’s 501 Jeans, size 8!")]).toEqual([
      'levis',
      '501',
      'jeans',
    ]);
    expect(
      titleSimilarity(titleWords("Levi's 501 jeans"), titleWords('levis 501 jeans dark wash')),
    ).toBe(1);
    expect(titleSimilarity(titleWords('Wool scarf'), titleWords("Levi's 501 jeans"))).toBe(0);
    expect(titleSimilarity(titleWords(null), titleWords('Wool scarf'))).toBe(0);
  });

  it('takes the closest pair of photos', () => {
    expect(closestPhotos([OTHER_PHOTO, SAME_PHOTO], [PHOTO])).toBe(2);
    expect(closestPhotos([], [PHOTO])).toBeNull();
  });
});
