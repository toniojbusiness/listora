// Runs before every test file of the `web` project (vitest.config.ts).
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// A build sets this constant by name (vite.config.ts); the tests cover the dev sign-in too.
(globalThis as { __LISTORA_DEV_SIGN_IN__?: boolean }).__LISTORA_DEV_SIGN_IN__ = true;

/**
 * The day every web test runs on, whatever the computer's calendar says: the fixtures are dated
 * around it. A screen writes the year of a day in another year than this one ("Dec 3, 2026"), so
 * without it the tests that read "Dec 3" failed from the first minute of 2027 on. Only the date is
 * pinned, from before a test file's own constants: timers run as ever. A test about another day
 * sets its own (`vi.setSystemTime`), and the next test is on this one again.
 */
const TODAY = new Date('2026-12-15T17:00:00Z');
vi.setSystemTime(TODAY);
beforeEach(() => {
  vi.setSystemTime(TODAY);
});

// Testing Library only clears the page by itself when the test functions are globals.
afterEach(cleanup);
