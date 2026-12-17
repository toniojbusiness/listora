/**
 * What the browser runner knows about each automated marketplace (decision D1): its own site
 * (the only origins a session may navigate to and the only cookie domains it keeps), how
 * politely to pace actions, how many runs a seller's account may get, the marketplace's own
 * signs of a check automation must not pass, and the parts of its pages that hold personal
 * data, which screenshots black out. The per-marketplace automation adapters add their own
 * challenge signs and private selectors as they learn the sites' pages.
 */
import type { ChallengeKind, ExecutionLocation, Marketplace } from '@listora/db';
import type { AutomatedMarketplace } from '@listora/marketplaces';

import {
  DEPOP_API_URL,
  DEPOP_CHALLENGE_SIGNS,
  DEPOP_PACING,
  DEPOP_PRIVATE_SELECTORS,
  DEPOP_READ_ONLY_PACING,
} from './depop/site.ts';
import { EBAY_CHALLENGE_SIGNS, EBAY_PRIVATE_SELECTORS } from './ebay/site.ts';
import { MERCARI_CHALLENGE_SIGNS, MERCARI_PRIVATE_SELECTORS } from './mercari/site.ts';
import {
  VINTED_CHALLENGE_SIGNS,
  VINTED_LIMITS,
  VINTED_LOGIN_PATH,
  VINTED_CHECK_MESSAGES,
  VINTED_PACING,
  VINTED_PRIVATE_SELECTORS,
  VINTED_READ_ONLY_PACING,
  VINTED_READ_PACING,
  VINTED_SITE_URL,
} from './vinted/site.ts';

/** A closed range of milliseconds; each wait picks uniformly inside it. */
export type DelayRange = readonly [min: number, max: number];

export interface PacingSettings {
  /** Before every click, form fill, upload, or navigation. */
  readonly actionDelayMs: DelayRange;
  /** Between keystrokes when typing (short fields only; long text is filled like a paste). */
  readonly keystrokeDelayMs: DelayRange;
  /** Between the start of one browser session for a seller and the next. */
  readonly sessionGapMs: DelayRange;
}

/** Runs (browser sessions) one seller's account may get, counted across every runner. */
export interface RunLimits {
  readonly runsPerHour: number;
  readonly runsPerDay: number;
}

/**
 * Marketplace-specific signs of a page automation must not pass, on top of the generic ones
 * every marketplace gets (challenges.ts).
 */
export interface ChallengeSigns {
  /** Main-frame paths that are the marketplace's login page: the session was rejected. */
  readonly loginPaths: readonly RegExp[];
  /** Main-frame paths of its verification steps (a code sent by email or text). */
  readonly verificationPaths: readonly RegExp[];
  /** Main-frame paths of its own bot-check or CAPTCHA pages (eBay's `/splashui/challenge`). */
  readonly botCheckPaths: readonly RegExp[];
  /** Elements only its CAPTCHA or bot-check pages show. */
  readonly challengeSelectors: readonly string[];
  /**
   * The `message_code`s its web API answers a read with when the marketplace wants the member
   * to verify themselves first (Vinted's `user_verification_required`): a check the seller
   * completes in the marketplace, never Listora.
   */
  readonly apiVerificationCodes?: readonly string[];
}

