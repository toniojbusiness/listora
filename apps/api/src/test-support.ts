/**
 * Test-only helpers for the API's integration tests (not part of the app): a real app on a
 * freshly migrated scratch database, dev sign-in, and a `call` that drives one contract
 * operation and fails the test when the response does not match the contract.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

import type { AccountDeletionDependencies, AccountDeletionOutcome } from '@listora/accounts';
import {
  accountDeletionJobs,
  FakeCognitoUserAdmin,
  FakeInviteeDirectory,
  FakeMarketplaceAccess,
  runAccountDeletionJobs,
  type AccountDeletionJob,
} from '@listora/accounts/testing';
import {
  AiClient,
  createModelRegistry,
  CURRENT_PRICE_TABLE,
  FakeAiProvider,
  inMemoryFixtures,
  PostgresAiControls,
  PostgresQuotaPolicy,
  PostgresUsageStore,
  staticKillSwitch,
  type FakeFixture,
  type KillSwitch,
} from '@listora/ai';
import {
  runItemAnalysis,
  type AnalysisJobDependencies,
  type AnalysisJobOutcome,
  type AnalysisJobPayload,
  type AnalysisJobQueue,
} from '@listora/analysis';
import type { MetricsEmitter } from '@listora/observability';
import { DEFAULT_RETRY_POLICY } from '@listora/operations';
import {
  loadAutomationSettings,
  listenForPhoneWork,
  phoneWorkAdapters,
  type AutomationSettings,
  type PhoneWorkDependencies,
  type PhoneWorkSignals,
} from '@listora/automation';
import { LocalTokenVault, SessionVault } from '@listora/connections';
import {
  startBatchItemAnalysis,
  type BatchJobDependencies,
  type BatchJobOutcome,
  type BatchJobPayload,
  type BatchJobQueue,
} from '@listora/batches';
import {
  createDatabase,
  migrateJobQueue,
  SchemaMigrator,
  type Db,
  type DbExecutor,
} from '@listora/db';
import {
  processPhoto,
  storageKeys,
  type PhotoJobPayload,
  type PhotoJobQueue,
  type PhotoProcessingDependencies,
  type PhotoProcessingOutcome,
} from '@listora/photos';
import { createLogger, internalNameProblems, sha256Hex, type Logger } from '@listora/shared';
import { LocalDiskStorage } from '@listora/storage';
import { createScratchDatabase, type ScratchDatabase } from '@listora/testing';
import type { ApiError, ErrorResponse } from '@listora/api-contract';
import type { FastifyInstance } from 'fastify';

import { buildApp, type AppDependencies } from './app.ts';
import { DevAuthDriver } from './auth/dev-driver.ts';
import type { AuthDriver, IdentityClient } from './auth/driver.ts';
import { CONFIRM_HEADER, CONFIRM_WORD } from './confirm.ts';
import type { ConnectionsDependencies } from './connections/routes.ts';
import { operationSpec, responseContractErrors } from './contract/contract.ts';
import type { ContractReply, OperationId } from './contract/routes.ts';
import { listenForItemChanges } from './items/changes.ts';
import type { MarketplaceSessionsDependencies } from './marketplace-sessions/routes.ts';
import type { SaleEmailsDependencies } from './sale-emails/routes.ts';
import type { RateLimits } from './rate-limits.ts';
import { resolveTenant, type SignUpPolicy, type Tenant } from './tenancy.ts';
import type { EbayWebhookDependencies } from './webhooks/ebay.ts';

export const TEST_AUTH_SECRET = 'test-secret-that-is-at-least-32-characters-long';
/** The origin `app.inject` requests use; local storage URLs start with it. */
export const TEST_BASE_URL = 'http://localhost:80';

export interface CallOptions {
  token?: string;
  params?: Record<string, string>;
  query?: Record<string, string | number | readonly string[]>;
  body?: unknown;
  /** Defaults to a new UUID for operations that take one; `null` sends none. */
  idempotencyKey?: string | null;
  headers?: Record<string, string>;
  /**
   * A call that removes something is done only once the seller confirmed it (confirm.ts). The
   * test client is a client with the typed box: it sends the word she typed with each such
   * call. `false` sends none, as the app installed before the box does, so the first call is
   * answered with the sentence and only the repeated one is done.
   */
  confirm?: false;
}

