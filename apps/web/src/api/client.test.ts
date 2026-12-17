import { beforeEach, expect, test } from 'vitest';

import { SignInError } from '../session/driver.ts';
import { Session } from '../session/session.ts';
import { FakeDriver, MemoryStore, TestClock } from '../session/testing/fakes.ts';
import { errorResponse } from '../testing/app.tsx';
import { REMOVAL_WORD } from '../design/index.ts';
import { createApiClient, newIdempotencyKey, TYPED_REMOVAL, type ApiClient } from './client.ts';
import { ApiProblem, unwrap } from './problem.ts';

let clock: TestClock;
let driver: FakeDriver;
let session: Session;
let sent: Request[];
let answer: (request: Request) => Response | Promise<Response>;
let api: ApiClient;

const noClients = { data: [], unsortedItemCount: 0, ownItemCount: 0 };
const newClient = { name: 'Invented', codeLetters: 'IN' };

beforeEach(async () => {
  clock = new TestClock();
  driver = new FakeDriver(clock);
  session = new Session({ driver, store: new MemoryStore(), idleMs: 30 * 60_000, now: clock.now });
  await session.restore();
  await session.signIn(await session.requestCode('seller@example.com'), '123456');
  sent = [];
  answer = () => Response.json(noClients);
  api = createApiClient({
    baseUrl: 'https://api.listora.test',
    session,
    fetch: async (request) => {
      sent.push(request);
      return answer(request);
    },
  });
});

test('a read carries the bearer, asks for compression, and sends no cookie', async () => {
  expect(unwrap(await api.GET('/v1/clients'))).toEqual(noClients);
  const [request] = sent;
  expect(request?.url).toBe('https://api.listora.test/v1/clients');
  expect(request?.headers.get('authorization')).toBe('Bearer bearer-1');
  expect(request?.headers.get('x-listora-compression')).toBe('accepted');
  expect(request?.headers.has('idempotency-key')).toBe(false);
  expect(request?.credentials).toBe('omit');
  expect(request?.cache).toBe('no-store');
  expect(request?.referrerPolicy).toBe('no-referrer');
});

test('a POST carries the key of its action, and a new action gets a new key', async () => {
  answer = () => Response.json({}, { status: 201 });
  const key = newIdempotencyKey();
  await api.POST('/v1/clients', {
    body: newClient,
    params: { header: { 'Idempotency-Key': key } },
  });
  expect(sent[0]?.headers.get('idempotency-key')).toBe(key);
  expect(key).toMatch(/^[0-9a-f-]{36}$/);
  expect(newIdempotencyKey()).not.toBe(key);
});

test('a removal she confirmed carries the word she typed, and no other request does', async () => {
  // The header's word is the one the removal's question waits for.
  expect(TYPED_REMOVAL).toEqual({ 'Listora-Confirm': REMOVAL_WORD });
  unwrap(
    await api.DELETE('/v1/clients/{clientId}', {
      params: { path: { clientId: 'client-1' } },
      headers: TYPED_REMOVAL,
    }),
  );
  unwrap(
    await api.DELETE('/v1/clients/{clientId}', { params: { path: { clientId: 'client-2' } } }),
  );
  expect(sent.map((request) => request.headers.get('listora-confirm'))).toEqual(['remove', null]);
});

test('a 401 renews the bearer and sends the same request again, body and key included', async () => {
  answer = (request) =>
    request.headers.get('authorization') === 'Bearer bearer-1'
      ? errorResponse(401, 'unauthenticated', 'Sign in to continue.')
      : Response.json({}, { status: 201 });
  const result = await api.POST('/v1/clients', {
    body: newClient,
    params: { header: { 'Idempotency-Key': 'one-action' } },
  });
  expect(result.response.status).toBe(201);
  expect(sent).toHaveLength(2);
  expect(sent[1]?.headers.get('authorization')).toBe('Bearer bearer-2');
  expect(sent.map((request) => request.headers.get('idempotency-key'))).toEqual([
    'one-action',
    'one-action',
  ]);
  expect(await sent[1]?.json()).toEqual(newClient);
  expect(session.getState().status).toBe('signed_in');
});

test('a second 401 ends the session; the request is not sent a third time', async () => {
  answer = () => errorResponse(401, 'unauthenticated', 'Sign in to continue.');
  const result = await api.GET('/v1/clients');
  expect(result.response.status).toBe(401);
  expect(sent).toHaveLength(2);
  expect(session.getState()).toMatchObject({ status: 'signed_out', reason: 'ended' });
});

test('with nobody signed in nothing is sent', async () => {
  await session.signOut();
  await expect(api.GET('/v1/clients')).rejects.toMatchObject({
    name: 'ApiProblem',
    code: 'unauthenticated',
  });
  expect(sent).toEqual([]);
});

test('past the idle time nothing is sent and the session ends', async () => {
  clock.advance(30 * 60_000);
  await expect(api.GET('/v1/clients')).rejects.toBeInstanceOf(ApiProblem);
  expect(sent).toEqual([]);
});

test('no answer at all is a problem in words, and the session stays', async () => {
  answer = () => {
    throw new TypeError('Failed to fetch');
  };
  await expect(api.GET('/v1/clients')).rejects.toMatchObject({
    code: 'unreachable',
    retryable: true,
    message: "Listora can't be reached. Check your internet connection, then try again.",
  });
  expect(session.getState().status).toBe('signed_in');
});

test('a refresh that cannot reach the sign-in service fails the request the same way', async () => {
  clock.advance(15 * 60_000);
  session.touch();
  driver.unreachable = true;
  await expect(api.GET('/v1/clients')).rejects.toMatchObject({ code: 'unreachable' });
  expect(sent).toEqual([]);
  expect(new SignInError('unreachable', 'x', true).retryable).toBe(true);
});
