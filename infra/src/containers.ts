import { assertNever } from '@listora/shared';

import {
  APP_SECRETS,
  SERVICE_NAMES,
  type BuyerDataRetention,
  type InviteEmailVerification,
  type ServiceName,
  type SignIn,
} from './config.ts';

/** The port the API container listens on behind the load balancer. */
export const API_PORT = 3000;

/**
 * Every container Listora runs: the two long-running services and `migrate`, the one-off task
 * that applies schema migrations on each deploy, from the application image (the root
 * Dockerfile); and `runner`, the on-demand browser runner, from the same sources with Chromium
 * added (the Dockerfile's `runner` stage).
 */
export const CONTAINER_NAMES = [...SERVICE_NAMES, 'runner', 'migrate'] as const;
export type ContainerName = (typeof CONTAINER_NAMES)[number];

/** Container command per service; both run from the same image (the root Dockerfile). */
export const SERVICE_COMMANDS: Readonly<Record<ServiceName, readonly string[]>> = {
  api: ['node', 'apps/api/src/main.ts'],
  worker: ['node', 'apps/worker/src/main.ts'],
};

/** The browser runner's command (apps/worker/src/runner/main.ts). */
export const RUNNER_COMMAND: readonly string[] = ['node', 'apps/worker/src/runner/main.ts'];

/** The migration task's command: apply every pending migration (packages/db/src/cli.ts). */
export const MIGRATE_COMMAND: readonly string[] = ['node', 'packages/db/src/cli.ts', 'latest'];

/** The photo storage the API and the worker share: the storage stack's bucket and CDN. */
export interface PhotoStorage {
  readonly bucket: string;
  readonly region: string;
  /** The CloudFront URL that serves the bucket's `public/` keys. */
  readonly publicBaseUrl: string;
  /**
   * That distribution's id, which only the worker gets (`STORAGE_CDN_DISTRIBUTION_ID`): it asks
   * the distribution to drop its copies of the public package photos it moves to private keys.
   */
  readonly cdnDistributionId: string;
}

/**
 * The Cognito user pool the API verifies tokens of, the app clients it accepts (the iPhone
 * app's, and the web app's where the environment hosts the website), and its owner, who signs up
 * without an invite.
 */
export interface UserPoolResources {
  readonly userPoolId: string;
  readonly clientIds: readonly string[];
  /**
   * Which of `clientIds` are the web app's (`COGNITO_WEB_CLIENT_IDS`), where the environment
   * hosts the website: a token of one of them is a browser's, which the API refuses what only a
   * device may do. Absent elsewhere, and then every client is the iPhone and iPad app's.
   */
  readonly webClientIds?: readonly string[];
  readonly ownerEmail: string;
}

/**
 * How the API verifies sign-ins (`AUTH_DRIVER`, docs/features/auth.md): with the environment's
 * user pool and invite-only sign-up (docs/features/invites.md), or, only in an environment that
 * has none yet, with the dev driver.
 */
export type SignInResources =
  | { readonly driver: 'dev' }
  | ({
      readonly driver: 'cognito';
      readonly inviteEmailVerification: InviteEmailVerification;
    } & UserPoolResources);

/**
 * The sign-in an environment's containers get: an owner pool environment runs the `cognito`
 * driver against its pool and never the dev driver, and only a `dev` environment runs the dev
 * driver. Either without the other is a wiring mistake, so it throws instead of picking one.
 */
export function signInResources(
  signIn: SignIn,
  userPool: UserPoolResources | undefined,
): SignInResources {
  switch (signIn.via) {
    case 'owner-pool':
      if (userPool === undefined) throw new Error('an owner-pool environment needs its user pool');
      if (userPool.clientIds.length === 0) throw new Error('the user pool needs an app client');
      if (userPool.webClientIds?.every((id) => userPool.clientIds.includes(id)) === false) {
        throw new Error('a web app client must be one of the app clients the API accepts');
      }
      return {
        driver: 'cognito',
        ...userPool,
        inviteEmailVerification: signIn.inviteEmailVerification,
      };
    case 'dev':
      if (userPool !== undefined) throw new Error('a dev sign-in environment has no user pool');
      return { driver: 'dev' };
    default:
      return assertNever(signIn);
  }
}

