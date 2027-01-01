import type { ErrorResponse, FieldError, KnownErrorCode } from '@listora/api-contract';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** The contract's codes an HTTP response can carry; the other two appear only inside a failed authorization. */
type ContractErrorCode = Exclude<
  KnownErrorCode,
  'marketplace_authorization_denied' | 'marketplace_authorization_failed'
>;

/**
 * Codes newer than the contract's list of known codes, and their HTTP status. The contract lets
 * a client meet a code it does not know and show its `message` (`ErrorCode`), which is what the
 * app installed before such a code does. `confirmation_required` (confirm.ts) joins
 * `KnownErrorCode` with the clients that show the typed box.
 */
export const NEWER_ERROR_STATUS = { confirmation_required: 409 } as const;

/** Codes an HTTP response can carry. */
export type HttpErrorCode = ContractErrorCode | keyof typeof NEWER_ERROR_STATUS;

/** HTTP status per error code, exactly as `KnownErrorCode` in openapi.yaml documents them. */
export const ERROR_STATUS = {
  invalid_request: 400,
  unauthenticated: 401,
  quota_exceeded: 402,
  forbidden: 403,
  not_found: 404,
  version_conflict: 409,
  invalid_state_transition: 409,
  already_exists: 409,
  idempotency_key_in_progress: 409,
  upload_incomplete: 409,
  upload_expired: 409,
  marketplace_not_connected: 409,
  marketplace_reauth_required: 409,
  marketplace_action_unavailable: 409,
  app_update_required: 409,
  pack_refused: 409,
  connection_read_only: 409,
  payload_too_large: 413,
  validation_failed: 422,
  idempotency_key_reused: 422,
  rate_limited: 429,
  ai_budget_exceeded: 429,
  internal_error: 500,
  service_unavailable: 503,
} as const satisfies Record<ContractErrorCode, number>;

/** Codes whose request can succeed later unchanged (retried with the same Idempotency-Key). */
const RETRYABLE_CODES: ReadonlySet<HttpErrorCode> = new Set([
  'idempotency_key_in_progress',
  'rate_limited',
  'ai_budget_exceeded',
  'internal_error',
  'service_unavailable',
]);

/** The contract's `fieldErrors` holds at most 100 entries. */
const MAX_FIELD_ERRORS = 100;

export interface ApiErrorOptions {
  fieldErrors?: readonly FieldError[];
  retryAfterSeconds?: number;
  cause?: unknown;
}

/**
 * An error with a contract error code. Route code throws it; the error handler turns it into
 * an `ErrorResponse`. `message` must be safe to show to the user: no secrets, no internals.
 */
export class ApiError extends Error {
  readonly code: HttpErrorCode;
  readonly statusCode: number;
  readonly fieldErrors: readonly FieldError[] | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: HttpErrorCode, message: string, options: ApiErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiError';
    this.code = code;
    this.statusCode = code in NEWER_ERROR_STATUS ? 409 : ERROR_STATUS[code as ContractErrorCode];
    this.fieldErrors = options.fieldErrors;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }

  get retryable(): boolean {
    return RETRYABLE_CODES.has(this.code);
  }
}

/** What the seller calls the thing a field holds, by the last part of the field's path. */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  amount: 'The amount',
  businessName: 'The business name',
  category: 'The category',
  code: 'The code',
  codeLetters: 'The letters',
  cost: 'The cost',
  description: 'The description',
  email: 'The email address',
  floorPrice: 'The lowest price',
  incurredOn: 'The day',
  itemCount: 'The number of items',
  listPrice: 'The price',
  miles: 'The miles',
  month: 'The month',
  name: 'The name',
  phone: 'The phone number',
  price: 'The price',
  returnedOn: 'The day',
  soldAt: 'The sold date',
  timeZone: 'The time zone',
  title: 'The title',
  total: 'The total',
  upc: 'The barcode',
};

/** How a field's message starts when it says what the value must be: "must be at most 80". */
const SAYS_WHAT_FITS = /^(?:must|may|is|was|has|can|needs|only) /;

const GENERIC_MISFIT = "Something you typed doesn't fit. Check what you typed, then try again.";

/**
 * The one sentence the app shows for a refused request, from its first problem: the problem's
 * own words when they are a sentence, the thing's name and what fits when the seller knows the
 * thing by a name ("The price must be more than zero."), and else a sentence that names nothing
 * of the app's inner parts.
 */
