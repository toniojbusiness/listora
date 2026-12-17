/**
 * Vinted's US website as the Vinted automation scripts use it (docs/features/vinted.md): the
 * origin, the paths of the pages they open, the shape of member ids, Vinted's pace, and the
 * signs of Vinted's own checks and private page parts that its automation profile adds to the
 * generic ones.
 *
 * The settings page, its header's user menu, and the web API's current member, wardrobe, and
 * sold orders were read on the test account's signed-in session (2026-11-05, read-only); the
 * rest of `pages/` is still Listora's model of Vinted's pages, which the read-only mapping
 * (Vinted plan M2, `recordings/`) confirms. A page that differs stops the step before it reads
 * anything wrong, and a check says it could not read Vinted; fixing it is a change to one page
 * module.
 */
import type { ChallengeKind } from '@listora/db';

import type { ChallengeSigns, PacingSettings, RunLimits } from '../profiles.ts';

/**
 * Vinted US. Member pages are `/member/<id>`; the seller's own settings are under `/settings/`.
 */
export const VINTED_SITE_URL = 'https://www.vinted.com';

/**
 * Vinted's sign-in page, which the app opens to link the seller's account: its "Sign up | Log
 * in" chooser, which goes back to the home page once the seller signed in.
 */
export const VINTED_LOGIN_PATH = '/member/signup/select_type';

/** Paths on Vinted's site, relative to its origin. */
export const VINTED_PATHS = {
  /** The seller's own profile settings: only a signed-in member sees it. */
  account: '/settings/profile',
  /**
   * The upload form ("Sell an item | Vinted"), which posts a new listing: read on the test
   * account (2026-11-05, Vinted plan M2's read of the bare form, nothing typed or sent).
   */
  upload: '/items/new',
  /** A listing's edit form: the upload form, filled with the listing (modeled). */
  edit: (id: string) => `/items/${encodeURIComponent(id)}/edit`,
  /** The seller's inbox: their conversations with buyers (modeled, M7). */
  inbox: '/inbox',
  /**
   * One conversation, where a buyer's offer on the item it is about is answered: Vinted's offers
   * live in the conversation (modeled, M7).
   */
  conversation: (id: string) => `/inbox/${encodeURIComponent(id)}`,
} as const;

/**
 * The reads Vinted's own pages make from its same-origin web API (`/api/v2/`), which the session
 * check and the listings and orders reads make the same way (`pages/api.ts`). The current
 * member, the wardrobe, and the sold orders answered on the test account (2026-11-05); the item
 * and transaction reads are modeled until the mapping (Vinted plan M2) records them.
 */
export const VINTED_API_PATHS = {
  /** The member signed in: their `id` and `login` (read on the test account, 2026-11-05). */
  currentUser: '/api/v2/users/current',
  /** A member's wardrobe: their listings, a page at a time. */
  wardrobe: (memberId: string) => `/api/v2/wardrobe/${encodeURIComponent(memberId)}/items`,
  /** One item, with its description, photos, and details. */
  item: (id: string) => `/api/v2/items/${encodeURIComponent(id)}`,
  /** The signed-in member's own orders (`type=sold`: the ones they sold). */
  myOrders: '/api/v2/my_orders',
  /** One transaction (an order): its items, price, and status. */
  transaction: (id: string) => `/api/v2/transactions/${encodeURIComponent(id)}`,
  /** The member's conversations, newest first, a page at a time (modeled, M7). */
  inbox: '/api/v2/inbox',
  /** One conversation, with its transaction (the item it is about) and its messages (M7). */
  conversation: (id: string) => `/api/v2/conversations/${encodeURIComponent(id)}`,
} as const;

/** An item's page path: `/items/<numeric id>`, a slug of its title after a dash. */
export function itemPath(id: string): string {
  return `/items/${id}`;
}

/** The item id of an item page's path (`/items/<id>` or `/items/<id>-<slug>`), else `null`. */
export function itemIdFromPath(path: string): string | null {
  const id = /^\/items\/(\d{1,20})(?:-[^/]*)?\/?$/.exec(path)?.[1];
  return id ?? null;
}

/** Vinted's ids (items, members, transactions) are numbers. */
export const VINTED_ID = /^\d{1,20}$/;

/**
 * Vinted's pace: the gentler pre-2026-10-28 pace before every action (0.45 to 1.1 s) and 5 to
 * 20 seconds between sessions, slower than the other marketplaces. Vinted's terms say it uses
 * automated tools to find accounts that break its rules, and Vinted is the newest marketplace
 * with no live run behind it yet, so its first runs go at a careful seller's pace.
 * `AUTOMATION_VINTED_PACE_MS` can still change it within the floor (settings.ts).
 */
export const VINTED_PACING: PacingSettings = {
  actionDelayMs: [450, 1_100],
  keystrokeDelayMs: [45, 130],
  sessionGapMs: [5_000, 20_000],
};

/**
 * The least time between two page reads on a seller's Vinted, the owner's rule (2026-11-05, "30
 * second pace is fine"; docs/features/vinted.md, "Pace"). A page read is a page load or a read
 * of Vinted's web API.
 */
export const VINTED_READ_GAP_MS = 30_000;

