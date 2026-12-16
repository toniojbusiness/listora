import { describe, expect, it } from 'vitest';

import { IMPORT_MARKETPLACES } from './start.ts';
import { candidateWhy, WHY_MAX_LENGTH, type CandidateFacts } from './question-words.ts';

const asked: CandidateFacts = {
  reason: 'sku',
  marketplace: 'poshmark',
  soldListing: false,
  standing: 'free',
  readOnly: false,
};

describe('what a question says under each item', () => {
  it('says what points to an item that has no listing there, as before', () => {
    expect(candidateWhy(asked)).toBe('Its code line names this item');
    expect(candidateWhy({ ...asked, reason: 'photo_and_title' })).toBe(
      'A photo and the title look the same',
    );
    expect(candidateWhy({ ...asked, reason: 'photo' })).toBe('A photo looks the same');
    expect(candidateWhy({ ...asked, reason: 'title' })).toBe('The title is the same or nearly');
  });

  it('says that the item sold, and what choosing it does to the listing', () => {
    expect(candidateWhy({ ...asked, standing: 'sold' })).toBe(
      'Its code line names this item. It already sold. Choose it if this is the same garment, and Listora takes this listing down.',
    );
    // Listora changes nothing on a read-only account.
    expect(candidateWhy({ ...asked, standing: 'sold', readOnly: true })).toBe(
      'Its code line names this item. It already sold. Choose it if this is the same garment, and take this listing down yourself: Poshmark is read only.',
    );
  });

  it('says that the item is still listed there, or that its listing left the shop', () => {
    expect(candidateWhy({ ...asked, marketplace: 'depop', standing: 'listed_there' })).toBe(
      'Its code line names this item. It already has a Depop listing that is still up.',
    );
    expect(
      candidateWhy({ ...asked, marketplace: 'depop', reason: 'title', standing: 'unseen' }),
    ).toBe(
      "The title is the same or nearly. Listora is checking whether its Depop listing is gone, so it can't join this one yet.",
    );
  });

  it('names both codes when the listing and the item it looks like carry different ones', () => {
    expect(
      candidateWhy({
        ...asked,
        reason: 'photo_and_title',
        otherCode: { listing: 'TW203', item: 'JR203' },
      }),
    ).toBe('It looks the same, but its own listing says JR203, not TW203');
  });

  it('says that the listing sold, and what choosing the item records and takes down', () => {
    expect(candidateWhy({ ...asked, soldListing: true })).toBe(
      'Its code line names this item. This Poshmark listing sold. Choose it, and Listora records the sale on it and takes its other listings down.',
    );
    expect(candidateWhy({ ...asked, soldListing: true, readOnly: true })).toBe(
      'Its code line names this item. This Poshmark listing sold. Choose it, and Listora records the sale on it. Poshmark is read only, so end its other listings yourself.',
    );
  });

  it('says that she marked the listing as sold, and that choosing the item records no sale', () => {
    const marked = {
      ...asked,
      marketplace: 'depop',
      soldListing: true,
      soldElsewhere: true,
    } as const;
    expect(candidateWhy(marked)).toBe(
      'Its code line names this item. You marked this Depop listing as sold. Choose it if this is the same garment, and Listora asks you where it sold.',
    );
    expect(candidateWhy({ ...marked, standing: 'sold' })).toBe(
      'Its code line names this item. You marked this Depop listing as sold. It already sold. Choose it if this is the same garment.',
    );
    expect(candidateWhy({ ...marked, standing: 'listed_there' })).toBe(
      "Its code line names this item. You marked this Depop listing as sold. It has a Depop listing now, so tap Don't import if this is an earlier listing of it.",
    );
    // The same words on a read-only shop: nothing is changed there either way.
    expect(candidateWhy({ ...marked, readOnly: true })).toBe(candidateWhy(marked));
  });

  it('never says "iPhone", and fits what the contract takes, for every marketplace', () => {
    const reasons = ['sku', 'photo_and_title', 'photo', 'title'] as const;
    const standings = ['free', 'unseen', 'listed_there', 'sold'] as const;
    for (const marketplace of IMPORT_MARKETPLACES) {
      for (const reason of reasons) {
        for (const standing of standings) {
          for (const soldListing of [false, true]) {
            for (const readOnly of [false, true]) {
              for (const soldElsewhere of [false, true]) {
                const why = candidateWhy({
                  reason,
                  marketplace,
                  soldListing,
                  soldElsewhere,
                  standing,
                  readOnly,
                  // The longest codes there are.
                  otherCode: { listing: 'ABCD123456', item: 'WXYZ654321' },
                });
                expect(why.length).toBeLessThanOrEqual(WHY_MAX_LENGTH);
                expect(why).not.toMatch(/iphone/i);
              }
            }
          }
        }
      }
    }
  });
});
