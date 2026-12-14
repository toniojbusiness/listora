/**
 * Request limits (rate-limits.ts, audit M4) on a real app: per account after sign-in, per
 * source address for every request, and a smaller budget per address for requests no sign-in
 * protects. Each refusal is `429 rate_limited` with `Retry-After`, and the budget refills.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_RATE_LIMITS } from './rate-limits.ts';
import { createTestApi, type TestApi } from './test-support.ts';

const LIMITS = { perAddress: 40, publicPerAddress: 10, perAccount: 5 };

describe('request limits (real Postgres)', () => {
  let api: TestApi;
  let maria: string;
  let jo: string;

  beforeAll(async () => {
    api = await createTestApi('ratelimits', { rateLimits: LIMITS });
    maria = await api.signIn('maria-limits@example.com');
    jo = await api.signIn('jo-limits@example.com');
  });

  afterAll(async () => {
    await api.close();
  });

  const from = (address: string, url: string, token?: string) =>
    api.app.inject({
      method: 'GET',
      url,
      headers: {
        'x-forwarded-for': `10.9.9.9, ${address}`,
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });

  it('limits each account on its own, and refills over the minute', async () => {
    for (let index = 0; index < LIMITS.perAccount; index += 1) {
      expect((await api.call('listItems', { token: maria })).status).toBe(200);
    }
    const refused = await api.call('listItems', { token: maria });
    expect(refused.status).toBe(429);
    expect(refused.error).toMatchObject({ code: 'rate_limited', retryable: true });
    // One request's worth comes back every 60 / 5 = 12 seconds.
    expect(refused.error.retryAfterSeconds).toBe(12);
    // Another account from the same address is not held up.
    expect((await api.call('listItems', { token: jo })).status).toBe(200);
    // Logged once per run of refusals, never with the address.
    expect((await api.call('listItems', { token: maria })).status).toBe(429);
    const logged = api.logLines.filter((line) => line['msg'] === 'request rate limited');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ rateLimit: 'account' });
    expect(JSON.stringify(logged[0])).not.toContain('127.0.0.1');

    api.clock.now += 60_000;
    expect((await api.call('listItems', { token: maria })).status).toBe(200);
  });

  it('gives requests no sign-in protects a small budget per address', async () => {
    for (let index = 0; index < LIMITS.publicPerAddress; index += 1) {
      expect((await from('203.0.113.9', '/v1/no-such-thing')).statusCode).toBe(404);
    }
    const refused = await from('203.0.113.9', '/v1/no-such-thing');
    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBe('6');
    expect(refused.json()).toMatchObject({ error: { code: 'rate_limited' } });
    // Another address, and the health checks, go on.
    expect((await from('203.0.113.10', '/v1/no-such-thing')).statusCode).toBe(404);
    expect((await from('203.0.113.9', '/health/live')).statusCode).toBe(200);
    // Only the nearest proxy's entry counts: a client cannot pick a fresh address.
    const spoofed = await api.app.inject({
      method: 'GET',
      url: '/v1/no-such-thing',
      headers: { 'x-forwarded-for': '198.18.0.1, 203.0.113.9' },
    });
    expect(spoofed.statusCode).toBe(429);
  });

  it('limits every request from one address, signed in or not', async () => {
    // Without a sign-in the guard answers 401, which still costs the address.
    for (let index = 0; index < LIMITS.perAddress; index += 1) {
      expect((await from('198.51.100.7', '/v1/items')).statusCode).toBe(401);
    }
    expect((await from('198.51.100.7', '/v1/items')).statusCode).toBe(429);
    // Refused before the guard, so even a signed-in request from there waits.
    expect((await from('198.51.100.7', '/v1/items', jo)).statusCode).toBe(429);
    expect((await from('198.51.100.8', '/v1/items', jo)).statusCode).toBe(200);
  });
});

/**
 * A browser sends a preflight with no token before a page's own requests (cors.ts). From an
 * origin the web app is served from it costs its address only, so the web app cannot use up
 * the small budget for requests no sign-in protects by itself; from any other origin it is one
 * of those requests, as every OPTIONS was before there was a web app.
 */
describe('request limits for a browser’s preflights (real Postgres)', () => {
  const WEB = 'https://app.listora.test';
  const PUBLIC = DEFAULT_RATE_LIMITS.publicPerAddress;
  let api: TestApi;
  let before: TestApi;

  beforeAll(async () => {
    // The limits every deployment starts with: 60 a minute for requests no sign-in protects.
    api = await createTestApi('preflightlimits', {
      rateLimits: DEFAULT_RATE_LIMITS,
      webOrigins: [WEB],
    });
    before = await createTestApi('preflightbefore', { rateLimits: DEFAULT_RATE_LIMITS });
  });

  afterAll(async () => {
    await api.close();
    await before.close();
  });

  const preflight = (target: TestApi, address: string, origin: string) =>
    target.app.inject({
      method: 'OPTIONS',
      url: '/v1/items',
      headers: {
        'x-forwarded-for': address,
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });

  it('answers sixty-one preflights in a minute from a listed origin, and many more', async () => {
    expect(PUBLIC).toBe(60);
    for (let index = 0; index < PUBLIC * 3; index += 1) {
      expect((await preflight(api, '203.0.113.20', WEB)).statusCode, String(index)).toBe(204);
    }
    // They left the small budget alone: the same address still has all of it.
    for (let index = 0; index < PUBLIC; index += 1) {
      const unknown = await api.app.inject({
        method: 'GET',
        url: '/v1/no-such-thing',
        headers: { 'x-forwarded-for': '203.0.113.20' },
      });
      expect(unknown.statusCode, String(index)).toBe(404);
    }
  });

  it('refuses the sixty-first preflight in a minute from any other origin', async () => {
    for (let index = 0; index < PUBLIC; index += 1) {
      const answer = await preflight(api, '203.0.113.21', 'https://evil.example');
      expect(answer.statusCode, String(index)).toBe(404);
    }
    const refused = await preflight(api, '203.0.113.21', 'https://evil.example');
    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBe('1');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    // The listed origin's preflights from that address still go through.
    expect((await preflight(api, '203.0.113.21', WEB)).statusCode).toBe(204);
  });

  it('still limits a listed origin by its address, in an answer its page can read', async () => {
    const perAddress = DEFAULT_RATE_LIMITS.perAddress;
    for (let index = 0; index < perAddress; index += 1) {
      const answer = await preflight(api, '203.0.113.22', WEB);
      if (answer.statusCode !== 204) throw new Error(`preflight ${String(index)} was refused`);
    }
    const refused = await preflight(api, '203.0.113.22', WEB);
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ error: { code: 'rate_limited', retryable: true } });
    expect(refused.headers['retry-after']).toBe('1');
    expect(refused.headers['access-control-allow-origin']).toBe(WEB);
    expect(refused.headers['access-control-expose-headers']).toContain('retry-after');
    expect(refused.headers['access-control-allow-methods']).toBeUndefined();
  });

  it('counts every preflight as a request no sign-in protects when no origin is listed', async () => {
    for (let index = 0; index < PUBLIC; index += 1) {
      expect((await preflight(before, '203.0.113.23', WEB)).statusCode, String(index)).toBe(404);
    }
    expect((await preflight(before, '203.0.113.23', WEB)).statusCode).toBe(429);
  });
});
