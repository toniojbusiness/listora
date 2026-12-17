import { describe, expect, it } from 'vitest';

import { IMPORT_MARKETPLACES } from './start.ts';
import {
  candidateWhy,
  doubleWhy,
  WHY_MAX_LENGTH,
  type CandidateFacts,
  type DoubleFacts,
} from './question-words.ts';

const asked: CandidateFacts = {
  reason: 'sku',
  marketplace: 'poshmark',
  soldListing: false,
  standing: 'free',
  readOnly: false,
};

describe('what a question says under each item', () => {
  it('says what points to an item that has no listing there, what yes does, and that the shop is left alone', () => {
    expect(candidateWhy(asked)).toBe(
      'Its code line names this item. Choose it if this is the same garment: the listing joins it. Nothing changes on Poshmark.',
    );
    expect(candidateWhy({ ...asked, reason: 'photo_and_title' })).toMatch(
      /^A photo and the title look the same\. Choose it if this is the same garment/,
    );
    expect(candidateWhy({ ...asked, reason: 'photo' })).toMatch(/^A photo looks the same\. /);
    expect(candidateWhy({ ...asked, reason: 'title' })).toMatch(
      /^The title is the same or nearly\. /,
    );
  });

  it('says that the item sold, that the listing stays for sale, and that a task asks her', () => {
    expect(candidateWhy({ ...asked, standing: 'sold' })).toBe(
      'Its code line names this item. It already sold. Choose it if this is the same garment. The listing stays for sale: a task asks you whether to end it.',
    );
    // Listora changes nothing on a read-only account.
    expect(candidateWhy({ ...asked, standing: 'sold', readOnly: true })).toBe(
      'Its code line names this item. It already sold. Choose it if this is the same garment, and end this listing yourself: Poshmark is read only.',
    );
  });

  it('never says that an answer ends, hides, or takes a listing down', () => {
    const reasons = ['sku', 'photo_and_title', 'photo', 'title', 'near'] as const;
    const standings = ['free', 'unseen', 'listed_there', 'sold'] as const;
    for (const reason of reasons) {
      for (const standing of standings) {
        for (const soldListing of [false, true]) {
          for (const soldElsewhere of [false, true]) {
            const facts = { ...asked, reason, standing, soldListing, soldElsewhere };
            for (const why of [
              candidateWhy(facts),
              doubleWhy({ ...facts, review: false }),
              doubleWhy({ ...facts, review: true }),
            ]) {
              expect(why).not.toMatch(/takes? .*down|Listora ends|Listora hides|delist/i);
            }
          }
        }
      }
    }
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
    ).toBe(
      'It looks the same, but its own listing says JR203, not TW203. Choose it if this is the same garment: the listing joins it. Nothing changes on Poshmark.',
    );
  });

  it('says that the listing sold, what choosing the item records, and that no other listing is ended', () => {
    expect(candidateWhy({ ...asked, soldListing: true })).toBe(
      'Its code line names this item. This Poshmark listing sold. Choose it, and Listora records the sale on it. It ends no other listing: a task asks you first.',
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

describe('what a question about a second copy says under the item she had first', () => {
  const double: DoubleFacts = {
    reason: 'near',
    marketplace: 'poshmark',
    soldListing: false,
    standing: 'free',
    readOnly: false,
  };

  it('says that choosing it makes them one item, and that the listing stays for sale', () => {
    expect(doubleWhy(double)).toBe(
      'The title and a photo are close. Choose it if they are one garment: Listora makes them one item, and this listing stays for sale on Poshmark.',
    );
    expect(doubleWhy({ ...double, reason: 'title' })).toMatch(
      /^The title is the same or nearly\. Choose it if they are one garment/,
    );
  });

  it('says for an item that sold that the listing stays for sale and a task asks her', () => {
    expect(doubleWhy({ ...double, standing: 'sold' })).toBe(
      'The title and a photo are close. It already sold. Choose it if this Poshmark listing is the same garment. It stays for sale: a task asks you whether to end it.',
    );
    expect(doubleWhy({ ...double, standing: 'sold', readOnly: true })).toBe(
      'The title and a photo are close. It already sold. Choose it if this Poshmark listing is the same garment, and end the listing yourself: Poshmark is read only.',
    );
  });

  it('asks once more about a pair she joined before, with what yes and no do', () => {
    expect(doubleWhy({ ...double, review: true })).toBe(
      "You said this Poshmark listing is this item. Choose it to keep them as one item. Tap It's a different item, and the listing gets its own item back. Nothing changes on Poshmark.",
    );
    // The same words whatever the item's standing: neither answer touches the shop.
    expect(doubleWhy({ ...double, review: true, standing: 'sold', soldListing: true })).toBe(
      doubleWhy({ ...double, review: true }),
    );
  });

  it('says what a listing she marked as sold becomes', () => {
    expect(
      doubleWhy({ ...double, marketplace: 'depop', soldListing: true, standing: 'sold' }),
    ).toBe(
      'The title and a photo are close. You marked this Depop listing as sold. This item sold too. Choose it if they are one garment: Listora counts it once. Nothing changes on your shops.',
    );
    expect(doubleWhy({ ...double, marketplace: 'depop', soldListing: true })).toBe(
      'The title and a photo are close. You marked this Depop listing as sold. Choose it if they are one garment: Listora makes them one item and asks you where it sold.',
    );
  });

  it('says to keep them apart when the item has a listing there of its own', () => {
    expect(doubleWhy({ ...double, standing: 'listed_there' })).toBe(
      "The title and a photo are close. It has a Poshmark listing of its own, so tap It's a different item.",
    );
  });

  it('fits the contract for every marketplace, reason, and standing, and never says iPhone', () => {
    for (const marketplace of IMPORT_MARKETPLACES) {
      for (const reason of ['sku', 'photo_and_title', 'photo', 'title', 'near'] as const) {
        for (const standing of ['free', 'unseen', 'listed_there', 'sold'] as const) {
          for (const soldListing of [false, true]) {
            for (const readOnly of [false, true]) {
              for (const review of [false, true]) {
                const why = doubleWhy({
                  reason,
                  marketplace,
                  soldListing,
                  standing,
                  readOnly,
                  review,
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
