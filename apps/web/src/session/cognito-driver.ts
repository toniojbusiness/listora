import {
  jsonObject,
  postJson,
  SignInError,
  type Challenge,
  type Grant,
  type SignInDriver,
} from './driver.ts';
import { tokenEmail } from './jwt.ts';

/**
 * Signs in with the environment's Cognito user pool by an emailed one-time code, as the iPhone
 * app does (`CognitoSignInClient.swift`; docs/features/auth.md): `InitiateAuth` with `USER_AUTH`
 * and `EMAIL_OTP` emails the code, and `RespondToAuthChallenge` exchanges it for the pool's
 * tokens. The API accepts the ID token, which carries the verified email, so that is the bearer.
 *
 * The web's app client is public (it has no secret), so these four calls need no AWS
 * credentials: they are the user pools JSON API, called straight from the page. The client
 * rotates refresh tokens, so a refresh goes through `GetTokensFromRefreshToken` (rotation does
 * not work with `REFRESH_TOKEN_AUTH`), and every refresh makes the token it used worthless.
 */
export class CognitoDriver implements SignInDriver {
  readonly #endpoint: string;
  readonly #clientId: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;

  constructor(options: {
    region: string;
    clientId: string;
    fetch?: typeof fetch;
    now?: () => number;
  }) {
    // The region is checked with the configuration (AWS region names only).
    this.#endpoint = `https://cognito-idp.${options.region}.amazonaws.com/`;
    this.#clientId = options.clientId;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#now = options.now ?? Date.now;
  }

  async requestCode(email: string): Promise<Challenge> {
    const reply = await this.#call('InitiateAuth', {
      AuthFlow: 'USER_AUTH',
      ClientId: this.#clientId,
      AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'EMAIL_OTP' },
    });
    const session = reply['Session'];
    if (reply['ChallengeName'] !== 'EMAIL_OTP' || typeof session !== 'string') {
      throw new SignInError('sign_in_failed', "This account can't sign in with an emailed code.");
    }
    const parameters = reply['ChallengeParameters'];
    const username =
      typeof parameters === 'object' && parameters !== null
        ? (parameters as Record<string, unknown>)['USERNAME']
        : undefined;
    // Cognito's name for the user, which the code's answer must use.
    const state: CognitoChallenge = {
      username: typeof username === 'string' ? username : email,
      session,
    };
    return { email, state };
  }

  async signIn(challenge: Challenge, code: string): Promise<Grant> {
    const { username, session } = challenge.state as CognitoChallenge;
    const reply = await this.#call('RespondToAuthChallenge', {
      ChallengeName: 'EMAIL_OTP',
      ClientId: this.#clientId,
      Session: session,
      ChallengeResponses: { USERNAME: username, EMAIL_OTP_CODE: code },
    });
    return this.#grant(reply, challenge.email);
  }

  async refresh(refreshToken: string): Promise<Grant> {
    const reply = await this.#call('GetTokensFromRefreshToken', {
      ClientId: this.#clientId,
      RefreshToken: refreshToken,
    });
    return this.#grant(reply, undefined);
  }

  async revoke(refreshToken: string): Promise<void> {
    // `keepalive` lets the request finish when the tab closes right after "Sign out".
    await this.#call('RevokeToken', { ClientId: this.#clientId, Token: refreshToken }, true);
  }

  #grant(reply: Record<string, unknown>, email: string | undefined): Grant {
    const result = reply['AuthenticationResult'];
    const tokens =
      typeof result === 'object' && result !== null ? (result as Record<string, unknown>) : {};
    const bearer = tokens['IdToken'];
    const refreshToken = tokens['RefreshToken'];
    const expiresIn = tokens['ExpiresIn'];
    if (
      typeof bearer !== 'string' ||
      typeof refreshToken !== 'string' ||
      typeof expiresIn !== 'number'
    ) {
      // A client without rotation answers a refresh with no refresh token. The web's client
      // must rotate (docs/features/web.md), so that answer is a failure, not a session.
      throw new SignInError('sign_in_failed', "Sign-in didn't work. Try again.");
    }
    return {
      bearer,
      refreshToken,
      // The token's life is the app client's setting: the page reads it and assumes nothing.
      expiresAt: this.#now() + expiresIn * 1000,
      email: email ?? tokenEmail(bearer) ?? '',
    };
  }

  async #call(
    operation: string,
    body: unknown,
    keepalive = false,
  ): Promise<Record<string, unknown>> {
    const response = await postJson(
      this.#fetch,
      this.#endpoint,
      body,
      {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': `AWSCognitoIdentityProviderService.${operation}`,
      },
      { keepalive },
    );
    const reply = await jsonObject(response);
    if (response.ok) return reply;
    // `__type` names the exception, sometimes after a `namespace#`.
    const type = reply['__type'];
    throw cognitoFailure(
      response.status,
      typeof type === 'string' ? type.slice(type.lastIndexOf('#') + 1) : undefined,
    );
  }
}

interface CognitoChallenge {
  readonly username: string;
  readonly session: string;
}

/**
 * Cognito's exceptions in Listora's words, the same as the iPhone app's. Cognito's own messages
 * are for developers, so none is shown.
 */
export function cognitoFailure(status: number, type: string | undefined): SignInError {
  switch (type ?? '') {
    case 'CodeMismatchException':
      return new SignInError(
        'invalid_code',
        "That code isn't right. Check the email and try again.",
      );
    case 'ExpiredCodeException':
      return new SignInError('code_expired', 'That code has expired. Send a new one.');
    case 'NotAuthorizedException':
    case 'RefreshTokenReuseException':
    case 'UnauthorizedException':
      // A refresh token or a sign-in session that no longer works, or too many wrong codes.
      return new SignInError('unauthenticated', 'This sign-in has ended. Send a new code.');
    case 'UserNotFoundException':
    case 'UserNotConfirmedException':
    case 'PasswordResetRequiredException':
      return new SignInError('unauthenticated', "This email can't sign in to Listora.");
    case 'TooManyRequestsException':
    case 'LimitExceededException':
    case 'TooManyFailedAttemptsException':
      return new SignInError(
        'rate_limited',
        'Too many tries. Wait a few minutes, then try again.',
        true,
      );
    case 'CodeDeliveryFailureException':
      return new SignInError(
        'service_unavailable',
        "Listora couldn't email the code. Try again in a few minutes.",
        true,
      );
    default:
      return status >= 500
        ? new SignInError(
            'service_unavailable',
            "Sign-in isn't available right now. Try again.",
            true,
          )
        : new SignInError('sign_in_failed', "Sign-in didn't work. Try again.");
  }
}
