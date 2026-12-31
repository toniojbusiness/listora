import { DELIST_RESULT_STATES } from '@listora/auto-delist';
import { describe, expect, it } from 'vitest';

import {
  browserSessionDetail,
  browserSessionOutcome,
  dollars,
  duration,
  itemChangeTitle,
  operationEventMessage,
  operationEventOutcome,
  operationEventSource,
  operationTitle,
  orderDetail,
  orderPhotosDetail,
  removalDetail,
  removalOutcome,
  removalReason,
  removalTitle,
  soldElsewhereDetail,
  soldElsewhereTitle,
  saleCheckDetail,
  saleCheckTitle,
  saleDetectionWords,
} from './words.ts';

describe('activity words', () => {
  it('names each marketplace action as the seller would', () => {
    expect(operationTitle('end', 'auto_delist', 'depop')).toBe(
      'End the Depop listing after the sale',
    );
    expect(operationTitle('end', 'user', 'ebay')).toBe('End the eBay listing');
    expect(operationTitle('price', 'user', 'mercari')).toBe('Change the price on Mercari');
  });

  it('says why a listing was ended after a sale: the code that matched, else that it is the same item', () => {
    const match = { result: 'match', sold: 'JR044', listed: 'JR044' } as const;
    expect(removalReason(match)).toBe('It has the same code as what sold: JR044.');
    expect(removalReason({ result: 'missing', sold: null, listed: null })).toBe(
      'It is a listing of the item that sold.',
    );
    // Ended before Listora kept why.
    expect(removalReason(undefined)).toBeNull();
    const queued = { from_status: null, to_status: 'queued' as const, attempt: 0 };
    const garment = { joined: false, sku: match };
    expect(operationEventMessage({ ...queued, detail: { garment } }, 'depop')).toBe(
      'It has the same code as what sold: JR044.',
    );
    expect(operationEventMessage({ ...queued, detail: {} }, 'depop')).toBe('Queued.');
  });

  it('never calls a listing ended before its shop, or the seller, confirmed it', () => {
    expect(
      DELIST_RESULT_STATES.map((state) => [
        state,
        removalTitle(state, 'depop'),
        removalOutcome(state),
      ]),
    ).toEqual([
      ['pending', 'Ending it on Depop', 'in_progress'],
      ['verifying', 'Ending it on Depop', 'in_progress'],
      ['delisted', 'Ended on Depop', 'succeeded'],
      ['user_confirmed', 'You ended it on Depop', 'succeeded'],
      ['needs_user_action', 'Your turn: end it on Depop', 'waiting'],
      ['failed', "Couldn't end it on Depop", 'failed'],
      ['canceled', 'Not ended on Depop', 'waiting'],
    ]);
    expect(removalDetail({ item: 'Denim jacket', soldOn: 'ebay', reason: null })).toBe(
      'Denim jacket sold on eBay.',
    );
  });

  it('never makes a step look done unless it succeeded, and credits the seller', () => {
    expect(operationEventOutcome('succeeded')).toBe('succeeded');
    expect(operationEventOutcome('verifying')).toBe('in_progress');
    expect(operationEventOutcome('needs_user_action')).toBe('waiting');
    expect(
      operationEventSource({
        from_status: 'needs_user_action',
        to_status: 'succeeded',
        detail: { evidence: 'user_confirmation' },
      }),
    ).toBe('you');
    expect(operationEventSource({ from_status: 'failed', to_status: 'queued', detail: {} })).toBe(
      'you',
    );
    expect(
      operationEventSource({ from_status: 'running', to_status: 'succeeded', detail: {} }),
    ).toBe('listora');
  });

  it('says how a browser session ended: its time and steps, or where and why it stopped', () => {
    const run = { failed_step: null, error_code: null, steps: 4, durationMs: 12_340 };
    expect(browserSessionDetail({ ...run, outcome: 'succeeded' })).toBe(
      'Done in 12.3 s (4 steps).',
    );
    expect(
      browserSessionDetail({
        ...run,
        outcome: 'failed',
        failed_step: 'read the sold items',
        error_code: 'element_missing',
      }),
    ).toBe("Stopped at “read the sold items”: the page wasn't what Listora expected.");
    expect(browserSessionDetail({ ...run, outcome: null })).toBe('Running now.');
    expect(browserSessionOutcome('canceled')).toBe('info');
    expect(browserSessionOutcome('challenge')).toBe('failed');
  });

  it('says what a sale check saw, and that a history read changed nothing', () => {
    const check = {
      host: 'phone' as const,
      orders_seen: 1,
      new_orders: 0,
      error_message: null,
    };
    expect(
      saleCheckTitle({ kind: 'scheduled', outcome: 'succeeded', marketplace: 'mercari' }),
    ).toBe('Checked Mercari for sales');
    expect(saleCheckDetail({ ...check, kind: 'scheduled', outcome: 'succeeded' })).toBe(
      'Saw 1 sold order in the Listora app, none new.',
    );
    expect(saleCheckTitle({ kind: 'history', outcome: 'succeeded', marketplace: 'depop' })).toBe(
      'Read your Depop sold history',
    );
    expect(
      saleCheckDetail({ ...check, kind: 'history', outcome: 'succeeded', orders_seen: 11 }),
    ).toBe('Saw 11 sold orders in the Listora app. Nothing was changed.');
    expect(
      saleCheckDetail({
        ...check,
        kind: 'scheduled',
        outcome: 'failed',
        error_message: "Mercari's sold items page has changed, so Listora couldn't read it.",
      }),
    ).toBe("Mercari's sold items page has changed, so Listora couldn't read it.");
  });

  it('says how Listora learned of a sale', () => {
    expect(saleDetectionWords('poll', 'mercari')).toBe('Listora found it on Mercari.');
    expect(saleDetectionWords('webhook', 'ebay')).toBe('eBay told Listora about it.');
    expect(saleDetectionWords('history', 'depop')).toBe('Found in your Depop sales history.');
    expect(saleDetectionWords('manual', 'depop')).toBe('You marked it sold.');
    expect(orderDetail('ignored', null)).toContain('recorded already');
    // An order stored again for its sold items' photos never reads as a sale recorded.
    expect(orderPhotosDetail('processed', null)).toBe(
      "Its sold item got the sold listing's photos.",
    );
    expect(orderPhotosDetail('ignored', null)).toContain('none could be fetched');
    // A listing she marked as sold by hand is no order, and never reads as a sale recorded.
    expect(soldElsewhereTitle('depop')).toBe(
      'A Depop listing you marked as sold, seen by a sale check',
    );
    expect(soldElsewhereDetail('processed', null)).toBe(
      'Imported as sold, with no sale: Listora knows no price for it.',
    );
    expect(soldElsewhereDetail('ignored', 'Listora already has this listing.')).toBe(
      'Listora already has this listing.',
    );
    expect(soldElsewhereDetail(null, null)).toContain('your answer');
  });

  it('words item changes, and anything new from its action name', () => {
    expect(itemChangeTitle('item.sold', { marketplace: 'poshmark' })).toBe('Sold on Poshmark');
    expect(itemChangeTitle('item.sold_elsewhere', { marketplace: 'depop' })).toBe(
      'Marked as sold on Depop',
    );
    expect(itemChangeTitle('listing.linked', {})).toBe('Linked to an existing listing');
    expect(itemChangeTitle('item.price_tagged', {})).toBe('Item price tagged');
  });

  it('words a corrected figure of a sale with what it was and what it is now', () => {
    const corrected = (changes: Record<string, string | number | null>) =>
      itemChangeTitle('item.sale_corrected', { saleId: 'sale-1', ...changes });
    expect(corrected({ figure: 'sale_price', was: 4500, is: 4200 })).toBe(
      'You changed what it sold for from $45.00 to $42.00',
    );
    expect(corrected({ figure: 'shipping_charged', was: 0, is: 599 })).toBe(
      'You changed the shipping the buyer paid from $0.00 to $5.99',
    );
    expect(corrected({ figure: 'fees', was: 194, is: 210 })).toBe(
      'You changed the fees from $1.94 to $2.10',
    );
    // A label cost never recorded before is set, not changed.
    expect(corrected({ figure: 'shipping_cost', was: null, is: 525 })).toBe(
      'You set the label cost to $5.25',
    );
    expect(
      corrected({
        figure: 'sold_at',
        was: '2026-12-04T02:00:00.000Z',
        is: '2026-12-06T02:00:00.000Z',
        wasDay: '2026-12-03',
        isDay: '2026-12-05',
      }),
    ).toBe('You changed the day it sold from Dec 3, 2026 to Dec 5, 2026');
    expect(corrected({ figure: 'marketplace', was: 'depop', is: 'poshmark' })).toBe(
      'You changed where it sold from Depop to Poshmark',
    );
    // A figure this build does not know is still said, without its values.
    expect(corrected({ figure: 'tax', was: 1, is: 2 })).toBe('You corrected the sale');
  });

  it('formats money and times', () => {
    expect(dollars(4500)).toBe('$45.00');
    expect(dollars(5)).toBe('$0.05');
    expect(duration(850)).toBe('850 ms');
    expect(duration(12_340)).toBe('12.3 s');
    expect(duration(125_000)).toBe('2 min 5 s');
  });
});
