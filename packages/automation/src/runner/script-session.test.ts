/**
 * A step's time limit and a stopped run's report, on a backend that only records what it is
 * asked: a step acts no more once the clock is past its limit, whatever became of its timer, a
 * wait gets no more than the step has left, and a run that stopped reports within its own limit
 * even when the page no longer answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { automationProfile } from '../profiles.ts';
import { Pacing } from '../safety/pacing.ts';
import { PageChangedError } from './errors.ts';
import {
  REPORT_LIMIT_MS,
  ScriptSession,
  type InspectedPage,
  type PageBackend,
} from './script-session.ts';
import type { ScriptResult } from './types.ts';

const STEP_MS = 30_000;
const INSPECTED: InspectedPage = {
  title: 'Sell',
  challengeFrames: [],
  hasPasswordField: false,
  matchedSelectors: [],
  text: '',
};
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

/** A backend that answers at once and notes each use; `hangs`: its page stops answering reads. */
function backend(): PageBackend & { uses: string[]; timeouts: number[]; hangs: boolean } {
  const page = {
    uses: [] as string[],
    timeouts: [] as number[],
    hangs: false,
    setTimeout: (ms: number) => {
      page.timeouts.push(ms);
    },
    goto: () => Promise.resolve(),
    click: () => Promise.resolve(),
    fill: () => Promise.resolve(),
    focus: () => Promise.resolve(),
    press: () => Promise.resolve(),
    select: () => Promise.resolve(),
    check: () => Promise.resolve(),
    upload: () => Promise.resolve(),
    acceptNextDialog: () => undefined,
    waitFor: () => Promise.resolve(),
    waitForPath: () => Promise.resolve(),
    url: () => 'https://www.depop.com/products/create/',
    status: () => 200,
    retryAfterSeconds: () => null,
    clearStatus: () => undefined,
    exists: (selector: string) => {
      page.uses.push(`exists ${selector}`);
      return Promise.resolve(true);
    },
    count: () => Promise.resolve(1),
    text: () => Promise.resolve(null),
    texts: () => Promise.resolve([]),
    attribute: () => Promise.resolve(null),
    attributes: () => Promise.resolve([]),
    value: () => Promise.resolve(null),
    pageData: () => (page.hangs ? never<unknown>() : Promise.resolve(null)),
    inspect: () => Promise.resolve(INSPECTED),
    read: () => (page.hangs ? never<unknown>() : Promise.resolve(null)),
    screenshot: () => (page.hangs ? never<string | null>() : Promise.resolve(null)),
  };
  return page;
}

function session(page: PageBackend): ScriptSession {
  return new ScriptSession(page, {
    profile: automationProfile('depop'),
    pacing: new Pacing(automationProfile('depop').pacing, { sleep: () => Promise.resolve() }),
    logger: { debug: () => undefined, warn: () => undefined },
    stepTimeoutMs: STEP_MS,
    close: () => Promise.resolve([]),
  });
}

/** The run's result once it has one, and whether it has. */
function watch<T>(run: Promise<ScriptResult<T>>): { result: ScriptResult<T> | null } {
  const seen: { result: ScriptResult<T> | null } = { result: null };
  void run.then((result) => {
    seen.result = result;
  });
  return seen;
}

describe('a step and its time limit', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('acts no more once the clock is past its limit, even when its timer never fired', async () => {
    // The iPhone app's hidden page is paused with the app: the clock goes on and no timer
    // fires. A step with 120 seconds ran 148.8 that way (2026-12-16).
    const page = backend();
    const seen = watch(
      session(page).run(
        'create',
        (step) =>
          step('fill in the listing', { mutates: false }, async (driver) => {
            await driver.exists('#first');
            vi.setSystemTime(Date.now() + STEP_MS + 5_000);
            await driver.exists('#second');
            return 'filled';
          }),
        new AbortController().signal,
      ),
    );
    await vi.advanceTimersByTimeAsync(REPORT_LIMIT_MS);

    expect(seen.result).toMatchObject({
      ok: false,
      mutated: false,
      failure: { kind: 'timeout', step: 'fill in the listing' },
    });
    // The page was never asked for the second read.
    expect(page.uses).toEqual(['exists #first']);
  });

  it('reports a wait that failed past the limit as the step running out of time', async () => {
    const page = backend();
    page.exists = () => {
      vi.setSystemTime(Date.now() + STEP_MS + 1);
      return Promise.reject(new Error('element_timeout: #gone'));
    };
    const seen = watch(
      session(page).run(
        'create',
        (step) =>
          step('fill in the listing', { mutates: false }, (driver) => driver.exists('#gone')),
        new AbortController().signal,
      ),
    );
    await vi.advanceTimersByTimeAsync(REPORT_LIMIT_MS);

    expect(seen.result).toMatchObject({ ok: false, failure: { kind: 'timeout' } });
  });

  it("gives a wait no more than the step's time that is left", async () => {
    const page = backend();
    const result = await session(page).run(
      'create',
      (step) =>
        step('fill in the listing', { mutates: false }, async (driver) => {
          await driver.exists('#early');
          vi.setSystemTime(Date.now() + STEP_MS - 4_000);
          await driver.exists('#late');
          return 'filled';
        }),
      new AbortController().signal,
    );

    expect(result).toMatchObject({ ok: true, value: 'filled' });
    // The step's own wait (nine tenths of its time), the same for an early read, then what is
    // left and a second, so the step's own end is what reports.
    expect(page.timeouts).toEqual([STEP_MS * 0.9, STEP_MS * 0.9, 5_000]);
  });

  it('reports a stopped run within its own limit when the page no longer answers', async () => {
    // Each read of a page that stopped answering used to wait a whole step's time: 984 seconds
    // for a step with 120 (2026-11-07).
    const page = backend();
    page.hangs = true;
    const seen = watch(
      session(page).run(
        'create',
        (step) =>
          step('fill in the listing', { mutates: false }, () =>
            Promise.reject(new PageChangedError("Depop's listing form has no Post button.")),
          ),
        new AbortController().signal,
      ),
    );
    await vi.advanceTimersByTimeAsync(REPORT_LIMIT_MS - 1);
    expect(seen.result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(seen.result).toMatchObject({
      ok: false,
      failure: {
        kind: 'error',
        code: 'element_missing',
        step: 'fill in the listing',
        screenshotKey: null,
      },
    });
    expect(seen.result).not.toHaveProperty('failure.evidence');
    // No read of the report was given more than the report's own time.
    expect(Math.max(...page.timeouts.slice(1))).toBeLessThanOrEqual(REPORT_LIMIT_MS);
  });
});