/** The operations a seller confirms before they are done (confirm.ts). */
const CONFIRMED_OPERATIONS: ReadonlySet<string> = new Set([
  'endListing',
  'returnItem',
  'completeTask',
  'deleteItem',
  'disconnectConnection',
  'deleteClient',
  'deleteAccount',
]);

/** The JSON body of an operation's success responses (undefined for 204). */
export type SuccessBody<K extends OperationId> =
  Extract<ContractReply<K>, { body: unknown }> extends { body: infer Body } ? Body : undefined;

export interface CallResult<K extends OperationId> {
  status: number;
  /** The body as the success type; check `status` first. Already checked against the contract. */
  body: SuccessBody<K>;
  /** The `error` of an `ErrorResponse`; throws when the response is not an error. */
  error: ApiError;
  headers: Record<string, unknown>;
  /** The body's size as sent, compressed when the request accepted it. */
  wireBytes: number;
}

/** A response body as text, decompressed when it was sent compressed (compression.ts). */
function decodedBody(raw: Buffer, encoding: unknown): string {
  if (encoding === 'br') return brotliDecompressSync(raw).toString();
  if (encoding === 'gzip') return gunzipSync(raw).toString();
  return raw.toString();
}

/**
 * Why a browser could keep an answer with these headers or guess its type, or undefined when it
 * could not: every `/v1` answer says `no-store` and `nosniff` once a web origin is listed.
 */
export function browserCouldKeep(headers: Record<string, unknown>): string | undefined {
  const cacheControl = headers['cache-control'];
  if (typeof cacheControl !== 'string' || !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(cacheControl)) {
    return 'without Cache-Control: no-store';
  }
  if (headers['x-content-type-options'] !== 'nosniff') {
    return 'without X-Content-Type-Options: nosniff';
  }
  return undefined;
}

/** The `fieldErrors` fields of an error response, in order. */
export function fieldsOf(result: { error: ApiError }): string[] {
  return (result.error.fieldErrors ?? []).map((fieldError) => fieldError.field);
}

/** A PhotoJobQueue that records jobs; `runAll` processes them the way the worker will. */
export class RecordingPhotoJobs implements PhotoJobQueue {
  readonly jobs: PhotoJobPayload[] = [];
  readonly #deps: () => PhotoProcessingDependencies;

  constructor(deps: () => PhotoProcessingDependencies) {
    this.#deps = deps;
  }

  enqueue(_executor: DbExecutor, job: PhotoJobPayload): Promise<void> {
    this.jobs.push(job);
    return Promise.resolve();
  }

