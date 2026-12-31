import {
  AiCallError,
  AiGuardError,
  type AiClient,
  type AiErrorCode,
  type AiTier,
  type QuotaCharge,
} from '@listora/ai';
import type { AnalysisResult } from '@listora/api-contract';
import { assertNever } from '@listora/shared';

import type { AnalysisInput } from './input.ts';
import { rewriteWeakListing, type RewriteOutcome } from './listing-rewrite.ts';
import { decodeAnalysisAnswer, ITEM_ANALYSIS_OUTPUT } from './output-schema.ts';
import { buildAnalysisRequest, listingOpening } from './prompt.ts';
import { buildAnalysisResult } from './result.ts';

/** `ai_usage_event.purpose` of every analysis call, both tiers. */
export const ANALYSIS_PURPOSE = 'item_analysis';

/** The plan unit each tier uses up when its call succeeds (plan section 5.4). */
export const ANALYSIS_QUOTA: Readonly<Record<AiTier, QuotaCharge>> = {
  standard: { metric: 'ai_items', units: 1 },
  premium: { metric: 'premium_identifications', units: 1 },
};

/** Provider calls one analysis makes at most: an answer that breaks the schema is retried once. */
export const MAX_ANALYSIS_ATTEMPTS = 2;

export interface AnalyzeOptions {
  readonly tier: AiTier;
  /** For an escalation: the standard analysis it re-checks. */
  readonly firstAnalysis?: AnalysisResult;
  /**
   * Whether a listing that does not read alive is written once more (`listing-rewrite.ts`);
   * on by default. The eval, which scores the facts a rewrite never changes, turns it off.
   */
  readonly rewriteWeakListing?: boolean;
  readonly signal?: AbortSignal;
}

export interface AnalysisOutcome {
  readonly result: AnalysisResult;
  /** Whether the result is worth a premium identification without the user asking for it. */
  readonly autoEscalate: boolean;
  readonly model: string;
  /** Calls made for the analysis itself, failed ones included; a rewrite is not one of them. */
  readonly attempts: number;
  /** What came of the listing's one rewrite, which most listings do not need. */
  readonly rewrite: RewriteOutcome;
  /** Metered cost of every call made, the rewrite's included, in micro-dollars. */
  readonly costMicros: number;
}

/**
 * Why an analysis failed, as the user sees it (`Analysis.failure`). `code` is stable
 * snake_case; `message` is safe to show; `retryable` says whether asking again may work.
 */
export class AnalysisFailedError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly attempts: number;
  readonly costMicros: number;

  constructor(
    failure: { code: string; message: string; retryable: boolean },
    spent: { attempts: number; costMicros: number },
    options?: ErrorOptions,
  ) {
    super(failure.message, options);
    this.name = 'AnalysisFailedError';
    this.code = failure.code;
    this.retryable = failure.retryable;
    this.attempts = spent.attempts;
    this.costMicros = spent.costMicros;
  }
}

/**
 * Analyzes one photo set with one structured call through `AiClient`, so the budget guards,
 * the plan quota, and metering apply to every attempt. An answer that does not match the
 * schema is rejected and the call is sent once more; a second bad answer, or any other
 * failure, throws `AnalysisFailedError`. Nothing here retries a provider outage: that is the
 * caller's decision, made visible to the user. A listing that does not read alive is written
 * once more before the result is returned, with one small text call that can fail nothing.
 */
