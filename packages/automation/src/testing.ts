/**
 * Test-only (`@listora/automation/testing`): the seller's device for tests outside this package.
 * `TestPhone` runs the calls the server hands a phone the way the app's web view does, in the
 * phone runtime on headless Chromium (phone/test-host.ts), signed in to a fake marketplace site,
 * so an API or worker test can be the installed app end to end.
 */
import type { Browser, BrowserContext, Page } from 'playwright-core';

import type { SessionCookie } from '@listora/connections';

import type { PhoneHost } from './phone/host.ts';
import { runPhoneCall, type PhoneCallInput } from './phone/runtime.ts';
import { PlaywrightPhoneHost } from './phone/test-host.ts';
import { loadChromium } from './runner/playwright.ts';

export { silentLogger, stubPhotos } from './test-support.ts';

export interface TestPhoneOptions {
  /**
   * The runtime script the device runs its calls with, as the app does with the one the server
   * hands it (`getPhoneRuntime`, the phone bundle): loaded into a controller page of its own
   * and called as `listoraPhone.run(input)`, reaching the marketplace page through the
   * `listora` message handler. Without one, the calls run this package's runtime directly.
   */
  runtime?: string;
}

export class TestPhone {
  readonly #browser: Browser;
  readonly #webData: BrowserContext;
  readonly #runtime: string | undefined;

  private constructor(browser: Browser, webData: BrowserContext, runtime: string | undefined) {
    this.#browser = browser;
    this.#webData = webData;
    this.#runtime = runtime;
  }

  /** A device whose web view is signed in with `cookies` (the session the seller linked). */
  static async start(
    cookies: readonly SessionCookie[],
    options: TestPhoneOptions = {},
  ): Promise<TestPhone> {
    const browser = await (await loadChromium()).launch({ headless: true });
    const webData = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      storageState: { cookies: cookies.map((cookie) => ({ ...cookie })), origins: [] },
    });
    return new TestPhone(browser, webData, options.runtime);
  }

  /**
   * Runs one call the server handed the phone (a run's `call.input`) and returns the answer the
   * app sends back. The pauses between actions and sessions are skipped, as nothing here needs
   * them: the server still counts and spaces the runs.
   */
  async run(input: unknown): Promise<unknown> {
    const host = new PlaywrightPhoneHost(await this.#webData.newPage());
    const call = JSON.parse(JSON.stringify(input)) as PhoneCallInput;
    try {
      if (this.#runtime !== undefined) return await this.#runScript(this.#runtime, call, host);
      return await runPhoneCall(call, host, {
        pacing: { random: () => 0, sleep: () => Promise.resolve() },
      });
    } finally {
      await host.page.close();
    }
  }

  /** Runs the call with a runtime script, in a controller page that holds no session. */
  async #runScript(runtime: string, call: PhoneCallInput, host: PhoneHost): Promise<unknown> {
    const context = await this.#browser.newContext();
    try {
      const controller = await context.newPage();
      await bridge(controller, host);
      await controller.addScriptTag({ content: runtime });
      const unpaced: PhoneCallInput = {
        ...call,
        startDelayMs: 0,
        pacing: { actionDelayMs: [0, 0], keystrokeDelayMs: [0, 0], sessionGapMs: [0, 0] },
      };
      return await controller.evaluate(
        (input) =>
          (
            globalThis as unknown as { listoraPhone: { run(call: unknown): Promise<unknown> } }
          ).listoraPhone.run(JSON.parse(input)),
        JSON.stringify(unpaced),
      );
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    await this.#browser.close();
  }
}

/** One message of the runtime script to the app (bundle-entry.ts). */
interface HostMessage {
  method: string;
  args: Record<string, unknown>;
}

/**
 * Gives the controller page the app's `listora` message handler, answered by `host`. A failure
 * crosses as its message alone, as the app's does (`HOST_FAILURES`).
 */
async function bridge(controller: Page, host: PhoneHost): Promise<void> {
  await controller.exposeFunction('listoraHost', async (message: HostMessage) => {
    try {
      return { value: (await answer(host, message)) ?? null };
    } catch (thrown) {
      return { error: thrown instanceof Error ? thrown.message : String(thrown) };
    }
  });
  await controller.evaluate(() => {
    const page = globalThis as unknown as {
      listoraHost(message: unknown): Promise<{ value: unknown } | { error: string }>;
      webkit: unknown;
    };
    page.webkit = {
      messageHandlers: {
        listora: {
          postMessage: async (message: unknown) => {
            const answered = await page.listoraHost(message);
            if ('error' in answered) throw new Error(answered.error);
            return answered.value;
          },
        },
      },
    };
  });
}

function answer(host: PhoneHost, { method, args }: HostMessage): Promise<unknown> | undefined {
  const timeoutMs = Number(args['timeoutMs']);
  switch (method) {
    case 'navigate':
      return host.navigate(String(args['url']), timeoutMs);
    case 'evaluate':
      return host.evaluate(
        String(args['body']),
        args['args'] as Record<string, unknown>,
        timeoutMs,
      );
    case 'pageData':
      return host.pageData(String(args['name']), timeoutMs);
    case 'settle':
      return host.settle(timeoutMs);
    case 'state':
      return host.state();
    case 'acceptNextDialog':
      return host.acceptNextDialog();
    case 'fetchPhoto':
      return host.fetchPhoto(String(args['url']), timeoutMs);
    case 'handOff':
      return host.handOff(args as { kind: string; marketplace: string });
    // Never waited for: the app shows them, a test has no use for them.
    case 'log':
    case 'progress':
      return undefined;
    default:
      throw new Error(`the runtime asked the app for ${method}, which it does not know`);
  }
}