export interface AutomationProfile {
  readonly marketplace: Marketplace;
  /** `https://poshmark.com`: a session never navigates the main frame anywhere else. */
  readonly origins: readonly string[];
  /**
   * The origins of the marketplace's own web API that its pages read from
   * (`https://webapi.depop.com`), the only ones `PageDriver.apiGet` may ask; none for a
   * marketplace whose scripts read only pages.
   */
  readonly apiOrigins: readonly string[];
  /** `poshmark.com`: the only cookies a session loads or keeps. */
  readonly cookieDomains: readonly string[];
  /**
   * The marketplace's own sign-in page, which the app opens to link the seller's account; the
   * seller signs in there (with any two-step check) and the app hands Listora the cookies.
   */
  readonly loginUrl: string;
  /**
   * The marketplace may sign the seller in with a link it emails them (Depop does). Tapped in
   * the email, the link signs in the phone's default browser, not Listora, so the app asks the
   * seller to copy it (or share it to Listora) instead and opens it in its own sign-in page.
   */
  readonly emailsSignInLinks: boolean;
  readonly pacing: PacingSettings;
  /**
   * The gentler pace of a read-only connection's reads (docs/features/read-only.md): a
   * production shop Listora only reads keeps the pace its reads had before the faster
   * `pacing` (2026-10-28), whatever `AUTOMATION_<MARKETPLACE>_PACE_MS` says.
   */
  readonly readOnlyPacing: PacingSettings;
  /**
   * The pace of every read on a seller's connection, where the marketplace's reads go slower
   * than `pacing` (Vinted: at least 30 seconds before each page load and each read of its web
   * API, the owner's rule, docs/features/vinted.md). A read is a call of a script that only
   * reads (`isWriteCall`), on a connection Listora may change or one it only reads; it comes
   * before `readOnlyPacing`. Absent: reads take `pacing`, or `readOnlyPacing` on a read-only
   * connection.
   */
  readonly readPacing?: PacingSettings;
  /**
   * Whether the marketplace stops for good at any check (Vinted): a check the seller did not
   * complete on the spot ends the session, the connection waits for her to link again, and
   * nothing else runs on it or is tried again until she has (docs/features/vinted.md, "Stop at
   * any check"). Elsewhere a check she put off is asked again later.
   */
  readonly stopsAtAnyCheck?: boolean;
  /**
   * The marketplace's own words for a check that stopped it, by the check's kind, where the
   * general ones (`challengeMessage`) would send the seller the wrong way.
   */
  readonly checkMessages?: Readonly<Partial<Record<ChallengeKind, string>>>;
  readonly limits: RunLimits;
  readonly challenges: ChallengeSigns;
  /** Elements screenshots black out besides every form field (names, addresses, messages). */
  readonly privateSelectors: readonly string[];
  /**
   * Where a newly linked connection's automated steps run (docs/features/phone-execution.md):
   * on the seller's iPhone for the marketplaces that refuse Listora's cloud browser, in the
   * cloud otherwise. `AUTOMATION_<MARKETPLACE>_RUNS_ON` changes it; each connection keeps its
   * own location afterwards.
   */
  readonly runsOn: ExecutionLocation;
  /**
   * Whether its automated steps may run in Listora's cloud at all: false for the marketplaces
   * that refuse the cloud runner, so the app does not offer the cloud and the API refuses a
   * move there. `AUTOMATION_<MARKETPLACE>_CLOUD_ALLOWED` changes it, so a marketplace can go
   * back to the cloud without an app update.
   */
  readonly cloudAllowed: boolean;
}

/**
 * The pace of a practiced seller: 0.3 s before each action (the floor, `PACING_FLOOR`; the
 * captain's call, 2026-10-28, on the efficiency audit: at 0.45 to 1.1 s pacing was about half
 * of a listing), a quick typist's keystrokes, and a few seconds between sessions
 * (docs/features/phone-execution.md, "Speed"). Still never faster than a person can act.
 */
export const DEFAULT_PACING: PacingSettings = {
  actionDelayMs: [300, 300],
  keystrokeDelayMs: [45, 130],
  sessionGapMs: [2_000, 4_000],
};

/** The default pace before 2026-10-28, which read-only connections keep (`readOnlyPacing`). */
export const READ_ONLY_PACING: PacingSettings = { ...DEFAULT_PACING, actionDelayMs: [450, 1100] };

/** Well inside what one busy seller does by hand. */
export const DEFAULT_LIMITS: RunLimits = { runsPerHour: 30, runsPerDay: 200 };

