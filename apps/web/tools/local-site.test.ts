// @vitest-environment node
import { expect, test } from 'vitest';

import { parseConfig } from '../src/config/config.ts';
import { devSignInAsked, localConfig } from './local-site.ts';
import { contentSecurityPolicy, securityHeaders } from './security-headers.ts';

const site = {
  apiBaseUrl: 'https://api.example.com',
  photoBaseUrl: 'https://photos.example.com',
  cognitoRegion: 'us-east-1',
};

test('the policy names everything the page may load or talk to, and nothing else', () => {
  expect(contentSecurityPolicy(site, true).split('; ')).toEqual([
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' blob: https://photos.example.com",
    "connect-src 'self' https://api.example.com https://cognito-idp.us-east-1.amazonaws.com https://photos.example.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "require-trusted-types-for 'script'",
    'upgrade-insecure-requests',
  ]);
});

test('the policy never allows inline code, eval, or any other site', () => {
  for (const https of [true, false]) {
    const policy = contentSecurityPolicy(site, https);
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|\*|data:|http:\/\//);
  }
});

test('on this computer the site is plain http, so nothing is rewritten to https', () => {
  const local = { apiBaseUrl: 'http://127.0.0.1:3000', photoBaseUrl: 'http://127.0.0.1:3000' };
  const policy = contentSecurityPolicy({ ...local, cognitoRegion: undefined }, false);
  expect(policy).not.toContain('upgrade-insecure-requests');
  expect(policy).toContain("connect-src 'self' http://127.0.0.1:3000;");
  expect(policy).not.toContain('cognito');
  expect(securityHeaders({ ...local, cognitoRegion: undefined }, false)).not.toHaveProperty(
    'Strict-Transport-Security',
  );
});

test('every file is served with the same headers', () => {
  expect(securityHeaders(site, true)).toEqual({
    'Content-Security-Policy': contentSecurityPolicy(site, true),
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  });
});

test('the dev sign-in is used only when the environment names it', () => {
  expect(devSignInAsked({})).toBe(false);
  expect(devSignInAsked({ NODE_ENV: 'development' })).toBe(false);
  expect(devSignInAsked({ LISTORA_WEB_DEV_SIGN_IN: 'true' })).toBe(false);
  expect(devSignInAsked({ LISTORA_WEB_DEV_SIGN_IN: '1' })).toBe(true);
  expect(localConfig({ LISTORA_WEB_DEV_SIGN_IN: '1' })).toEqual({
    apiBaseUrl: 'http://127.0.0.1:3000',
    photoBaseUrl: 'http://127.0.0.1:3000',
    signIn: { driver: 'dev' },
  });
});

test('with no sign-in named the server refuses to start instead of guessing', () => {
  expect(() => localConfig({})).toThrow('LISTORA_WEB_DEV_SIGN_IN=1');
  expect(() => localConfig({ LISTORA_WEB_COGNITO_REGION: 'us-east-1' })).toThrow(
    'LISTORA_WEB_COGNITO_CLIENT_ID',
  );
});

test('a local pool configuration is one the app accepts', () => {
  const config = localConfig({
    LISTORA_WEB_API_URL: 'https://api.example.com',
    LISTORA_WEB_PHOTO_URL: 'https://photos.example.com',
    LISTORA_WEB_COGNITO_REGION: 'us-east-1',
    LISTORA_WEB_COGNITO_CLIENT_ID: 'webclient',
    LISTORA_WEB_IDLE_MINUTES: '10',
  });
  expect(parseConfig(config)).toEqual({
    apiBaseUrl: 'https://api.example.com',
    photoBaseUrl: 'https://photos.example.com',
    signIn: { driver: 'cognito', region: 'us-east-1', clientId: 'webclient' },
    idleSignOutMinutes: 10,
  });
});
