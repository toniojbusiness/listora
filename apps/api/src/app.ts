import { randomUUID } from 'node:crypto';

import type { AiClient } from '@listora/ai';
import type { AnalysisJobQueue } from '@listora/analysis';
import { loadAutomationSettings } from '@listora/automation';
import { graphileBatchJobs, type BatchJobQueue } from '@listora/batches';
import { openInviteeDirectory } from '@listora/accounts';
import type { Db, KeyedSignals } from '@listora/db';
import { createMarketplaceAdapters } from '@listora/marketplaces';
import type { MetricsEmitter } from '@listora/observability';
import type { PhotoJobQueue } from '@listora/photos';
import { LocalDiskStorage, type ObjectStorage } from '@listora/storage';
import {
  errorCodes,
  fastify,
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
} from 'fastify';

import type { AuthDriver } from './auth/driver.ts';
import type { ConnectionsDependencies } from './connections/routes.ts';
import type { InvitesDependencies } from './invites/routes.ts';
import { registerCompression } from './compression.ts';
import { registerWebOrigins, registerWebPreflights } from './cors.ts';
import { registerErrorHandling } from './errors.ts';
import { API_FEATURES, type ApiRouteContext } from './features.ts';
import { registerHealthRoutes, type HealthDependencies } from './health.ts';
import { createRateLimiters, registerRateLimits, type RateLimits } from './rate-limits.ts';
import { registerResponseTimeMetric } from './response-time.ts';
import type { MarketplaceSessionsDependencies } from './marketplace-sessions/routes.ts';
import type { PhoneWorkDependencies } from '@listora/automation';

import type { PhotoUploads } from './photos/uploads.ts';
import type { SaleEmailsDependencies } from './sale-emails/routes.ts';
import { registerLocalStorageRoutes } from './storage/local-routes.ts';
import { SessionPhotoUploads } from './uploads/uploads.ts';
import type { SignUpPolicy } from './tenancy.ts';
import type { EbayWebhookDependencies } from './webhooks/ebay.ts';

export interface AppDependencies extends HealthDependencies {
  db: Db;
  auth: AuthDriver;
  /** Who gets an account on their first sign-in (`SIGN_UP`, docs/features/invites.md). */
  signUp: SignUpPolicy;
  /**
   * The sign-in provider's users that invitees sign in as; defaults to none to create (the dev
   * driver's), which a Cognito deployment must replace with its pool.
   */
  invites?: InvitesDependencies;
  /** Photo uploads and derived images. The local driver's routes are served by this app. */
  storage: ObjectStorage;
  /** Where `addItemPhoto` adds each new photo's processing job. */
  photoJobs: PhotoJobQueue;
  /** The AI client: analysis requests are checked against its guards; voice corrections call it. */
  ai: AiClient;
  /** Where starting or escalating an analysis adds its job. */
  analysisJobs: AnalysisJobQueue;
  /** Where submitting a batch item adds its job; defaults to the Graphile Worker queue. */
  batchJobs?: BatchJobQueue;
  /**
   * Marketplace adapters, OAuth clients, and the token sealer. Defaults to the assisted
   * marketplaces only, with nothing that can be connected.
   */
  connections?: ConnectionsDependencies;
  /**
   * Linking marketplaces by signing in: the session vault and each marketplace's profile.
   * Defaults to the marketplaces' own profiles with no vault, so nothing can be linked.
   */
  marketplaceSessions?: MarketplaceSessionsDependencies;
  /** eBay's notification endpoint (`/webhooks/ebay`); not served without it. */
  ebayWebhook?: EbayWebhookDependencies;
  /** Email sale detection's settings; defaults to none (no forwarding address is shown). */
  saleEmails?: SaleEmailsDependencies;
  /** The marketplace work phones run; without it, phones run nothing here. */
  phone?: PhoneWorkDependencies;
  /**
   * Signals keyed by item id (`listenForItemChanges`); without them the item screen's wait for a
   * change looks every few seconds instead.
   */
  itemChanges?: KeyedSignals;
  /** Where attached photo files come from; defaults to upload sessions in `storage`. */
  uploads?: PhotoUploads;
  /**
   * Whether scans hand the iPhone marketplace comparison reads (`MARKET_COMPARISONS`); on by
   * default, off for stacks whose app must never read a real marketplace (the UI tests).
   */
  marketComparisons?: boolean;
  /** How long a scan's prices wait for what they rest on (default `PRICE_WAIT_MS`, 15 s). */
  scanPriceWaitMs?: number;
  /** The clock upload sessions expire by. */
  now?: () => Date;
  /**
   * Requests per minute per source address and per account (`API_RATE_LIMIT_*`, rate-limits.ts).
   * Without it nothing is limited, as in tests that send far more than a person would.
   */
  rateLimits?: RateLimits;
  /**
   * The exact origins of the web app, whose pages a browser may let read the API's answers
   * (`WEB_ORIGINS`, cors.ts). Without any, nothing is installed for browsers and the API
   * answers as it did before there was a web app.
   */
  webOrigins?: readonly string[];
  /** A `createLogger()` instance from @listora/shared. Omit in tests to keep output quiet. */
  logger?: FastifyBaseLogger;
  /** Where the API's response time goes (`ApiResponseTime`, response-time.ts); none without it. */
  metrics?: MetricsEmitter;
}

