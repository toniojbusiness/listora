// Runs before every test file of the `web` project (vitest.config.ts).
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// A build sets this constant by name (vite.config.ts); the tests cover the dev sign-in too.
(globalThis as { __LISTORA_DEV_SIGN_IN__?: boolean }).__LISTORA_DEV_SIGN_IN__ = true;

// Testing Library only clears the page by itself when the test functions are globals.
afterEach(cleanup);
