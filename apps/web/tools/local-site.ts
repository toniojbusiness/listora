// What the dev and preview servers add to stand in for the deployed site on this computer:
// `/config.json`, written from the environment (a deploy writes the real one next to the built
// files), and, on the preview server, the headers the deployed site is served with.
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Plugin } from 'vite';

import { securityHeaders, type SiteAddresses } from './security-headers.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The site's `config.json`, as `src/config/config.ts` reads it. */
export interface LocalConfig {
  readonly apiBaseUrl: string;
  readonly photoBaseUrl: string;
  readonly signIn:
    | { readonly driver: 'dev' }
    | { readonly driver: 'cognito'; readonly region: string; readonly clientId: string };
  readonly idleSignOutMinutes?: number;
}

/** Whether this build was asked, by name, to hold the dev sign-in. */
export function devSignInAsked(env: Env): boolean {
  return env['LISTORA_WEB_DEV_SIGN_IN'] === '1';
}

/**
 * The local `config.json`, from the environment (docs/features/web.md, "Local development").
 * The dev sign-in is used only when `LISTORA_WEB_DEV_SIGN_IN=1` names it; otherwise the pool's
 * web client must be given, and with neither the server refuses to start instead of guessing.
 */
export function localConfig(env: Env): LocalConfig {
  const apiBaseUrl = env['LISTORA_WEB_API_URL'] ?? 'http://127.0.0.1:3000';
  // Locally the API's storage driver serves the photos.
  const photoBaseUrl = env['LISTORA_WEB_PHOTO_URL'] ?? apiBaseUrl;
  const idle = env['LISTORA_WEB_IDLE_MINUTES'];
  const idleSignOutMinutes = idle === undefined ? {} : { idleSignOutMinutes: Number(idle) };
  if (devSignInAsked(env)) {
    return { apiBaseUrl, photoBaseUrl, signIn: { driver: 'dev' }, ...idleSignOutMinutes };
  }
  const region = env['LISTORA_WEB_COGNITO_REGION'];
  const clientId = env['LISTORA_WEB_COGNITO_CLIENT_ID'];
  if (region === undefined || clientId === undefined) {
    throw new Error(
      "The web app needs a sign-in: set LISTORA_WEB_DEV_SIGN_IN=1 to use the local API's dev " +
        'sign-in, or LISTORA_WEB_COGNITO_REGION and LISTORA_WEB_COGNITO_CLIENT_ID for a user pool.',
    );
  }
  return {
    apiBaseUrl,
    photoBaseUrl,
    signIn: { driver: 'cognito', region, clientId },
    ...idleSignOutMinutes,
  };
}

function addresses(config: LocalConfig): SiteAddresses {
  return {
    apiBaseUrl: config.apiBaseUrl,
    photoBaseUrl: config.photoBaseUrl,
    cognitoRegion: config.signIn.driver === 'cognito' ? config.signIn.region : undefined,
  };
}

type Next = () => void;

/**
 * Serves `/config.json` on the dev and preview servers and, on the preview server, sends the
 * deployed site's headers with every file. The dev server gets no content security policy: it
 * injects styles and reloads modules in ways the policy rightly refuses in production.
 */
export function localSite(env: Env): Plugin {
  const serve = (config: LocalConfig, headers: Record<string, string>) =>
    function listoraLocalSite(request: IncomingMessage, response: ServerResponse, next: Next) {
      for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
      if (request.url?.split('?')[0] !== '/config.json') {
        next();
        return;
      }
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify(config));
    };
  return {
    name: 'listora-local-site',
    configureServer(server) {
      server.middlewares.use(serve(localConfig(env), {}));
    },
    configurePreviewServer(server) {
      const config = localConfig(env);
      server.middlewares.use(serve(config, securityHeaders(addresses(config), false)));
    },
  };
}
