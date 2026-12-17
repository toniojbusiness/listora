/**
 * Browser callers on a real app (cors.ts; docs/features/security.md, "Browser callers"): a
 * listed origin's page can read every answer, refusals included; no other origin can read any;
 * a listed origin is a page, never a person; and no answer may be kept by a browser.
 */
import { LOCAL_STORAGE_ROUTE_PREFIX } from '@listora/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contractOperations } from './contract/contract.ts';
import { PREFLIGHT_MAX_AGE_SECONDS } from './cors.ts';
import { browserCouldKeep, createTestApi, type TestApi } from './test-support.ts';

const WEB = 'https://app.listora.test';
const LOCAL_WEB = 'http://127.0.0.1:5173';
/** Origins that must get nothing, however much they look like a listed one. */
const STRANGERS = [
  'https://evil.example',
  'https://app.listora.test.evil.example',
  'https://evil.example/https://app.listora.test',
  'http://app.listora.test',
  'https://app.listora.test:8443',
  'https://APP.listora.test',
  'http://127.0.0.1:5174',
  'null',
  '*',
];
const NO_SUCH_ID = '00000000-0000-4000-8000-000000000000';
const EXPOSED = 'x-request-id, retry-after, www-authenticate';

type Headers = Record<string, unknown>;

function crossOriginHeaders(headers: Headers): string[] {
  return Object.keys(headers).filter((name) => name.startsWith('access-control-'));
}