/**
 * The fastest pace and the most runs configuration may ask for; settings beyond them are
 * refused at startup (settings.ts), so no environment variable can make automation hurried.
 */
export const PACING_FLOOR: PacingSettings = {
  actionDelayMs: [300, 300],
  keystrokeDelayMs: [20, 20],
  sessionGapMs: [2_000, 2_000],
};
export const LIMITS_CEILING: RunLimits = { runsPerHour: 120, runsPerDay: 1_000 };

const COMMON_SIGNS: ChallengeSigns = {
  loginPaths: [/^\/(login|log-in|signin|sign-in|sign_in)(\/|$)/i],
  verificationPaths: [/^\/(verify|verification|two-factor|2fa|otp|challenge)(\/|$)/i],
  botCheckPaths: [],
  challengeSelectors: [],
};

const PROFILES: Readonly<Record<AutomatedMarketplace, AutomationProfile>> = {
  poshmark: {
    marketplace: 'poshmark',
    origins: ['https://poshmark.com', 'https://www.poshmark.com'],
    cookieDomains: ['poshmark.com'],
    apiOrigins: [],
    loginUrl: 'https://poshmark.com/login',
    emailsSignInLinks: false,
    pacing: DEFAULT_PACING,
    readOnlyPacing: READ_ONLY_PACING,
    limits: DEFAULT_LIMITS,
    challenges: COMMON_SIGNS,
    privateSelectors: [],
    // Poshmark serves the cloud runner its pages without their data.
    runsOn: 'phone',
    cloudAllowed: false,
  },
  mercari: {
    marketplace: 'mercari',
    origins: ['https://www.mercari.com', 'https://mercari.com'],
    cookieDomains: ['mercari.com'],
    apiOrigins: [],
    loginUrl: 'https://www.mercari.com/login/',
    emailsSignInLinks: false,
    pacing: DEFAULT_PACING,
    readOnlyPacing: READ_ONLY_PACING,
    limits: DEFAULT_LIMITS,
    challenges: MERCARI_CHALLENGE_SIGNS,
    privateSelectors: MERCARI_PRIVATE_SELECTORS,
    // Mercari shows the cloud runner a bot check.
    runsOn: 'phone',
    cloudAllowed: false,
  },
  depop: {
    marketplace: 'depop',
    origins: ['https://www.depop.com', 'https://depop.com'],
    cookieDomains: ['depop.com'],
    apiOrigins: [DEPOP_API_URL],
    loginUrl: 'https://www.depop.com/login/',
    emailsSignInLinks: true,
    pacing: DEPOP_PACING,
    readOnlyPacing: DEPOP_READ_ONLY_PACING,
    limits: DEFAULT_LIMITS,
    challenges: DEPOP_CHALLENGE_SIGNS,
    privateSelectors: DEPOP_PRIVATE_SELECTORS,
    // Depop blocks the cloud runner's address.
    runsOn: 'phone',
    cloudAllowed: false,
  },
  ebay: {
    marketplace: 'ebay',
    // eBay's sign-in pages are on signin.ebay.com: a session eBay rejected is sent there, and
    // is stopped as a login page rather than as a page outside eBay.
    origins: ['https://www.ebay.com', 'https://ebay.com', 'https://signin.ebay.com'],
    cookieDomains: ['ebay.com'],
    apiOrigins: [],
    loginUrl: 'https://signin.ebay.com/signin/',
    emailsSignInLinks: false,
    pacing: DEFAULT_PACING,
    readOnlyPacing: READ_ONLY_PACING,
    limits: DEFAULT_LIMITS,
    challenges: EBAY_CHALLENGE_SIGNS,
    privateSelectors: EBAY_PRIVATE_SELECTORS,
    runsOn: 'cloud',
    cloudAllowed: true,
  },
  vinted: {
    marketplace: 'vinted',
    origins: [VINTED_SITE_URL, 'https://vinted.com'],
    cookieDomains: ['vinted.com'],
    // Vinted's pages read its web API on their own origin (`/api/v2/`), as the listings and
    // orders reads do (vinted/pages/api.ts; the mapping, Vinted plan M2, confirms it).
    apiOrigins: [VINTED_SITE_URL],
    loginUrl: `${VINTED_SITE_URL}${VINTED_LOGIN_PATH}`,
    emailsSignInLinks: false,
    pacing: VINTED_PACING,
    readOnlyPacing: VINTED_READ_ONLY_PACING,
    readPacing: VINTED_READ_PACING,
    stopsAtAnyCheck: true,
    checkMessages: VINTED_CHECK_MESSAGES,
    limits: VINTED_LIMITS,
    challenges: VINTED_CHALLENGE_SIGNS,
    privateSelectors: VINTED_PRIVATE_SELECTORS,
    // Vinted uses automated tools to act on accounts (its terms, section 7): the seller's own
    // iPhone, session, and network is the least risky place to run, and the cloud is never one.
    runsOn: 'phone',
    cloudAllowed: false,
  },
};

