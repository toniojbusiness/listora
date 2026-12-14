// Runs before every test file of the `web` project (vitest.config.ts).
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library only clears the page by itself when the test functions are globals.
afterEach(cleanup);
