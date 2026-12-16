/**
 * The measure behind `import-doubles`: the bands, an item's nearest among others, and what the
 * import's own match says of it today. Every garment here is invented.
 */
import { describe, expect, it } from 'vitest';

import {
  nearestCounts,
  nearestOf,
  PHOTO_BANDS,
  photoBand,
  WORD_BANDS,
  wordBand,
  type Garment,
} from './import-doubles.ts';

function garment(itemId: string, more: Partial<Garment> = {}): Garment {
  return {
    itemId,
    sold: false,
    clientCode: null,
    listingCodes: [],
    title: null,
    brand: null,
    photoHashes: [],
    text: new Set(),
    ...more,
  };
}

describe('the bands', () => {
  it("start with the match's two bars for photos, then widen", () => {
    expect(PHOTO_BANDS.map((band) => band.name)).toEqual(['0-6', '7-12', '13-18', '19-24', '25+']);
    expect([0, 6, 7, 12, 13, 18, 19, 24, 25, 64].map(photoBand)).toEqual([
      '0-6',
      '0-6',
      '7-12',
      '7-12',
      '13-18',
      '13-18',
      '19-24',
      '19-24',
      '25+',
      '25+',
    ]);
    expect(photoBand(null)).toBe('none');
  });

  it("start with the match's two bars for shared words, then lower", () => {
    expect(WORD_BANDS.map((band) => band.name)).toEqual([
      '80%+',
      '50-79%',
      '25-49%',
      '1-24%',
      '0%',
    ]);
    expect([1, 0.8, 0.79, 0.5, 0.49, 0.25, 0.24, 0.01, 0].map(wordBand)).toEqual([
      '80%+',
      '80%+',
      '50-79%',
      '50-79%',
      '25-49%',
      '25-49%',
      '1-24%',
      '1-24%',
      '0%',
    ]);
  });
});

describe('an item and its nearest', () => {
  const skirt = garment('skirt', {
    title: 'Invented plaid wool skirt',
    photoHashes: ['0000000000000000'],
    text: new Set(['invented', 'plaid', 'wool', 'skirt', 'lined']),
  });
  const jacket = garment('jacket', {
    title: 'Invented denim jacket',
    photoHashes: ['ffffffff00000000'],
    text: new Set(['invented', 'denim', 'jacket']),
  });

  it('takes each measure from whichever other is closest by it, and both from the closest one', () => {
    // The skirt's title and the jacket's photo: no one item is close by both.
    const listing = garment('new', {
      title: 'Plaid wool skirt',
      photoHashes: ['ffffffff0000000f'],
      text: new Set(['plaid', 'wool', 'skirt', 'lined', 'pockets']),
    });
    expect(nearestOf(listing, [skirt, jacket])).toEqual({
      // One item by its title alone, another by its photo alone: a question.
      matchToday: 'ask',
      photo: 4,
      title: 1,
      text: 0.8,
      // The skirt: its title counts for 1, the jacket's photo for less.
      closest: { photo: 36, title: 1 },
    });
  });

  it('has nothing to measure against no others, or without photos', () => {
    expect(nearestOf(skirt, [])).toEqual({
      matchToday: 'neither',
      photo: null,
      title: 0,
      text: 0,
      closest: { photo: null, title: 0 },
    });
    expect(nearestOf(garment('bare', { title: 'Plaid wool skirt' }), [skirt]).photo).toBeNull();
  });

  it("says what the import's match says today: by code, by looks, a question, or a new item", () => {
    const says = (listing: Partial<Garment>, others: Garment[]) =>
      nearestOf(garment('new', listing), others).matchToday;
    // The same photo and a close title.
    expect(
      says({ title: 'Invented plaid skirt', photoHashes: ['0000000000000001'] }, [skirt, jacket]),
    ).toBe('looks');
    // Just outside the bars: 20 bits apart, two words of three shared.
    expect(
      says({ title: 'Denim jacket oversized', photoHashes: ['ffffffff000fffff'] }, [skirt, jacket]),
    ).toBe('neither');
    // Her code names the item, whatever the two look like: set on it, or in its listing's text.
    const coded = garment('coded', { clientCode: 'JR001', title: 'Invented rain boots' });
    expect(says({ listingCodes: ['JR001'], title: 'Something else' }, [skirt, coded])).toBe('code');
    expect(says({ clientCode: 'JR001' }, [garment('carried', { listingCodes: ['JR001'] })])).toBe(
      'code',
    );
    // Alike, but the item's own listing carries another code: asked, never joined.
    expect(
      says(
        {
          listingCodes: ['JR002'],
          title: 'Invented plaid wool skirt',
          photoHashes: ['0000000000000000'],
        },
        [{ ...skirt, listingCodes: ['JR001'] }],
      ),
    ).toBe('ask');
  });
});

describe('the counts of a group', () => {
  const others = [
    garment('a', { title: 'Invented plaid wool skirt', photoHashes: ['0000000000000000'] }),
    garment('b', { title: 'Invented denim jacket', photoHashes: ['ffffffff00000000'] }),
  ];

  it('count every item once in every measure, with every band present', () => {
    const counts = nearestCounts(
      [
        garment('one', { title: 'Plaid wool skirt', photoHashes: ['00000000000003ff'] }),
        garment('two', { title: 'Denim jacket oversized', photoHashes: ['ffffffff000fffff'] }),
        garment('three', { title: 'Green rain boots' }),
      ],
      others,
    );
    expect(counts.matchToday).toEqual({ code: 0, looks: 1, ask: 0, neither: 2 });
    expect(counts.photos).toEqual({
      '0-6': 0,
      '7-12': 1,
      '13-18': 0,
      '19-24': 1,
      '25+': 0,
      none: 1,
    });
    expect(counts.title).toEqual({ '80%+': 1, '50-79%': 1, '25-49%': 0, '1-24%': 0, '0%': 1 });
    expect(counts.photosByTitle['7-12']).toEqual({
      '80%+': 1,
      '50-79%': 0,
      '25-49%': 0,
      '1-24%': 0,
      '0%': 0,
    });
    expect(counts.photosByTitle['19-24']?.['50-79%']).toBe(1);
    expect(counts.photosByTitle['none']?.['0%']).toBe(1);
  });

  it('never measure an item against itself', () => {
    const counts = nearestCounts(others, others);
    // Each one's nearest is the other: 32 bits apart, one word of three shared.
    expect(counts.photos['0-6']).toBe(0);
    expect(counts.photos['25+']).toBe(2);
    expect(counts.title['25-49%']).toBe(2);
    expect(counts.matchToday.neither).toBe(2);
  });
});
