// A user pool's web client and the API behind it, answered by the test, for the pool site. They
// behave as the real ones are set to: the code is emailed (here it is always `123456`), ID
// tokens last `tokenSeconds`, every refresh hands out a new refresh token and stops accepting
// the one it was given, a revoked token is refused, and the API answers `401` to any bearer
// that is not the newest one or has run out.
import type { Page, Route } from '@playwright/test';

import { POOL, POOL_ENDPOINT, POOL_ORIGIN } from './sites.ts';

export const POOL_EMAIL = 'seller@example.com';
export const POOL_CODE = '123456';

interface PoolCall {
  readonly operation: string;
  readonly body: Record<string, unknown>;
}

function unsignedToken(claims: Record<string, unknown>): string {
  const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(claims)}.`;
}

const CORS = {
  'access-control-allow-origin': POOL_ORIGIN,
  'access-control-expose-headers': 'x-request-id, retry-after, www-authenticate',
};

async function preflight(route: Route): Promise<boolean> {
  if (route.request().method() !== 'OPTIONS') return false;
  await route.fulfill({
    status: 204,
    headers: {
      ...CORS,
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
      'access-control-allow-headers':
        route.request().headers()['access-control-request-headers'] ?? '*',
    },
  });
  return true;
}

export class FakePool {
  /** How long an ID token lasts: the app client's setting, 15 minutes for the web. */
  tokenSeconds = 900;
  /** Every call the page made to the pool, in order. */
  readonly calls: PoolCall[] = [];
  /** Refresh tokens that still work. */
  readonly live = new Set<string>();
  /** Every `/v1` request the page sent to the API: `METHOD path`, and the bearer it carried. */
  readonly apiRequests: { readonly what: string; readonly bearer: string | undefined }[] = [];
  /** What the API answers; set by a test to make it fail. */
  apiAnswer: (path: string) => { status: number; body: unknown } = () => ({
    status: 200,
    body: {
      data: [
        {
          id: 'client-1',
          number: 1,
          name: 'Invented Name',
          codeLetters: 'JR',
          color: 'coral',
          updateCadence: 'weekly',
          itemCount: 0,
          nextCode: 'JR001',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
      unsortedItemCount: 0,
      ownItemCount: 0,
    },
  });

  readonly #page: Page;
  #issued = 0;
  #bearer: { token: string; expiresAt: number } | undefined;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Starts answering for the pool and the API on this page. */
  async install(): Promise<void> {
    await this.#page.route(POOL_ENDPOINT, (route) => this.#pool(route));
    await this.#page.route(`${POOL.apiBaseUrl}/**`, (route) => this.#api(route));
  }

  /** The API stops accepting the newest bearer, as when its life ran out before the page knew. */
  refuseCurrentBearer(): void {
    this.#bearer = undefined;
  }

  /** The names of the pool operations the page called. */
  get operations(): string[] {
    return this.calls.map((call) => call.operation);
  }

  /** The page's clock, which a test moves with `page.clock`. */
  async #now(): Promise<number> {
    return this.#page.evaluate(() => Date.now());
  }

  async #issue(): Promise<Record<string, unknown>> {
    this.#issued += 1;
    const refreshToken = `refresh-${String(this.#issued)}`;
    this.live.add(refreshToken);
    const expiresAt = (await this.#now()) + this.tokenSeconds * 1000;
    const token = unsignedToken({ email: POOL_EMAIL, exp: expiresAt / 1000, n: this.#issued });
    this.#bearer = { token, expiresAt };
    return {
      AuthenticationResult: {
        IdToken: token,
        AccessToken: `access-${String(this.#issued)}`,
        RefreshToken: refreshToken,
        ExpiresIn: this.tokenSeconds,
        TokenType: 'Bearer',
      },
    };
  }

  async #pool(route: Route): Promise<void> {
    if (await preflight(route)) return;
    const request = route.request();
    const operation = (request.headers()['x-amz-target'] ?? '').split('.').pop() ?? '';
    const body = request.postDataJSON() as Record<string, unknown>;
    this.calls.push({ operation, body });
    const answer = async (status: number, value: unknown): Promise<void> => {
      await route.fulfill({
        status,
        headers: { ...CORS, 'content-type': 'application/x-amz-json-1.1' },
        body: JSON.stringify(value),
      });
    };
    const refuse = (type: string): Promise<void> => answer(400, { __type: type, message: type });
    if (body['ClientId'] !== POOL.clientId) return refuse('ResourceNotFoundException');
    switch (operation) {
      case 'InitiateAuth':
        return answer(200, {
          ChallengeName: 'EMAIL_OTP',
          Session: 'challenge-session',
          ChallengeParameters: { USERNAME: 'pool-user-1' },
        });
      case 'RespondToAuthChallenge': {
        const responses = body['ChallengeResponses'] as Record<string, unknown> | undefined;
        return responses?.['EMAIL_OTP_CODE'] === POOL_CODE
          ? answer(200, await this.#issue())
          : refuse('CodeMismatchException');
      }
      case 'GetTokensFromRefreshToken':
        return this.live.delete(String(body['RefreshToken']))
          ? answer(200, await this.#issue())
          : refuse('NotAuthorizedException');
      case 'RevokeToken':
        this.live.delete(String(body['Token']));
        this.#bearer = undefined;
        return answer(200, {});
      default:
        return refuse('UnknownOperationException');
    }
  }

  async #api(route: Route): Promise<void> {
    if (await preflight(route)) return;
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const bearer = request.headers()['authorization']?.replace(/^Bearer /, '');
    this.apiRequests.push({ what: `${request.method()} ${path}`, bearer });
    const current = this.#bearer;
    const accepted =
      current !== undefined && bearer === current.token && current.expiresAt > (await this.#now());
    const { status, body } = accepted
      ? this.apiAnswer(path)
      : {
          status: 401,
          body: {
            error: {
              code: 'unauthenticated',
              message: 'Sign in to continue.',
              retryable: false,
              requestId: 'e2e',
            },
          },
        };
    await route.fulfill({
      status,
      headers: {
        ...CORS,
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}),
      },
      body: JSON.stringify(body),
    });
  }
}

/** Signs in on the pool site through the screen. */
export async function signInOnPoolSite(page: Page, path = '/'): Promise<void> {
  await page.goto(`${POOL_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(POOL_EMAIL);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code from the email').fill(POOL_CODE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('navigation', { name: 'Listora' }).waitFor();
}
