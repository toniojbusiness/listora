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

/**
 * Runs one seller's account may get, counted across every runner: each run is one visit to the
 * marketplace in the seller's session (a sale check, a change and its read-back, a read of the
 * listings where that is one visit, `ListReadSettings`).
 */
export interface RunLimits {
  readonly runsPerHour: number;
  readonly runsPerDay: number;
  /**
   * Of those, the runs that may be steps of a change to the seller's shop (`isChangeRun`: a
   * listing posted, edited, repriced, ended, or refreshed, and an answer to an offer). Absent:
   * as many as the runs. Lower where the runs were raised for reading alone (`READING_LIMITS`),
   * so no hour or day holds more changes than before.
   */
  readonly changesPerHour?: number;
  readonly changesPerDay?: number;
}

/**
 * A read of the seller's whole list of listings for sale, where it is one visit
 * (docs/features/sync.md, "A read of the listings is one visit"): one run however many pages
 * the shop has, as the seller scrolling through their own shop is one visit to it.
 */
export interface ListReadSettings {
  /**
   * The pause between one page of the list and the next. The next page waits it out in the
   * queue, not on the device, so a sale check, a delist after a sale, or the seller's own tap
   * runs between two pages.
   */
  readonly pageGapMs: DelayRange;
  /**
   * Pages of the list that the reads Listora starts on its own (while the app stays open) may
   * load in an hour and in a day, every page counted, whoever asked for its read. They bound
   * how often a large shop is paged through; the seller's own Sync now is never refused by them.
   */
  readonly pagesPerHour: number;
  readonly pagesPerDay: number;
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
  /**
   * How a read of the seller's whole list is counted and paced where it is one visit; `null`
   * where each page of the list is a run of its own.
   */
  readonly listRead: ListReadSettings | null;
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
 * The runs of a marketplace whose large shops Listora keeps reading (Depop and Poshmark; the
 * owner's decision of 2026-12-16): twice `DEFAULT_LIMITS`, for reading alone. The changes to
 * the seller's shop keep the 30 an hour and 200 a day they always had.
 *
 * The arithmetic, for a shop of 1,500 listings whose app stays open (docs/features/sync.md):
 *
 * - An hour of the timer's reads is at most 6 sale checks, 6 reads of the listings (a small
 *   shop; a large one is held to 1 or 2 by `LIST_READ`'s pages), and 6 checks of listings that
 *   left the shop: 18 visits. The timer may fill half of the hour (`OPEN_APP_RUN_SHARE`), so
 *   the hour needs 36. 60 leaves the timer 30, the delist after a sale 6 (`AFTER_SALE_RESERVE`),
 *   and the seller's own Sync nows (4 visits each) and changes the rest.
 * - A 16-hour day of that shop is 16 x (6 sale checks + 2 reads + 2 checks) = 160 visits of the
 *   timer's. Half of 400 is 200: the 160, and 40 to spare.
 */
export const READING_LIMITS: RunLimits = {
  runsPerHour: 60,
  runsPerDay: 400,
  changesPerHour: DEFAULT_LIMITS.runsPerHour,
  changesPerDay: DEFAULT_LIMITS.runsPerDay,
};

/**
 * A read of the whole list as one visit, on Depop and Poshmark.
 *
 * - **The pause between pages** is never shorter than this one (4 to 8 seconds), and never
 *   shorter than the marketplace's own pause between sessions, which was the pause between two
 *   pages while each page was a session (`listReadFor`): 5 to 20 seconds on Depop, as before,
 *   and 4 to 8 on Poshmark, up from 2 to 4. A person scrolling their shop loads a page every
 *   second or two. A shop of 1,000 Depop listings (42 pages of 24) is read in about nine
 *   minutes, one of 1,500 (63 pages) in about fourteen.
 * - **90 pages an hour** for the reads Listora starts on its own: a shop of up to 2,160 Depop
 *   listings (90 pages) is read whole once an hour, one of 1,500 with 27 pages to spare, one of
 *   1,000 twice an hour. A shop with more pages than the hour's is read once an hour held none.
 * - **1,000 pages a day**: a shop of 1,500 is read whole 15 times a day, hourly through a
 *   15-hour day; one of 1,000, 23 times.
 */
export const LIST_READ: ListReadSettings = {
  pageGapMs: [4_000, 8_000],
  pagesPerHour: 90,
  pagesPerDay: 1_000,
};

/**
 * `LIST_READ` for a marketplace with this pacing: its pages at least as far apart as its
 * sessions are, so reading a list as one visit never loads its pages faster than before.
 */
export function listReadFor(pacing: PacingSettings): ListReadSettings {
  const [min, max] = LIST_READ.pageGapMs;
  return {
    ...LIST_READ,
    pageGapMs: [Math.max(min, pacing.sessionGapMs[0]), Math.max(max, pacing.sessionGapMs[1])],
  };
}

/** The changes `limits` allow: as many as the runs unless they say fewer. */
export function changeLimits(limits: RunLimits): { runsPerHour: number; runsPerDay: number } {
  return {
    runsPerHour: Math.min(limits.changesPerHour ?? limits.runsPerHour, limits.runsPerHour),
    runsPerDay: Math.min(limits.changesPerDay ?? limits.runsPerDay, limits.runsPerDay),
  };
}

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
/** The shortest pause between two pages of a list read that configuration may ask for. */
export const LIST_PAGE_GAP_FLOOR: DelayRange = [2_000, 2_000];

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
    limits: READING_LIMITS,
    listRead: listReadFor(DEFAULT_PACING),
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
    listRead: null,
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
    limits: READING_LIMITS,
    listRead: listReadFor(DEPOP_PACING),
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
    listRead: null,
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
    listRead: null,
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
