/**
 * A browser session's steps as an operator reads them: each step with its time, and what the
 * session's script saw when it gave up on the change (`automation_run.steps`), when the run
 * kept it.
 */
import { describe, expect, it } from 'vitest';

import { runSteps } from './load.ts';

describe("a browser session's steps, read from its run", () => {
  it('reads each step with its time, and what the script saw where the run kept it', () => {
    const seen = { category: ['Women', 'Bottoms', 'Jeans'], looks: [{ fill: 1, box: 'Trousers' }] };
    expect(
      runSteps([
        { name: 'get the photos', ms: 12 },
        { name: 'fill in the listing', ms: 38_212, seen },
      ]),
    ).toEqual([
      { name: 'get the photos', durationMs: 12 },
      { name: 'fill in the listing', durationMs: 38_212, seen },
    ]);
  });

  it('reads a run without steps, a step without a time, and leaves out anything else', () => {
    expect(runSteps(null)).toEqual([]);
    expect(
      runSteps([
        { name: 'open the listing', ms: null },
        'post',
        { ms: 4 },
        { name: 'post', seen: 'x' },
      ]),
    ).toEqual([
      { name: 'open the listing', durationMs: null },
      { name: 'post', durationMs: null },
    ]);
  });
});
