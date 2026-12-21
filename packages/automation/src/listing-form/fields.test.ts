/**
 * A shop's listing form as Listora fills it: the fields in the form's own order, under the
 * form's own names, with the values the scripts' own payload gives them.
 */
import { describe, expect, it } from 'vitest';

import { sampleListingContent } from '@listora/marketplaces/testing';

import { listingFormFields } from './fields.ts';

const JEANS = sampleListingContent({
  item: {
    brand: "Levi's",
    department: 'women',
    category: 'clothing/bottoms/jeans',
    sizeLabel: '28',
    sizeSystem: 'us',
    colors: ['blue'],
    materials: ['cotton'],
    condition: 'pre_owned_good',
  },
  variant: {
    title: "Levi's 501 high waisted jeans",
    description: 'Straight leg, medium wash.',
    price: { amountCents: 2400, currency: 'USD' },
    aspects: [],
    hashtags: ['vintage', 'y2k'],
  },
});

const shape = (fields: ReturnType<typeof listingFormFields>) =>
  fields.map(({ key, label, value, owner }) => ({ key, label, value, owner }));

describe('listingFormFields', () => {
  it("gives Depop's sell form in the order the script fills it, with what the form gets", () => {
    const fields = listingFormFields('depop', JEANS, 'CL-12');
    expect(shape(fields)).toEqual([
      { key: 'photos', label: 'Photos', value: '3 photos', owner: 'photos' },
      {
        key: 'description',
        label: 'Description',
        // The whole listing text: her words, the line with the item's code, the hashtags.
        value: 'Straight leg, medium wash.\n\nSKU: CL-12\n\n#vintage #y2k',
        owner: 'listing',
      },
      { key: 'category', label: 'Category', value: 'Women > Bottoms > Jeans', owner: 'listing' },
      { key: 'size', label: 'Size', value: expect.any(String) as string, owner: 'item' },
      { key: 'brand', label: 'Brand', value: "Levi's", owner: 'item' },
      { key: 'condition', label: 'Condition', value: expect.any(String) as string, owner: 'item' },
      { key: 'colors', label: 'Colours', value: 'Blue', owner: 'item' },
      { key: 'material', label: 'Material', value: 'Cotton', owner: 'item' },
      { key: 'detail', label: 'Fit', value: 'High waisted', owner: 'listing' },
      { key: 'detail', label: 'Style', value: 'Y2K', owner: 'listing' },
      { key: 'price', label: 'Price', value: '$24.00', owner: 'listing' },
    ]);
    // The photos in posting order, the cover first.
    expect(fields[0]?.photos?.map((photo) => photo.photoId)).toEqual([
      'photo-front',
      'photo-back',
      'photo-tag',
    ]);
  });

  it('shows a field Listora fills nothing in as empty, never as a guess', () => {
    const bare = sampleListingContent({
      item: { ...JEANS.item, brand: null, colors: [], materials: [], photos: [] },
      variant: { ...JEANS.variant, hashtags: [] },
    });
    const fields = listingFormFields('depop', bare, 'CL-12');
    const value = (key: string) => fields.find((field) => field.key === key)?.value;
    expect(value('photos')).toBeNull();
    expect(value('brand')).toBeNull();
    expect(value('colors')).toBeNull();
    expect(fields.some((field) => field.key === 'material')).toBe(false);
  });

  it("gives Poshmark's form top to bottom, the price in whole dollars", () => {
    const fields = listingFormFields('poshmark', JEANS, 'CL-12');
    expect(fields.map((field) => field.key)).toEqual([
      'photos',
      'title',
      'description',
      'category',
      'size',
      'condition',
      'brand',
      'colors',
      'original_price',
      'price',
    ]);
    const value = (key: string) => fields.find((field) => field.key === key)?.value;
    expect(value('title')).toBe("Levi's 501 high waisted jeans");
    expect(value('description')).toBe('Straight leg, medium wash.');
    expect(value('category')).toBe('Women > Jeans');
    expect(value('brand')).toBe("Levi's");
    expect(value('original_price')).toBeNull();
    expect(value('price')).toBe('$24');
    expect(fields.find((field) => field.key === 'price')?.label).toBe('Listing price');
  });

  it('gives any other shop the fields every form takes', () => {
    expect(shape(listingFormFields('mercari', JEANS, 'CL-12'))).toEqual([
      { key: 'photos', label: 'Photos', value: '3 photos', owner: 'photos' },
      { key: 'title', label: 'Title', value: "Levi's 501 high waisted jeans", owner: 'listing' },
      {
        key: 'description',
        label: 'Description',
        value: 'Straight leg, medium wash.',
        owner: 'listing',
      },
      { key: 'size', label: 'Size', value: '28', owner: 'item' },
      { key: 'brand', label: 'Brand', value: "Levi's", owner: 'item' },
      { key: 'price', label: 'Price', value: '$24.00', owner: 'listing' },
    ]);
  });
});