/** The AWS resources the long-running containers share, which their environment names. */
export interface ServiceResources {
  readonly photoStorage: PhotoStorage;
  readonly signIn: SignInResources;
  /** The browser runner's ECS service: the worker starts it, and it scales itself to zero. */
  readonly runner: { readonly cluster: string; readonly service: string; readonly region: string };
  /**
   * The KMS key that wraps the data keys of marketplace credentials (`TOKEN_KMS_KEY_ID`): OAuth
   * tokens and browser sessions.
   */
  readonly tokenKeyArn: string;
  /**
   * Where forwarded sale emails arrive (the email stack, with a domain): the forwarding
   * addresses' domain, the queue of SES's notifications, and the bucket of raw messages.
   * Undefined without a domain: the API shows no address and the worker reads no mail.
   */
  readonly saleEmail?: {
    readonly inboundDomain: string;
    readonly queueUrl: string;
    readonly bucket: string;
    readonly region: string;
  };
  /**
   * The worker's owner alerts (docs/features/read-health.md): the environment that tags their
   * subjects, and, where the environment emails alarms, the SES sender and recipient the alert
   * function uses. Without them the worker only logs the alerts.
   */
  readonly ownerAlerts: {
    readonly environment: string;
    readonly email?: { readonly from: string; readonly to: string };
  };
  /** The worker's `BUYER_DATA_RETENTION`, the environment's `buyerDataRetention` setting. */
  readonly buyerDataRetention: BuyerDataRetention;
  /**
   * The origins whose pages the API answers across origins (`WEB_ORIGINS`): the website's exact
   * address, where the environment hosts it. Absent or empty elsewhere, and then the API gets no
   * such key and answers no page, as before there was a website.
   */
  readonly webOrigins?: readonly string[];
}

/**
 * Plain (non-secret) environment of a container: only keys the process reads
 * (`.env.example`). A task that adds a required key adds it here, and `containers.test.ts`
 * fails until it does, because it runs each process's real config loader on this output.
 * The migration task has the worker's database access and nothing else.
 *
 * `databaseUrl` names the host, port, database, and user but no password: node-postgres
 * falls back to `PGPASSWORD` for a URL without one, and ECS injects that from the RDS secret.
 * The API and the worker share the S3 photo storage (the API stores uploads, the worker
 * processes and analyzes them), call the Anthropic API with the injected
 * `ANTHROPIC_API_KEY`, and use the KMS token key: the API seals new marketplace grants
 * (`kms:GenerateDataKey` only), the worker also opens OAuth tokens (`kms:Decrypt`). The worker
 * starts the browser runner's service when automated work waits; the runner opens sellers'
 * browser sessions with the same key and keeps the redacted screenshots of failed runs in the
 * photo bucket's private `automation/` prefix. Only the worker may invalidate the photo CDN
 * (the public package photos it moves to private keys).
 */
export function containerEnvironment(
  container: 'migrate',
  databaseUrl: string,
): Record<string, string>;
export function containerEnvironment(
  container: ContainerName,
  databaseUrl: string,
  resources: ServiceResources,
): Record<string, string>;
export function containerEnvironment(
  container: ContainerName,
  databaseUrl: string,
  resources?: ServiceResources,
): Record<string, string> {
  const common = { DATABASE_URL: databaseUrl, LOG_LEVEL: 'info' };
  const deployed = (): ServiceResources => {
    if (resources === undefined) throw new Error(`the ${container} container needs its resources`);
    return resources;
  };
  const storage = ({ photoStorage }: ServiceResources): Record<string, string> => ({
    STORAGE_DRIVER: 's3',
    STORAGE_S3_BUCKET: photoStorage.bucket,
    STORAGE_S3_REGION: photoStorage.region,
    STORAGE_PUBLIC_BASE_URL: photoStorage.publicBaseUrl,
  });
  // The worker reads the queue and the bucket; the API reads only the domain, for the address it
  // shows, and its role has no access to either.
  const saleEmail = ({ saleEmail: ingest }: ServiceResources): Record<string, string> =>
    ingest === undefined
      ? { EMAIL_INGEST: 'off' }
      : {
          EMAIL_INGEST: 'ses',
          EMAIL_INBOUND_DOMAIN: ingest.inboundDomain,
          EMAIL_SES_QUEUE_URL: ingest.queueUrl,
          EMAIL_SES_BUCKET: ingest.bucket,
          EMAIL_SES_REGION: ingest.region,
        };
  const runnerService = ({ runner }: ServiceResources): Record<string, string> => ({
    BROWSER_RUNNER_LAUNCH: 'ecs',
    BROWSER_RUNNER_CLUSTER: runner.cluster,
    BROWSER_RUNNER_SERVICE: runner.service,
    AWS_REGION: runner.region,
  });
  const services = (): Record<string, string> => ({
    ...common,
    AI_PROVIDER: 'anthropic',
    ...storage(deployed()),
    // eBay connects once the environment has an eBay keyset (EBAY_ENV, EBAY_CLIENT_ID,
    // EBAY_RUNAME, and the EBAY_CLIENT_SECRET secret; the eBay go-live task, T-35). Its
    // notifications then need EBAY_NOTIFICATION_ENDPOINT (the API's /webhooks/ebay URL),
    // EBAY_NOTIFICATION_ALERT_EMAIL, and the EBAY_NOTIFICATION_VERIFICATION_TOKEN secret in
    // both containers (docs/features/ebay-notifications.md).
    TOKEN_KMS_KEY_ID: deployed().tokenKeyArn,
    ...saleEmail(deployed()),
  });
  switch (container) {
    case 'api':
      return {
        API_HOST: '0.0.0.0',
        API_PORT: String(API_PORT),
        ...apiAuth(deployed().signIn),
        ...webOrigins(deployed()),
        ...services(),
      };
    // With a user pool, the worker deletes the Cognito users of deleted accounts (its task role
    // may cognito-idp:AdminGetUser and AdminDeleteUser on the pool).
    case 'worker':
      return {
        ...services(),
        STORAGE_CDN_DISTRIBUTION_ID: deployed().photoStorage.cdnDistributionId,
        ...workerAuth(deployed().signIn),
        ...runnerService(deployed()),
        ...ownerAlerts(deployed()),
        // Clearing buyers' names and tracking numbers is permanent, so each environment turns it
        // on only once its owner decides to; while off, the job logs what it would clear
        // (docs/features/privacy.md#retention).
        BUYER_DATA_RETENTION: deployed().buyerDataRetention,
      };
    case 'runner':
      return {
        ...common,
        ...storage(deployed()),
        ...runnerService(deployed()),
        TOKEN_KMS_KEY_ID: deployed().tokenKeyArn,
      };
    case 'migrate':
      return common;
    default:
      return assertNever(container);
  }
}

