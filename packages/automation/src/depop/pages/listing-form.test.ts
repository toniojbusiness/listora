/**
 * How Depop's form words a picked category, and what the read-back takes for it. On Depop's
 * own sell form on 2026-12-18 a pick of Jeans in the group "Women > Bottoms" read "Women >
 * Jeans" in the Category box; on 2026-10-27 (the recorded forms) it read "Jeans". The read-back
 * compared the box with "Jeans" alone, so from the change on every post ended as "Depop kept
 * changing the category".
 */
import { describe, expect, it } from 'vitest';

import { namesCategory } from './listing-form.ts';

const JEANS = ['Women', 'Bottoms', 'Jeans'] as const;

describe("the Category box's words for a picked category", () => {
  it('takes the words Depop showed on 2026-12-18: the product type after its department', () => {
    expect(namesCategory('Women > Jeans', JEANS)).toBe(true);
  });

  it('takes the words Depop showed until 2026-10-27: the product type alone', () => {
    expect(namesCategory('Jeans', JEANS)).toBe(true);
  });

  it("takes the product type after its own category, or after both, and Listora's department names", () => {
    expect(namesCategory('Bottoms > Jeans', JEANS)).toBe(true);
    expect(namesCategory('Women > Bottoms > Jeans', JEANS)).toBe(true);
    expect(namesCategory('Women  >  Jeans', JEANS)).toBe(true);
    // Listora's own department names are the form's "Men", "Women", "Kids".
    expect(namesCategory('Men > T-shirts', ['Menswear', 'Tops', 'T-shirts'])).toBe(true);
    expect(
      namesCategory('Everything else > Home accessories', [
        'Everything else',
        'Home',
        'Home accessories',
      ]),
    ).toBe(true);
  });

  it('never takes another category for it', () => {
    for (const words of [
      // Another department's product type of the same name, as Depop's own fill may set.
      'Men > Jeans',
      'Kids > Jeans',
      // Another product type, or another category's.
      'Women > Trousers',
      'Trousers',
      'Women > Tops > Jeans',
      // Not the picked product type last, or nothing at all.
      'Jeans > Women',
      'Bottoms > Women > Jeans',
      'Women > Jeans > Other',
      'Women >',
      '',
      // A product type that only contains its name.
      'Women > Jeans and trousers',
      'jeans',
    ]) {
      expect(namesCategory(words, JEANS), words).toBe(false);
    }
  });

  it('takes nothing for a category without its three names', () => {
    expect(namesCategory('Jeans', ['Women', 'Bottoms'])).toBe(false);
  });
});