  /** Runs every recorded job once, in order, and forgets them. */
  async runAll(): Promise<PhotoProcessingOutcome[]> {
    const outcomes: PhotoProcessingOutcome[] = [];
    for (const job of this.jobs.splice(0)) outcomes.push(await processPhoto(this.#deps(), job));
    return outcomes;
  }
}

/** An AnalysisJobQueue that records jobs; `runAll` runs them the way the worker will. */
export class RecordingAnalysisJobs implements AnalysisJobQueue {
  readonly jobs: AnalysisJobPayload[] = [];
  readonly #deps: () => AnalysisJobDependencies;

  constructor(deps: () => AnalysisJobDependencies) {
    this.#deps = deps;
  }

  enqueue(_executor: DbExecutor, job: AnalysisJobPayload): Promise<void> {
    this.jobs.push(job);
    return Promise.resolve();
  }

  /**
   * Runs every recorded job in order, including jobs those runs add (an automatic
   * escalation), and forgets them.
   */
  async runAll(): Promise<AnalysisJobOutcome[]> {
    const outcomes: AnalysisJobOutcome[] = [];
    for (let job = this.jobs.shift(); job !== undefined; job = this.jobs.shift()) {
      outcomes.push(await runItemAnalysis(this.#deps(), job));
    }
    return outcomes;
  }
}

/** A BatchJobQueue that records jobs; `runAll` runs them the way the worker will. */
export class RecordingBatchJobs implements BatchJobQueue {
  readonly jobs: (BatchJobPayload & { runAt?: Date })[] = [];
  readonly #deps: () => BatchJobDependencies;

  constructor(deps: () => BatchJobDependencies) {
    this.#deps = deps;
  }

  enqueue(_executor: DbExecutor, job: BatchJobPayload, runAt?: Date): Promise<void> {
    this.jobs.push({ ...job, ...(runAt === undefined ? {} : { runAt }) });
    return Promise.resolve();
  }

  /**
   * Runs every recorded job once, in order, and forgets them. A job that queues itself again
   * (its photos are still processing) waits for the next `runAll`.
   */
  async runAll(): Promise<BatchJobOutcome[]> {
    const outcomes: BatchJobOutcome[] = [];
    for (const job of this.jobs.splice(0)) {
      outcomes.push(
        await startBatchItemAnalysis(this.#deps(), {
          accountId: job.accountId,
          batchId: job.batchId,
          itemId: job.itemId,
        }),
      );
    }
    return outcomes;
  }
}

export type TestUploadState = 'uploaded' | 'pending' | 'expired' | 'attached';

/**
 * Upload files made directly in the database and storage, for tests that only need a file to
 * attach. `uploads.int.test.ts` drives the real HTTP flow.
 */
export class TestUploads {
  readonly #db: Db;
  readonly #storage: LocalDiskStorage;
  readonly #clock: { now: number };

  constructor(db: Db, storage: LocalDiskStorage, clock: { now: number }) {
    this.#db = db;
    this.#storage = storage;
    this.#clock = clock;
  }

  /** Registers one file of `tenant`'s account and returns its `uploadFileId`. */
  async add(
    tenant: Tenant,
    options: { bytes?: Uint8Array } = {},
    state: TestUploadState = 'uploaded',
  ): Promise<string> {
    const bytes = options.bytes ?? new TextEncoder().encode(`file ${randomUUID()}`);
    const now = this.#clock.now;
    // An expired session was created a day ago and expired a moment ago.
    const createdAt = state === 'expired' ? new Date(now - 86_400_000) : new Date(now);
    const expiresAt = state === 'expired' ? new Date(now - 1_000) : new Date(now + 86_400_000);
    const session = await this.#db
      .insertInto('upload_session')
      .values({ account_id: tenant.accountId, created_at: createdAt, expires_at: expiresAt })
      .returning('id')
      .executeTakeFirstOrThrow();
    const id = randomUUID();
    const storageKey = storageKeys.upload(tenant.accountId, id);
    await this.#db
      .insertInto('upload_file')
      .values({
        id,
        account_id: tenant.accountId,
        session_id: session.id,
        position: 0,
        content_type: 'image/jpeg',
        byte_size: bytes.byteLength,
        sha256: sha256Hex(bytes),
        storage_key: storageKey,
        status: state === 'pending' || state === 'expired' ? 'pending' : state,
        uploaded_at: state === 'uploaded' || state === 'attached' ? new Date(now) : null,
        attached_at: state === 'attached' ? new Date(now) : null,
      })
      .execute();
    if (state !== 'pending') {
      await this.#storage.put(storageKey, bytes, { contentType: 'image/jpeg' });
    }
    return id;
  }
}

/**
 * Storage, AI, and job queues for unit tests that build the app but never use them, and open
 * sign-up.
 */
export function offlineDependencies(): Pick<
  AppDependencies,
  'signUp' | 'storage' | 'photoJobs' | 'ai' | 'analysisJobs'
> {
  return {
    signUp: { mode: 'open' },
    ai: testAiClient({
      usageStore: { record: unused, spentTodayMicros: unused, monthlyUsage: unused },
      fixtures: {},
    }),
    analysisJobs: { enqueue: () => Promise.resolve() },
    storage: new LocalDiskStorage({
      rootDir: join(tmpdir(), 'listora-unused-storage'),
      baseUrl: 'http://localhost',
      signingSecret: TEST_AUTH_SECRET,
    }),
    photoJobs: { enqueue: () => Promise.resolve() },
  };
}

/** The session vault under a random key, and the marketplaces' real profiles. */
function testMarketplaceSessions(
  logger: Logger,
  settings: AutomationSettings,
): MarketplaceSessionsDependencies & { vault: SessionVault } {
  return {
    vault: new SessionVault({ vault: new LocalTokenVault(randomBytes(32)), logger }),
    profiles: settings.profiles,
  };
}

/** Phone runs over the marketplaces' real profiles and adapters, as the API serves them. */
function testPhoneWork(
  db: Db,
  logger: Logger,
  settings: AutomationSettings,
  vault: SessionVault,
  signals: PhoneWorkSignals,
): PhoneWorkDependencies {
  return {
    db,
    signals,
    adapters: phoneWorkAdapters(
      settings,
      { fakeMarketplaceUrl: undefined, ebay: undefined, depop: undefined },
      logger,
    ),
    profiles: settings.profiles,
    vault,
    policy: DEFAULT_RETRY_POLICY,
    saleChecks: settings.saleChecks,
    logger,
    stepTimeoutMs: settings.stepTimeoutMs,
    callTimeoutMs: settings.callTimeoutMs,
    blockedRecheckMs: 60_000,
  };
}

function unused(): never {
  throw new Error('offline test dependencies are not used');
}

/**
 * The AI client of the test API: the fake provider answering from `fixtures` (keyed by
 * photo-set hash; tests add entries), metered at real prices, with a kill switch and daily
 * budget tests can change.
 */
function testAiClient(options: {
  usageStore: ConstructorParameters<typeof AiClient>[0]['usageStore'];
  fixtures: Record<string, FakeFixture>;
  quota?: PostgresQuotaPolicy;
  killSwitch?: KillSwitch;
  accountBlocks?: PostgresAiControls;
  dailyBudgetMicros?: number;
}): AiClient {
  return new AiClient({
    provider: new FakeAiProvider({ fixtures: inMemoryFixtures(options.fixtures) }),
    registry: createModelRegistry({}, CURRENT_PRICE_TABLE),
    usageStore: options.usageStore,
    killSwitch: options.killSwitch ?? staticKillSwitch(false),
    dailyBudgetMicros: options.dailyBudgetMicros ?? 1_000_000,
    ...(options.quota === undefined ? {} : { quota: options.quota }),
    ...(options.accountBlocks === undefined ? {} : { accountBlocks: options.accountBlocks }),
  });
}

export interface TestAiControls {
  /** Fake provider answers by photo-set hash; add an entry before running the job. */
  fixtures: Record<string, FakeFixture>;
  /** Turns the global kill switch on or off. */
  killed: boolean;
  /** Queue premium analyses on their own when a fast one asks for it (`AI_AUTO_ESCALATE`). */
  autoEscalate: boolean;
}

/**
 * The worker's side of account deletion, in process: `runAll()` runs every queued
 * `account_deletion` job once, with a fake Cognito and fake marketplace revocations.
 */
export interface TestAccountDeletions {
  cognito: FakeCognitoUserAdmin;
  marketplaceAccess: FakeMarketplaceAccess;
  /** The queued jobs, oldest first. */
  jobs(): Promise<AccountDeletionJob[]>;
  runAll(): Promise<AccountDeletionOutcome[]>;
}

export interface TestApiOptions {
  /** Replaces the dev driver (whose `signIn` and `tenantOf` then do not work). */
  auth?: AuthDriver;
  /** Marketplace adapters, OAuth clients, and the token sealer (default: nothing connects). */
  connections?: ConnectionsDependencies;
  /** eBay's notification endpoint (default: not served). */
  ebayWebhook?: EbayWebhookDependencies;
  /** The session vault and profiles linking uses (default: `vault`, under a random key). */
  marketplaceSessions?: MarketplaceSessionsDependencies;
  /** Email sale detection's settings (default: no mail is read). */
  saleEmails?: SaleEmailsDependencies;
  /** `AUTOMATION_*` keys for the marketplaces' profiles (`AUTOMATION_POSHMARK_RUNS_ON`). */
  automationEnv?: Readonly<Record<string, string>>;
  /** Who gets an account at their first sign-in (default: anyone, as in development). */
  signUp?: SignUpPolicy;
  /** Request limits per address and account (default: none, as tests send many requests). */
  rateLimits?: RateLimits;
  /** How long a scan's prices wait for what they rest on (default: 15 s, as deployed). */
  scanPriceWaitMs?: number;
  /**
   * Whether scans hand out marketplace comparison reads (default: on, as deployed). Off where
   * no phone answers them, so a scan's prices never wait for one.
   */
  marketComparisons?: boolean;
  /** Where the API's response time goes (default: nowhere). */
  metrics?: MetricsEmitter;
  /**
   * The web app's origins (default: none, as in every environment with no web app). With any,
   * `call` also fails the test when an answer could be kept by a browser (cors.ts).
   */
  webOrigins?: readonly string[];
}

export interface TestApi {
  app: FastifyInstance;
  db: Db;
  /** The dev driver behind `signIn`. */
  devAuth: DevAuthDriver;
  accountDeletions: TestAccountDeletions;
  /** URL of the scratch database, for tests that need a second session. */
  databaseUrl: string;
  uploads: TestUploads;
  /** Local storage in a temporary directory, served by `app` like in development. */
  storage: LocalDiskStorage;
  storageDir: string;
  /** Jobs `addItemPhoto` added; `photoJobs.runAll()` processes them. */
  photoJobs: RecordingPhotoJobs;
  /** Jobs analysis requests added; `analysisJobs.runAll()` runs them with the fake provider. */
  analysisJobs: RecordingAnalysisJobs;
  /** Jobs batch item submits added; `batchJobs.runAll()` runs them as the worker does. */
  batchJobs: RecordingBatchJobs;
  aiControls: TestAiControls;
  /** The AI client the API and the jobs share. */
  ai: AiClient;
  /** The session vault `linkMarketplaceSession` stores sessions in (a random local key). */
  vault: SessionVault;
  /** The sign-in provider's invitee users, in memory. */
  invitees: FakeInviteeDirectory;
  /** The clock for dev sign-in and upload sessions, in milliseconds; move it to expire them. */
  clock: { now: number };
  /** Every line the API logged (requests included), parsed, oldest first. */
  logLines: Record<string, unknown>[];
  /**
   * Signs in through the dev endpoints and returns the bearer token: the iPhone and iPad app's,
   * or with `client: 'web'` the web app's.
   */
  signIn(email: string, client?: IdentityClient): Promise<string>;
  /** The tenant a signed-in email acts as (signs in first if needed). */
  tenantOf(email: string): Promise<Tenant>;
  call<K extends OperationId>(operationId: K, options?: CallOptions): Promise<CallResult<K>>;
  close(): Promise<void>;
}

export async function createTestApi(
  prefix = 'api',
  options: TestApiOptions = {},
): Promise<TestApi> {
  const scratch: ScratchDatabase = await createScratchDatabase(prefix);
  const db = createDatabase({ connectionString: scratch.url, max: 10 });
  try {
    await new SchemaMigrator(db).migrateToLatest();
    // `deleteAccount` enqueues its job in the deletion's transaction.
    await migrateJobQueue({
      connectionString: scratch.url,
      logger: createLogger({ service: 'api-test', level: 'silent' }),
    });
  } catch (error) {
    await db.destroy();
    await scratch.drop();
    throw error;
  }

  // The app's waits for phone work hear it as the API does (phone/signals.ts).
  const phoneSignals = listenForPhoneWork({
    connectionString: scratch.url,
    logger: createLogger({ service: 'api-test', level: 'silent' }),
  });
  // The item screen's waits hear changes as the API does (items/changes.ts).
  const itemChanges = listenForItemChanges({
    connectionString: scratch.url,
    logger: createLogger({ service: 'api-test', level: 'silent' }),
  });
  const logLines: Record<string, unknown>[] = [];
  const logger = createLogger({
    service: 'api-test',
    level: 'info',
    destination: {
      write: (line: string) => logLines.push(JSON.parse(line) as Record<string, unknown>),
    },
  });
  const clock = { now: Date.now() };
  const devAuth = new DevAuthDriver({ secret: TEST_AUTH_SECRET, logger, now: () => clock.now });
  const storageDir = await mkdtemp(join(tmpdir(), `listora-${prefix}-storage-`));
  const storage = new LocalDiskStorage({
    rootDir: storageDir,
    baseUrl: TEST_BASE_URL,
    signingSecret: TEST_AUTH_SECRET,
    now: () => new Date(clock.now),
  });
  const photoJobs = new RecordingPhotoJobs(() => ({ db, storage, logger }));
  const uploads = new TestUploads(db, storage, clock);
  const aiControls: TestAiControls = { fixtures: {}, killed: false, autoEscalate: true };
  const ai = testAiClient({
    usageStore: new PostgresUsageStore(db),
    fixtures: aiControls.fixtures,
    quota: new PostgresQuotaPolicy(db),
    killSwitch: { isEngaged: () => Promise.resolve(aiControls.killed) },
    accountBlocks: new PostgresAiControls(db),
  });
  const analysisJobs: RecordingAnalysisJobs = new RecordingAnalysisJobs(() => ({
    db,
    storage,
    ai,
    jobs: analysisJobs,
    logger,
    autoEscalate: aiControls.autoEscalate,
  }));
  const batchJobs: RecordingBatchJobs = new RecordingBatchJobs(() => ({
    db,
    ai,
    analysisJobs,
    batchJobs,
    logger,
    now: () => new Date(clock.now),
  }));
  const cognito = new FakeCognitoUserAdmin();
  const marketplaceAccess = new FakeMarketplaceAccess();
  const deletionDeps: AccountDeletionDependencies = {
    db,
    cognito,
    marketplaceAccess,
    storage,
    logger,
  };
  const accountDeletions: TestAccountDeletions = {
    cognito,
    marketplaceAccess,
    jobs: () => accountDeletionJobs(db),
    runAll: () => runAccountDeletionJobs(deletionDeps),
  };
  const automation = loadAutomationSettings({ ...options.automationEnv });
  const signUp = options.signUp ?? { mode: 'open' };
  const invitees = new FakeInviteeDirectory();
  const marketplaceSessions = testMarketplaceSessions(logger, automation);
  const app = buildApp({
    logger,
    db,
    auth: options.auth ?? devAuth,
    signUp,
    invites: { directory: invitees },
    ...(options.connections === undefined ? {} : { connections: options.connections }),
    ...(options.ebayWebhook === undefined ? {} : { ebayWebhook: options.ebayWebhook }),
    ...(options.saleEmails === undefined ? {} : { saleEmails: options.saleEmails }),
    ...(options.rateLimits === undefined ? {} : { rateLimits: options.rateLimits }),
    ...(options.metrics === undefined ? {} : { metrics: options.metrics }),
    ...(options.webOrigins === undefined ? {} : { webOrigins: options.webOrigins }),
    ...(options.scanPriceWaitMs === undefined ? {} : { scanPriceWaitMs: options.scanPriceWaitMs }),
    ...(options.marketComparisons === undefined
      ? {}
      : { marketComparisons: options.marketComparisons }),
    storage,
    photoJobs,
    ai,
    analysisJobs,
    marketplaceSessions: options.marketplaceSessions ?? marketplaceSessions,
    phone: testPhoneWork(db, logger, automation, marketplaceSessions.vault, phoneSignals.signals),
    itemChanges: itemChanges.signals,
    batchJobs,
    now: () => new Date(clock.now),
    pingDatabase: () => Promise.resolve(),
  });
  const tokens = new Map<string, string>();

  const signIn = async (email: string, client?: IdentityClient): Promise<string> => {
    const requested = await app.inject({
      method: 'POST',
      url: '/dev/auth/codes',
      payload: { email },
    });
    if (requested.statusCode !== 202) throw new Error(`code request failed: ${requested.body}`);
    const line = logLines.findLast((entry) => entry['email'] === email.toLowerCase());
    const code = line?.['devSignInCode'];
    if (typeof code !== 'string') throw new Error(`no dev sign-in code logged for ${email}`);
    const session = await app.inject({
      method: 'POST',
      url: '/dev/auth/sessions',
      // The app sends no `client`, as before there was a web app.
      payload: { email, code, ...(client === undefined ? {} : { client }) },
    });
    if (session.statusCode !== 200) throw new Error(`sign-in failed: ${session.body}`);
    const token = session.json<{ accessToken: string }>().accessToken;
    if (client !== 'web') tokens.set(email, token);
    return token;
  };

  const servesBrowsers = (options.webOrigins ?? []).length > 0;
  const call = async <K extends OperationId>(
    operationId: K,
    options: CallOptions = {},
  ): Promise<CallResult<K>> => {
    const spec = operationSpec(operationId);
    const path = spec.path.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => {
      const value = options.params?.[name];
      if (value === undefined) throw new Error(`${operationId} needs path parameter ${name}`);
      return encodeURIComponent(value);
    });
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(options.query ?? {})) {
      for (const entry of Array.isArray(value) ? value : [value])
        search.append(name, String(entry));
    }
    const headers: Record<string, string> = { ...options.headers };
    if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
    const key =
      options.idempotencyKey === undefined && spec.idempotent
        ? randomUUID()
        : options.idempotencyKey;
    if (typeof key === 'string') headers['idempotency-key'] = key;
    if (CONFIRMED_OPERATIONS.has(operationId) && options.confirm !== false) {
      headers[CONFIRM_HEADER] ??= CONFIRM_WORD;
    }

    const response = await app.inject({
      method: spec.method,
      url: search.size > 0 ? `${path}?${search.toString()}` : path,
      headers,
      ...(options.body === undefined ? {} : { payload: options.body as Record<string, unknown> }),
    });
    if (servesBrowsers) {
      const kept = browserCouldKeep(response.headers);
      if (kept !== undefined) {
        throw new Error(
          `${operationId} answered ${String(response.statusCode)} ${kept}, so a browser could keep it`,
        );
      }
    }
    const text = decodedBody(response.rawPayload, response.headers['content-encoding']);
    const body: unknown = text === '' ? undefined : JSON.parse(text);
    const problems = responseContractErrors(operationId, response.statusCode, body);
    if (problems.length > 0) {
      throw new Error(
        `${operationId} answered ${String(response.statusCode)} with a body that breaks the contract: ` +
          `${JSON.stringify(problems)}\n${text}`,
      );
    }
    const error = (body as Partial<ErrorResponse> | undefined)?.error;
    // The words of an error are the seller's to read (docs/features/wording.md): none shows an
    // internal name, whatever was filled into it.
    const leaked = error === undefined ? [] : internalNameProblems(error.message);
    if (leaked.length > 0) {
      throw new Error(
        `${operationId} answered ${String(response.statusCode)} in words that ${leaked.join(', and ')}: ${error?.message ?? ''}`,
      );
    }
    return {
      status: response.statusCode,
      body: body as SuccessBody<K>,
      get error(): ApiError {
        if (!error)
          throw new Error(`${operationId} answered ${String(response.statusCode)}, not an error`);
        return error;
      },
      headers: response.headers,
      wireBytes: response.rawPayload.length,
    };
  };

  const tenantOf = async (email: string): Promise<Tenant> => {
    const token = tokens.get(email) ?? (await signIn(email));
    const identity = await devAuth.verifyAccessToken(token);
    if (!identity) throw new Error(`token for ${email} no longer verifies`);
    return resolveTenant(db, identity, signUp);
  };

  return {
    app,
    db,
    devAuth,
    accountDeletions,
    databaseUrl: scratch.url,
    uploads,
    storage,
    storageDir,
    photoJobs,
    analysisJobs,
    batchJobs,
    aiControls,
    ai,
    vault: marketplaceSessions.vault,
    invitees,
    clock,
    logLines,
    signIn,
    tenantOf,
    call,
    close: async () => {
      await app.close();
      await phoneSignals.close();
      await itemChanges.close();
      await db.destroy();
      await scratch.drop();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
}
