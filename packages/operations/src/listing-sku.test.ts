/**
 * What two listings' SKUs say about whether they are one garment (listing-sku.ts). Every listing
 * here is invented.
 */
import { describe, expect, it } from 'vitest';

import { compareSkus, listingSkus, skuCheckOf } from './listing-sku.ts';

const listing = (values: {
  external_sku?: string | null;
  title?: string | null;
  description?: string | null;
}) => ({ external_sku: null, title: 'Denim jacket', description: 'Barely worn.', ...values });

describe('the SKU a listing shows', () => {
  it.each([
    ['the reference it was posted with', { external_sku: 'JR044' }, ['JR044']],
    ['that reference in small letters, with spaces', { external_sku: ' jr044 ' }, ['JR044']],
    ['the system code, as it is', { external_sku: 'ADL-000123' }, ['ADL-000123']],
    ['a code on a line of its text', { description: 'Barely worn.\n\nJR044' }, ['JR044']],
    ['a code set apart in its title', { title: 'Denim jacket - JR044' }, ['JR044']],
    ['one code written twice', { external_sku: 'JR044', description: 'Soft.\nJR044' }, ['JR044']],
    ['two codes', { external_sku: 'JR044', description: 'Soft.\nJR045' }, ['JR044', 'JR045']],
    ['two codes in the text', { description: 'JR044\nJR045' }, ['JR044', 'JR045']],
    ['none', {}, []],
    ['a blank reference', { external_sku: '  ' }, []],
    ['a style number inside a sentence', { description: 'Style GZ5896 in blue.' }, []],
  ])('%s', (_, values, expected) => {
    expect(listingSkus(listing(values))).toEqual(expected);
  });
});

describe('two listings compared', () => {
  /** The item's own codes. */
  const OWN = ['JR044', 'ADL-000123'];

  it('match only when each shows exactly one SKU and it is the same', () => {
    expect(compareSkus(['JR044'], ['JR044'], OWN)).toEqual({
      result: 'match',
      sold: 'JR044',
      listed: 'JR044',
    });
  });

  it.each([
    ['neither shows one', [], [], { result: 'missing', sold: null, listed: null }],
    ['only the one that sold', ['JR044'], [], { result: 'missing', sold: 'JR044', listed: null }],
    ['only the one for sale', [], ['JR044'], { result: 'missing', sold: null, listed: 'JR044' }],
    [
      'two different ones',
      ['JR044'],
      ['JR045'],
      { result: 'different', sold: 'JR044', listed: 'JR045' },
    ],
    [
      'one of them shows a second one',
      ['JR044'],
      ['JR044', 'JR045'],
      { result: 'different', sold: 'JR044', listed: 'JR044 and JR045' },
    ],
    [
      'a longer code that starts the same',
      ['JR044'],
      ['JR0440'],
      { result: 'different', sold: 'JR044', listed: 'JR0440' },
    ],
  ])('do not match: %s', (_, sold, listed, expected) => {
    expect(compareSkus(sold, listed, OWN)).toEqual(expected);
  });

  it("goes by the item's own codes when the sale names no listing", () => {
    expect(compareSkus(null, ['ADL-000123'], OWN).result).toBe('match');
    expect(compareSkus(null, ['JR044'], OWN).result).toBe('match');
    expect(compareSkus(null, [], OWN)).toEqual({ result: 'missing', sold: 'JR044', listed: null });
    expect(compareSkus(null, ['JR045'], OWN)).toEqual({
      result: 'different',
      sold: 'JR044',
      listed: 'JR045',
    });
  });

  it("tells the item's own two codes from a code that is not the item's", () => {
    expect(compareSkus(['ADL-000123'], ['JR044'], OWN).result).toBe('own_codes');
    expect(compareSkus(['JR044'], ['ADL-000123', 'JR044'], OWN).result).toBe('own_codes');
    expect(compareSkus(['ADL-000123'], ['JR045'], OWN).result).toBe('different');
  });
});

it('reads a check back from a record, and nothing else', () => {
  const check = { result: 'duplicated', sold: 'JR044', listed: null, duplicate: 'JR044' };
  expect(skuCheckOf(JSON.parse(JSON.stringify(check)))).toEqual(check);
  for (const other of [null, undefined, 'match', [], {}, { result: 'sure' }]) {
    expect(skuCheckOf(other)).toBeUndefined();
  }
});
