/**
 * Test-only (`@listora/automation/testing`): the seller's device for tests outside this package.
 * `TestPhone` runs the calls the server hands a phone the way the app's web view does, in the
 * phone runtime on headless Chromium (phone/test-host.ts), signed in to a fake marketplace site,
 * so an API or worker test can be the installed app end to end.
 */
import type { Browser, BrowserContext } from 'playwright-core';

import type { SessionCookie } from '@listora/connections';

import { runPhoneCall, type PhoneCallInput } from './phone/runtime.ts';
import { PlaywrightPhoneHost } from './phone/test-host.ts';
import { loadChromium } from './runner/playwright.ts';

export { silentLogger, stubPhotos } from './test-support.ts';

export class TestPhone {
  readonly #browser: Browser;
  readonly #webData: BrowserContext;

  private constructor(browser: Browser, webData: BrowserContext) {
    this.#browser = browser;
    this.#webData = webData;
  }

  /** A device whose web view is signed in with `cookies` (the session the seller linked). */
  static async start(cookies: readonly SessionCookie[]): Promise<TestPhone> {
    const browser = await (await loadChromium()).launch({ headless: true });
    const webData = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: { cookies: cookies.map((cookie) => ({ ...cookie })), origins: [] },
    });
    return new TestPhone(browser, webData);
  }

  /**
   * Runs one call the server handed the phone (a run's `call.input`) and returns the answer the
   * app sends back. The pauses between actions and sessions are skipped, as nothing here needs
   * them: the server still counts and spaces the runs.
   */
  async run(input: unknown): Promise<unknown> {
    const host = new PlaywrightPhoneHost(await this.#webData.newPage());
    try {
      return await runPhoneCall(JSON.parse(JSON.stringify(input)) as PhoneCallInput, host, {
        pacing: { random: () => 0, sleep: () => Promise.resolve() },
      });
    } finally {
      await host.page.close();
    }
  }

  async close(): Promise<void> {
    await this.#browser.close();
  }
}
