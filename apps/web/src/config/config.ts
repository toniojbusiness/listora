// What the app is told when it starts, not what is built into it: `/config.json`, a file of the
// site itself. It holds addresses and the public sign-in client, never a secret or any data
// (docs/features/web.md, "config.json").

/** How people sign in: the user pool's web client, or the local dev endpoints of the API. */
export type SignInConfig =
  | { readonly driver: 'cognito'; readonly region: string; readonly clientId: string }
  | { readonly driver: 'dev' };

export interface WebConfig {
  /** The API's origin, without a trailing slash. */
  readonly apiBaseUrl: string;
  /** Where photos are read from, without a trailing slash. */
  readonly photoBaseUrl: string;
  readonly signIn: SignInConfig;
  /** Minutes without use before the app signs out by itself. A setting, not a constant. */
  readonly idleSignOutMinutes: number;
}

/** The configuration is missing or wrong; the app cannot start. Safe to show. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export const DEFAULT_IDLE_SIGN_OUT_MINUTES = 30;
const MAX_IDLE_SIGN_OUT_MINUTES = 24 * 60;

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigError(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || value === '') throw new ConfigError(`${what} is required`);
  return value;
}

/** An origin the app may talk to: https, or plain http on this computer only. */
function origin(value: unknown, what: string): string {
  let url: URL;
  try {
    url = new URL(text(value, what));
  } catch {
    throw new ConfigError(`${what} must be an address`);
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new ConfigError(`${what} must be an https address`);
  }
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new ConfigError(`${what} must be an address and nothing else`);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function signIn(value: unknown): SignInConfig {
  const raw = record(value, 'signIn');
  const driver = raw['driver'];
  if (driver === 'dev') return { driver };
  if (driver !== 'cognito') throw new ConfigError('signIn.driver must be cognito or dev');
  const region = text(raw['region'], 'signIn.region');
  if (!/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(region)) {
    throw new ConfigError('signIn.region must be an AWS region');
  }
  const clientId = text(raw['clientId'], 'signIn.clientId');
  if (!/^[\w+]{1,128}$/.test(clientId)) throw new ConfigError('signIn.clientId is not a client id');
  return { driver, region, clientId };
}

function idleMinutes(value: unknown): number {
  if (value === undefined) return DEFAULT_IDLE_SIGN_OUT_MINUTES;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_IDLE_SIGN_OUT_MINUTES
  ) {
    throw new ConfigError(
      `idleSignOutMinutes must be a whole number from 1 to ${String(MAX_IDLE_SIGN_OUT_MINUTES)}`,
    );
  }
  return value;
}

/** The configuration, checked field by field; anything wrong stops the app before it asks. */
export function parseConfig(value: unknown): WebConfig {
  const raw = record(value, 'config.json');
  return {
    apiBaseUrl: origin(raw['apiBaseUrl'], 'apiBaseUrl'),
    photoBaseUrl: origin(raw['photoBaseUrl'], 'photoBaseUrl'),
    signIn: signIn(raw['signIn']),
    idleSignOutMinutes: idleMinutes(raw['idleSignOutMinutes']),
  };
}

/** Reads `/config.json` from the site the page came from. */
export async function loadConfig(fetcher: typeof fetch = fetch): Promise<WebConfig> {
  let response: Response;
  try {
    response = await fetcher('/config.json', { cache: 'no-store' });
  } catch {
    throw new ConfigError('Listora could not load its settings. Check your internet connection.');
  }
  if (!response.ok) throw new ConfigError('Listora could not load its settings.');
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ConfigError('config.json is not JSON');
  }
  return parseConfig(body);
}
