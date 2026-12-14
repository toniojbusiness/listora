import { expect, test } from 'vitest';

import { ConfigError, type WebConfig } from '../config/config.ts';
import { CognitoDriver, cognitoFailure } from './cognito-driver.ts';
import { createDriver } from './create-driver.ts';
import { DevDriver } from './dev-driver.ts';
import { SignInError } from './driver.ts';

interface Call {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

/** A `fetch` that records each call and answers from a list, in order. */
function recordingFetch(answers: (Response | Error)[]): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (input, init = {}) => {
      if (typeof input !== 'string' || typeof init.body !== 'string') {
        throw new Error('the drivers send a JSON string to an address');
      }
      calls.push({ url: input, init, body: JSON.parse(init.body) as Record<string, unknown> });
      const answer = answers.shift();
      if (answer === undefined) throw new Error('no answer left');
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

function headers(call: Call | undefined): Record<string, string> {
  return call?.init.headers as Record<string, string>;
}

/** An unsigned token with these claims; the page only reads them for display. */
function token(claims: Record<string, unknown>): string {
  const part = (value: unknown): string =>
    btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `${part({ alg: 'none' })}.${part(claims)}.`;
}

const NOW = 1_700_000_000_000;
const tokens = (n: number) => ({
  AuthenticationResult: {
    IdToken: token({ email: 'seller@example.com', n }),
    AccessToken: 'access',
    RefreshToken: `refresh-${String(n)}`,
    ExpiresIn: 900,
    TokenType: 'Bearer',
  },
});

function cognito(answers: (Response | Error)[]) {
  const recorded = recordingFetch(answers);
  const driver = new CognitoDriver({
    region: 'us-east-1',
    clientId: 'webclient',
    fetch: recorded.fetch,
    now: () => NOW,
  });
  return { driver, calls: recorded.calls };
}

test('the pool: a code is asked for by email, with the web client and no secret', async () => {
  const { driver, calls } = cognito([
    Response.json({
      ChallengeName: 'EMAIL_OTP',
      Session: 'challenge-session',
      ChallengeParameters: { USERNAME: 'user-123' },
    }),
  ]);
  const challenge = await driver.requestCode('seller@example.com');
  expect(challenge.email).toBe('seller@example.com');
  const [call] = calls;
  expect(call?.url).toBe('https://cognito-idp.us-east-1.amazonaws.com/');
  expect(headers(call)).toEqual({
    'content-type': 'application/x-amz-json-1.1',
    'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth',
  });
  expect(call?.body).toEqual({
    AuthFlow: 'USER_AUTH',
    ClientId: 'webclient',
    AuthParameters: { USERNAME: 'seller@example.com', PREFERRED_CHALLENGE: 'EMAIL_OTP' },
  });
  expect(call?.init).toMatchObject({
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
});

test('the pool: the code is exchanged for tokens; the ID token is the bearer', async () => {
  const { driver, calls } = cognito([
    Response.json({ ChallengeName: 'EMAIL_OTP', Session: 's1', ChallengeParameters: {} }),
    Response.json(tokens(1)),
  ]);
  const grant = await driver.signIn(await driver.requestCode('seller@example.com'), '123456');
  expect(calls[1]?.body).toEqual({
    ChallengeName: 'EMAIL_OTP',
    ClientId: 'webclient',
    Session: 's1',
    ChallengeResponses: { USERNAME: 'seller@example.com', EMAIL_OTP_CODE: '123456' },
  });
  expect(grant).toEqual({
    bearer: token({ email: 'seller@example.com', n: 1 }),
    refreshToken: 'refresh-1',
    // The life of the token is what the pool said, 900 seconds here.
    expiresAt: NOW + 900_000,
    email: 'seller@example.com',
  });
});

test('the pool: a refresh rotates the token through GetTokensFromRefreshToken', async () => {
  const { driver, calls } = cognito([Response.json(tokens(2))]);
  const grant = await driver.refresh('refresh-1');
  expect(headers(calls[0])['x-amz-target']).toBe(
    'AWSCognitoIdentityProviderService.GetTokensFromRefreshToken',
  );
  expect(calls[0]?.body).toEqual({ ClientId: 'webclient', RefreshToken: 'refresh-1' });
  expect(grant.refreshToken).toBe('refresh-2');
  expect(grant.email).toBe('seller@example.com');
});

test('the pool: a refresh that brings no new refresh token is not a session', async () => {
  const withoutRotation = tokens(2);
  const { driver } = cognito([
    Response.json({
      AuthenticationResult: { ...withoutRotation.AuthenticationResult, RefreshToken: undefined },
    }),
  ]);
  await expect(driver.refresh('refresh-1')).rejects.toMatchObject({ code: 'sign_in_failed' });
});

test('the pool: signing out revokes the refresh token, even as the tab closes', async () => {
  const { driver, calls } = cognito([new Response('{}')]);
  await driver.revoke('refresh-1');
  expect(headers(calls[0])['x-amz-target']).toBe('AWSCognitoIdentityProviderService.RevokeToken');
  expect(calls[0]?.body).toEqual({ ClientId: 'webclient', Token: 'refresh-1' });
  expect(calls[0]?.init.keepalive).toBe(true);
});

test("the pool: a refused refresh token reads as 'sign in again'", async () => {
  const { driver } = cognito([
    Response.json(
      { __type: 'com.amazonaws.cognito#NotAuthorizedException', message: 'Invalid Refresh Token' },
      { status: 400 },
    ),
  ]);
  const error = await driver.refresh('refresh-old').catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(SignInError);
  expect(error).toMatchObject({ code: 'unauthenticated', retryable: false });
  // Cognito's own words are for developers: none is shown.
  expect((error as Error).message).toBe('This sign-in has ended. Send a new code.');
});

test('the pool: no answer is retryable and says to check the connection', async () => {
  const { driver } = cognito([new TypeError('Failed to fetch')]);
  await expect(driver.requestCode('seller@example.com')).rejects.toMatchObject({
    code: 'unreachable',
    retryable: true,
  });
});

test.each([
  ['CodeMismatchException', 400, 'invalid_code', false],
  ['ExpiredCodeException', 400, 'code_expired', false],
  ['RefreshTokenReuseException', 400, 'unauthenticated', false],
  ['UserNotFoundException', 400, 'unauthenticated', false],
  ['TooManyRequestsException', 400, 'rate_limited', true],
  ['LimitExceededException', 400, 'rate_limited', true],
  ['CodeDeliveryFailureException', 400, 'service_unavailable', true],
  ['InternalErrorException', 500, 'service_unavailable', true],
  ['SomethingNew', 400, 'sign_in_failed', false],
  [undefined, 400, 'sign_in_failed', false],
])('the pool: %s is %s', (type, status, code, retryable) => {
  expect(cognitoFailure(status, type)).toMatchObject({ code, retryable });
});

function dev(answers: (Response | Error)[]) {
  const recorded = recordingFetch(answers);
  const driver = new DevDriver({
    apiBaseUrl: 'http://127.0.0.1:3000',
    fetch: recorded.fetch,
    now: () => NOW,
  });
  return { driver, calls: recorded.calls };
}

test('the dev driver signs in through the API and keeps the session token for a reload', async () => {
  const session = token({ email: 'e2e@listora.test', exp: NOW / 1000 + 86_400 });
  const { driver, calls } = dev([
    new Response(null, { status: 202 }),
    Response.json({ accessToken: session, tokenType: 'Bearer', expiresInSeconds: 86_400 }),
  ]);
  const grant = await driver.signIn(await driver.requestCode('e2e@listora.test'), '123456');
  expect(calls.map((call) => call.url)).toEqual([
    'http://127.0.0.1:3000/dev/auth/codes',
    'http://127.0.0.1:3000/dev/auth/sessions',
  ]);
  // The session is the web app's, not the iPad's: the API refuses it device-only work.
  expect(calls[1]?.body).toEqual({ email: 'e2e@listora.test', code: '123456', client: 'web' });
  expect(grant).toEqual({
    bearer: session,
    refreshToken: session,
    expiresAt: NOW + 86_400_000,
    email: 'e2e@listora.test',
  });
  await expect(driver.refresh(session)).resolves.toMatchObject({
    bearer: session,
    email: 'e2e@listora.test',
  });
  await expect(driver.revoke()).resolves.toBeUndefined();
  expect(calls).toHaveLength(2);
});

test('the dev driver: an expired session token means signing in again', async () => {
  const { driver } = dev([]);
  const expired = token({ email: 'e2e@listora.test', exp: NOW / 1000 - 1 });
  await expect(driver.refresh(expired)).rejects.toMatchObject({ code: 'unauthenticated' });
  await expect(driver.refresh('not-a-token')).rejects.toMatchObject({ code: 'unauthenticated' });
});

test("the dev driver shows the API's own words for a wrong code and for too many tries", async () => {
  const body = (code: string, message: string) => ({
    error: { code, message, retryable: false, requestId: 'r' },
  });
  const { driver } = dev([
    Response.json(body('unauthenticated', 'That sign-in code is not correct.'), { status: 401 }),
    Response.json(body('rate_limited', 'Too many wrong sign-in codes. Try again later.'), {
      status: 429,
    }),
  ]);
  const challenge = { email: 'e2e@listora.test', state: undefined };
  await expect(driver.signIn(challenge, '000000')).rejects.toMatchObject({
    code: 'invalid_code',
    message: 'That sign-in code is not correct.',
  });
  await expect(driver.signIn(challenge, '000000')).rejects.toMatchObject({
    code: 'rate_limited',
    retryable: true,
  });
});

const base = {
  apiBaseUrl: 'http://127.0.0.1:3000',
  photoBaseUrl: 'http://127.0.0.1:3000',
  idleSignOutMinutes: 30,
} satisfies Partial<WebConfig>;

test('the configuration picks the driver', async () => {
  const pool = await createDriver({
    ...base,
    signIn: { driver: 'cognito', region: 'us-east-1', clientId: 'webclient' },
  });
  expect(pool).toBeInstanceOf(CognitoDriver);
  expect(await createDriver({ ...base, signIn: { driver: 'dev' } })).toBeInstanceOf(DevDriver);
});

test('a build without the dev sign-in refuses a configuration that names it', async () => {
  const flags = globalThis as { __LISTORA_DEV_SIGN_IN__?: boolean };
  flags.__LISTORA_DEV_SIGN_IN__ = false;
  try {
    await expect(createDriver({ ...base, signIn: { driver: 'dev' } })).rejects.toBeInstanceOf(
      ConfigError,
    );
  } finally {
    flags.__LISTORA_DEV_SIGN_IN__ = true;
  }
});