function misfitSentence(fieldErrors: readonly FieldError[]): string {
  const [first] = fieldErrors;
  if (first === undefined) return GENERIC_MISFIT;
  if (/^[A-Z].*[.?!]$/.test(first.message)) return first.message;
  const parts = first.field
    .replaceAll(/\[\d+\]/g, '')
    .split('.')
    .filter((part) => part !== 'amountCents' && part !== 'currency');
  const name = FIELD_NAMES[parts.at(-1) ?? ''];
  return name !== undefined && SAYS_WHAT_FITS.test(first.message)
    ? `${name} ${first.message}.`
    : GENERIC_MISFIT;
}

/** `422 validation_failed` with one entry per problem. */
export function validationFailed(fieldErrors: readonly FieldError[], message?: string): ApiError {
  return new ApiError('validation_failed', message ?? misfitSentence(fieldErrors), {
    fieldErrors,
  });
}

export function notFound(what: string): ApiError {
  const which = /^(?:The|A|An) /.test(what)
    ? what.charAt(0).toLowerCase() + what.slice(1)
    : `that ${what.toLowerCase()}`;
  return new ApiError(
    'not_found',
    `Listora can't find ${which}. It may have been removed. Go back and pull down to refresh.`,
  );
}

export function errorBody(error: ApiError, requestId: string): ErrorResponse {
  const fieldErrors = error.fieldErrors?.slice(0, MAX_FIELD_ERRORS);
  return {
    error: {
      // The wire contract takes a code its list does not name yet (`ErrorCode`); the server's
      // own type is the list, so the one newer code is said here (see `HttpErrorCode`).
      code: error.code as ErrorResponse['error']['code'],
      message: error.message,
      retryable: error.retryable,
      requestId,
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: error.retryAfterSeconds }),
      ...(fieldErrors && fieldErrors.length > 0 ? { fieldErrors } : {}),
    },
  };
}

export function sendError(reply: FastifyReply, error: ApiError): FastifyReply {
  if (error.retryAfterSeconds !== undefined) {
    reply.header('retry-after', String(error.retryAfterSeconds));
  }
  if (error.code === 'unauthenticated') reply.header('www-authenticate', 'Bearer');
  return reply.code(error.statusCode).send(errorBody(error, reply.request.id));
}

/**
 * Every error leaves the API as an `ErrorResponse`. Fastify's own errors (malformed JSON, a
 * body over the size limit, an unsupported content type) map to the contract's codes; anything
 * unexpected becomes `500 internal_error` with a generic message, and only the log has details.
 */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    const apiError = toApiError(error);
    if (apiError.statusCode >= 500) {
      request.log.error({ err: error }, 'request failed');
    } else if (!(error instanceof ApiError)) {
      request.log.info({ err: error }, 'request rejected');
    }
    return sendError(reply, apiError);
  });

  app.setNotFoundHandler((request, reply) =>
    sendError(
      reply,
      new ApiError(
        'not_found',
        "The app asked for something Listora doesn't have. Close the app, open it again, and try once more.",
      ),
    ),
  );
}

function toApiError(error: FastifyError): ApiError {
  if (error instanceof ApiError) return error;
  switch (error.code) {
    case 'FST_ERR_CTP_BODY_TOO_LARGE':
      return new ApiError(
        'payload_too_large',
        'That is too much to send at once. Try again with less text or fewer photos.',
      );
    case 'FST_ERR_CTP_INVALID_MEDIA_TYPE':
      return new ApiError(
        'invalid_request',
        "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
      );
    case 'FST_ERR_CTP_EMPTY_JSON_BODY':
    case 'FST_ERR_CTP_INVALID_JSON_BODY':
      return new ApiError(
        'invalid_request',
        "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
      );
    default:
      break;
  }
  // Fastify's body parser reports malformed JSON as a plain 400 SyntaxError.
  if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
    return new ApiError(
      'invalid_request',
      "Listora couldn't read what the app sent. Close the app, open it again, and try once more.",
    );
  }
  return new ApiError(
    'internal_error',
    "Something went wrong on Listora's side, not yours. Wait a minute, then try again.",
    {
      cause: error,
    },
  );
}
