/**
 * What a run's record keeps of its steps (`automation_run.steps`): each step and its time, and,
 * on the last step of a run whose script refused the change, what the script saw
 * (`ScriptSeen`): on 2026-12-18 five Depop posts ended as "Depop kept changing the category",
 * and the record held nothing of what Depop's form had shown.
 */
import { describe, expect, it } from 'vitest';

import type { ScriptResult } from '../runner/types.ts';
import { runSteps } from './runner-sessions.ts';

const seen = { category: ['Women', 'Bottoms', 'Jeans'], looks: [{ fill: 1, box: 'Trousers' }] };
const ran = (value: unknown): ScriptResult<unknown> => ({
  ok: true,
  value,
  mutated: false,
  steps: ['get the photos', 'fill in the listing'],
  stepMs: [12.4, 38_211.6],
});

describe("a run's steps, as its record keeps them", () => {
  it("keeps what a refusing script saw on the run's last step", () => {
    const refused = { type: 'rejected', code: 'form_not_kept', message: 'Depop kept ...', seen };
    expect(runSteps(ran(refused))).toEqual([
      { name: 'get the photos', ms: 12 },
      { name: 'fill in the listing', ms: 38_212, seen },
    ]);
  });

  it('keeps steps and times only for every other run', () => {
    const plain = [
      { name: 'get the photos', ms: 12 },
      { name: 'fill in the listing', ms: 38_212 },
    ];
    // A refusal without notes, a change that went through, notes that are not an object.
    expect(runSteps(ran({ type: 'rejected', code: 'validation_failed', message: 'No.' }))).toEqual(
      plain,
    );
    expect(runSteps(ran({ type: 'applied', seen }))).toEqual(plain);
    expect(runSteps(ran({ type: 'rejected', code: 'x', message: 'No.', seen: 'Trousers' }))).toEqual(
      plain,
    );
    expect(runSteps(ran(null))).toEqual(plain);
    // A run that stopped has its failure, never notes.
    expect(
      runSteps({
        ok: false,
        mutated: false,
        steps: ['get the photos'],
        failure: { kind: 'timeout', step: 'get the photos', screenshotKey: null },
      }),
    ).toEqual([{ name: 'get the photos', ms: null }]);
  });
});