export const REQUEST_ID_HEADER = 'x-request-id';
/** A caller's request id is reused when it looks like one (a proxy's or the app's own). */
const ACCEPTED_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Builds the Fastify app without listening, so tests can drive it with `app.inject`. */
export function buildApp(deps: AppDependencies): FastifyInstance {
  const app = fastify({
    ...(deps.logger ? { loggerInstance: deps.logger } : { logger: false }),
    // Every log line of a request carries `requestId`, the same id as the response header and
    // `error.requestId`, so a support report leads straight to the server logs.
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: (request) => {
      const incoming = request.headers[REQUEST_ID_HEADER];
      return typeof incoming === 'string' && ACCEPTED_REQUEST_ID.test(incoming)
        ? incoming
        : randomUUID();
    },
  });
  // Every body is JSON; without this, Fastify would hand a text/plain body to validation.
  app.removeContentTypeParser('text/plain');
  // Any other body is refused, but an empty one is no body, whatever its content type: API
  // Gateway's HTTP API (the personal environment's ingress) forwards a bodyless DELETE as a
  // request with an empty body that Fastify would otherwise try to parse, so the app's deletes
  // failed there. A refused body logs its content type and length (never its contents).
  app.addContentTypeParser('*', { parseAs: 'string' }, (request, body, done) => {
    if (body === '') {
      done(null, undefined);
      return;
    }
    request.log.info(
      { contentType: request.headers['content-type'] ?? null, bodyLength: body.length },
      'unsupported request body',
    );
    done(new errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE());
  });
  app.decorateRequest('tenant', null);
  app.decorateRequest('identity', null);
  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });
  const webOrigins = deps.webOrigins ?? [];
  // Before the request limits, which count a browser's preflight on its own terms (cors.ts).
  registerWebOrigins(app, webOrigins);
  closeKeepAliveConnectionsOnShutdown(app);
  registerErrorHandling(app);
  const now = deps.now ?? (() => new Date());
  const rateLimiters =
    deps.rateLimits === undefined
      ? undefined
      : createRateLimiters(deps.rateLimits, () => now().getTime());
  if (rateLimiters !== undefined) registerRateLimits(app, rateLimiters);
  // After the request limits, which count a preflight before it is answered.
  registerWebPreflights(app, webOrigins);
  if (deps.metrics !== undefined) registerResponseTimeMetric(app, deps.metrics);
  registerCompression(app);

  registerHealthRoutes(app, deps);
  deps.auth.registerRoutes?.(app);
  if (deps.storage instanceof LocalDiskStorage) registerLocalStorageRoutes(app, deps.storage);
  const context: ApiRouteContext = {
    db: deps.db,
    auth: deps.auth,
    signUp: deps.signUp,
    rateLimiters,
    invites: deps.invites ?? { directory: openInviteeDirectory },
    storage: deps.storage,
    uploads: deps.uploads ?? new SessionPhotoUploads(deps.storage, now),
    photoJobs: deps.photoJobs,
    ai: deps.ai,
    analysisJobs: deps.analysisJobs,
    batchJobs: deps.batchJobs ?? graphileBatchJobs,
    connections: deps.connections ?? {
      adapters: createMarketplaceAdapters({
        fakeMarketplaceUrl: undefined,
        ebay: undefined,
        depop: undefined,
      }),
      oauth: {},
      sealer: undefined,
    },
    marketplaceSessions: deps.marketplaceSessions ?? {
      vault: undefined,
      profiles: loadAutomationSettings({}).profiles,
    },
    ...(deps.ebayWebhook === undefined ? {} : { ebayWebhook: deps.ebayWebhook }),
    saleEmails: deps.saleEmails ?? { ingest: { driver: 'off' } },
    phone: deps.phone,
    itemChanges: deps.itemChanges,
    marketComparisons: deps.marketComparisons ?? true,
    ...(deps.scanPriceWaitMs === undefined ? {} : { scanPriceWaitMs: deps.scanPriceWaitMs }),
    now,
  };
  // Each feature folder's routes (features.ts), so a new feature never edits this file.
  for (const { feature } of API_FEATURES) feature.registerRoutes(app, context);
  return app;
}

/**
 * `app.close()` waits for every open connection. A keep-alive connection whose request was
 * still running when shutdown began would otherwise stay open after its response until the
 * client or the keep-alive timeout closes it, stalling shutdown past the task's stop timeout.
 * Responses sent during shutdown therefore ask the client to close the connection.
 */
function closeKeepAliveConnectionsOnShutdown(app: FastifyInstance): void {
  let closing = false;
  app.addHook('preClose', (done) => {
    closing = true;
    done();
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    if (closing) reply.header('connection', 'close');
    return payload;
  });
}
