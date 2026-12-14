import {
  jsonObject,
  postJson,
  SignInError,
  type Challenge,
  type Grant,
  type SignInDriver,
} from './driver.ts';
import { tokenEmail, tokenExpiresAt } from './jwt.ts';

/**
 * Signs in through the API's dev endpoints (`AUTH_DRIVER=dev`; docs/features/auth.md, "Signing
 * in locally"): the code is printed to the API's log, and exchanging it returns one session
 * token. For local development and tests only: this file is part of a build only when the build
 * sets `LISTORA_WEB_DEV_SIGN_IN=1` (create-driver.ts), and the bundle guard refuses a production
 * build that holds it.
 *
 * The dev API has no refresh token and nothing to revoke. So that a reload keeps the session, as
 * it does with the pool, the session token itself stands in for the refresh token: it is what
 * the tab keeps, and a "refresh" hands it back until it expires. It is a dev token for a local
 * database, which is one more reason the production build must never hold this driver.
 */
export class DevDriver implements SignInDriver {
  readonly #apiBaseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;

  constructor(options: { apiBaseUrl: string; fetch?: typeof fetch; now?: () => number }) {
    this.#apiBaseUrl = options.apiBaseUrl;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#now = options.now ?? Date.now;
  }

  async requestCode(email: string): Promise<Challenge> {
    await this.#post('/dev/auth/codes', { email });
    return { email, state: undefined };
  }

  async signIn(challenge: Challenge, code: string): Promise<Grant> {
    // `client: 'web'` makes the token the web app's, as its own app client does in a deployed
    // environment: the API then refuses it what only a device may do.
    const reply = await this.#post('/dev/auth/sessions', {
      email: challenge.email,
      code,
      client: 'web',
    });
    const token = reply['accessToken'];
    const expiresIn = reply['expiresInSeconds'];
    if (typeof token !== 'string' || typeof expiresIn !== 'number') {
      throw new SignInError('sign_in_failed', "Sign-in didn't work. Try again.");
    }
    return {
      bearer: token,
      refreshToken: token,
      expiresAt: this.#now() + expiresIn * 1000,
      email: challenge.email,
    };
  }

  refresh(refreshToken: string): Promise<Grant> {
    const expiresAt = tokenExpiresAt(refreshToken);
    if (expiresAt === undefined || expiresAt <= this.#now()) {
      return Promise.reject(
        new SignInError('unauthenticated', 'This sign-in has ended. Send a new code.'),
      );
    }
    return Promise.resolve({
      bearer: refreshToken,
      refreshToken,
      expiresAt,
      email: tokenEmail(refreshToken) ?? '',
    });
  }

  revoke(): Promise<void> {
    // The dev API keeps no sessions: there is nothing to end.
    return Promise.resolve();
  }

  async #post(path: string, body: unknown): Promise<Record<string, unknown>> {
    const response = await postJson(this.#fetch, `${this.#apiBaseUrl}${path}`, body, {
      'content-type': 'application/json',
    });
    const reply = await jsonObject(response);
    if (response.ok) return reply;
    const error = reply['error'];
    const detail =
      typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {};
    // The API's own words are written for the seller (apps/api/src/errors.ts).
    const message =
      typeof detail['message'] === 'string' ? detail['message'] : "Sign-in didn't work. Try again.";
    if (response.status === 401) throw new SignInError('invalid_code', message);
    if (response.status === 429) throw new SignInError('rate_limited', message, true);
    if (response.status >= 500) throw new SignInError('service_unavailable', message, true);
    throw new SignInError('sign_in_failed', message);
  }
}
