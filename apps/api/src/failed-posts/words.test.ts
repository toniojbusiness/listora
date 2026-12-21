/** The sentences beside a listing that did not go through, held to the seller's words. */
import { sellerWordProblems } from '@listora/shared';
import { describe, expect, it } from 'vitest';

import {
  alsoChangesNote,
  cannotChangeNote,
  failedPostTitle,
  failureSentence,
  whereToCheck,
} from './words.ts';

const MARKED =
  "Depop didn't take the listing: it marked the brand as needing a fix, without saying why. Check the brand in Listora, then tap Retry.";

const failure = (over: Partial<Parameters<typeof whereToCheck>[0]> = {}) => ({
  marketplace: 'depop' as const,
  kind: 'create' as const,
  status: 'failed',
  errorCode: 'form_refused',
  errorMessage: MARKED,
  ...over,
});

describe('where to check a field a failure names', () => {
  it("says where, after the failure's own sentence, for a field the item's Edit screen changes", () => {
    expect(whereToCheck(failure())).toBe("To change the brand, tap Edit on the item's screen.");
    expect(failureSentence(failure())).toBe(
      `${MARKED} To change the brand, tap Edit on the item's screen.`,
    );
    expect(
      whereToCheck(
        failure({
          errorMessage:
            "Depop didn't take the listing: it marked the size, the brand and the photos as needing a fix, without saying why.",
        }),
      ),
    ).toBe("To change the size, the brand and the photos, tap Edit on the item's screen.");
  });

  it("says nothing of the listing's own text, which no screen changes after a listing that did not go through", () => {
    const description = failure({
      errorMessage:
        "Depop didn't take the listing: it marked the description as needing a fix, without saying why. Check the description in Listora, then tap Retry.",
    });
    expect(whereToCheck(description)).toBeNull();
    expect(failureSentence(description)).toBe(description.errorMessage);
    // Of two fields, only the one she can change is named.
    expect(
      whereToCheck(
        failure({
          errorMessage:
            "Depop didn't take the listing: it marked the description and the brand as needing a fix, without saying why.",
        }),
      ),
    ).toBe("To change the brand, tap Edit on the item's screen.");
  });

  it('leaves every other sentence exactly as it is', () => {
    const untouched = [
      failure({
        errorCode: 'form_not_kept',
        errorMessage:
          'Depop kept changing the brand after Listora filled it in, so this listing is not on Depop. Tap Retry to try again.',
      }),
      failure({
        errorMessage:
          'Depop emptied the brand Listora filled in, so this listing is not on Depop. Tap Retry to try again.',
      }),
      failure({
        errorCode: 'max_attempts',
        errorMessage: 'Listora tried 7 times and it did not go through. Tap Retry.',
      }),
      // Not a listing that failed: a price change, a listing still being tried, one that went through.
      failure({ kind: 'price' }),
      failure({ status: 'retrying' }),
      failure({ status: 'succeeded' }),
      failure({ errorMessage: null }),
    ];
    for (const each of untouched) {
      expect(whereToCheck(each)).toBeNull();
      expect(failureSentence(each)).toBe(each.errorMessage);
    }
  });
});

describe('the sentences of a failed listing', () => {
  it("says what happened in the badge's own words", () => {
    expect(failedPostTitle('create', 'depop')).toBe("Couldn't list it on Depop");
    expect(failedPostTitle('relist', 'poshmark')).toBe("Couldn't put it back for sale on Poshmark");
  });

  it('says what a change to the item means on her other shop, and nothing when it is on none', () => {
    expect(alsoChangesNote([])).toBeUndefined();
    expect(alsoChangesNote([{ marketplace: 'poshmark', forSale: true }])).toBe(
      'This changes the item itself, for every shop. Its listing on Poshmark is already for sale and stays as it is there.',
    );
    expect(alsoChangesNote([{ marketplace: 'poshmark', forSale: false }])).toBe(
      'This changes the item itself, for every shop. Its listing on Poshmark is sent with the change.',
    );
    expect(
      alsoChangesNote([
        { marketplace: 'poshmark', forSale: true },
        { marketplace: 'ebay', forSale: false },
        { marketplace: 'mercari', forSale: false },
      ]),
    ).toBe(
      'This changes the item itself, for every shop. Its listing on Poshmark is already for sale and stays as it is there. Its listing on eBay and Mercari is sent with the change.',
    );
  });

  it("keeps every sentence to the seller's words", () => {
    const sentences = [
      failedPostTitle('create', 'depop'),
      failedPostTitle('relist', 'depop'),
      cannotChangeNote('depop'),
      whereToCheck(failure()) ?? '',
      alsoChangesNote([
        { marketplace: 'poshmark', forSale: true },
        { marketplace: 'ebay', forSale: false },
      ]) ?? '',
    ];
    for (const sentence of sentences) {
      expect(sellerWordProblems(sentence), sentence).toEqual([]);
    }
  });
});
