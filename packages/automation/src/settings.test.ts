import { describe, expect, it } from 'vitest';

import { DEPOP_PACING, DEPOP_READ_ONLY_PACING } from './depop/site.ts';
import {
  callPacing,
  changeLimits,
  DEFAULT_LIMITS,
  DEFAULT_PACING,
  LIST_PAGE_GAP_FLOOR,
  LIST_READ,
  listReadFor,
  PACING_FLOOR,
  READ_ONLY_PACING,
  READING_LIMITS,
  READS_PER_STEP,
  stepPacingAllowanceMs,
} from './profiles.ts';
import { AutomationConfigError, loadAutomationSettings } from './settings.ts';
import {
  VINTED_LIMITS,
  VINTED_PACING,
  VINTED_READ_GAP_MS,
  VINTED_READ_ONLY_PACING,
  VINTED_READ_PACING,
  VINTED_READS_PER_CALL,
} from './vinted/site.ts';

const HOUR = 3_600_000;
/**
 * Depop's pages keep the pause they had while each was a session (5 to 20 seconds); Poshmark's
 * went from 2 to 4 seconds to `LIST_READ`'s 4 to 8.
 */
const DEPOP_LIST_READ = { ...LIST_READ, pageGapMs: [5_000, 20_000] };

describe('loadAutomationSettings', () => {
  it('has careful defaults: polite pacing, modest limits, a sale check every 12 hours', () => {
    const settings = loadAutomationSettings({});
    expect(settings).toMatchObject({
      stepTimeoutMs: 30_000,
      callTimeoutMs: 300_000,
      saleChecks: {
        defaultIntervalMs: 12 * HOUR,
        minIntervalMs: 2 * HOUR,
        maxIntervalMs: 24 * HOUR,
        alertAfterFailures: 2,
        overdueMs: 6 * HOUR,
      },
      readAlerts: { alertAfterFailures: 3, noSuccessMs: 24 * HOUR },
      fakeSiteUrl: undefined,
      fakePoshmarkUrl: undefined,
      fakeMercariSiteUrl: undefined,
      fakeDepopSiteUrl: undefined,
      fakeVintedSiteUrl: undefined,
    });
    for (const profile of Object.values(settings.profiles)) {
      // Depop's own pace is quicker, still a person's (depop/site.ts); Vinted's slower and with
      // fewer runs, while it has no live run behind it (vinted/site.ts).
      // Depop and Poshmark have twice the runs, for reading (`READING_LIMITS`), and read a
      // seller's whole list as one visit.
      const own = {
        depop: [DEPOP_PACING, DEPOP_READ_ONLY_PACING, READING_LIMITS, DEPOP_LIST_READ],
        poshmark: [DEFAULT_PACING, READ_ONLY_PACING, READING_LIMITS, LIST_READ],
        vinted: [VINTED_PACING, VINTED_READ_ONLY_PACING, VINTED_LIMITS, null],
      } as const;
      const [pacing, readOnlyPacing, limits, listRead] =
        profile.marketplace === 'depop' ||
        profile.marketplace === 'poshmark' ||
        profile.marketplace === 'vinted'
          ? own[profile.marketplace]
          : [DEFAULT_PACING, READ_ONLY_PACING, DEFAULT_LIMITS, null];
      expect(profile.pacing).toEqual(pacing);
      expect(profile.readOnlyPacing).toEqual(readOnlyPacing);
      // The changes are always spelled out: as many as the runs unless the marketplace has fewer.
      const changes = changeLimits(limits);
      expect(profile.limits).toEqual({
        runsPerHour: limits.runsPerHour,
        runsPerDay: limits.runsPerDay,
        changesPerHour: changes.runsPerHour,
        changesPerDay: changes.runsPerDay,
      });
      expect(profile.listRead).toEqual(listRead);
    }
    // The raise is for reading: a seller's shop is changed no more often than before it.
    expect(READING_LIMITS).toEqual({
      runsPerHour: 60,
      runsPerDay: 400,
      changesPerHour: 30,
      changesPerDay: 200,
    });
    expect(changeLimits(READING_LIMITS)).toEqual(DEFAULT_LIMITS);
    expect(changeLimits(DEFAULT_LIMITS)).toEqual(DEFAULT_LIMITS);
    expect(settings.profiles.poshmark.origins).toContain('https://poshmark.com');
  });

  it('paces like a practiced seller by default: the floor before each action, never faster', () => {
    for (const pacing of [DEFAULT_PACING, DEPOP_PACING]) {
      for (const kind of ['actionDelayMs', 'keystrokeDelayMs', 'sessionGapMs'] as const) {
        expect(pacing[kind][0]).toBeGreaterThanOrEqual(PACING_FLOOR[kind][0]);
      }
      // The captain's call (2026-10-28): 0.3 s before each action.
      expect(pacing.actionDelayMs).toEqual(PACING_FLOOR.actionDelayMs);
    }
    // A few seconds between sessions.
    expect(DEFAULT_PACING.sessionGapMs[1]).toBeLessThanOrEqual(5_000);
  });

  it('keeps the earlier, gentler pace for read-only connections, whatever PACE_MS says', () => {
    // The pace each marketplace's reads had before the faster default.
    expect(READ_ONLY_PACING.actionDelayMs).toEqual([450, 1100]);
    expect(DEPOP_READ_ONLY_PACING.actionDelayMs).toEqual([300, 800]);
    const settings = loadAutomationSettings({ AUTOMATION_DEPOP_PACE_MS: '300-300' });
    expect(settings.profiles.depop.readOnlyPacing).toEqual(DEPOP_READ_ONLY_PACING);
    for (const profile of Object.values(settings.profiles)) {
      const [min, max] = profile.readOnlyPacing.actionDelayMs;
      expect(min).toBeGreaterThanOrEqual(profile.pacing.actionDelayMs[0]);
      expect(max).toBeGreaterThan(profile.pacing.actionDelayMs[1]);
    }
  });

  it("reads a seller's Vinted at least 30 seconds a page read, read only or not, and no other marketplace so", () => {
    const { profiles } = loadAutomationSettings({});
    // The owner's rule (2026-11-05): at least 30 seconds between page reads on Vinted.
    expect(VINTED_READ_GAP_MS).toBe(30_000);
    expect(profiles.vinted.readPacing).toEqual(VINTED_READ_PACING);
    expect(VINTED_READ_PACING.actionDelayMs[0]).toBe(VINTED_READ_GAP_MS);
    for (const readOnly of [false, true]) {
      // Every read call, on a connection Listora may change and on one it only reads.
      const pacing = callPacing(profiles.vinted, { readOnly, write: false });
      expect(pacing.actionDelayMs[0]).toBeGreaterThanOrEqual(VINTED_READ_GAP_MS);
      // A step's time allows for the wait before each of its reads.
      expect(stepPacingAllowanceMs(profiles.vinted, pacing)).toBe(
        READS_PER_STEP * VINTED_READ_PACING.actionDelayMs[1],
      );
    }
    // A write (Test mode only) keeps Vinted's own pace: its form could not be filled otherwise.
    const write = callPacing(profiles.vinted, { readOnly: false, write: true });
    expect(write).toEqual(VINTED_PACING);
    expect(stepPacingAllowanceMs(profiles.vinted, write)).toBe(0);
    // A call's page reads at the slowest pace fit well inside a call's five minutes.
    expect(VINTED_READS_PER_CALL * VINTED_READ_PACING.actionDelayMs[1]).toBeLessThan(240_000);
    // The other marketplaces read as before.
    for (const marketplace of ['poshmark', 'mercari', 'depop', 'ebay'] as const) {
      const profile = profiles[marketplace];
      expect(profile.readPacing).toBeUndefined();
      expect(profile.stopsAtAnyCheck).toBeUndefined();
      expect(callPacing(profile, { readOnly: false, write: false })).toBe(profile.pacing);
      expect(callPacing(profile, { readOnly: true, write: false })).toBe(profile.readOnlyPacing);
      expect(stepPacingAllowanceMs(profile, profile.pacing)).toBe(0);
    }
    expect(profiles.vinted.stopsAtAnyCheck).toBe(true);
  });

  it("only ever slows Vinted's read pace on vinted.com; its local stand-in may be read quickly", () => {
    // Slower is fine.
    expect(
      loadAutomationSettings({ AUTOMATION_VINTED_READ_PACE_MS: '45000-60000' }).profiles.vinted
        .readPacing?.actionDelayMs,
    ).toEqual([45_000, 60_000]);
    // Faster than the rule is refused, whatever the general pace is set to.
    for (const pace of ['300-300', '29999-40000', '0-0']) {
      let error: unknown;
      try {
        loadAutomationSettings({
          AUTOMATION_VINTED_READ_PACE_MS: pace,
          AUTOMATION_VINTED_PACE_MS: '300-300',
        });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(AutomationConfigError);
      expect((error as AutomationConfigError).issues).toEqual([
        'AUTOMATION_VINTED_READ_PACE_MS must be min-max milliseconds, from 30000 up to 120000',
      ]);
    }
    // `AUTOMATION_VINTED_PACE_MS` alone never touches the read pace.
    expect(
      loadAutomationSettings({ AUTOMATION_VINTED_PACE_MS: '300-300' }).profiles.vinted.readPacing,
    ).toEqual(VINTED_READ_PACING);
    // The fake Vinted site (local development and tests) may be read at the floor.
    const local = loadAutomationSettings({
      FAKE_VINTED_SITE_URL: 'http://127.0.0.1:4010',
      AUTOMATION_VINTED_READ_PACE_MS: '300-300',
    }).profiles.vinted;
    expect(local.readPacing?.actionDelayMs).toEqual([300, 300]);
    expect(local.origins).toEqual(['http://127.0.0.1:4010']);
    // And keeps the real pace when nothing says otherwise.
    expect(
      loadAutomationSettings({ FAKE_VINTED_SITE_URL: 'http://127.0.0.1:4010' }).profiles.vinted
        .readPacing,
    ).toEqual(VINTED_READ_PACING);
  });

  it('sets pacing and limits per marketplace', () => {
    const settings = loadAutomationSettings({
      AUTOMATION_POSHMARK_PACE_MS: '1500-4000',
      AUTOMATION_POSHMARK_SESSION_GAP_MS: '10000-30000',
      AUTOMATION_POSHMARK_RUNS_PER_HOUR: '10',
      AUTOMATION_MERCARI_RUNS_PER_DAY: '50',
      SALE_CHECK_DEFAULT_HOURS: '8',
      SALE_CHECK_MIN_HOURS: '1.5',
      SALE_CHECK_ALERT_FAILURES: '3',
      SALE_CHECK_OVERDUE_HOURS: '12',
      READ_ALERT_FAILURES: '5',
      READ_ALERT_NO_SUCCESS_HOURS: '12',
    });
    expect(settings.profiles.poshmark.pacing.actionDelayMs).toEqual([1500, 4000]);
    expect(settings.profiles.poshmark.pacing.sessionGapMs).toEqual([10_000, 30_000]);
    // The changes follow a lower run limit down: never more changes than runs.
    expect(settings.profiles.poshmark.limits).toEqual({
      runsPerHour: 10,
      runsPerDay: 400,
      changesPerHour: 10,
      changesPerDay: 200,
    });
    expect(settings.profiles.mercari.limits).toEqual({
      runsPerHour: 30,
      runsPerDay: 50,
      changesPerHour: 30,
      changesPerDay: 50,
    });
    expect(settings.profiles.depop.pacing).toEqual(DEPOP_PACING);
    expect(settings.saleChecks).toMatchObject({
      defaultIntervalMs: 8 * HOUR,
      minIntervalMs: 1.5 * HOUR,
      alertAfterFailures: 3,
      overdueMs: 12 * HOUR,
    });
    expect(settings.readAlerts).toEqual({ alertAfterFailures: 5, noSuccessMs: 12 * HOUR });
  });

  it("sets the changes among a marketplace's runs, and the pause between the pages of a list read", () => {
    const settings = loadAutomationSettings({
      AUTOMATION_DEPOP_RUNS_PER_HOUR: '120',
      AUTOMATION_DEPOP_CHANGES_PER_HOUR: '90',
      AUTOMATION_DEPOP_CHANGES_PER_DAY: '50',
      AUTOMATION_DEPOP_LIST_PAGE_GAP_MS: '2000-3000',
      // A marketplace whose runs are raised keeps the changes it had, as Depop's own are kept.
      AUTOMATION_MERCARI_RUNS_PER_HOUR: '120',
      AUTOMATION_POSHMARK_RUNS_PER_HOUR: '120',
      // Each page of Mercari's list is a run of its own: it has no pause between pages to set.
      AUTOMATION_MERCARI_LIST_PAGE_GAP_MS: '2000-3000',
    });
    expect(settings.profiles.depop.limits).toEqual({
      runsPerHour: 120,
      runsPerDay: 400,
      changesPerHour: 90,
      changesPerDay: 50,
    });
    expect(settings.profiles.depop.listRead).toEqual({ ...LIST_READ, pageGapMs: [2_000, 3_000] });
    expect(loadAutomationSettings({}).profiles.depop.listRead).toEqual(DEPOP_LIST_READ);
    expect(settings.profiles.poshmark.limits).toMatchObject({
      runsPerHour: 120,
      changesPerHour: 30,
    });
    expect(settings.profiles.poshmark.listRead).toEqual(LIST_READ);
    expect(settings.profiles.mercari.limits).toMatchObject({
      runsPerHour: 120,
      changesPerHour: 120,
    });
    expect(settings.profiles.mercari.listRead).toBeNull();
    expect(LIST_READ.pageGapMs[0]).toBeGreaterThanOrEqual(LIST_PAGE_GAP_FLOOR[0]);
    // Never closer together than the marketplace's sessions: no list is paged faster than before.
    expect(listReadFor(DEPOP_PACING).pageGapMs).toEqual(DEPOP_PACING.sessionGapMs);
    expect(listReadFor(DEFAULT_PACING).pageGapMs).toEqual(LIST_READ.pageGapMs);
    expect(listReadFor({ ...DEFAULT_PACING, sessionGapMs: [6_000, 7_000] }).pageGapMs).toEqual([
      6_000, 8_000,
    ]);
  });

  it('refuses more changes than runs, and pages of a list closer together than the floor', () => {
    let error: unknown;
    try {
      loadAutomationSettings({
        AUTOMATION_DEPOP_CHANGES_PER_HOUR: '61',
        AUTOMATION_DEPOP_LIST_PAGE_GAP_MS: '500-900',
        AUTOMATION_POSHMARK_RUNS_PER_DAY: '100',
        AUTOMATION_POSHMARK_CHANGES_PER_DAY: '101',
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AutomationConfigError);
    expect((error as AutomationConfigError).issues).toEqual([
      'AUTOMATION_POSHMARK_CHANGES_PER_DAY must be an integer from 1 to 100',
      'AUTOMATION_DEPOP_CHANGES_PER_HOUR must be an integer from 1 to 60',
      'AUTOMATION_DEPOP_LIST_PAGE_GAP_MS must be min-max milliseconds, from 2000 up to 60000',
    ]);
  });

  it('refuses anything faster than the pacing floor or above the limit ceiling', () => {
    let error: unknown;
    try {
      loadAutomationSettings({
        AUTOMATION_DEPOP_PACE_MS: '0-10',
        AUTOMATION_DEPOP_SESSION_GAP_MS: '0-0',
        AUTOMATION_DEPOP_RUNS_PER_HOUR: '5000',
        AUTOMATION_MERCARI_RUNS_PER_DAY: '0',
        SALE_CHECK_MIN_HOURS: '0.1',
        SALE_CHECK_MAX_HOURS: '6',
        SALE_CHECK_ALERT_FAILURES: '0',
        READ_ALERT_FAILURES: '21',
        READ_ALERT_NO_SUCCESS_HOURS: '0',
        AUTOMATION_STEP_TIMEOUT_MS: '20000',
        AUTOMATION_CALL_TIMEOUT_MS: '15000',
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AutomationConfigError);
    expect((error as AutomationConfigError).issues).toEqual([
      'AUTOMATION_CALL_TIMEOUT_MS must be at least AUTOMATION_STEP_TIMEOUT_MS',
      'AUTOMATION_MERCARI_RUNS_PER_DAY must be an integer from 1 to 1000',
      'AUTOMATION_DEPOP_PACE_MS must be min-max milliseconds, from 300 up to 60000',
      'AUTOMATION_DEPOP_SESSION_GAP_MS must be min-max milliseconds, from 2000 up to 600000',
      'AUTOMATION_DEPOP_RUNS_PER_HOUR must be an integer from 1 to 120',
      'SALE_CHECK_MIN_HOURS must be a number of hours from 1 to 72',
      'SALE_CHECK_ALERT_FAILURES must be an integer from 1 to 10',
      'SALE_CHECK_MIN_HOURS, SALE_CHECK_DEFAULT_HOURS, and SALE_CHECK_MAX_HOURS must be in increasing order',
      'READ_ALERT_FAILURES must be an integer from 1 to 20',
      'READ_ALERT_NO_SUCCESS_HOURS must be a number of hours from 1 to 72',
    ]);
  });

  it('keeps the marketplaces that refuse the cloud off it, unless configured back', () => {
    const defaults = loadAutomationSettings({});
    expect(defaults.profiles.poshmark).toMatchObject({ runsOn: 'phone', cloudAllowed: false });
    expect(defaults.profiles.mercari).toMatchObject({ runsOn: 'phone', cloudAllowed: false });
    expect(defaults.profiles.depop).toMatchObject({ runsOn: 'phone', cloudAllowed: false });
    expect(defaults.profiles.ebay).toMatchObject({ runsOn: 'cloud', cloudAllowed: true });

    const reopened = loadAutomationSettings({
      AUTOMATION_DEPOP_CLOUD_ALLOWED: 'true',
      AUTOMATION_DEPOP_RUNS_ON: 'cloud',
    });
    expect(reopened.profiles.depop).toMatchObject({ runsOn: 'cloud', cloudAllowed: true });
  });

  it('refuses a cloud default for a marketplace the cloud is not allowed for', () => {
    expect(() =>
      loadAutomationSettings({
        AUTOMATION_MERCARI_RUNS_ON: 'cloud',
        AUTOMATION_EBAY_CLOUD_ALLOWED: 'yes',
      }),
    ).toThrow(
      expect.objectContaining({
        issues: [
          'AUTOMATION_MERCARI_RUNS_ON can be cloud only when AUTOMATION_MERCARI_CLOUD_ALLOWED is true',
          'AUTOMATION_EBAY_CLOUD_ALLOWED must be true or false',
        ],
      }),
    );
  });

  it('points every automated marketplace at the fake site, local only', () => {
    const settings = loadAutomationSettings({ FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400' });
    expect(settings.fakeSiteUrl).toBe('http://127.0.0.1:4400');
    expect(settings.profiles.mercari).toMatchObject({
      origins: ['http://127.0.0.1:4400'],
      cookieDomains: ['127.0.0.1'],
      loginUrl: 'http://127.0.0.1:4400/login/',
    });
    expect(() =>
      loadAutomationSettings({ FAKE_AUTOMATION_SITE_URL: 'https://poshmark.com' }),
    ).toThrow('FAKE_AUTOMATION_SITE_URL');
  });

  it('points Poshmark at the fake Poshmark ahead of the fake site, local only', () => {
    const settings = loadAutomationSettings({
      FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400',
      FAKE_POSHMARK_URL: 'http://127.0.0.1:4500',
    });
    expect(settings.fakePoshmarkUrl).toBe('http://127.0.0.1:4500');
    expect(settings.profiles.poshmark.origins).toEqual(['http://127.0.0.1:4500']);
    expect(settings.profiles.mercari.origins).toEqual(['http://127.0.0.1:4400']);
    // Without its own fake, Poshmark stands in on the fake site in development.
    expect(
      loadAutomationSettings({ FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400' }).profiles
        .poshmark.origins,
    ).toEqual(['http://127.0.0.1:4400']);
    expect(() => loadAutomationSettings({ FAKE_POSHMARK_URL: 'https://poshmark.com' })).toThrow(
      'FAKE_POSHMARK_URL',
    );
  });

  it('points Mercari at the fake Mercari site, which wins over the fake site, local only', () => {
    const settings = loadAutomationSettings({
      FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400',
      FAKE_MERCARI_SITE_URL: 'http://127.0.0.1:4600',
    });
    expect(settings.fakeMercariSiteUrl).toBe('http://127.0.0.1:4600');
    expect(settings.profiles.mercari.origins).toEqual(['http://127.0.0.1:4600']);
    expect(settings.profiles.poshmark.origins).toEqual(['http://127.0.0.1:4400']);
    expect(loadAutomationSettings({}).profiles.mercari.origins).toEqual([
      'https://www.mercari.com',
      'https://mercari.com',
    ]);
    expect(() =>
      loadAutomationSettings({ FAKE_MERCARI_SITE_URL: 'https://www.mercari.com' }),
    ).toThrow('FAKE_MERCARI_SITE_URL');
  });

  it('points Depop at the fake Depop site, which wins over the fake site, local only', () => {
    const settings = loadAutomationSettings({
      FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400',
      FAKE_DEPOP_SITE_URL: 'http://127.0.0.1:4700',
    });
    expect(settings.fakeDepopSiteUrl).toBe('http://127.0.0.1:4700');
    expect(settings.profiles.depop.origins).toEqual(['http://127.0.0.1:4700']);
    expect(settings.profiles.mercari.origins).toEqual(['http://127.0.0.1:4400']);
    expect(loadAutomationSettings({}).profiles.depop).toMatchObject({
      origins: ['https://www.depop.com', 'https://depop.com'],
      cookieDomains: ['depop.com'],
    });
    expect(() => loadAutomationSettings({ FAKE_DEPOP_SITE_URL: 'https://www.depop.com' })).toThrow(
      'FAKE_DEPOP_SITE_URL',
    );
  });

  it('points eBay at the fake eBay site, which wins over the fake site, local only', () => {
    const settings = loadAutomationSettings({
      FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400',
      FAKE_EBAY_SITE_URL: 'http://127.0.0.1:4800',
    });
    expect(settings.fakeEbaySiteUrl).toBe('http://127.0.0.1:4800');
    expect(settings.profiles.ebay).toMatchObject({
      origins: ['http://127.0.0.1:4800'],
      cookieDomains: ['127.0.0.1'],
      // eBay's own sign-in path, on the stand-in.
      loginUrl: 'http://127.0.0.1:4800/signin/',
    });
    expect(settings.profiles.depop.origins).toEqual(['http://127.0.0.1:4400']);
    expect(
      loadAutomationSettings({ FAKE_AUTOMATION_SITE_URL: 'http://127.0.0.1:4400' }).profiles.ebay
        .loginUrl,
    ).toBe('http://127.0.0.1:4400/signin/');
    expect(loadAutomationSettings({}).profiles.ebay).toMatchObject({
      origins: ['https://www.ebay.com', 'https://ebay.com', 'https://signin.ebay.com'],
      cookieDomains: ['ebay.com'],
      loginUrl: 'https://signin.ebay.com/signin/',
    });
    expect(() => loadAutomationSettings({ FAKE_EBAY_SITE_URL: 'https://www.ebay.com' })).toThrow(
      'FAKE_EBAY_SITE_URL',
    );
  });
});
