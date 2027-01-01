import { describe, expect, it } from 'vitest';

import {
  LISTING_STATUSES,
  MARKETPLACES,
  OPERATION_KINDS,
  OPERATION_STATUSES,
  SUCCESS_EVIDENCE,
} from '@listora/db';

import {
  describeListingStatus,
  describeOperation,
  relistMode,
  type ListingStatusInput,
} from './status-display.ts';

function operation(
  overrides: Partial<NonNullable<ListingStatusInput['operation']>>,
): NonNullable<ListingStatusInput['operation']> {
  return {
    kind: 'end',
    status: 'succeeded',
    attempts: 1,
    errorMessage: null,
    successEvidence: 'read_back',
    ...overrides,
  };
}

describe('describeListingStatus', () => {
  it.each([
    [
      'a verified listing',
      { marketplace: 'ebay', listingStatus: 'active', operation: operation({ kind: 'create' }) },
      { tone: 'success', label: 'For sale (confirmed by eBay)' },
    ],
    [
      'a verified delist',
      { marketplace: 'ebay', listingStatus: 'ended', operation: operation({}) },
      { tone: 'success', label: 'Ended (confirmed by eBay)' },
    ],
    [
      'a listing marked sold after a sale elsewhere',
      {
        marketplace: 'depop',
        listingStatus: 'sold',
        operation: operation({ kind: 'mark_sold' }),
      },
      { tone: 'success', label: 'Marked sold (confirmed by Depop)' },
    ],
    [
      'a listing that sold there',
      { marketplace: 'ebay', listingStatus: 'sold', operation: operation({ kind: 'create' }) },
      { tone: 'success', label: 'Sold (confirmed by eBay)' },
    ],
    [
      'a delist waiting to retry',
      {
        marketplace: 'depop',
        listingStatus: 'active',
        operation: operation({
          status: 'retrying',
          attempts: 2,
          errorMessage: 'Depop is limiting requests right now.',
          successEvidence: null,
        }),
      },
      { tone: 'in_progress', label: 'Ending the listing...' },
    ],
    [
      'a failed delist',
      {
        marketplace: 'ebay',
        listingStatus: 'active',
        operation: operation({
          status: 'failed',
          errorMessage: 'eBay refused the change.',
          successEvidence: null,
        }),
      },
      {
        tone: 'failed',
        label: "Couldn't end the listing. Tap Retry.",
        detail: 'eBay refused the change.',
      },
    ],
    [
      'a delist the marketplace refused, which can still be retried',
      {
        marketplace: 'poshmark',
        listingStatus: 'active',
        operation: operation({
          status: 'failed',
          errorCode: 'validation_failed',
          errorMessage: "Poshmark: This listing can't be changed right now.",
          successEvidence: null,
        }),
      },
      {
        tone: 'failed',
        label: "Couldn't end the listing. Tap Retry.",
        detail: "Poshmark: This listing can't be changed right now.",
      },
    ],
    [
      'a listing whose content was refused, which only a fix gets past',
      {
        marketplace: 'ebay',
        listingStatus: 'draft',
        operation: operation({
          kind: 'create',
          status: 'failed',
          errorCode: 'validation_failed',
          errorMessage: 'eBay titles can be at most 80 characters. Fix it, then try again.',
          successEvidence: null,
        }),
      },
      {
        tone: 'failed',
        label: "Couldn't list it",
        detail: 'eBay titles can be at most 80 characters. Fix it, then try again.',
      },
    ],
    [
      'an unknown outcome being checked',
      {
        marketplace: 'ebay',
        listingStatus: 'active',
        operation: operation({
          status: 'verifying',
          errorMessage: "eBay didn't answer in time.",
          successEvidence: null,
        }),
      },
      { tone: 'checking', label: 'Checking...', detail: "eBay didn't answer in time." },
    ],
    [
      'an assisted delist waiting for the user',
      {
        marketplace: 'poshmark',
        listingStatus: 'active',
        operation: operation({ status: 'needs_user_action', successEvidence: null }),
      },
      { tone: 'action_needed', label: 'Your turn: end the listing on Poshmark' },
    ],
    [
      'an assisted delist the user confirmed',
      {
        marketplace: 'poshmark',
        listingStatus: 'ended',
        operation: operation({ successEvidence: 'user_confirmation' }),
      },
      {
        tone: 'success',
        label: 'Done (you confirmed)',
        detail: 'You ended the listing on Poshmark.',
      },
    ],
    [
      'an assisted listing the user confirmed',
      {
        marketplace: 'mercari',
        listingStatus: 'active',
        operation: operation({ kind: 'create', successEvidence: 'user_confirmation' }),
      },
      { tone: 'success', label: 'Done (you confirmed)', detail: 'You listed it on Mercari.' },
    ],
    [
      'a listing that was never published',
      { marketplace: 'ebay', listingStatus: 'draft', operation: null },
      { tone: 'neutral', label: 'Not listed' },
    ],
  ] as const)('shows %s', (_case, input, expected) => {
    expect(describeListingStatus(input)).toEqual(expected);
  });

  it("never shows the seller a retry's count or its last error: Listora is still on it", () => {
    expect(
      describeListingStatus({
        marketplace: 'ebay',
        listingStatus: 'active',
        operation: operation({
          kind: 'price',
          status: 'retrying',
          attempts: 2,
          errorMessage: 'eBay took too long to answer.',
          successEvidence: null,
        }),
      }),
    ).toEqual({ tone: 'in_progress', label: 'Changing the price...' });
  });

  it('says "confirmed by" only for a read-back, and "you confirmed" only for the user', () => {
    for (const marketplace of MARKETPLACES) {
      for (const listingStatus of LISTING_STATUSES) {
        for (const kind of OPERATION_KINDS) {
          for (const status of OPERATION_STATUSES) {
            for (const successEvidence of [...SUCCESS_EVIDENCE, null]) {
              const display = describeListingStatus({
                marketplace,
                listingStatus,
                operation: operation({ kind, status, successEvidence }),
              });
              const verified = status === 'succeeded' && successEvidence === 'read_back';
              const confirmedByUser =
                status === 'succeeded' && successEvidence === 'user_confirmation';
              const where = `${marketplace} ${listingStatus} ${kind} ${status} ${String(successEvidence)}`;
              expect(display.label.includes('confirmed by'), where).toBe(verified);
              expect(display.label.includes('you confirmed'), where).toBe(confirmedByUser);
              expect(display.tone === 'success', where).toBe(verified || confirmedByUser);
            }
          }
        }
      }
    }
  });

  it('never shows a listing without an operation as confirmed', () => {
    for (const listingStatus of LISTING_STATUSES) {
      const display = describeListingStatus({
        marketplace: 'ebay',
        listingStatus,
        operation: null,
      });
      expect(display.label).not.toMatch(/confirmed/);
      expect(display.tone).not.toBe('success');
    }
  });
});

