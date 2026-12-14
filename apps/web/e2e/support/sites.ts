// The addresses the browser tests use.

/** The stack site's port; the pool site takes the next one. Each worktree sets its own. */
export const WEB_PORT = Number(process.env['LISTORA_WEB_PORT'] ?? '5173');

/** The test build, against the local stack's real API. */
export const STACK_ORIGIN = `http://127.0.0.1:${String(WEB_PORT)}`;

/** The production build, set up for a user pool. */
export const POOL_ORIGIN = `http://127.0.0.1:${String(WEB_PORT + 1)}`;

/** The local stack's API (`npm run e2e:stack` sets it); a port nothing listens on otherwise. */
export const STACK_API_URL = process.env['LISTORA_E2E_API_BASE_URL'] ?? 'http://127.0.0.1:9';

/** The stack's control endpoint: seeds, and the code the dev sign-in "emailed". */
export const STACK_CONTROL_URL = process.env['LISTORA_E2E_CONTROL_URL'] ?? 'http://127.0.0.1:9';

/**
 * For a test that needs the local stack: fails, saying how to run it, when Playwright was started
 * without one. Such a test never skips, so a green run always had the stack.
 */
export function requireStack(): void {
  if (process.env['LISTORA_E2E_API_BASE_URL'] === undefined) {
    throw new Error('This test needs the local stack: run it through `npm run e2e:web`.');
  }
}

/** The stack's signed-in seller. */
export const STACK_EMAIL = process.env['LISTORA_E2E_EMAIL'] ?? 'e2e@listora.test';

/**
 * The pool site's settings. The addresses are reserved names that resolve nowhere: the tests
 * answer every request to them, and one that slipped past would fail instead of reaching anyone.
 */
export const POOL = {
  apiBaseUrl: 'https://api.listora.test',
  photoBaseUrl: 'https://photos.listora.test',
  region: 'us-east-1',
  clientId: 'e2ewebclient',
} as const;

/** The pool's public endpoint for that region, which the pool site's tests answer for. */
export const POOL_ENDPOINT = `https://cognito-idp.${POOL.region}.amazonaws.com/`;