/**
 * The marketplaces browser automation may serve, in the order Link accounts lists them: every
 * one without a usable API, and eBay until Listora's eBay developer keys exist (an `api`
 * connection is never automated).
 */
export const AUTOMATED_MARKETPLACES = [
  'poshmark',
  'mercari',
  'depop',
  'ebay',
  'vinted',
] as const satisfies readonly AutomatedMarketplace[];

export function isAutomatedMarketplace(
  marketplace: Marketplace,
): marketplace is AutomatedMarketplace {
  return (AUTOMATED_MARKETPLACES as readonly string[]).includes(marketplace);
}

export type { AutomatedMarketplace };

/** The built-in profile of a marketplace; settings.ts applies the configured pacing and limits. */
export function automationProfile(marketplace: AutomatedMarketplace): AutomationProfile {
  return PROFILES[marketplace];
}

/**
 * The paced actions one step of a read script makes at the most (a page load, then two reads of
 * the marketplace's web API): what a step's time allows for where reads go at `readPacing`.
 */
export const READS_PER_STEP = 3;

/**
 * The pace of one script call on a connection: a write's is the marketplace's own, and a read's
 * is its read pace where it has one, else the read-only connection's gentler pace or its own.
 */
export function callPacing(
  profile: AutomationProfile,
  call: { readOnly: boolean; write: boolean },
): PacingSettings {
  if (call.write) return profile.pacing;
  return profile.readPacing ?? (call.readOnly ? profile.readOnlyPacing : profile.pacing);
}

/**
 * The time a step gets on top of its own for the waits of a call that runs at the marketplace's
 * read pace: a step's clock runs through the wait before each of its reads, so one that reads
 * every 30 seconds needs that much longer. Nothing for any other call.
 */
export function stepPacingAllowanceMs(profile: AutomationProfile, pacing: PacingSettings): number {
  return profile.readPacing !== undefined && pacing === profile.readPacing
    ? READS_PER_STEP * pacing.actionDelayMs[1]
    : 0;
}

/**
 * A profile for a local stand-in of the marketplace's site (the fake site in development and
 * tests): the same rules, but its origin, cookie domain, and sign-in page are the stand-in's.
 */
export function standInProfile(base: AutomationProfile, siteUrl: string): AutomationProfile {
  const site = new URL(siteUrl);
  return {
    ...base,
    origins: [site.origin],
    // The stand-in serves the marketplace's API reads itself.
    apiOrigins: base.apiOrigins.length > 0 ? [site.origin] : [],
    cookieDomains: [site.hostname],
    // The marketplace's own sign-in path, on the stand-in (`/login` on Poshmark, `/login/` on
    // Mercari and Depop, `/signin/` on eBay, `/member/signup/select_type` on Vinted).
    loginUrl: new URL(new URL(base.loginUrl).pathname, site.origin).href,
  };
}