describe('describeOperation', () => {
  it.each([
    ['create', 'Listed (confirmed by eBay)'],
    ['price', 'Price changed (confirmed by eBay)'],
    ['end', 'Ended (confirmed by eBay)'],
    ['relist', 'Back for sale (confirmed by eBay)'],
  ] as const)('names what a confirmed %s did, whatever the listing is now', (kind, label) => {
    expect(describeOperation({ marketplace: 'ebay', operation: operation({ kind }) })).toEqual({
      tone: 'success',
      label,
    });
  });

  it('shows unfinished and failed operations as the listing does', () => {
    const failed = operation({ status: 'failed', errorMessage: 'eBay refused it.' });
    expect(describeOperation({ marketplace: 'ebay', operation: failed })).toEqual({
      tone: 'failed',
      label: "Couldn't end the listing. Tap Retry.",
      detail: 'eBay refused it.',
    });
    expect(
      describeOperation({ marketplace: 'ebay', operation: operation({ status: 'canceled' }) }),
    ).toEqual({ tone: 'neutral', label: 'Canceled' });
  });

  it('says "confirmed by" only for a read-back, and "you confirmed" only for the user', () => {
    for (const kind of OPERATION_KINDS) {
      for (const status of OPERATION_STATUSES) {
        for (const successEvidence of [...SUCCESS_EVIDENCE, null]) {
          const display = describeOperation({
            marketplace: 'mercari',
            operation: operation({ kind, status, successEvidence }),
          });
          const verified = status === 'succeeded' && successEvidence === 'read_back';
          const confirmedByUser = status === 'succeeded' && successEvidence === 'user_confirmation';
          const where = `${kind} ${status} ${String(successEvidence)}`;
          expect(display.label.includes('confirmed by'), where).toBe(verified);
          expect(display.label.includes('you confirmed'), where).toBe(confirmedByUser);
          expect(display.tone === 'success', where).toBe(verified || confirmedByUser);
        }
      }
    }
  });

  it('asks the seller to open Listora for a step that waits on their iPhone, never that it is done', () => {
    const now = new Date('2026-10-26T12:00:00.000Z');
    const since = new Date(now.getTime() - 12 * 60_000);
    const waiting = (status: 'queued' | 'retrying' | 'verifying', running = false) =>
      describeListingStatus({
        marketplace: 'depop',
        listingStatus: 'active',
        operation: operation({ kind: 'end', status, phoneWait: { since, running } }),
        now,
      });
    expect(waiting('queued')).toEqual({
      tone: 'in_progress',
      label: 'Ending the listing... waiting for the Listora app',
      detail:
        'This runs in the Listora app where you linked Depop. Keep Listora open there and it finishes.',
    });
    expect(waiting('verifying').label).toBe('Checking... waiting for the Listora app');
    expect(waiting('retrying', true)).toEqual({
      tone: 'in_progress',
      label: 'Ending the listing in the Listora app...',
    });
    // A settled operation is shown as it is, whatever waited before.
    expect(
      describeListingStatus({
        marketplace: 'depop',
        listingStatus: 'ended',
        operation: operation({
          kind: 'end',
          status: 'succeeded',
          successEvidence: 'read_back',
          phoneWait: { since, running: false },
        }),
        now,
      }).label,
    ).toBe('Ended (confirmed by Depop)');
  });

  it('says a retry waits for its time, not for the iPhone, until it is due', () => {
    const now = new Date('2026-10-26T12:00:00.000Z');
    // Handed to the phone 12 minutes ago; its first attempt failed, and it is tried again later.
    const since = new Date(now.getTime() - 12 * 60_000);
    const retrying = (nextAttemptAt: Date) =>
      describeListingStatus({
        marketplace: 'depop',
        listingStatus: 'draft',
        operation: operation({
          kind: 'create',
          status: 'retrying',
          attempts: 1,
          errorMessage: 'Depop took too long to answer.',
          phoneWait: { since, running: false },
          nextAttemptAt,
        }),
        now,
      });
    // The app offers Try now; the attempt count and its time are the support views'.
    expect(retrying(new Date(now.getTime() + 3 * 60_000))).toEqual({
      tone: 'in_progress',
      label: 'Listing it...',
    });
    // Due and the phone hasn't taken it: it waits on the phone.
    expect(retrying(new Date(now.getTime() - 2 * 60_000)).label).toBe(
      'Listing it... waiting for the Listora app',
    );
  });

  it('says whether a relist brings the listing back or posts a new one', () => {
    const relisting = (
      marketplace: 'mercari' | 'vinted' | 'depop' | 'ebay',
      externalListingId: string | null,
    ) =>
      describeListingStatus({
        marketplace,
        listingStatus: 'ended',
        operation: operation({ kind: 'relist', status: 'running' }),
        relist: relistMode(marketplace, externalListingId, true),
      }).label;
    // Mercari activates the listing it ended; Poshmark puts it back for sale.
    expect(relisting('mercari', 'm123456789')).toBe('Putting it back for sale...');
    // Vinted unhides the listing its end hid.
    expect(relisting('vinted', '7400000001')).toBe('Putting it back for sale...');
    // A Depop relist posts a new listing, and so does one of a listing the marketplace removed.
    expect(relisting('depop', 'old-slug')).toBe('Posting it again as a new listing...');
    expect(relisting('mercari', null)).toBe('Posting it again as a new listing...');
    // eBay relists under a new id of its own.
    expect(relisting('ebay', '110012345678')).toBe('Putting it back for sale...');
  });

  it("says a listing in the marketplace's review is in its review, never listed, and a delist waits for it", () => {
    const reviewing = describeListingStatus({
      marketplace: 'vinted',
      listingStatus: 'publishing',
      operation: operation({
        kind: 'create',
        status: 'verifying',
        errorCode: 'in_review',
        errorMessage: "Vinted is reviewing the listing and hasn't put it up for sale yet.",
        successEvidence: null,
      }),
    });
    expect(reviewing).toEqual({
      tone: 'checking',
      label: "In Vinted's review",
      detail: "Vinted is reviewing the listing and hasn't put it up for sale yet.",
    });
    const delisting = describeListingStatus({
      marketplace: 'vinted',
      listingStatus: 'active',
      operation: operation({
        kind: 'end',
        status: 'retrying',
        errorCode: 'in_review',
        errorMessage: "Vinted: Vinted is reviewing this listing and won't let it be hidden.",
        successEvidence: null,
      }),
    });
    expect(delisting).toMatchObject({
      tone: 'in_progress',
      label: "Ending the listing... after Vinted's review",
    });
  });
});