export async function analyzeItem(
  client: AiClient,
  input: AnalysisInput,
  options: AnalyzeOptions,
): Promise<AnalysisOutcome> {
  const request = buildAnalysisRequest(
    input,
    options.firstAnalysis === undefined ? {} : { firstAnalysis: options.firstAnalysis },
  );
  let attempts = 0;
  let costMicros = 0;
  for (;;) {
    attempts += 1;
    try {
      const answer = await client.generate({
        context: {
          accountId: input.accountId,
          userId: input.userId,
          itemId: input.itemId,
          purpose: ANALYSIS_PURPOSE,
        },
        tier: options.tier,
        system: request.system,
        prompt: request.prompt,
        photoSetHash: input.photoSetHash,
        images: request.images,
        output: ITEM_ANALYSIS_OUTPUT,
        quota: ANALYSIS_QUOTA[options.tier],
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      costMicros += answer.costMicros;
      const decoded = decodeAnalysisAnswer(answer.output, {
        ownStyle: input.depopStyle !== undefined,
      });
      const written =
        options.rewriteWeakListing === false
          ? { output: decoded, rewrite: 'not_needed' as const, costMicros: 0 }
          : await rewriteWeakListing(client, decoded, {
              accountId: input.accountId,
              userId: input.userId,
              itemId: input.itemId,
              photoSetHash: input.photoSetHash,
              opening: listingOpening(input.photoSetHash),
              ...(input.depopStyle === undefined ? {} : { ownLayout: input.depopStyle }),
              ...(options.signal === undefined ? {} : { signal: options.signal }),
            });
      costMicros += written.costMicros;
      const { result, autoEscalate } = buildAnalysisResult(
        written.output,
        input,
        request.tagFacts,
        options.tier,
      );
      return {
        result,
        autoEscalate,
        model: answer.model,
        attempts,
        rewrite: written.rewrite,
        costMicros,
      };
    } catch (error) {
      if (error instanceof AiCallError) {
        costMicros += error.costMicros;
        if (error.code === 'invalid_output' && attempts < MAX_ANALYSIS_ATTEMPTS) continue;
      }
      throw new AnalysisFailedError(
        analysisFailure(error),
        { attempts, costMicros },
        {
          cause: error,
        },
      );
    }
  }
}

/** The user-facing failure for an error thrown by `AiClient.generate` or its guards. */
export function analysisFailure(error: unknown): {
  code: string;
  message: string;
  retryable: boolean;
} {
  if (error instanceof AiGuardError) {
    const { reason } = error;
    switch (reason.kind) {
      case 'kill_switch':
        return {
          code: 'ai_unavailable',
          message:
            "Listora's AI is paused right now. Fill in the details by hand, or try again in an hour.",
          retryable: true,
        };
      case 'account_blocked':
        return {
          code: 'ai_account_blocked',
          message:
            'The AI is turned off for this account. Tell us through Help and contact in Settings.',
          retryable: false,
        };
      case 'daily_budget':
        return {
          code: 'ai_budget_exceeded',
          message:
            "Today's AI allowance for this account is used up. It starts again within a day. Until then, fill in the details by hand.",
          retryable: true,
        };
      case 'quota':
        return {
          code: 'quota_exceeded',
          message:
            reason.metric === 'premium_identifications'
              ? "This month's premium identifications in your plan are used up."
              : "This month's AI item analyses in your plan are used up.",
          retryable: false,
        };
      default:
        return assertNever(reason);
    }
  }
  if (error instanceof AiCallError) {
    return { code: error.code, ...callFailure(error.code, error.retryable) };
  }
  return {
    code: 'internal_error',
    message: 'The analysis failed unexpectedly. Try again.',
    retryable: true,
  };
}

function callFailure(
  code: AiErrorCode,
  retryable: boolean,
): { message: string; retryable: boolean } {
  switch (code) {
    case 'invalid_output':
      return {
        message: "The AI's answer made no sense twice in a row. Try again.",
        retryable: true,
      };
    case 'truncated':
      return { message: "The AI's answer was cut off. Try again.", retryable: true };
    case 'refusal':
      return {
        message: 'The AI could not analyze these photos. Try different photos.',
        retryable: false,
      };
    case 'rate_limited':
    case 'provider_unavailable':
    case 'timeout':
    case 'connection':
      return {
        message: 'The AI is busy right now. Try again in a few minutes.',
        retryable: true,
      };
    case 'aborted':
      return { message: 'The analysis was stopped. Try again.', retryable: true };
    case 'fixture_missing':
      return {
        message: 'The development AI provider has no answer for these photos.',
        retryable: false,
      };
    case 'auth':
    case 'bad_request':
    case 'unknown':
      return {
        message:
          "The AI couldn't read this item. Try again in a few minutes, or fill in the details by hand.",
        retryable,
      };
    default:
      return assertNever(code);
  }
}