describe('browser callers (real Postgres)', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi('cors', { webOrigins: [WEB, LOCAL_WEB] });
    token = await api.signIn('desk-seller@example.com', 'web');
  });

  afterAll(async () => {
    await api.close();
  });

  const preflight = (origin: string, url = '/v1/items', method = 'POST') =>
    api.app.inject({
      method: 'OPTIONS',
      url,
      headers: {
        origin,
        'access-control-request-method': method,
        'access-control-request-headers': 'authorization,content-type,idempotency-key',
      },
    });

  describe('a listed origin', () => {
    it('reads a signed-in answer, and only its own origin is named', async () => {
      for (const origin of [WEB, LOCAL_WEB]) {
        const listed = await api.call('listItems', { token, headers: { origin } });
        expect(listed.status).toBe(200);
        expect(listed.headers['access-control-allow-origin']).toBe(origin);
        expect(listed.headers['access-control-expose-headers']).toBe(EXPOSED);
        expect(listed.headers['vary']).toBe('Origin');
        expect(crossOriginHeaders(listed.headers).sort()).toEqual([
          'access-control-allow-origin',
          'access-control-expose-headers',
        ]);
      }
    });

    it('is still refused without a token, in an answer the page can read', async () => {
      const cases: { headers: Record<string, string>; why: string }[] = [
        { headers: {}, why: 'no token' },
        { headers: { authorization: 'Basic dXNlcjpwYXNz' }, why: 'not bearer' },
        { headers: { authorization: 'Bearer not-a-jwt' }, why: 'not a token' },
        { headers: { cookie: `session=${token}` }, why: 'a cookie is not a sign-in' },
      ];
      for (const { headers, why } of cases) {
        const refused = await api.call('listItems', { headers: { origin: WEB, ...headers } });
        expect(refused.status, why).toBe(401);
        expect(refused.error.code, why).toBe('unauthenticated');
        expect(refused.headers['www-authenticate'], why).toBe('Bearer');
        expect(refused.headers['access-control-allow-origin'], why).toBe(WEB);
        expect(refused.headers['access-control-expose-headers'], why).toBe(EXPOSED);
      }
    });

    it('is refused without a token on every secured route, readably and uncached', async () => {
      const secured = contractOperations().filter((operation) => operation.secured);
      expect(secured.length).toBeGreaterThan(150);
      for (const operation of secured) {
        const refused = await api.app.inject({
          method: operation.method,
          url: operation.path.replace(/\{[A-Za-z0-9_]+\}/g, NO_SUCH_ID),
          headers: { origin: WEB },
        });
        expect(refused.statusCode, operation.operationId).toBe(401);
        expect(refused.headers['www-authenticate'], operation.operationId).toBe('Bearer');
        expect(refused.headers['access-control-allow-origin'], operation.operationId).toBe(WEB);
        expect(browserCouldKeep(refused.headers), operation.operationId).toBeUndefined();
      }
    });

    it('has its preflight answered with what the web app sends, and nothing wider', async () => {
      for (const url of ['/v1/items', `/v1/items/${NO_SUCH_ID}`, '/v1/no-such-thing']) {
        const answer = await preflight(WEB, url);
        expect(answer.statusCode, url).toBe(204);
        expect(answer.body, url).toBe('');
        expect(answer.headers, url).toMatchObject({
          'access-control-allow-origin': WEB,
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
          'access-control-allow-headers':
            'authorization, content-type, idempotency-key, x-request-id, x-listora-compression, listora-confirm',
          'access-control-max-age': String(PREFLIGHT_MAX_AGE_SECONDS),
          vary: 'Origin',
        });
        expect(answer.headers['x-request-id'], url).toEqual(expect.any(String));
      }
    });

    it('reaches no route with a preflight: nothing runs and nobody is signed in', async () => {
      const answer = await api.app.inject({
        method: 'OPTIONS',
        url: '/v1/account',
        headers: {
          origin: WEB,
          authorization: `Bearer ${token}`,
          'access-control-request-method': 'DELETE',
        },
      });
      expect(answer.statusCode).toBe(204);
      expect((await api.call('listItems', { token })).status).toBe(200);
    });

    it('gets no preflight answer for an OPTIONS request that is not one', async () => {
      const answer = await api.app.inject({
        method: 'OPTIONS',
        url: '/v1/items',
        headers: { origin: WEB },
      });
      expect(answer.statusCode).toBe(404);
      expect(answer.headers['access-control-allow-methods']).toBeUndefined();
      expect(answer.headers['access-control-allow-origin']).toBe(WEB);
    });

    it('reads an answer made by an error, a missing endpoint, and a wrong body', async () => {
      const missing = await api.app.inject({
        method: 'GET',
        url: '/v1/no-such-thing',
        headers: { origin: WEB },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.headers['access-control-allow-origin']).toBe(WEB);
      expect(browserCouldKeep(missing.headers)).toBeUndefined();

      const malformed = await api.app.inject({
        method: 'POST',
        url: '/v1/items',
        headers: {
          origin: WEB,
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'idempotency-key': 'cors-malformed',
        },
        payload: '{not json',
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.headers['access-control-allow-origin']).toBe(WEB);
      expect(browserCouldKeep(malformed.headers)).toBeUndefined();

      const invalid = await api.call('createItem', {
        token,
        headers: { origin: WEB },
        body: { details: { colors: 'blue' } },
      });
      expect(invalid.status).toBe(422);
      expect(invalid.headers['access-control-allow-origin']).toBe(WEB);
    });
  });

  describe('any other origin', () => {
    it('gets no cross-origin header on any answer', async () => {
      for (const origin of STRANGERS) {
        const signedIn = await api.call('listItems', { token, headers: { origin } });
        expect(signedIn.status, origin).toBe(200);
        expect(crossOriginHeaders(signedIn.headers), origin).toEqual([]);

        const refused = await api.call('listItems', { headers: { origin } });
        expect(refused.status, origin).toBe(401);
        expect(crossOriginHeaders(refused.headers), origin).toEqual([]);

        const missing = await api.app.inject({
          method: 'GET',
          url: '/v1/no-such-thing',
          headers: { origin },
        });
        expect(crossOriginHeaders(missing.headers), origin).toEqual([]);
      }
    });

    it('gets no answer to its preflight: there is no such endpoint, as before', async () => {
      for (const origin of STRANGERS) {
        const answer = await preflight(origin);
        expect(answer.statusCode, origin).toBe(404);
        expect(crossOriginHeaders(answer.headers), origin).toEqual([]);
      }
    });

    it('is never named because it was sent, alone or beside a listed one', async () => {
      const answer = await api.app.inject({
        method: 'GET',
        url: '/v1/items',
        headers: { origin: `${WEB}, https://evil.example`, authorization: `Bearer ${token}` },
      });
      expect(crossOriginHeaders(answer.headers)).toEqual([]);
    });
  });

  it('never allows credentials or every origin, on any answer or preflight', async () => {
    const answers: Headers[] = [];
    for (const origin of [WEB, LOCAL_WEB, ...STRANGERS]) {
      answers.push((await preflight(origin)).headers);
      answers.push((await preflight(origin, '/v1/items', 'DELETE')).headers);
      answers.push((await api.call('listItems', { token, headers: { origin } })).headers);
      answers.push((await api.call('listItems', { headers: { origin } })).headers);
    }
    answers.push((await api.call('listItems', { token })).headers);
    for (const headers of answers) {
      expect(headers['access-control-allow-credentials']).toBeUndefined();
      for (const name of crossOriginHeaders(headers)) {
        expect(String(headers[name]), name).not.toContain('*');
      }
      const allowed = headers['access-control-allow-origin'];
      expect(allowed === undefined || allowed === WEB || allowed === LOCAL_WEB).toBe(true);
    }
  });

  it('tells any cache the answer depends on who asks, whoever asked', async () => {
    const app = await api.call('listItems', { token });
    expect(app.headers['vary']).toBe('Origin');
    expect(crossOriginHeaders(app.headers)).toEqual([]);
    // Beside the answer's own reasons to vary (compression.ts), not instead of them.
    const large = await api.call('getPhoneRuntime', {
      token: await api.signIn('desk-seller@example.com'),
      headers: { origin: WEB },
    });
    expect(large.status).toBe(200);
    expect(large.headers['vary']).toBe('Origin, accept-encoding, x-listora-compression');
  });

  describe('what a browser may keep', () => {
    it('is no answer of the API: success, refusal, health, and sign-in alike', async () => {
      // `call` fails the test for an answer a browser could keep; these are the answers it
      // does not make.
      for (const request of [
        { method: 'GET', url: '/health/live' },
        { method: 'GET', url: '/health/ready' },
        { method: 'GET', url: '/v1/no-such-thing' },
        { method: 'GET', url: '/no-such-thing' },
        { method: 'POST', url: '/dev/auth/codes', payload: { email: 'keep@example.com' } },
        { method: 'POST', url: '/dev/auth/sessions', payload: { email: 'x', code: '1' } },
      ] as const) {
        const answer = await api.app.inject(request);
        expect(browserCouldKeep(answer.headers), request.url).toBeUndefined();
      }
      const created = await api.call('createItem', { token, body: {} });
      expect(created.status).toBe(201);
      const removed = await api.call('deleteItem', { token, params: { itemId: created.body.id } });
      expect(removed.status).toBe(204);
      expect(browserCouldKeep(removed.headers)).toBeUndefined();
    });

    it('is a stored photo, under its own rule, and a listed page may read its bytes', async () => {
      await api.storage.put('public/cors-photo.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        contentType: 'image/jpeg',
      });
      const url = `${LOCAL_STORAGE_ROUTE_PREFIX}public/cors-photo.jpg`;
      const photo = await api.app.inject({ method: 'GET', url, headers: { origin: WEB } });
      expect(photo.statusCode).toBe(200);
      expect(photo.headers['cache-control']).not.toContain('no-store');
      expect(photo.headers['access-control-allow-origin']).toBe(WEB);
      // A copy the browser kept for a picture must not answer a page's read: it varies.
      expect(photo.headers.vary).toBe('Origin');
      const stranger = await api.app.inject({
        method: 'GET',
        url,
        headers: { origin: 'https://evil.example' },
      });
      expect(crossOriginHeaders(stranger.headers)).toEqual([]);
    });
  });
});
