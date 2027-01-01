import { describe, expect, it } from 'vitest';

import { describeConnection } from './status-display.ts';
import type { ConnectionRow } from './store.ts';

const NOW = new Date('2026-10-24T12:00:00.000Z');
const DAY = 86_400_000;

function row(overrides: Partial<ConnectionRow> = {}): ConnectionRow {
  return {
    id: '0199a1f0-0000-7000-8000-00000000c001',
    account_id: '0199a1f0-0000-7000-8000-00000000a001',
    marketplace: 'ebay',
    mode: 'api',
    external_user_id: 'u1',
    display_name: 'listora_seller',
    token_ciphertext: Buffer.from('sealed'),
    access_expires_at: new Date(NOW.getTime() + 3_600_000),
    refresh_expires_at: new Date(NOW.getTime() + 400 * DAY),
    scopes: [],
    status: 'connected',
    last_ok_at: NOW,
    last_error: null,
    last_error_code: null,
    last_error_at: null,
    granted_at: new Date(NOW.getTime() - 10 * DAY),
    orders_polled_through: null,
    credential_version: 0,
    last_checked_at: NOW,
    check_requested_at: null,
    runs_on: 'cloud',
    phone_device_id: null,
    read_only: false,
    read_only_carried: false,
    reads_asked_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

const describeEbay = (connection: ConnectionRow | undefined, canConnect = true) =>
  describeConnection({
    marketplace: 'ebay',
    row: connection,
    defaultMode: 'api',
    canConnect,
    now: NOW,
  });

describe('describeConnection', () => {
  it('offers to connect an API marketplace with no connection', () => {
    expect(describeEbay(undefined)).toEqual({
      marketplace: 'ebay',
      mode: 'api',
      status: 'not_connected',
      statusDisplay: {
        tone: 'neutral',
        label: 'Not linked',
        detail:
          'Link eBay so Listora can list, update, and end your listings there for you, and check each change with eBay.',
      },
      actions: ['connect'],
    });
  });

  it('says "coming soon" and offers nothing when this environment cannot connect', () => {
    expect(describeEbay(undefined, false)).toMatchObject({
      status: 'not_connected',
      statusDisplay: { label: 'Coming soon', detail: "Listora can't link eBay yet." },
      actions: [],
    });
  });

  it('shows assisted marketplaces as not linked, never as connected', () => {
    expect(
      describeConnection({
        marketplace: 'poshmark',
        row: undefined,
        defaultMode: 'assisted',
        canConnect: false,
        now: NOW,
      }),
    ).toMatchObject({
      mode: 'assisted',
      status: 'not_connected',
      statusDisplay: {
        tone: 'neutral',
        label: 'Not linked',
        detail:
          "Listora gets each Poshmark listing and change ready, and you finish it in the Poshmark app, then tell Listora it's done.",
      },
      actions: [],
    });
  });

  it('shows a working connection as connected, with its seller and dates', () => {
    expect(describeEbay(row())).toMatchObject({
      status: 'connected',
      statusDisplay: {
        tone: 'success',
        label: 'Linked',
        detail: 'Signed in as listora_seller.',
      },
      actions: [],
      displayName: 'listora_seller',
      connectedAt: new Date(NOW.getTime() - 10 * DAY),
      grantExpiresAt: new Date(NOW.getTime() + 400 * DAY),
      lastOkAt: NOW,
      lastCheckedAt: NOW,
    });
  });

  it('warns 30 days before the grant expires and offers to reconnect', () => {
    const expiresAt = new Date(NOW.getTime() + 30 * DAY);
    expect(describeEbay(row({ refresh_expires_at: expiresAt }))).toMatchObject({
      status: 'connected',
      statusDisplay: {
        tone: 'action_needed',
        label: 'Link again within 30 days',
        detail:
          'eBay signs Listora out on November 23, 2026. Link eBay again before then, so Listora can keep checking your sales and updating your listings.',
      },
      actions: ['reconnect'],
    });
    expect(
      describeEbay(row({ refresh_expires_at: new Date(NOW.getTime() + 31 * DAY) })).statusDisplay
        .label,
    ).toBe('Linked');
    expect(
      describeEbay(row({ refresh_expires_at: new Date(NOW.getTime() + 3_600_000) })).statusDisplay
        .label,
    ).toBe('Link again within 1 day');
  });

  it('shows a degraded connection as a problem Listora keeps checking', () => {
    expect(
      describeEbay(
        row({
          status: 'degraded',
          last_error: 'eBay had a problem. Try again soon.',
          last_error_code: 'marketplace_error',
          last_error_at: NOW,
        }),
      ),
    ).toMatchObject({
      status: 'degraded',
      statusDisplay: {
        tone: 'checking',
        label: "Can't reach it right now",
        detail: 'eBay had a problem. Try again soon. Listora keeps checking.',
      },
      actions: ['check', 'reconnect'],
      attention: 'connection_problem',
      lastIssue: { code: 'marketplace_error', message: 'eBay had a problem. Try again soon.' },
    });
  });

  it('shows a check the seller asked for as Checking until the worker finishes it', () => {
    const degraded = {
      status: 'degraded' as const,
      last_error: 'eBay had a problem. Try again soon.',
      last_error_code: 'marketplace_error',
      last_error_at: NOW,
      last_checked_at: new Date(NOW.getTime() - 60_000),
    };
    expect(
      describeEbay(row({ ...degraded, check_requested_at: new Date(NOW.getTime() - 1_000) })),
    ).toMatchObject({
      status: 'degraded',
      statusDisplay: {
        tone: 'checking',
        label: 'Checking...',
        detail: 'Listora is checking that it can still get into eBay.',
      },
      actions: [],
      attention: 'connection_problem',
    });
    // Finished: the result shows again.
    expect(
      describeEbay(row({ ...degraded, check_requested_at: new Date(NOW.getTime() - 120_000) }))
        .statusDisplay.label,
    ).toBe("Can't reach it right now");
    // Never finished (the job was lost): after 10 minutes it stops saying Checking.
    expect(
      describeEbay(
        row({
          ...degraded,
          last_checked_at: null,
          check_requested_at: new Date(NOW.getTime() - 11 * 60_000),
        }),
      ).statusDisplay.label,
    ).toBe("Can't reach it right now");
    // Only a connection that holds its grant is checked.
    expect(
      describeEbay(
        row({
          status: 'reauth_required',
          last_error: 'Reconnect eBay.',
          last_error_code: 'grant_revoked',
          last_error_at: NOW,
          check_requested_at: NOW,
        }),
      ).statusDisplay.label,
    ).toBe('Signed out');
  });

  it('warns 30 days before a Depop grant (one year) ends, and not before', () => {
    const depop = (daysLeft: number) =>
      describeConnection({
        marketplace: 'depop',
        row: row({
          marketplace: 'depop',
          granted_at: new Date(NOW.getTime() - (365 - daysLeft) * DAY),
          refresh_expires_at: new Date(NOW.getTime() + daysLeft * DAY),
        }),
        defaultMode: 'api',
        canConnect: true,
        now: NOW,
      });
    expect(depop(30)).toMatchObject({
      status: 'connected',
      statusDisplay: {
        tone: 'action_needed',
        label: 'Link again within 30 days',
        detail:
          'Depop signs Listora out on November 23, 2026. Link Depop again before then, so Listora can keep checking your sales and updating your listings.',
      },
      actions: ['reconnect'],
      attention: 'expiring',
    });
    expect(depop(31)).toMatchObject({
      statusDisplay: { tone: 'success', label: 'Linked' },
      actions: [],
    });
    expect(depop(31).attention).toBeUndefined();
    expect(depop(0)).toMatchObject({ status: 'reauth_required', attention: 'reconnect' });
  });

  it('asks to reconnect when reauthorization is required or the grant expired', () => {
    expect(
      describeEbay(
        row({
          status: 'reauth_required',
          last_error: 'eBay no longer accepts it.',
          last_error_code: 'grant_revoked',
          last_error_at: NOW,
        }),
      ),
    ).toMatchObject({
      status: 'reauth_required',
      statusDisplay: {
        tone: 'action_needed',
        label: 'Signed out',
        detail: 'eBay no longer accepts it.',
      },
      actions: ['reconnect'],
    });
    expect(describeEbay(row({ refresh_expires_at: NOW }))).toMatchObject({
      status: 'reauth_required',
      statusDisplay: {
        label: 'Signed out',
        detail:
          "Listora is signed out of eBay, so it can't check your sales or update your listings there. Link eBay again.",
      },
    });
  });

  it('shows a revoked connection as access removed', () => {
    expect(
      describeEbay(
        row({
          status: 'revoked',
          token_ciphertext: null,
          last_error: 'You removed Listora.',
          last_error_code: 'revoked_by_seller',
          last_error_at: NOW,
        }),
      ),
    ).toMatchObject({
      status: 'revoked',
      statusDisplay: {
        tone: 'action_needed',
        label: 'Signed out',
        detail: 'You removed Listora.',
      },
      actions: ['reconnect'],
    });
  });
});
