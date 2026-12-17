import { describe, expect, it } from 'vitest';

import { internalNameProblems, sellerWordProblems } from './seller-words.ts';

describe('the words the seller reads', () => {
  it('takes a sentence in everyday words', () => {
    expect(
      sellerWordProblems(
        'This item is still for sale on Poshmark. Hiding it in Listora will not touch Poshmark.',
      ),
    ).toEqual([]);
    expect(sellerWordProblems('Listora is signed out of eBay. Link eBay again.')).toEqual([]);
    expect(sellerWordProblems('3 new items, 2 need your answer')).toEqual([]);
  });

  it('names each word of the trade, with what to say instead', () => {
    expect(
      sellerWordProblems(
        'This item is live on a marketplace. End its listings before archiving it.',
      ),
    ).toEqual([
      'says "marketplace": say the shop\'s name, or "shop"',
      'says "archive" without saying what it does: it hides the item in Listora',
    ]);
    for (const [sentence, word] of [
      ['Delist it on Depop now.', 'Delist'],
      ['Relist it on Depop.', 'Relist'],
      ['The operation failed.', 'operation'],
      ["Couldn't sync Poshmark.", 'sync'],
      ['The SKU is taken.', 'SKU'],
      ['Reconnect Poshmark.', 'Reconnect'],
      ['Your session ended.', 'session'],
      ['The price is invalid.', 'invalid'],
      ['Listora will retry shortly.', 'retry'],
      ['It is in the queue.', 'queue'],
      ['Please wait.', 'Please'],
      ['Check your items, then try again later.', 'try again later'],
      ['Some fields need another look.', 'fields'],
    ] as const) {
      expect(sellerWordProblems(sentence).join('\n'), sentence).toContain(`says "${word}"`);
    }
  });

  it('lets a sentence say "archive" when it says what that does', () => {
    expect(
      sellerWordProblems('Tap Archive to hide it in Listora. Nothing changes on Poshmark.'),
    ).toEqual([]);
  });

  it("takes the names of the app's buttons and screens, only where the sentence points at them", () => {
    expect(sellerWordProblems('Open the item and tap Retry.')).toEqual([]);
    expect(sellerWordProblems('Tap Sync now to check again, or open Marketplaces.')).toEqual([]);
    expect(sellerWordProblems('Turn off Read only for Depop in Link accounts.')).toEqual([]);
    expect(sellerWordProblems('Retry in a moment.')).toEqual(['says "Retry": say "try again"']);
    expect(sellerWordProblems('Your marketplaces are up to date.')).not.toEqual([]);
  });

  it('never shows an internal name, a shouted word or an unfilled placeholder', () => {
    expect(sellerWordProblems('This task is invalid_state_transition.')).toContain(
      'shows the internal name "invalid_state_transition"',
    );
    expect(sellerWordProblems('The clientCode is taken.')).toContain(
      'shows the internal name "clientCode"',
    );
    expect(sellerWordProblems('STOP and read this.')).toContain('shouts "STOP"');
    expect(sellerWordProblems('Listed on {name}.')).toContain('leaves a placeholder unfilled');
    expect(sellerWordProblems('Listed on eBay for $12 USD, as a JPEG.')).toEqual([]);
  });

  it('says "iPhone" only next to "iPad": the device may be either', () => {
    expect(sellerWordProblems('Open Listora on your iPhone.')).toEqual([
      'says "iPhone": the device may be an iPad, so say "the Listora app"',
    ]);
    expect(sellerWordProblems('Open Listora on your iPad or iPhone.')).toEqual([]);
  });

  it('finds what a filled-in part put into a finished sentence, and leaves her own words alone', () => {
    expect(internalNameProblems('This item is sold_pending_delist, so it stays.')).toEqual([
      'shows the internal name "sold_pending_delist"',
    ]);
    expect(internalNameProblems('JR001 already has a Depop listing that is for sale.')).toEqual([]);
    // A word the list rules out is the source test's to find: this looks only for internal names.
    expect(internalNameProblems('Reconnect eBay.')).toEqual([]);
  });
});
