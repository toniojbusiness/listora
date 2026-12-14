// The key pair that signs the app's settings file. The private key lives outside the repository,
// in ~/.config/listora/app-config-signing/, readable by its owner only. It is never printed,
// logged, or copied: this file reads it only to sign.
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

import { SettingsError, publicKeyFromText, publicKeyText } from './settings.ts';

const PRIVATE_KEY_FILE = 'private-key.pem';

/** The folder of the signing key. `LISTORA_APP_CONFIG_KEY_DIR` moves it, for the tool's tests. */
export function keyDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(
    env['LISTORA_APP_CONFIG_KEY_DIR'] ??
      join(homedir(), '.config', 'listora', 'app-config-signing'),
  );
}

function resolved(path: string): string {
  let existing = path;
  while (!existsSync(existing)) existing = dirname(existing);
  return join(realpathSync(existing), path.slice(existing.length));
}

/** The private key must never sit where git could pick it up. */
function refuseInside(repositoryRoot: string, directory: string): void {
  const root = resolved(repositoryRoot);
  const target = resolved(directory);
  if (target === root || target.startsWith(root + sep)) {
    throw new SettingsError(
      `The signing key cannot live inside the repository (${directory}). Keep it in ~/.config/listora/app-config-signing/.`,
    );
  }
}

/**
 * Creates the key pair, once. Returns the public key as the app's configuration writes it.
 * Refuses when a key already exists: replacing it would lock every installed app out of new
 * settings, since each one trusts only the public key it was built with.
 */
export function createSigningKey(directory: string, repositoryRoot: string): string {
  refuseInside(repositoryRoot, directory);
  const path = join(directory, PRIVATE_KEY_FILE);
  if (existsSync(path)) {
    throw new SettingsError(
      `A signing key already exists in ${directory}. It is kept: every installed app trusts only the public key it was built with.`,
    );
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const { privateKey } = generateKeyPairSync('ed25519');
  // "wx": never writes over a file, even one created since the check above.
  writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    mode: 0o600,
    flag: 'wx',
  });
  chmodSync(path, 0o600);
  return publicKeyText(privateKey);
}

/** Reads the signing key. Refuses one that anybody but its owner can read. */
export function loadSigningKey(directory: string, repositoryRoot: string): KeyObject {
  refuseInside(repositoryRoot, directory);
  const path = join(directory, PRIVATE_KEY_FILE);
  if (!existsSync(path)) {
    throw new SettingsError(
      `No signing key in ${directory}. Create it once with: node scripts/app-config/app-config.ts init`,
    );
  }
  if ((statSync(path).mode & 0o077) !== 0) {
    throw new SettingsError(`${path} can be read by other users. Run: chmod 600 '${path}'`);
  }
  const key = createPrivateKey(readFileSync(path));
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new SettingsError(`${path} is not an Ed25519 key.`);
  }
  return key;
}

/** A setting's value in an xcconfig file, with the "$()" that guards "//" taken out. */
function xcconfigValue(file: string, name: string): string {
  const pattern = new RegExp(`^\\s*${name}\\s*=(.*)$`, 'm');
  const match = pattern.exec(readFileSync(file, 'utf8'));
  return (match?.[1] ?? '').replaceAll('$()', '').trim();
}

/** What the release app is built with: the public keys it trusts and where it looks. */
export interface BuiltIn {
  readonly publicKeys: readonly KeyObject[];
  readonly publicKeyTexts: readonly string[];
  readonly urls: readonly string[];
}

export function builtIn(xcconfig: string): BuiltIn {
  const publicKeyTexts = xcconfigValue(xcconfig, 'SERVER_DISCOVERY_PUBLIC_KEYS')
    .split(/\s+/)
    .filter(Boolean);
  return {
    publicKeyTexts,
    publicKeys: publicKeyTexts.map(publicKeyFromText),
    urls: xcconfigValue(xcconfig, 'SERVER_DISCOVERY_URLS').split(/\s+/).filter(Boolean),
  };
}
