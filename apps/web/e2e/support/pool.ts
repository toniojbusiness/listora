// A user pool's web client and the API behind it, answered by the test, for the pool site. They
// behave as the real ones are set to: the code is emailed (here it is always `123456`), ID
// tokens last `tokenSeconds`, every refresh hands out a new refresh token and stops accepting
// the one it was given, a revoked token is refused, and the API answers `401` to any bearer
// that is not the newest one or has run out.
import type { components } from '@listora/api-contract/types';
import type { Page, Route } from '@playwright/test';

import { askForTheCode } from './sign-in.ts';
import { POOL, POOL_ENDPOINT, POOL_ORIGIN } from './sites.ts';

type Schemas = components['schemas'];

/**
 * An address of the app that no screen has. The frame's own tests start here, so what they count
 * (the requests, the alerts) is the frame's and stays so whatever screens are added.
 */
export const NO_SCREEN_PATH = '/an-address/no-screen-has';

const MOMENT = '2026-12-01T00:00:00Z';

/** What the stand-in API answers `GET /v1/clients`: one invented client. */
const CLIENTS: Schemas['ClientList'] = {
  data: [
    {
      id: 'client-1',
      number: 1,
      name: 'Invented Name',
      codeLetters: 'JR',
      color: 'coral',
      updateCadence: 'weekly',
      itemCount: 0,
      forSaleItemCount: 0,
      soldItemCount: 0,
      itemsNote: '0 for sale, 0 sold',
      nextCode: 'JR001',
      createdAt: MOMENT,
      updatedAt: MOMENT,
    },
  ],
  unsortedItemCount: 0,
  ownItemCount: 0,
};

const QUIET_WEEK: Schemas['TodayMoneyPeriod'] = {
  start: MOMENT,
  end: MOMENT,
  sales: 0,
  itemsSold: 0,
  salesTotal: { amountCents: 0, currency: 'USD' },
  profitPendingSales: 0,
};

/** What it answers `GET /v1/today`: nothing needs her, and no sale this week or last. */
const TODAY: Schemas['Today'] = {
  generatedAt: MOMENT,
  cards: [],
  money: { thisWeek: QUIET_WEEK, lastWeek: QUIET_WEEK },
};

export interface ApiAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** An error answer in the API's own shape (apps/api/src/errors.ts). */
export function apiError(status: number, code: string, message: string, extra = {}): ApiAnswer {
  return {
    status,
    body: {
      error: {
        code,
        message,
        retryable: status === 429 || status >= 500,
        requestId: 'e2e',
        ...extra,
      },
    },
  };
}

/**
 * The stand-in API's answers, by path, each in the contract's own shape: the clients, a quiet
 * Today, and "no such endpoint" for every other path, as the real API answers a path it does not
 * have. It never answers one path with another path's data.
 */
export function standInAnswer(path: string): ApiAnswer {
  switch (path) {
    case '/v1/clients':
      return { status: 200, body: CLIENTS };
    case '/v1/today':
      return { status: 200, body: TODAY };
    default:
      return apiError(404, 'not_found', 'There is no such endpoint.');
  }
}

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

/** How many documents in a row the clock is read in before a read that keeps failing is an error. */
const NOW_ATTEMPTS = 5;

export class FakePool {
  /** How long an ID token lasts: the app client's setting, 15 minutes for the web. */
  tokenSeconds = 900;
  /** Every call the page made to the pool, in order. */
  readonly calls: PoolCall[] = [];
  /** Refresh tokens that still work. */
  readonly live = new Set<string>();
  /** Every `/v1` request the page sent to the API: `METHOD path`, and the bearer it carried. */
  readonly apiRequests: { readonly what: string; readonly bearer: string | undefined }[] = [];
  /** What the API answers a signed-in request; set by a test to make it fail or go wrong. */
  apiAnswer: (path: string) => ApiAnswer = standInAnswer;

  readonly #page: Page;
  #issued = 0;
  #bearer: { token: string; expiresAt: number } | undefined;

  constructor(page: Page) {
    this.#page = page;
  }

  /** Starts answering for the pool and the API on this page. */
  async install(): Promise<void> {
    await this.#page.route(POOL_ENDPOINT, (route) => this.#answer(() => this.#pool(route)));
    await this.#page.route(`${POOL.apiBaseUrl}/**`, (route) =>
      this.#answer(() => this.#api(route)),
    );
  }

  /**
   * Answers one request. A request still being answered when the test ends or its page closes
   * has nobody left to answer, and Playwright reports its failed answer as the test's: that
   * one failure is not an error. Anything else still is.
   */
  async #answer(respond: () => Promise<void>): Promise<void> {
    try {
      await respond();
    } catch (error) {
      const over =
        error instanceof Error &&
        (error.message.includes('Test ended') ||
          error.message.includes('Target page, context or browser has been closed'));
      if (!over) throw error;
    }
  }

  /** The API stops accepting the newest bearer, as when its life ran out before the page knew. */
  refuseCurrentBearer(): void {
    this.#bearer = undefined;
  }

  /** The names of the pool operations the page called. */
  get operations(): string[] {
    return this.calls.map((call) => call.operation);
  }

  /**
   * The page's clock, which a test moves with `page.clock`. A request can be answered while the
   * page goes to another address: the document the clock was being read in is gone, and that
   * read fails ("Execution context was destroyed"), which ended the test on a busy runner. The
   * clock is then read in the document that replaced it, which the same `page.clock` drives.
   */
  async #now(): Promise<number> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.#page.evaluate(() => Date.now());
      } catch (error) {
        const navigated =
          error instanceof Error && error.message.includes('Execution context was destroyed');
        if (!navigated || attempt === NOW_ATTEMPTS) throw error;
      }
    }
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
      : apiError(401, 'unauthenticated', 'Sign in to continue.');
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

/** Signs in on the pool site through the screen, on an address no screen has unless one is given. */
export async function signInOnPoolSite(page: Page, path = NO_SCREEN_PATH): Promise<void> {
  await page.goto(`${POOL_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(POOL_EMAIL);
  await askForTheCode(page);
  await page.getByLabel('Code from the email').fill(POOL_CODE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('navigation', { name: 'Listora' }).waitFor();
}
