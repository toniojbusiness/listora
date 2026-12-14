// How the web signs in, behind one interface: the user pool's web client in a deployed
// environment (cognito-driver.ts), and the API's dev endpoints locally and in tests
// (dev-driver.ts, built in only when a build asks for it by name). docs/features/web.md,
// "Signing in".

/** A sign-in waiting for its code. */
export interface Challenge {
  readonly email: string;
  /** What the driver needs to answer the code; nothing else reads it. */
  readonly state: unknown;
}

/** What a sign-in or a refresh gives. */
export interface Grant {
  /** The bearer token of API requests. Held in the page's memory only. */
  readonly bearer: string;
  /** When the bearer stops working, in milliseconds since the epoch. */
  readonly expiresAt: number;
  /** What renews the bearer: the one thing kept in the tab's session storage. */
  readonly refreshToken: string;
  /** Who signed in, as the token says. */
  readonly email: string;
}

export interface SignInDriver {
  /** Sends a one-time code to `email`. The answer never says whether the address has an account. */
  requestCode(email: string): Promise<Challenge>;
  /** Exchanges the code for a session. */
  signIn(challenge: Challenge, code: string): Promise<Grant>;
  /**
   * A new bearer from a refresh token. The grant's refresh token replaces the one given, which
   * the pool stops accepting (rotation).
   */
  refresh(refreshToken: string): Promise<Grant>;
  /** Ends the session everywhere: the refresh token, and the tokens made from it, stop working. */
  revoke(refreshToken: string): Promise<void>;
}

export type SignInErrorCode =
  | 'invalid_code'
  | 'code_expired'
  /** The session, the challenge, or the refresh token no longer works: sign in again. */
  | 'unauthenticated'
  | 'rate_limited'
  | 'service_unavailable'
  /** The sign-in service could not be reached at all. */
  | 'unreachable'
  | 'sign_in_failed';

/** A sign-in that did not work, in words safe to show. The provider's own text is never shown. */
export class SignInError extends Error {
  readonly code: SignInErrorCode;
  /** Whether the same thing may work if tried again later. */
  readonly retryable: boolean;

  constructor(code: SignInErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'SignInError';
    this.code = code;
    this.retryable = retryable;
  }
}

export const UNREACHABLE_MESSAGE =
  "Listora can't reach the sign-in service. Check your internet connection, then try again.";

/** POSTs JSON; a request that never got an answer is a `SignInError('unreachable')`. */
export async function postJson(
  fetcher: typeof fetch,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  options: { keepalive?: boolean } = {},
): Promise<Response> {
  try {
    return await fetcher(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      // Tokens travel in these bodies: nothing is cached, and no cookie or referrer is sent.
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      ...(options.keepalive === true ? { keepalive: true } : {}),
    });
  } catch {
    throw new SignInError('unreachable', UNREACHABLE_MESSAGE, true);
  }
}

/** A JSON object answer, or `{}` when the body is empty or is not one. */
export async function jsonObject(response: Response): Promise<Record<string, unknown>> {
  try {
    const value: unknown = await response.json();
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