/** The API's `AUTH_DRIVER` and the keys of that driver. */
function apiAuth(signIn: SignInResources): Record<string, string> {
  switch (signIn.driver) {
    case 'dev':
      return { AUTH_DRIVER: 'dev' };
    case 'cognito':
      return {
        AUTH_DRIVER: 'cognito',
        COGNITO_USER_POOL_ID: signIn.userPoolId,
        COGNITO_CLIENT_IDS: signIn.clientIds.join(','),
        // Named apart, so a token read out of a browser can never pass for the app's.
        ...(signIn.webClientIds === undefined || signIn.webClientIds.length === 0
          ? {}
          : { COGNITO_WEB_CLIENT_IDS: signIn.webClientIds.join(',') }),
        // The pool's users are the owner and the people they invite; nobody else gets an account.
        SIGN_UP: 'invite',
        SIGN_UP_OWNER_EMAIL: signIn.ownerEmail,
        INVITE_EMAIL_VERIFICATION: signIn.inviteEmailVerification,
      };
    default:
      return assertNever(signIn);
  }
}

/**
 * The API's `WEB_ORIGINS`: an exact, comma-separated list. An origin is a scheme and a host with
 * no path, and never a pattern: a wildcard would let any site's page read the API's answers.
 */
function webOrigins({
  webOrigins: origins = [],
  signIn,
}: ServiceResources): Record<string, string> {
  // The API refuses to start otherwise: an environment that lets a browser in must say which
  // tokens are a browser's.
  if (origins.length > 0 && signIn.driver === 'cognito' && !signIn.webClientIds?.length) {
    throw new Error('an environment with a web origin must name its web app client');
  }
  for (const origin of origins) {
    if (!/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$/.test(origin)) {
      throw new Error(`a web origin must be an exact https origin, not ${origin}`);
    }
  }
  return origins.length === 0 ? {} : { WEB_ORIGINS: origins.join(',') };
}

/** How the worker emails the owner about failing background reads. */
function ownerAlerts({ ownerAlerts: alerts }: ServiceResources): Record<string, string> {
  return alerts.email === undefined
    ? { OWNER_ALERTS: 'log', OWNER_ALERT_ENV: alerts.environment }
    : {
        OWNER_ALERTS: 'ses',
        OWNER_ALERT_ENV: alerts.environment,
        OWNER_ALERT_FROM: alerts.email.from,
        OWNER_ALERT_TO: alerts.email.to,
      };
}

function workerAuth(signIn: SignInResources): Record<string, string> {
  return signIn.driver === 'cognito' ? { COGNITO_USER_POOL_ID: signIn.userPoolId } : {};
}

/** Environment variables ECS fills from Secrets Manager for a container. */
export function containerSecretNames(container: ContainerName): string[] {
  return [
    'PGPASSWORD',
    ...APP_SECRETS.filter((secret) => secret.services.some((service) => service === container)).map(
      (secret) => secret.envVar,
    ),
  ];
}
