/**
 * Browser automation settings from the environment (see `.env.example`), read once at startup
 * by the worker and the browser runner. Pacing and run limits can be set per marketplace, but
 * never faster than `PACING_FLOOR` or above `LIMITS_CEILING`: a setting beyond them is refused,
 * so no configuration makes automation hurried. Errors name the bad key, never its value.
 */
import type { ExecutionLocation } from '@listora/db';

import type { ReadAlertSettings } from './read-health/health.ts';

import {
  AUTOMATED_MARKETPLACES,
  automationProfile,
  LIMITS_CEILING,
  LIST_PAGE_GAP_FLOOR,
  PACING_FLOOR,
  standInProfile,
  type AutomatedMarketplace,
  type AutomationProfile,
  type DelayRange,
} from './profiles.ts';

export interface SaleCheckSettings {
  /** How often a seller without enough sales history is checked. */
  readonly defaultIntervalMs: number;
  /** The adapted interval stays within these. */
  readonly minIntervalMs: number;
  readonly maxIntervalMs: number;
  /** This many failed checks in a row make a connection's sale checks `failing`. */
  readonly alertAfterFailures: number;
  /** A check this long past due without running makes them `overdue`. */
  readonly overdueMs: number;
}

export interface AutomationSettings {
  /** Each script step's time unless the step sets its own. */
  readonly stepTimeoutMs: number;
  /** The engine's deadline for one automated call (a whole script) in the runner. */
  readonly callTimeoutMs: number;
  readonly profiles: Readonly<Record<AutomatedMarketplace, AutomationProfile>>;
  readonly saleChecks: SaleCheckSettings;
  /** When a failing background read emails the owner (docs/features/read-health.md). */
  readonly readAlerts: ReadAlertSettings;
  /**
   * Development and tests only: the fake marketplace site that stands in for each automated
   * marketplace without a fake of its own, whose automation connections then run against it.
   */
  readonly fakeSiteUrl: string | undefined;
  /**
   * Development and tests only: the fake Poshmark, which the Poshmark automation adapter then
   * drives instead of poshmark.com (it takes precedence over `fakeSiteUrl` for Poshmark).
   */
  readonly fakePoshmarkUrl: string | undefined;
  /**
   * Development and tests only: the fake Mercari site (`npm run dev:fake-mercari`), which the
   * Mercari automation adapter then drives instead of mercari.com (it takes precedence over
   * `fakeSiteUrl` for Mercari).
   */
  readonly fakeMercariSiteUrl: string | undefined;
  /**
   * Development and tests only: the fake Depop site (`npm run dev:fake-depop-site`), which the
   * Depop automation adapter then drives instead of depop.com (it takes precedence over
   * `fakeSiteUrl` for Depop).
   */
  readonly fakeDepopSiteUrl: string | undefined;
  /**
   * Development and tests only: the fake eBay site (`npm run dev:fake-ebay-site`), which the
   * eBay automation adapter then drives instead of ebay.com (it takes precedence over
   * `fakeSiteUrl` for eBay).
   */
  readonly fakeEbaySiteUrl: string | undefined;
  /**
   * Development and tests only: the fake Vinted site (`npm run dev:fake-vinted-site`), which the
   * Vinted automation adapter then drives instead of vinted.com (it takes precedence over
   * `fakeSiteUrl` for Vinted).
   */
  readonly fakeVintedSiteUrl: string | undefined;
}

export class AutomationConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid browser automation configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'AutomationConfigError';
    this.issues = issues;
  }
}

const HOUR_MS = 3_600_000;
/** A check more often than this is more than a person refreshing their sales page. */
const MIN_SALE_CHECK_HOURS = 1;
const MAX_SALE_CHECK_HOURS = 72;

