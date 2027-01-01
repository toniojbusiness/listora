import { describe, expect, it } from 'vitest';

import { CONFORMANCE_STEP_TIMEOUT_MS } from './conformance-driver.ts';
import { EDIT_PRICE_DRAWN_MS } from './fake-poshmark.ts';

describe("the fake Poshmark's timing under the conformance suite", () => {
  it("draws an edit page's price section late, yet in at most half of a step's time", () => {
    // Late enough that a script which does not wait for the section finds no price field.
    expect(EDIT_PRICE_DRAWN_MS).toBeGreaterThanOrEqual(500);
    // The step that sets the price waits for the section and then fills it in, all within one
    // step's time. With a fifth of that time to spare, a busy runner made it time out.
    expect(EDIT_PRICE_DRAWN_MS).toBeLessThanOrEqual(CONFORMANCE_STEP_TIMEOUT_MS / 2);
  });
});
