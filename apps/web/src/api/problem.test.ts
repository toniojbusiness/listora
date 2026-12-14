import { expect, test } from 'vitest';

import { SignInError } from '../session/driver.ts';
import { SignedOutError } from '../session/session.ts';
import { errorResponse } from '../testing/app.tsx';
import type { ApiProblem } from './problem.ts';
import { problemOf, problemWords, unreachable, unwrap } from './problem.ts';

async function problemFrom(response: Response): Promise<ApiProblem> {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  return problemOf(response, body);
}

test("the API's error is kept whole: its words, code, and what to do", async () => {
  const problem = await problemFrom(
    errorResponse(422, 'validation_failed', 'Some fields are invalid. Fix them and try again.', {
      fieldErrors: [{ field: 'name', message: 'is required' }],
    }),
  );
  expect(problem).toMatchObject({
    status: 422,
    code: 'validation_failed',
    message: 'Some fields are invalid. Fix them and try again.',
    retryable: false,
    requestId: 'r1',
    fieldErrors: [{ field: 'name', message: 'is required' }],
  });
});

test('a conflict is shown in the words the API chose', async () => {
  const problem = await problemFrom(
    errorResponse(409, 'version_conflict', 'This item was changed somewhere else. Reload it.'),
  );
  expect(problemWords(problem)).toEqual({
    message: 'This item was changed somewhere else. Reload it.',
    retryable: false,
  });
});

test.each([
  [1, '1 second'],
  [30, '30 seconds'],
  [60, '1 minute'],
  [61, '2 minutes'],
  [600, '10 minutes'],
])('too many requests with a wait of %i s says "%s"', async (seconds, words) => {
  const problem = await problemFrom(
    errorResponse(429, 'rate_limited', 'Too many requests. Try again in a moment.', {
      retryAfterSeconds: seconds,
    }),
  );
  expect(problemWords(problem)).toEqual({
    message: 'Too many requests. Try again in a moment.',
    advice: `You can try again in ${words}.`,
    retryable: true,
  });
});

test('the wait is read from the Retry-After header when the body has none', () => {
  const response = new Response('slow down', { status: 429, headers: { 'retry-after': '12' } });
  const problem = problemOf(response, undefined);
  expect(problem).toMatchObject({ code: 'unreadable', retryAfterSeconds: 12, retryable: true });
  expect(problemWords(problem).advice).toBe('You can try again in 12 seconds.');
});

test("an answer that is not the API's own is never shown as it came", () => {
  const response = new Response('<html>502 Bad Gateway</html>', {
    status: 502,
    headers: { 'x-request-id': 'gw-1' },
  });
  const problem = problemOf(response, undefined);
  expect(problem.message).toBe("Listora isn't available right now. Try again in a moment.");
  expect(problem).toMatchObject({ retryable: true, requestId: 'gw-1' });
});

test('unwrap gives the data of a call that worked and throws the problem of one that did not', () => {
  expect(unwrap({ data: { ok: true }, response: new Response(null, { status: 200 }) })).toEqual({
    ok: true,
  });
  const failed = errorResponse(404, 'not_found', 'Client was not found.');
  expect(() =>
    unwrap({
      error: { error: { code: 'not_found', message: 'Client was not found.' } },
      response: failed,
    }),
  ).toThrow('Client was not found.');
});

test('anything thrown becomes words, and never a stack or a status', () => {
  expect(problemWords(unreachable()).message).toContain('Check your internet connection');
  expect(problemWords(new SignInError('invalid_code', "That code isn't right.")).message).toBe(
    "That code isn't right.",
  );
  expect(problemWords(new SignedOutError()).message).toBe('Your session has ended. Sign in again.');
  expect(problemWords(new TypeError("Cannot read properties of undefined (reading 'x')"))).toEqual({
    message: 'Something went wrong in Listora. Try again.',
    retryable: true,
  });
  expect(problemWords('boom').message).toBe('Something went wrong in Listora. Try again.');
});
