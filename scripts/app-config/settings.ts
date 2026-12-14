// The app's signed settings file (docs/features/server-discovery.md): what it holds, how it is
// signed, and how it is checked. The app checks a file the same way
// (apps/ios/Packages/Core/Sources/Core/ServerDiscovery/ServerSettingsVerifier.swift), and the
// fixture both sides' tests read keeps the two in step.
import {
  createPrivateKey,
  createPublicKey,
  sign as signBytes,
  verify as verifyBytes,
} from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/** Names the file's layout. It is signed with the payload, so a signature fits one layout only. */
export const FORMAT = 'listora-app-config/1';

/** The app reads no file larger than this. */
export const MAX_FILE_BYTES = 16 * 1024;

/** The seller's notice is one or two sentences. */
export const MAX_NOTICE_LENGTH = 500;

/** Where the server is and how to sign in. Nothing here is a secret. */
export interface ServerSettings {
  /** Rises with every file. The app never goes back to a lower one. */
  readonly sequence: number;
  readonly apiBaseURL: string;
  /** Where listing photos are served from, when not from the API itself. */
  readonly mediaBaseURL?: string;
  readonly signIn: {
    readonly region: string;
    readonly userPoolId: string;
    /** The pool's public app client: it has no secret. */
    readonly clientId: string;
  };
  /** Plain words for the seller, shown on the sign-in screen. */
  readonly notice?: string;
}

export class SettingsError extends Error {}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
const CLIENT_ID = /^[\w+]{1,128}$/;
const POOL_SUFFIX = /^[0-9A-Za-z]{1,55}$/;

function fail(message: string): never {
  throw new SettingsError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim() === '') return fail(`${key} must be text`);
  return value;
}

/** An absolute https address with a host and no user, password, query, or fragment. */
function httpsAddress(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail(`${name} must be an absolute https address`);
  }
  if (url.protocol !== 'https:') return fail(`${name} must use https`);
  if (url.hostname === '') return fail(`${name} must have a host`);
  if (url.username !== '' || url.password !== '') {
    return fail(`${name} must not contain a user or password`);
  }
  if (url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) {
    return fail(`${name} must not have a query or fragment`);
  }
  return raw;
}

/**
 * Checks the settings the way the app does and returns them with only the fields the app reads.
 * Throws `SettingsError` naming the first problem.
 */
export function validateSettings(input: unknown): ServerSettings {
  if (!isRecord(input)) return fail('the settings must be an object');
  const sequence = input['sequence'];
  if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 1) {
    return fail('sequence must be a whole number of 1 or more');
  }
  const apiBaseURL = httpsAddress(text(input, 'apiBaseURL'), 'apiBaseURL');
  const mediaBaseURL =
    input['mediaBaseURL'] === undefined
      ? undefined
      : httpsAddress(text(input, 'mediaBaseURL'), 'mediaBaseURL');
  const signIn = input['signIn'];
  if (!isRecord(signIn)) return fail('signIn must be an object');
  const region = text(signIn, 'region');
  if (!REGION.test(region)) return fail('signIn.region must be an AWS region such as us-east-1');
  const userPoolId = text(signIn, 'userPoolId');
  const prefix = `${region}_`;
  if (!userPoolId.startsWith(prefix) || !POOL_SUFFIX.test(userPoolId.slice(prefix.length))) {
    return fail('signIn.userPoolId must be a user pool id of that region, such as us-east-1_AbCd');
  }
  const clientId = text(signIn, 'clientId');
  if (!CLIENT_ID.test(clientId)) return fail('signIn.clientId must be a Cognito app client id');
  const notice = input['notice'] === undefined ? undefined : text(input, 'notice').trim();
  if (notice !== undefined && notice.length > MAX_NOTICE_LENGTH) {
    return fail(`notice must be at most ${String(MAX_NOTICE_LENGTH)} characters`);
  }
  return {
    sequence,
    apiBaseURL,
    ...(mediaBaseURL === undefined ? {} : { mediaBaseURL }),
    signIn: { region, userPoolId, clientId },
    ...(notice === undefined ? {} : { notice }),
  };
}

/** The bytes a signature covers: the format's name, a line break, then the payload as written. */
function signedBytes(payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${FORMAT}\n`, 'utf8'), payload]);
}

/** The signed file for `settings`, as the text to publish. */
export function signSettings(settings: ServerSettings, privateKey: KeyObject): string {
  const payload = Buffer.from(JSON.stringify(validateSettings(settings)), 'utf8');
  const signature = signBytes(null, signedBytes(payload), privateKey);
  const file = {
    format: FORMAT,
    payload: payload.toString('base64'),
    signature: signature.toString('base64'),
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

function base64(value: unknown, name: string): Buffer {
  // Standard base64 with its padding, which is all the app's decoder takes.
  if (
    typeof value !== 'string' ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    return fail(`${name} is not base64`);
  }
  return Buffer.from(value, 'base64');
}

/**
 * Reads a signed file as the app does: it is accepted only when one of `publicKeys` made its
 * signature and its settings pass every check. Throws `SettingsError` otherwise.
 */
export function verifySettings(
  file: string | Buffer,
  publicKeys: readonly KeyObject[],
): ServerSettings {
  const bytes = typeof file === 'string' ? Buffer.from(file, 'utf8') : file;
  if (bytes.length > MAX_FILE_BYTES) return fail('the file is too large');
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    return fail('the file is not JSON');
  }
  if (!isRecord(parsed)) return fail('the file is not a settings file');
  if (parsed['format'] !== FORMAT) return fail(`the file's format is not ${FORMAT}`);
  const payload = base64(parsed['payload'], 'payload');
  const signature = base64(parsed['signature'], 'signature');
  const signed = signedBytes(payload);
  if (!publicKeys.some((key) => verifyBytes(null, signed, key, signature))) {
    return fail('the signature does not match a public key built into the app');
  }
  let settings: unknown;
  try {
    settings = JSON.parse(payload.toString('utf8'));
  } catch {
    return fail('the payload is not JSON');
  }
  return validateSettings(settings);
}

// An Ed25519 key in the standard containers is a fixed header followed by its 32 bytes.
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** The private key of a 32-byte seed. For tests, whose keys must be the same on every run. */
export function privateKeyFromSeed(seed: Buffer): KeyObject {
  if (seed.length !== 32) return fail('an Ed25519 seed is 32 bytes');
  return createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
}

/** A public key as the app's configuration writes it: its 32 bytes in base64. */
export function publicKeyText(key: KeyObject): string {
  const der = createPublicKey(key).export({ format: 'der', type: 'spki' });
  return der.subarray(SPKI_PREFIX.length).toString('base64');
}

/** The public key that `publicKeyText` wrote. */
export function publicKeyFromText(value: string): KeyObject {
  const raw = base64(value, 'the public key');
  if (raw.length !== 32) return fail('an Ed25519 public key is 32 bytes');
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}
