import type { components } from '@listora/api-contract/types';

type ErrorBody = components['schemas']['ApiError'];
export type FieldError = components['schemas']['FieldError'];

/**
 * A request that did not work, in words the seller can read. The message is the API's own
 * (apps/api/src/errors.ts: every message is written to be shown); the page adds words only for
 * what the API cannot say, such as not being reached at all.
 */
export class ApiProblem extends Error {
  /** The HTTP status; undefined when the API gave no answer. */
  readonly status: number | undefined;
  /** The contract's error code, or `unreachable` / `unreadable` for what never had one. */
  readonly code: string;
  /** Whether the same request can work later, unchanged. */
  readonly retryable: boolean;
  /** How long the API asked the caller to wait. */
  readonly retryAfterSeconds: number | undefined;
  readonly fieldErrors: readonly FieldError[];
  /** The request's id in the API's log, for a report. */
  readonly requestId: string | undefined;

  constructor(options: {
    message: string;
    code: string;
    status?: number;
    retryable?: boolean;
    retryAfterSeconds?: number;
    fieldErrors?: readonly FieldError[];
    requestId?: string;
  }) {
    super(options.message);
    this.name = 'ApiProblem';
    this.code = options.code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.fieldErrors = options.fieldErrors ?? [];
    this.requestId = options.requestId;
  }
}

/** The request never got an answer: no connection, or the API is down. */
export function unreachable(): ApiProblem {
  return new ApiProblem({
    code: 'unreachable',
    message: "Listora can't be reached. Check your internet connection, then try again.",
    retryable: true,
  });
}

function isErrorBody(value: unknown): value is { error: ErrorBody } {
  if (typeof value !== 'object' || value === null) return false;
  const error = (value as Record<string, unknown>)['error'];
  if (typeof error !== 'object' || error === null) return false;
  const { code, message } = error as Record<string, unknown>;
  return typeof code === 'string' && typeof message === 'string';
}

/** The problem an error answer describes. `body` is the parsed answer, if it had one. */
export function problemOf(response: Response, body: unknown): ApiProblem {
  const header = Number(response.headers.get('retry-after'));
  const waitFromHeader = Number.isFinite(header) && header > 0 ? header : undefined;
  if (isErrorBody(body)) {
    const { error } = body;
    const wait = error.retryAfterSeconds ?? waitFromHeader;
    return new ApiProblem({
      status: response.status,
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      requestId: error.requestId,
      ...(wait === undefined ? {} : { retryAfterSeconds: wait }),
      ...(error.fieldErrors === undefined ? {} : { fieldErrors: error.fieldErrors }),
    });
  }
  // Not the API's own answer: something in front of it answered (a gateway, a timeout).
  const requestId = response.headers.get('x-request-id');
  return new ApiProblem({
    status: response.status,
    code: 'unreadable',
    message:
      response.status === 429
        ? 'Too many requests. Try again in a moment.'
        : "Listora isn't available right now. Try again in a moment.",
    retryable: response.status === 429 || response.status >= 500,
    ...(waitFromHeader === undefined ? {} : { retryAfterSeconds: waitFromHeader }),
    ...(requestId === null ? {} : { requestId }),
  });
}

/** What an openapi-fetch call answers. */
export interface ApiResult<Data> {
  readonly data?: Data;
  readonly error?: unknown;
  readonly response: Response;
}

/** The data of a call that worked; an `ApiProblem` is thrown for one that did not. */
export function unwrap<Data>(result: ApiResult<Data>): Data {
  if (result.response.ok) return result.data as Data;
  throw problemOf(result.response, result.error);
}

/** How long to wait, in words: "30 seconds", "1 minute", "2 minutes". */
function waitInWords(seconds: number): string {
  if (seconds < 60) {
    const whole = Math.max(1, Math.ceil(seconds));
    return whole === 1 ? '1 second' : `${String(whole)} seconds`;
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${String(minutes)} minutes`;
}

export interface ProblemWords {
  /** What went wrong. */
  readonly message: string;
  /** What to do about it, when there is something more to say. */
  readonly advice?: string;
  /** Whether "Try again" makes sense. */
  readonly retryable: boolean;
}

/** Any thrown thing as words for the page. Never a stack, a status number, or a code. */
export function problemWords(problem: unknown): ProblemWords {
  if (problem instanceof ApiProblem) {
    if (problem.retryAfterSeconds !== undefined && problem.status === 429) {
      return {
        message: problem.message,
        advice: `You can try again in ${waitInWords(problem.retryAfterSeconds)}.`,
        retryable: true,
      };
    }
    return { message: problem.message, retryable: problem.retryable };
  }
  // The sign-in's and the session's errors carry words written to be shown.
  if (
    problem instanceof Error &&
    (problem.name === 'SignInError' || problem.name === 'SignedOutError')
  ) {
    return { message: problem.message, retryable: false };
  }
  return { message: 'Something went wrong in Listora. Try again.', retryable: true };
}
