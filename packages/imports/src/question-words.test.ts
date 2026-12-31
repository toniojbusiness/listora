import { describe, expect, it } from 'vitest';

import { IMPORT_MARKETPLACES } from './start.ts';
import {
  answerReviewWhy,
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
      "This listing has this item's code. Tap it if this is the same garment. Nothing changes on Poshmark.",
    );
    expect(candidateWhy({ ...asked, reason: 'photo_and_title' })).toMatch(
      /^A photo and the title look the same\. Tap it if this is the same garment/,
    );
    expect(candidateWhy({ ...asked, reason: 'photo' })).toMatch(/^A photo looks the same\. /);
    expect(candidateWhy({ ...asked, reason: 'title' })).toMatch(
      /^The title is the same or nearly\. /,
    );
  });

  it('says that the item sold, that the listing stays for sale, and that a task asks her', () => {
    expect(candidateWhy({ ...asked, standing: 'sold' })).toBe(
      "This listing has this item's code. This item already sold. Tap it if it's the same garment. The listing stays for sale: a task asks whether to end it.",
    );
    // Listora changes nothing on a read-only account.
    expect(candidateWhy({ ...asked, standing: 'sold', readOnly: true })).toBe(
      "This listing has this item's code. This item already sold. Tap it if it's the same garment, then end this listing yourself: Poshmark is on Read only.",
    );
  });

  it('never says that an answer ends, hides, or takes a listing down', () => {
    const reasons = ['sku', 'photo_and_title', 'photo', 'title', 'near', 'post'] as const;
    const standings = ['free', 'unseen', 'listed_there', 'held', 'not_up', 'sold'] as const;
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

  it('says for an item she posted there herself, whose listing Listora holds without its id on the shop, that this may be that listing and that choosing the item makes no second one', () => {
    const held = candidateWhy({
      ...asked,
      marketplace: 'depop',
      reason: 'title',
      standing: 'held',
    });
    expect(held).toBe(
      'The title is the same or nearly. You posted this item on Depop yourself, and this may be that listing. Tap it if it is: no second listing is made. Nothing changes on Depop.',
    );
    // Never the words for an item with a listing of its own: they tell her not to choose it.
    expect(held).not.toMatch(/Don't import|already has/);
  });

  it('says for an item whose own post there did not go up that this may be the listing she posted herself, never that the item is listed there', () => {
    const notUp = { ...asked, marketplace: 'depop', standing: 'not_up' } as const;
    expect(candidateWhy({ ...notUp, reason: 'post' })).toBe(
      "This Depop listing came in after Listora's post of this item did not go up. Tap it if you posted it yourself and this is it: no second item is made. Nothing changes on Depop.",
    );
    // Asked for another reason: that reason, and the post.
    expect(candidateWhy(notUp)).toBe(
      "This listing has this item's code, and Listora's post of this item to Depop did not go up. Tap it if you posted it yourself and this is it: no second item is made. Nothing changes on Depop.",
    );
    expect(candidateWhy({ ...notUp, otherCode: { listing: 'TW034', item: 'TW033' } })).toBe(
      "It looks the same, but this item's listing says TW033 and this one TW034. Its Depop post did not go up. Tap it only if this is that garment.",
    );
    expect(candidateWhy({ ...notUp, reason: 'post' })).not.toMatch(/Don't import|already has/);
    // The reason alone, where the item stands otherwise.
    expect(candidateWhy({ ...asked, marketplace: 'depop', reason: 'post' })).toBe(
      "It came in after its post didn't go up. Tap it if this is the same garment. Nothing changes on Depop.",
    );
  });

  it('says that the item is still listed there, or that its listing left the shop', () => {
    expect(candidateWhy({ ...asked, marketplace: 'depop', standing: 'listed_there' })).toBe(
      "This listing has this item's code. But this item already has a Depop listing for sale. If this is a second listing of it, tap Don't import.",
    );
    expect(
      candidateWhy({ ...asked, marketplace: 'depop', reason: 'title', standing: 'unseen' }),
    ).toBe(
      "The title is the same or nearly. Listora is still checking whether this item's earlier Depop listing is gone. Answer this a little later.",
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
      "It looks the same, but this item's listing says JR203 and this one TW203. Tap it if this is the same garment. Nothing changes on Poshmark.",
    );
  });

  it('says that the listing sold, what choosing the item records, and that no other listing is ended', () => {
    expect(candidateWhy({ ...asked, soldListing: true })).toBe(
      "This listing has this item's code. This Poshmark listing sold. Tap it to record the sale on this item. No other listing is ended: a task asks you first.",
    );
    expect(candidateWhy({ ...asked, soldListing: true, readOnly: true })).toBe(
      "This listing has this item's code. This Poshmark listing sold. Tap it to record the sale on this item. Poshmark is set to Read only, so end its other listings yourself.",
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
      "This listing has this item's code. You marked this Depop listing as sold. Tap it if this is the same garment, and Listora asks you where it sold.",
    );
    expect(candidateWhy({ ...marked, standing: 'sold' })).toBe(
      "This listing has this item's code. You marked this Depop listing as sold. This item is sold in Listora too. Tap it if this is the same garment.",
    );
    expect(candidateWhy({ ...marked, standing: 'listed_there' })).toBe(
      "This listing has this item's code. You marked this Depop listing as sold. This item has a newer Depop listing. If this is an older listing of the same garment, tap Don't import.",
    );
    // The same words on a read-only shop: nothing is changed there either way.
    expect(candidateWhy({ ...marked, readOnly: true })).toBe(candidateWhy(marked));
  });

  it('never says "iPhone", and fits what the contract takes, for every marketplace', () => {
    const reasons = ['sku', 'photo_and_title', 'photo', 'title'] as const;
    const standings = ['free', 'unseen', 'listed_there', 'held', 'not_up', 'sold'] as const;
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
      'The title and a photo are close. Listora has this Poshmark listing as a separate item. Tap this one if they are one garment, and Listora makes them one item. Nothing changes on Poshmark.',
    );
    expect(doubleWhy({ ...double, reason: 'title' })).toMatch(
      /^The title is the same or nearly\. Listora has this Poshmark listing as a separate item\. Tap this one if they are one garment/,
    );
  });

  it('says for an item that sold that the listing stays for sale and a task asks her', () => {
    expect(doubleWhy({ ...double, standing: 'sold' })).toBe(
      'The title and a photo are close. This item already sold. Tap it if this Poshmark listing is the same garment. The listing stays for sale: a task asks whether to end it.',
    );
    expect(doubleWhy({ ...double, standing: 'sold', readOnly: true })).toBe(
      'The title and a photo are close. This item already sold. Tap it if this Poshmark listing is the same garment, then end the listing yourself: Poshmark is set to Read only.',
    );
  });

  it('asks once more about a pair she joined before, with what yes and no do', () => {
    expect(doubleWhy({ ...double, review: true })).toBe(
      "You said this Poshmark listing is this item. Tap it to keep them as one item. Tap It's a different item, and the listing gets its own item back. Nothing changes on Poshmark.",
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
      'The title and a photo are close. You marked this Depop listing as sold. This item sold too. Tap it if they are one garment, and Listora counts the sale once. Nothing changes on your shops.',
    );
    expect(doubleWhy({ ...double, marketplace: 'depop', soldListing: true })).toBe(
      'The title and a photo are close. You marked this Depop listing as sold. Tap it if they are one garment. Listora makes them one item and asks you where it sold.',
    );
  });

  it('says of two sold items why she is asked: two codes, a buyer there, and that a sale she entered stays, all within what the contract takes', () => {
    const sold = { ...double, soldListing: true, standing: 'sold' } as const;
    expect(doubleWhy({ ...sold, bought: true })).toBe(
      'The title and a photo are close. This Poshmark listing sold. This item sold too. Tap it if they are one garment, and Listora counts the sale once. Nothing changes on your shops.',
    );
    expect(doubleWhy({ ...sold, bought: true, saleEntered: true })).toMatch(
      /counts the sale once\. The sale you entered stays as it is\.$/,
    );
    // The longest codes, shop, and reason there are.
    const otherCode = { item: 'ABCD123456', listing: 'WXYZ654321' };
    expect(doubleWhy({ ...sold, otherCode })).toBe(
      'They look alike, but this item has ABCD123456 and the Poshmark listing you marked as sold WXYZ654321. Tap it if they are one garment, and Listora counts the sale once. Nothing changes on your shops.',
    );
    for (const reason of ['photo_and_title', 'photo', 'title', 'near'] as const) {
      for (const bought of [false, true]) {
        for (const saleEntered of [false, true]) {
          for (const codes of [{}, { otherCode }]) {
            const why = doubleWhy({ ...sold, reason, bought, saleEntered, ...codes });
            expect(why.length, why).toBeLessThanOrEqual(WHY_MAX_LENGTH);
          }
        }
      }
    }
  });

  it('asks once more about an answer about a listing alone, with what yes and no do', () => {
    for (const marketplace of IMPORT_MARKETPLACES) {
      for (const soldListing of [false, true]) {
        const why = answerReviewWhy({ marketplace, soldListing });
        expect(why.length, why).toBeLessThanOrEqual(WHY_MAX_LENGTH);
        expect(why).toContain(
          soldListing ? 'it becomes a sold item of its own' : 'it becomes an item of its own',
        );
      }
    }
  });

  it('says to keep them apart when the item has a listing there of its own', () => {
    expect(doubleWhy({ ...double, standing: 'listed_there' })).toBe(
      "The title and a photo are close. But this item has a Poshmark listing of its own, so tap It's a different item.",
    );
  });

  it('never says to keep them apart when the listing the item has there is one Listora holds without its id on the shop: the second copy may be that very listing', () => {
    for (const reason of ['sku', 'title', 'near'] as const) {
      const why = doubleWhy({ ...double, marketplace: 'depop', reason, standing: 'held' });
      expect(why).toMatch(
        /\. You posted this item on Depop yourself, and this may be that listing\. Tap it if it is, and Listora makes the two one item\. Nothing changes on Depop\.$/,
      );
      expect(why).not.toMatch(/different item|of its own/);
    }
    expect(doubleWhy({ ...double, marketplace: 'depop', standing: 'held' })).toBe(
      'The title and a photo are close. You posted this item on Depop yourself, and this may be that listing. Tap it if it is, and Listora makes the two one item. Nothing changes on Depop.',
    );
  });

  it('says for an item whose own post there did not go up that the second copy may be the listing she posted herself', () => {
    const why = doubleWhy({ ...double, marketplace: 'depop', reason: 'post', standing: 'not_up' });
    expect(why).toBe(
      "This Depop listing came in after Listora's post of this item did not go up. Tap it if you posted it yourself and this is it: they become one item. Nothing changes on Depop.",
    );
    expect(why).not.toMatch(/different item|of its own/);
  });

  it('fits the contract for every marketplace, reason, and standing, and never says iPhone', () => {
    for (const marketplace of IMPORT_MARKETPLACES) {
      for (const reason of ['sku', 'photo_and_title', 'photo', 'title', 'near', 'post'] as const) {
        for (const standing of [
          'free',
          'unseen',
          'listed_there',
          'held',
          'not_up',
          'sold',
        ] as const) {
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