export function loadAutomationSettings(env: NodeJS.ProcessEnv = process.env): AutomationSettings {
  const issues: string[] = [];
  const stepTimeoutMs = integer(issues, env, 'AUTOMATION_STEP_TIMEOUT_MS', 30_000, 1_000, 120_000);
  const callTimeoutMs = integer(
    issues,
    env,
    'AUTOMATION_CALL_TIMEOUT_MS',
    300_000,
    10_000,
    900_000,
  );
  if (callTimeoutMs < stepTimeoutMs) {
    issues.push('AUTOMATION_CALL_TIMEOUT_MS must be at least AUTOMATION_STEP_TIMEOUT_MS');
  }

  const fakeSiteUrl = localUrl(issues, env, 'FAKE_AUTOMATION_SITE_URL');
  const fakePoshmarkUrl = localUrl(issues, env, 'FAKE_POSHMARK_URL');
  const fakeMercariSiteUrl = localUrl(issues, env, 'FAKE_MERCARI_SITE_URL');
  const fakeDepopSiteUrl = localUrl(issues, env, 'FAKE_DEPOP_SITE_URL');
  const fakeEbaySiteUrl = localUrl(issues, env, 'FAKE_EBAY_SITE_URL');
  const fakeVintedSiteUrl = localUrl(issues, env, 'FAKE_VINTED_SITE_URL');

  const profiles = Object.fromEntries(
    AUTOMATED_MARKETPLACES.map((marketplace) => {
      const prefix = `AUTOMATION_${marketplace.toUpperCase()}`;
      const base = automationProfile(marketplace);
      const actionDelayMs = delayRange(
        issues,
        env,
        `${prefix}_PACE_MS`,
        base.pacing.actionDelayMs,
        PACING_FLOOR.actionDelayMs[0],
        60_000,
      );
      const sessionGapMs = delayRange(
        issues,
        env,
        `${prefix}_SESSION_GAP_MS`,
        base.pacing.sessionGapMs,
        PACING_FLOOR.sessionGapMs[0],
        600_000,
      );
      const runsPerHour = integer(
        issues,
        env,
        `${prefix}_RUNS_PER_HOUR`,
        base.limits.runsPerHour,
        1,
        LIMITS_CEILING.runsPerHour,
      );
      const runsPerDay = integer(
        issues,
        env,
        `${prefix}_RUNS_PER_DAY`,
        base.limits.runsPerDay,
        1,
        LIMITS_CEILING.runsPerDay,
      );
      // The changes to the seller's shop among those runs, never more than the runs: as many
      // as the runs, or the marketplace's own fewer where its runs were raised for reading.
      const changesPerHour = integer(
        issues,
        env,
        `${prefix}_CHANGES_PER_HOUR`,
        Math.min(base.limits.changesPerHour ?? runsPerHour, runsPerHour),
        1,
        runsPerHour,
      );
      const changesPerDay = integer(
        issues,
        env,
        `${prefix}_CHANGES_PER_DAY`,
        Math.min(base.limits.changesPerDay ?? runsPerDay, runsPerDay),
        1,
        runsPerDay,
      );
      // Only where a read of the listings is one visit: elsewhere each page is a session, and
      // the pause between sessions is its pause.
      const listRead =
        base.listRead === null
          ? null
          : {
              ...base.listRead,
              pageGapMs: delayRange(
                issues,
                env,
                `${prefix}_LIST_PAGE_GAP_MS`,
                base.listRead.pageGapMs,
                LIST_PAGE_GAP_FLOOR[0],
                60_000,
              ),
            };
      const runsOn = location(issues, env, `${prefix}_RUNS_ON`, base.runsOn);
      const cloudAllowed = flag(issues, env, `${prefix}_CLOUD_ALLOWED`, base.cloudAllowed);
      if (runsOn === 'cloud' && !cloudAllowed) {
        issues.push(`${prefix}_RUNS_ON can be cloud only when ${prefix}_CLOUD_ALLOWED is true`);
      }
      // In development, a marketplace's stand-in replaces its real site, never the reverse.
      const ownFake = {
        poshmark: fakePoshmarkUrl,
        mercari: fakeMercariSiteUrl,
        depop: fakeDepopSiteUrl,
        ebay: fakeEbaySiteUrl,
        vinted: fakeVintedSiteUrl,
      }[marketplace];
      const standIn = ownFake ?? fakeSiteUrl;
      // A marketplace's read pace can only be slowed on its own site: the least time between
      // two page reads there is a rule (Vinted's 30 seconds), not a default. Its local
      // stand-in may be read at any pace down to the floor, so development and tests need not
      // wait half a minute per read.
      const readPacing =
        base.readPacing === undefined
          ? undefined
          : {
              ...base.readPacing,
              actionDelayMs: delayRange(
                issues,
                env,
                `${prefix}_READ_PACE_MS`,
                base.readPacing.actionDelayMs,
                standIn === undefined
                  ? base.readPacing.actionDelayMs[0]
                  : PACING_FLOOR.actionDelayMs[0],
                120_000,
              ),
            };
      const profile: AutomationProfile = {
        ...base,
        pacing: { ...base.pacing, actionDelayMs, sessionGapMs },
        ...(readPacing === undefined ? {} : { readPacing }),
        limits: { runsPerHour, runsPerDay, changesPerHour, changesPerDay },
        listRead,
        runsOn,
        cloudAllowed,
      };
      return [marketplace, standIn === undefined ? profile : standInProfile(profile, standIn)];
    }),
  ) as Record<AutomatedMarketplace, AutomationProfile>;

  const hours = (key: string, fallback: number): number =>
    decimal(issues, env, key, fallback, MIN_SALE_CHECK_HOURS, MAX_SALE_CHECK_HOURS) * HOUR_MS;
  const saleChecks = {
    defaultIntervalMs: hours('SALE_CHECK_DEFAULT_HOURS', 12),
    minIntervalMs: hours('SALE_CHECK_MIN_HOURS', 2),
    maxIntervalMs: hours('SALE_CHECK_MAX_HOURS', 24),
    alertAfterFailures: integer(issues, env, 'SALE_CHECK_ALERT_FAILURES', 2, 1, 10),
    overdueMs: hours('SALE_CHECK_OVERDUE_HOURS', 6),
  };
  if (
    saleChecks.minIntervalMs > saleChecks.defaultIntervalMs ||
    saleChecks.defaultIntervalMs > saleChecks.maxIntervalMs
  ) {
    issues.push(
      'SALE_CHECK_MIN_HOURS, SALE_CHECK_DEFAULT_HOURS, and SALE_CHECK_MAX_HOURS must be in increasing order',
    );
  }

  const readAlerts = {
    alertAfterFailures: integer(issues, env, 'READ_ALERT_FAILURES', 3, 1, 20),
    noSuccessMs: hours('READ_ALERT_NO_SUCCESS_HOURS', 24),
  };

  if (issues.length > 0) throw new AutomationConfigError(issues);
  return {
    stepTimeoutMs,
    callTimeoutMs,
    profiles,
    saleChecks,
    readAlerts,
    fakeSiteUrl,
    fakePoshmarkUrl,
    fakeMercariSiteUrl,
    fakeDepopSiteUrl,
    fakeEbaySiteUrl,
    fakeVintedSiteUrl,
  };
}

