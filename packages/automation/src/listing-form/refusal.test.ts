/**
 * What a shop did with each field of a listing that did not go through, read from what the
 * failed change keeps: Listora's own check, what the script saw, and the scripts' own sentences
 * (the ones depop/scripts.ts writes; the adapter test there holds their wording).
 */
import { describe, expect, it } from 'vitest';

import { sampleListingContent } from '@listora/marketplaces/testing';

import { listingFormFields } from './fields.ts';
import { fieldsToCheck, formVerdicts, type FormRecord } from './refusal.ts';

const FIELDS = listingFormFields(
  'depop',
  sampleListingContent({
    item: { department: 'women', category: 'clothing/bottoms/jeans', sizeLabel: '28' },
    variant: { aspects: [] },
  }),
  'CL-12',
);

const record = (over: Partial<FormRecord>): FormRecord => ({
  name: 'Depop',
  errorCode: null,
  errorMessage: null,
  issues: [],
  seen: null,
  ...over,
});

/** Each field's state by its key (a `detail` by its label). */
function states(over: Partial<FormRecord>): Record<string, string> {
  const verdicts = formVerdicts(FIELDS, record(over));
  return Object.fromEntries(
    FIELDS.map((field, index) => [
      field.key === 'detail' ? field.label : field.key,
      verdicts[index]?.state ?? '',
    ]),
  );
}

const reasonOf = (key: string, over: Partial<FormRecord>) =>
  formVerdicts(FIELDS, record(over))[FIELDS.findIndex((field) => field.key === key)]?.reason;

describe('formVerdicts', () => {
  it("marks the fields Listora's own check refused, with its sentence, and knows nothing of the rest: nothing was sent", () => {
    const over = {
      errorCode: 'validation_failed',
      errorMessage:
        'Depop needs one of its sizes for this category: 24, 25. Fix it on the item, then tap Retry.',
      issues: [
        {
          field: 'item.sizeLabel',
          message: 'Depop needs one of its sizes for this category: 24, 25.',
        },
      ],
    };
    expect(states(over)).toMatchObject({
      size: 'refused',
      photos: 'unknown',
      description: 'unknown',
      category: 'unknown',
      brand: 'unknown',
      price: 'unknown',
    });
    expect(reasonOf('size', over)).toBe('Depop needs one of its sizes for this category: 24, 25.');
  });

  it('marks the fields the script saw Depop change at its last look, and the others as kept', () => {
    const over = {
      errorCode: 'form_not_kept',
      errorMessage:
        'Depop kept changing the category after Listora filled it in, so this listing is not on Depop. Tap Retry to try again.',
      seen: {
        category: ['Women', 'Bottoms', 'Jeans'],
        looks: [
          { fill: 1, changed: ['category', 'size'] },
          { fill: 3, changed: ['category'] },
        ],
      },
    };
    expect(states(over)).toMatchObject({
      category: 'refused',
      size: 'kept',
      photos: 'kept',
      description: 'kept',
      brand: 'kept',
      price: 'kept',
    });
    expect(reasonOf('category', over)).toBe('Depop kept changing it after Listora filled it in.');
  });

  it('reads the field from the sentence of a form Depop marked at Post, and takes the rest as kept', () => {
    const over = {
      errorCode: 'form_refused',
      errorMessage:
        "Depop didn't take the listing: it marked the brand as needing a fix, without saying why. Check the brand in Listora, then tap Retry.",
    };
    expect(states(over)).toMatchObject({
      brand: 'refused',
      category: 'kept',
      description: 'kept',
      price: 'kept',
    });
    expect(reasonOf('brand', over)).toBe('Depop marked it as needing a fix, without saying why.');
  });

  it('reads several fields, the photos among them, and a field Depop emptied', () => {
    expect(
      states({
        errorCode: 'form_refused',
        errorMessage:
          "Depop didn't take the listing: it marked the description, the brand and the photos as needing a fix, without saying why. Check the description, the brand and the photos in Listora, then tap Retry.",
      }),
    ).toMatchObject({ description: 'refused', brand: 'refused', photos: 'refused', price: 'kept' });
    const emptied = {
      errorCode: 'form_refused',
      errorMessage:
        'Depop emptied the description Listora filled in, so this listing is not on Depop. Tap Retry to try again.',
    };
    expect(states(emptied)).toMatchObject({ description: 'refused', brand: 'kept' });
    expect(reasonOf('description', emptied)).toBe('Depop emptied it after Listora filled it in.');
  });

  it("gives Depop's own words for a field it explains, by the form's own label", () => {
    const over = {
      errorCode: 'validation_failed',
      errorMessage:
        "Depop didn't take the listing: Brand: This field is required; Price: Enter a price above $1 Fix it, then publish again.",
    };
    expect(states(over)).toMatchObject({ brand: 'refused', price: 'refused', category: 'kept' });
    expect(reasonOf('brand', over)).toBe('Depop says: This field is required');
    expect(reasonOf('price', over)).toBe('Depop says: Enter a price above $1');
  });

  it('knows nothing of any field when the failure names none', () => {
    for (const over of [
      {
        errorCode: 'max_attempts',
        errorMessage: 'Listora tried 7 times and it did not go through. Tap Retry.',
      },
      { errorCode: 'validation_failed', errorMessage: 'Depop: Something went wrong on our side.' },
      {
        errorCode: 'form_refused',
        errorMessage:
          "Depop didn't take the listing: it marked a field as needing a fix, without saying why.",
      },
      {},
    ]) {
      expect(new Set(Object.values(states(over)))).toEqual(new Set(['unknown']));
    }
  });

  it('never reads a field out of a sentence that is not a form the shop refused', () => {
    expect(
      new Set(
        Object.values(
          states({
            errorCode: 'stopped_for_check',
            errorMessage:
              'Depop wants to check the brand as needing a fix. It marked the brand as needing a fix.',
          }),
        ),
      ),
    ).toEqual(new Set(['unknown']));
  });
});

describe('fieldsToCheck', () => {
  it('names the fields the shop marked, which are hers to check', () => {
    expect(
      fieldsToCheck({
        name: 'Depop',
        errorCode: 'form_refused',
        errorMessage:
          "Depop didn't take the listing: it marked the brand and the size as needing a fix, without saying why. Check the brand and the size in Listora, then tap Retry.",
      }),
    ).toEqual(['brand', 'size']);
    expect(
      fieldsToCheck({
        name: 'Depop',
        errorCode: 'validation_failed',
        errorMessage: "Depop didn't take the listing: Brand: This field is required",
      }),
    ).toEqual(['brand']);
  });

  it('names none for a field the shop emptied or kept changing: trying again is all there is', () => {
    for (const [errorCode, errorMessage] of [
      [
        'form_refused',
        'Depop emptied the description Listora filled in, so this listing is not on Depop.',
      ],
      [
        'form_not_kept',
        'Depop kept changing the category after Listora filled it in, so this listing is not on Depop.',
      ],
      ['max_attempts', "Depop didn't take the listing: it marked the brand as needing a fix"],
      [null, null],
    ] as const) {
      expect(fieldsToCheck({ name: 'Depop', errorCode, errorMessage })).toEqual([]);
    }
  });
});
