import { ConfigError, type WebConfig } from '../config/config.ts';
import { CognitoDriver } from './cognito-driver.ts';
import type { SignInDriver } from './driver.ts';

/**
 * The sign-in driver the configuration names. The dev driver is loaded only inside a build that
 * asked for it: `__LISTORA_DEV_SIGN_IN__` is a constant at build time, so in a production build
 * the branch, the import, and the driver's file are gone, and a `config.json` that names the dev
 * driver stops the app instead of signing anyone in.
 */
export async function createDriver(config: WebConfig): Promise<SignInDriver> {
  if (config.signIn.driver === 'cognito') {
    return new CognitoDriver({ region: config.signIn.region, clientId: config.signIn.clientId });
  }
  if (__LISTORA_DEV_SIGN_IN__) {
    const { DevDriver } = await import('./dev-driver.ts');
    return new DevDriver({ apiBaseUrl: config.apiBaseUrl });
  }
  throw new ConfigError('This build of Listora has no dev sign-in.');
}
