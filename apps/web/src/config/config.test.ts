import { expect, test } from 'vitest';

import { ConfigError, loadConfig, parseConfig } from './config.ts';

const pool = {
  apiBaseUrl: 'https://api.example.com/',
  photoBaseUrl: 'https://photos.example.com',
  signIn: { driver: 'cognito', region: 'us-east-1', clientId: 'abc123' },
};

test('a deployed configuration is read, with the idle time defaulted', () => {
  expect(parseConfig(pool)).toEqual({
    apiBaseUrl: 'https://api.example.com',
    photoBaseUrl: 'https://photos.example.com',
    signIn: { driver: 'cognito', region: 'us-east-1', clientId: 'abc123' },
    idleSignOutMinutes: 30,
  });
});

test('the idle time is a setting', () => {
  expect(parseConfig({ ...pool, idleSignOutMinutes: 10 }).idleSignOutMinutes).toBe(10);
});

test('a local configuration may use plain http on this computer and the dev sign-in', () => {
  const config = parseConfig({
    apiBaseUrl: 'http://127.0.0.1:3000',
    photoBaseUrl: 'http://127.0.0.1:3000',
    signIn: { driver: 'dev' },
  });
  expect(config.signIn).toEqual({ driver: 'dev' });
  expect(config.apiBaseUrl).toBe('http://127.0.0.1:3000');
});

test.each([
  ['plain http elsewhere', { ...pool, apiBaseUrl: 'http://api.example.com' }, 'apiBaseUrl'],
  [
    'a password in an address',
    { ...pool, apiBaseUrl: 'https://u:p@api.example.com' },
    'apiBaseUrl',
  ],
  ['a script address', { ...pool, photoBaseUrl: 'javascript:alert(1)' }, 'photoBaseUrl'],
  ['no API address', { ...pool, apiBaseUrl: undefined }, 'apiBaseUrl'],
  ['an unknown driver', { ...pool, signIn: { driver: 'password' } }, 'signIn.driver'],
  [
    'a region that is not one',
    { ...pool, signIn: { ...pool.signIn, region: 'evil.example' } },
    'region',
  ],
  [
    'a client id with a slash',
    { ...pool, signIn: { ...pool.signIn, clientId: 'a/b' } },
    'clientId',
  ],
  ['an idle time of zero', { ...pool, idleSignOutMinutes: 0 }, 'idleSignOutMinutes'],
  ['an idle time in words', { ...pool, idleSignOutMinutes: '30' }, 'idleSignOutMinutes'],
  ['a list', [], 'config.json'],
])('%s is refused', (_name, value, field) => {
  expect(() => parseConfig(value)).toThrow(ConfigError);
  expect(() => parseConfig(value)).toThrow(field);
});

test('the file is read from the site itself and never cached', async () => {
  const calls: [RequestInfo | URL, RequestInit | undefined][] = [];
  const config = await loadConfig(async (input, init) => {
    calls.push([input, init]);
    return Response.json(pool);
  });
  expect(config.apiBaseUrl).toBe('https://api.example.com');
  expect(calls).toEqual([['/config.json', { cache: 'no-store' }]]);
});

test('a missing file or no connection stops the app with words', async () => {
  await expect(loadConfig(async () => new Response('', { status: 404 }))).rejects.toThrow(
    'could not load its settings',
  );
  await expect(
    loadConfig(async () => {
      throw new TypeError('Failed to fetch');
    }),
  ).rejects.toThrow('Check your internet connection');
  await expect(loadConfig(async () => new Response('<html>'))).rejects.toThrow('not JSON');
});