/** A local development server's URL, `http://127.0.0.1:<port>`; unset or empty is `undefined`. */
function localUrl(issues: string[], env: NodeJS.ProcessEnv, key: string): string | undefined {
  const raw = env[key];
  if (raw === undefined || raw === '') return undefined;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(raw)) {
    issues.push(`${key} must be http://127.0.0.1:<port> or http://localhost:<port>`);
  }
  return raw;
}

function integer(
  issues: string[],
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) {
    issues.push(`${key} must be an integer from ${String(min)} to ${String(max)}`);
    return fallback;
  }
  return value;
}

function decimal(
  issues: string[],
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || value < min || value > max) {
    issues.push(`${key} must be a number of hours from ${String(min)} to ${String(max)}`);
    return fallback;
  }
  return value;
}

/** `min-max` in milliseconds, from `floor` up to `ceiling`. */
function delayRange(
  issues: string[],
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: DelayRange,
  floor: number,
  ceiling: number,
): DelayRange {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const match = /^(\d+)-(\d+)$/.exec(raw);
  const min = Number(match?.[1]);
  const max = Number(match?.[2]);
  if (match === null || min > max || min < floor || max > ceiling) {
    issues.push(
      `${key} must be min-max milliseconds, from ${String(floor)} up to ${String(ceiling)}`,
    );
    return fallback;
  }
  return [min, max];
}

/** `cloud` or `phone` (unset: the marketplace's own default). */
function location(
  issues: string[],
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: ExecutionLocation,
): ExecutionLocation {
  const raw = env[key]?.trim() ?? '';
  if (raw === '') return fallback;
  if (raw === 'cloud' || raw === 'phone') return raw;
  issues.push(`${key} must be cloud or phone`);
  return fallback;
}

/** `true` or `false` (unset: `fallback`). */
function flag(issues: string[], env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = env[key]?.trim() ?? '';
  if (raw === '') return fallback;
  if (raw === 'true' || raw === 'false') return raw === 'true';
  issues.push(`${key} must be true or false`);
  return fallback;
}