/**
 * The pace of every read on a seller's Vinted connection: 30 to 36 seconds before each page
 * load and each read of Vinted's web API, so two page reads are never less than 30 seconds
 * apart, within a call and from one call to the next (the wait comes before a call's first read
 * too). The server sends it with each read call, so the device keeps it whichever scripts it
 * runs. `AUTOMATION_VINTED_READ_PACE_MS` can only slow it on vinted.com (settings.ts).
 */
export const VINTED_READ_PACING: PacingSettings = {
  ...VINTED_PACING,
  actionDelayMs: [VINTED_READ_GAP_MS, 36_000],
};

/**
 * How many page reads one read call makes at the most, so a call at the read pace ends well
 * inside its five minutes (6 reads are 3 to 3.6 minutes of waits). A read that needs more hands
 * back where it stopped, and the next call goes on from there.
 */
export const VINTED_READS_PER_CALL = 6;

/**
 * The listings one call of named listings' own item reads takes (`listingPages`): the settings
 * page, then one item read each.
 */
export const VINTED_LISTING_READS_PER_CALL = VINTED_READS_PER_CALL - 1;

/**
 * The gentler pace Vinted's read-only reads had before the read pace: 0.6 to 1.5 seconds before
 * each action. A seller's connection no longer reads at it (`VINTED_READ_PACING` comes first,
 * read only or not); it is the pace of the thrift scan's logged-out comparisons, which hold no
 * session and stay off for sellers (docs/features/thrift-scan.md).
 */
export const VINTED_READ_ONLY_PACING: PacingSettings = {
  ...VINTED_PACING,
  actionDelayMs: [600, 1_500],
};

/**
 * Half the runs the other marketplaces get (`DEFAULT_LIMITS`), well inside what one seller does
 * by hand.
 */
export const VINTED_LIMITS: RunLimits = { runsPerHour: 15, runsPerDay: 100 };

/**
 * Vinted's own signs of a page automation must stop at, on top of the generic ones
 * (safety/challenges.ts, which already know DataDome's challenge frames on
 * `captcha-delivery.com`, Cloudflare's interstitial, a 403, and the wording of
 * verification-code steps).
 */
export const VINTED_CHALLENGE_SIGNS: ChallengeSigns = {
  // The sign-up and sign-in pages: the session no longer works.
  loginPaths: [
    /^\/member\/(signup|login|general\/login)(\/|$)/i,
    /^\/(login|log-in|signin|sign-in|sign_in|signup|sign-up)(\/|$)/i,
  ],
  // Code and identity checks after sign-in (a code by email or text, Vinted's ID check).
  verificationPaths: [
    // Vinted's account verification before listing (an email code): picking a category on the
    // upload form sent the test account there (`/users/verification?ref_url=/items/new`,
    // 2026-11-05, Vinted plan M2).
    /^\/users\/verification(\/|$)/i,
    /^\/(verify|verification|two-factor|2fa|otp|challenge)(\/|$)/i,
    /^\/member\/(verification|verify|two_factor|2fa)(\/|$)/i,
    /^\/(identity|id-verification|kyc)(\/|$)/i,
  ],
  botCheckPaths: [],
  // DataDome's challenge container, should one be drawn in the page rather than in its frame.
  challengeSelectors: ['#ddChallengeContainer', 'iframe[src*="captcha-delivery.com"]'],
  // The web API's answer (400) to a read of the sold orders while the member has not verified
  // their account (a phone number): read on the test account, 2026-11-05.
  apiVerificationCodes: ['user_verification_required'],
};

/**
 * What the seller reads when Vinted stopped at a check (docs/features/vinted.md, "Stop at any
 * check"): Listora reads nothing more of Vinted until she links it again, which she does on
 * Vinted's own sign-in page, where she completes whatever Vinted asks herself.
 */
const VINTED_CHECK_STOPPED =
  "Vinted asked to check it's you, so Listora stopped reading Vinted. When you are ready, open Link accounts, tap Relink next to Vinted, and sign in on Vinted's own page. Listora reads Vinted again after that.";
export const VINTED_CHECK_MESSAGES: Readonly<Partial<Record<ChallengeKind, string>>> = {
  captcha: VINTED_CHECK_STOPPED,
  bot_check: VINTED_CHECK_STOPPED,
  // Vinted's own steps for a member: a code it sent, or the account's verification (a phone
  // number), which only the member can finish, in Vinted.
  login_challenge:
    'Vinted asked you to verify your account, so Listora stopped reading Vinted. Open Vinted and finish what it asks (a code it sent you, or adding your phone number). Then open Link accounts, tap Relink next to Vinted, and sign in again.',
  session_rejected:
    "Vinted signed Listora out, so Listora stopped reading Vinted. Open Link accounts, tap Relink next to Vinted, and sign in on Vinted's own page.",
};

/**
 * Parts of Vinted's pages a failure screenshot blacks out besides every form field: buyers'
 * names and addresses on orders, messages in conversations, and the member's own details on
 * their settings pages.
 */
export const VINTED_PRIVATE_SELECTORS = [
  '[data-testid*="address" i]',
  '[data-testid*="conversation" i]',
  '[data-testid*="message" i]',
  '[data-testid*="user-info" i]',
  '[data-testid*="profile" i]',
] as const;
