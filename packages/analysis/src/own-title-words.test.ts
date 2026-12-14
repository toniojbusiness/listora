import { describe, expect, it } from 'vitest';

import {
  MAX_OWN_TITLE_WORDS,
  ownTitleWords,
  titleWords,
  type SoldTitle,
} from './own-title-words.ts';

/** An invented sold item. */
function sold(title: string, daysToSell: number | null = null, brand: string | null = null) {
  return { title, brand, daysToSell } satisfies SoldTitle;
}

describe('titleWords', () => {
  it('keeps the words that describe an item, lowercase and once each', () => {
    expect(titleWords('Vintage Y2K Low-Rise Bootcut Jeans, vintage wash')).toEqual([
      'vintage',
      'y2k',
      'low',
      'rise',
      'bootcut',
      'jeans',
      'wash',
    ]);
  });

  it('drops grammar words, sizes, plain numbers, and one-letter leftovers', () => {
    expect(
      titleWords('The Cropped Cardigan with Pockets – Size M / 32x30 / 2X / 10P / 501 & a bow'),
    ).toEqual(['cropped', 'cardigan', 'pockets', 'bow']);
    expect(titleWords('Size Small, Medium or Large, US 8, OS')).toEqual([]);
  });

  it('keeps an era, though it starts with digits, and closes up an apostrophe', () => {
    expect(titleWords("Women's 90s Slip Dress, 1970s style, 00s")).toEqual([
      'womens',
      '90s',
      'slip',
      'dress',
      '1970s',
      'style',
      '00s',
    ]);
    expect(titleWords('Levi’s tee')).toEqual(['levis', 'tee']);
  });

  it('reads accented and full-width letters as words', () => {
    expect(titleWords('Ｂｏｈｏ Crochet Café Top 🤍')).toEqual(['boho', 'crochet', 'café', 'top']);
  });
});

describe('ownTitleWords (golden cases on invented sales)', () => {
  it('counts the items each word sold in, the most sold first', () => {
    const words = ownTitleWords([
      sold('Vintage Floral Midi Dress'),
      sold('Vintage Denim Jacket'),
      sold('Vintage Floral Blouse'),
      sold('Cropped Denim Jacket'),
    ]);
    expect(words).toEqual([
      { word: 'vintage', sold: 3, medianDaysToSell: null },
      { word: 'denim', sold: 2, medianDaysToSell: null },
      { word: 'floral', sold: 2, medianDaysToSell: null },
      { word: 'jacket', sold: 2, medianDaysToSell: null },
    ]);
  });

  it('leaves out a word only one sold item had: one sale is not a pattern', () => {
    expect(ownTitleWords([sold('Boho Maxi Skirt'), sold('Plaid Mini Skirt')])).toEqual([
      { word: 'skirt', sold: 2, medianDaysToSell: null },
    ]);
    expect(ownTitleWords([sold('Boho Maxi Skirt')])).toEqual([]);
    expect(ownTitleWords([])).toEqual([]);
  });

  it('counts a word once per item, however often its title repeats it', () => {
    expect(
      ownTitleWords([sold('Lace Top with Lace Trim'), sold('Lace Cami')]).find(
        (entry) => entry.word === 'lace',
      ),
    ).toEqual({ word: 'lace', sold: 2, medianDaysToSell: null });
  });

  it("does not count the item's own brand as a word that sells", () => {
    const words = ownTitleWords([
      sold("Levi's 501 Straight Leg Jeans", 4, "Levi's"),
      sold("Levi's Straight Denim Skirt", 6, "Levi's"),
      // Another brand's item may still say "free" or "people" as plain words.
      sold('Free People Straight Hem Tunic', 2, 'Free People'),
      sold('Straight Talk Free Spirit Tee', 8, null),
    ]);
    expect(words.map((entry) => entry.word)).toEqual(['straight']);
    expect(words[0]).toEqual({ word: 'straight', sold: 4, medianDaysToSell: 5 });
  });

  it('gives the median days to sell of the items whose listing day is known', () => {
    const words = ownTitleWords([
      sold('Y2K Baby Tee', 1),
      sold('Y2K Mini Skirt', 3),
      sold('Y2K Cargo Pants', 30),
      sold('Y2K Halter Top', null),
    ]);
    // Three known days (1, 3, 30): the median is 3, not the mean; the unknown one still sold.
    expect(words).toEqual([{ word: 'y2k', sold: 4, medianDaysToSell: 3 }]);
    // An even count takes the middle two's mean, a half rounding up.
    expect(ownTitleWords([sold('Boho Top', 2), sold('Boho Skirt', 5)])[0]).toEqual({
      word: 'boho',
      sold: 2,
      medianDaysToSell: 4,
    });
  });

  it('puts the faster word first among words that sold as often, then the alphabet', () => {
    const words = ownTitleWords([
      sold('Linen Shorts', 20),
      sold('Linen Shirt', 24),
      sold('Crochet Vest', 3),
      sold('Crochet Bag', 5),
      sold('Satin Scarf'),
      sold('Satin Slip'),
      sold('Mesh Layer', 3),
      sold('Mesh Tank', 5),
    ]);
    expect(words.map((entry) => entry.word)).toEqual(['crochet', 'mesh', 'linen', 'satin']);
  });

  it('gives the same list whatever order the sales come in', () => {
    const sales = [
      sold('Vintage Wool Coat', 9),
      sold('Vintage Silk Scarf', 2),
      sold('Wool Beanie', 4),
      sold('Silk Cami', 7),
    ];
    expect(ownTitleWords([...sales].reverse())).toEqual(ownTitleWords(sales));
  });

  it('sends no more words than fit a request', () => {
    const sales = Array.from({ length: MAX_OWN_TITLE_WORDS + 15 }, (_, index) => [
      sold(`word${String.fromCharCode(97 + (index % 26))}${String(index)}x top`, index),
      sold(`word${String.fromCharCode(97 + (index % 26))}${String(index)}x tee`, index),
    ]).flat();
    const words = ownTitleWords(sales);
    expect(words).toHaveLength(MAX_OWN_TITLE_WORDS);
    // The most sold stay: "top" and "tee" are in every pair.
    expect(words.slice(0, 2).map((entry) => entry.word)).toEqual(['tee', 'top']);
  });
});
