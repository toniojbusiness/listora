/**
 * Browser callers (docs/features/security.md, "Browser callers"). The web app is a page on
 * another origin than the API, so a browser lets it read the API's answers only when the API
 * says so. `WEB_ORIGINS` lists the exact origins that may; it is empty by default, and then
 * nothing in this file is installed: the API answers as it did before there was a web app.
 *
 * With origins listed:
 *
 * - An answer to a request from a listed origin names that origin
 *   (`Access-Control-Allow-Origin`) and lets the page read the request id, `Retry-After`, and
 *   `WWW-Authenticate`. The headers are written as the answer leaves, whatever made it, so the
 *   page can read a `429` and a `401` too.
 * - A preflight from a listed origin is answered `204` with the methods and request headers
 *   the web app uses, counted against its address only (rate-limits.ts): it carries no token
 *   by design, and the web app must not lock itself out with its own preflights.
 * - Any other origin gets none of this: its preflight finds no endpoint, as before.
 * - Every answer but a stored file's says `Cache-Control: no-store` and
 *   `X-Content-Type-Options: nosniff`, so a browser never keeps a seller's or a client's
 *   details on the computer's disk, nor shows them from Back after sign-out.
 *
 * It admits a page, never a person: a request from a listed origin with no valid token is still
 * `401`. There is never a wildcard, never `Access-Control-Allow-Credentials` (the web app sends
 * a bearer token, which a browser never adds on its own), and the origin of a request is never
 * echoed back because it was sent.
 */
import { LOCAL_STORAGE_ROUTE_PREFIX } from '@listora/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** The methods a listed origin's page may use. */
export const WEB_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

/**
 * The request headers a listed origin's page may send: its token, a JSON body, the retry key,
 * its own request id, the ask for compressed answers (compression.ts), and the word the seller
 * typed before something is removed (confirm.ts).
 */
export const WEB_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  'idempotency-key',
  'x-request-id',
  'x-listora-compression',
  'listora-confirm',
] as const;

/** The answer headers a listed origin's page may read, besides the ones a browser always shows. */
export const WEB_EXPOSED_HEADERS = ['x-request-id', 'retry-after', 'www-authenticate'] as const;

/** How long a browser may remember a preflight's answer: two hours (each browser caps it lower). */
export const PREFLIGHT_MAX_AGE_SECONDS = 7200;

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);
const NO_STORE = /(?:^|,)\s*no-store\s*(?:,|$)/i;

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * A preflight from a listed origin, which the request limits count against its address
     * only. Always false when no origin is listed.
     */
    webPreflight: boolean;
  }
}

/**
 * Why `value` cannot be a web origin, or undefined when it can: exactly what a browser sends in
 * `Origin` (scheme, host, and a port only when it is not the scheme's own), over https. Plain
 * http is only for a page served from this computer, in development (`loopbackHttp`).
 */
export function webOriginProblem(
  value: string,
  options: { loopbackHttp: boolean },
): string | undefined {
  if (value.includes('*')) return 'has a wildcard; list each origin';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'is not an origin such as https://app.example.com';
  }
  // `URL.origin` is the browser's own serialization, so anything it changes (a path, a trailing
  // slash, capitals, a default port, a user name) would never match a request's `Origin`.
  if (url.origin !== value) {
    return 'must be an origin exactly as a browser sends it: scheme and host, no path';
  }
  if (url.protocol === 'https:') return undefined;
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) {
    return options.loopbackHttp
      ? undefined
      : 'is plain http, which is only for a page on this computer with AUTH_DRIVER=dev';
  }
  return 'must be an https origin';
}

/**
 * Installs the answer headers for browser callers and recognizes their preflights. Call it
 * before the request limits, which count a recognized preflight on its own terms. With no
 * origin it only names the request property: no hook is installed and no answer changes.
 */
export function registerWebOrigins(app: FastifyInstance, origins: readonly string[]): void {
  app.decorateRequest('webPreflight', false);
  if (origins.length === 0) return;
  for (const origin of origins) {
    // Config checks its own values; this is for a caller that builds the app directly.
    const problem = webOriginProblem(origin, { loopbackHttp: true });
    if (problem !== undefined) throw new Error(`Web origin ${JSON.stringify(origin)} ${problem}`);
  }
  const listed: ReadonlySet<string> = new Set(origins);
  const listedOrigin = (request: FastifyRequest): string | undefined => {
    const origin = request.headers.origin;
    return origin !== undefined && listed.has(origin) ? origin : undefined;
  };

  app.addHook('onRequest', (request, _reply, done) => {
    request.webPreflight =
      listedOrigin(request) !== undefined &&
      request.method === 'OPTIONS' &&
      request.headers['access-control-request-method'] !== undefined;
    done();
  });

  // As the answer leaves, so it holds for every answer whatever made it: a route, a refusal by
  // the request limits or the token check, an error, or no endpoint at all.
  app.addHook('onSend', async (request, reply, payload) => {
    // The answer depends on who asks, which any cache on the way must know whoever asked.
    reply.header('vary', varyWithOrigin(reply.getHeader('vary')));
    if (!servesStoredFile(request)) {
      // A route may say more about caching (`private, no-store`), never less.
      const cacheControl = reply.getHeader('cache-control');
      if (typeof cacheControl !== 'string' || !NO_STORE.test(cacheControl)) {
        reply.header('cache-control', 'no-store');
      }
      reply.header('x-content-type-options', 'nosniff');
    }
    const origin = listedOrigin(request);
    if (origin !== undefined) {
      reply.header('access-control-allow-origin', origin);
      reply.header('access-control-expose-headers', WEB_EXPOSED_HEADERS.join(', '));
    }
    return payload;
  });
}

/**
 * Answers the preflights `registerWebOrigins` recognized. Call it after the request limits, so
 * a preflight is counted before it is answered. Does nothing when no origin is listed.
 */
export function registerWebPreflights(app: FastifyInstance, origins: readonly string[]): void {
  if (origins.length === 0) return;
  app.addHook('onRequest', async (request, reply) => {
    if (!request.webPreflight) return undefined;
    // Returning the reply ends the request here: no route is looked for.
    return reply
      .code(204)
      .header('access-control-allow-methods', WEB_METHODS.join(', '))
      .header('access-control-allow-headers', WEB_REQUEST_HEADERS.join(', '))
      .header('access-control-max-age', String(PREFLIGHT_MAX_AGE_SECONDS))
      .send();
  });
}

/**
 * The local storage driver's files (photos), which carry their own cache rules: a public photo
 * is kept by the browser as the CDN's are in production.
 */
function servesStoredFile(request: FastifyRequest): boolean {
  return (request.routeOptions.url ?? '').startsWith(LOCAL_STORAGE_ROUTE_PREFIX);
}

function varyWithOrigin(current: ReturnType<FastifyReply['getHeader']>): string {
  const values = (Array.isArray(current) ? current.join(',') : String(current ?? ''))
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
  if (values.includes('*') || values.some((value) => value.toLowerCase() === 'origin')) {
    return values.join(', ');
  }
  return ['Origin', ...values].join(', ');
}
