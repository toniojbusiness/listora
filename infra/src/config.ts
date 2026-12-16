import { RetentionDays } from 'aws-cdk-lib/aws-logs';

import type { Marketplace } from '@listora/db';

/**
 * Deployment configuration. Two kinds of settings, kept apart on purpose:
 *
 * - `ENVIRONMENT_SETTINGS`: sizes, redundancy, and retention per environment. They are
 *   reviewed in code, so a change shows up in the snapshot diff.
 * - `DeployTarget`: where an environment lives (AWS account, region, DNS). Account ids and
 *   domains are never committed; they come from CDK context (`-c key=value`) or environment
 *   variables, and `loadDeployTarget` fails fast, naming the bad key but not its value.
 */

/**
 * `staging` and `prod` are the product's environments, each in its own AWS account.
 * `personal` is the smallest footprint that still runs every service around the clock, for
 * one reseller running Listora in their own AWS account (docs/features/costs.md prices it).
 */
export const ENVIRONMENT_NAMES = ['staging', 'prod', 'personal'] as const;
export type EnvironmentName = (typeof ENVIRONMENT_NAMES)[number];

export function isEnvironmentName(value: string): value is EnvironmentName {
  return ENVIRONMENT_NAMES.some((name) => name === value);
}

/** Fargate CPU units (1024 = 1 vCPU) and memory for one service. */
export interface ServiceSize {
  readonly cpu: number;
  readonly memoryMiB: number;
  readonly minTasks: number;
  readonly maxTasks: number;
}

/**
 * How the API and the worker run on ECS:
 *
 * - `separate`: one Fargate service each, with its own size, scaling, and task role.
 * - `combined`: one Fargate service whose task runs both containers (the same image with the
 *   two commands), sharing one task size and one task role (the union of both grants). Half
 *   the tasks and public addresses; a crash of either container replaces the whole task.
 */
export type ServiceLayout =
  | { readonly layout: 'separate'; readonly api: ServiceSize; readonly worker: ServiceSize }
  | { readonly layout: 'combined'; readonly app: ServiceSize };

/**
 * How tasks reach the internet (marketplace, AI, and AWS APIs):
 *
 * - `nat`: tasks run in private `app` subnets behind NAT gateways. One gateway is the
 *   cheapest working setup; one per availability zone survives the loss of a zone.
 * - `public-ip`: tasks run in the public subnets with a public IPv4 address and no NAT. Their
 *   security groups admit nothing from the internet, so the address is only an egress path.
 */
export type TaskEgress =
  { readonly via: 'nat'; readonly natGateways: number } | { readonly via: 'public-ip' };

/**
 * How the public HTTPS endpoint of the API reaches the API tasks:
 *
 * - `load-balancer`: an internet-facing Application Load Balancer at `api.<domain>` that
 *   health-checks the tasks (`/health/live`) and redirects HTTP to HTTPS. Needs a domain.
 * - `http-api`: an API Gateway HTTP API with a VPC link to the tasks, found through Cloud Map,
 *   at its default `execute-api` URL and, with a domain, at `api.<domain>` too. No hourly
 *   charge, but requests are limited to 30 seconds and 10 MB (photo uploads go to S3
 *   directly), and ECS health-checks the API container itself. `disableDefaultEndpoint`
 *   turns the `execute-api` URL off, leaving only `api.<domain>`, so it needs a domain. It is
 *   separate from adding the domain: marketplaces and payment providers call back URLs
 *   registered at the `execute-api` URL until they are re-registered at `api.<domain>`
 *   (infra/README.md, Adding a domain later).
 */
/**
 * How people sign in (docs/features/auth.md):
 *
 * - `dev`: the API's dev driver, whose one-time codes appear only in the API's log. Staging and
 *   prod run it until they get their user pool (with public sign-up and Sign in with Apple,
 *   T-31's follow-up); it must never serve real people.
 * - `owner-pool`: a Cognito user pool (the auth stack) with email one-time codes and no self
 *   sign-up. Its users are the deploy target's `ownerEmail`, whom the stack creates, and the
 *   people the owner invites, whom the API creates when they redeem an invite
 *   (docs/features/invites.md). The API runs the `cognito` driver against it with invite-only
 *   sign-up, and the dev driver is refused. `inviteEmailVerification` is `ses` while the
 *   account's SES is in its sandbox (it sends only to verified addresses, so each invitee's
 *   address is verified first), `none` once SES has production access.
 */
export type SignIn =
  | { readonly via: 'dev' }
  | { readonly via: 'owner-pool'; readonly inviteEmailVerification: InviteEmailVerification };

/** How the API makes sure invitees receive the pool's codes (`INVITE_EMAIL_VERIFICATION`). */
export type InviteEmailVerification = 'none' | 'ses';

export type ApiIngress =
  | { readonly via: 'load-balancer' }
  | { readonly via: 'http-api'; readonly disableDefaultEndpoint: boolean };

export interface EnvironmentSettings {
  /**
   * Guards against losing data: RDS deletion protection, CloudFormation termination
   * protection, ALB deletion protection, and retained secrets and log groups on stack
   * deletion. Buckets, the KMS key, and the image repository are always retained.
   */
  readonly protectData: boolean;
  readonly network: {
    /** VPC address range; distinct per environment so the networks can be peered later. */
    readonly cidr: string;
    readonly taskEgress: TaskEgress;
    /** Rejected-traffic VPC flow logs (CloudWatch Logs ingestion is billed per GB). */
    readonly rejectedFlowLogs: boolean;
  };
  readonly ingress: ApiIngress;
  readonly signIn: SignIn;
  readonly database: {
    /** RDS instance class, for example `t4g.micro` (Graviton burstable). */
    readonly instanceType: string;
    readonly multiAz: boolean;
    readonly allocatedStorageGiB: number;
    /** Storage autoscaling ceiling. */
    readonly maxAllocatedStorageGiB: number;
    readonly backupRetentionDays: number;
    readonly performanceInsights: boolean;
  };
  readonly services: ServiceLayout;
  /**
   * Size of the on-demand headless-Chromium runner that automates Poshmark, Mercari, Depop, and
   * eBay (decision D1 in docs/features/automation.md): the compute stack's `runner` service, with no
   * task while idle, started by the worker when automated steps or sale checks wait
   * (docs/features/costs.md prices it). Only `cpu` and `memoryMiB` apply: it runs at most one
   * task, and nothing autoscales it.
   */
  readonly browserRunner: ServiceSize;
  /** CloudWatch Logs retention for service, database, and VPC logs. */
  readonly logRetention: RetentionDays;
  /**
   * ECS Container Insights: per-service task counts (and more) at a CloudWatch charge. With
   * it, the running-tasks alarms compare running with desired tasks; without it, they count
   * the tasks that report CPU against the service's minimum.
   */
  readonly containerInsights: boolean;
  /**
   * The `ai-daily-cost` alarm fires when one account's AI cost today (UTC) reaches this many
   * US dollars: before the default daily circuit breaker (`AI_DAILY_BUDGET_USD`, $1) refuses
   * that account's next call.
   */
  readonly aiDailyCostAlarmUsd: number;
  /**
   * The `delist-latency-<marketplace>` alarms fire when the p95 delist latency on the
   * marketplace over an hour (from the sale being recorded to the verified delist of the
   * item's listing there) exceeds this many minutes: the item may stay for sale after selling.
   */
  readonly delistLatencyAlarmMinutes: Readonly<Record<AlarmedMarketplace, number>>;
  /**
   * The monthly AWS Budget of the whole account, in US dollars: the alarm topic hears when the
   * month's actual cost reaches it and when AWS forecasts the month will (docs/features/alerts.md).
   */
  readonly monthlyCostAlarmUsd: number;
  /**
   * The worker's `BUYER_DATA_RETENTION` (docs/features/privacy.md#retention): `on` clears buyers'
   * names and tracking numbers 60 days after a sale is done or an offer closed, permanently;
   * `off` clears nothing of buyers and logs what it would clear. Off until the owner turns it on.
   */
  readonly buyerDataRetention: BuyerDataRetention;
  /**
   * How long a sign-in on the website lasts (the web app client of the user pool, and the page).
   * Only an environment that hosts the website (`DeployTarget.web`) uses it.
   */
  readonly webSession: WebSessionSettings;
}

/**
 * The website's sign-in lifetimes (docs/features/infra.md, The website). They are settings, not
 * constants, because how long a computer stays signed in is the owner's decision: a code from
 * the email every time the page is opened (these values), or a longer `refreshTokenHours` to
 * stay signed in.
 */
export interface WebSessionSettings {
  /**
   * Minutes the web client's ID and access tokens last, 5 to 60: what a token read out of a
   * page is worth. The page refreshes them unseen while it is open.
   */
  readonly tokenMinutes: number;
  /**
   * Hours the web client's refresh token lasts, from 1: how long an open tab stays signed in
   * before it asks for a new code. Each refresh replaces it (rotation), and it never outlives
   * the tab (the page keeps it in session storage only).
   */
  readonly refreshTokenHours: number;
  /** Minutes without use before the page signs itself out (`config.json`), from 1. */
  readonly idleSignOutMinutes: number;
}

/** A code each time the page is opened: short tokens, a working day's refresh, 30 idle minutes. */
const WEB_SESSION: WebSessionSettings = {
  tokenMinutes: 15,
  refreshTokenHours: 12,
  idleSignOutMinutes: 30,
};

/** The worker's `BUYER_DATA_RETENTION` values (packages/retention). */
export type BuyerDataRetention = 'off' | 'on';

/** Most of the default $1 daily AI budget per account (packages/ai). */
const AI_DAILY_COST_ALARM_USD = 0.8;

/**
 * The marketplaces with delist-latency and verified-success alarms: those Listora delists and
 * verifies itself. Vinted joins with its automation (docs/features/vinted.md).
 */
export const ALARMED_MARKETPLACES = [
  'ebay',
  'depop',
  'poshmark',
  'mercari',
] as const satisfies readonly Marketplace[];
export type AlarmedMarketplace = (typeof ALARMED_MARKETPLACES)[number];

/**
 * eBay delists through its API within minutes of a sale. The browser runner delists Depop
 * (until its partner API is granted), Poshmark, and Mercari, and their scheduled sale checks
 * run about every 12 hours, so a delist there can take that long.
 */
const DELIST_LATENCY_ALARM_MINUTES: Readonly<Record<AlarmedMarketplace, number>> = {
  ebay: 10,
  depop: 13 * 60,
  poshmark: 13 * 60,
  mercari: 13 * 60,
};

/** Headless Chromium wants about a gigabyte per busy page; four leave room for a few. */
const BROWSER_RUNNER: ServiceSize = { cpu: 1024, memoryMiB: 4096, minTasks: 0, maxTasks: 1 };

export const ENVIRONMENT_SETTINGS: Readonly<Record<EnvironmentName, EnvironmentSettings>> = {
  staging: {
    protectData: false,
    network: {
      cidr: '10.10.0.0/16',
      taskEgress: { via: 'nat', natGateways: 1 },
      rejectedFlowLogs: true,
    },
    ingress: { via: 'load-balancer' },
    signIn: { via: 'dev' },
    database: {
      instanceType: 't4g.micro',
      multiAz: false,
      allocatedStorageGiB: 20,
      maxAllocatedStorageGiB: 50,
      backupRetentionDays: 7,
      performanceInsights: false,
    },
    services: {
      layout: 'separate',
      api: { cpu: 256, memoryMiB: 512, minTasks: 1, maxTasks: 2 },
      worker: { cpu: 256, memoryMiB: 512, minTasks: 1, maxTasks: 2 },
    },
    browserRunner: BROWSER_RUNNER,
    logRetention: RetentionDays.ONE_MONTH,
    containerInsights: false,
    aiDailyCostAlarmUsd: AI_DAILY_COST_ALARM_USD,
    delistLatencyAlarmMinutes: DELIST_LATENCY_ALARM_MINUTES,
    monthlyCostAlarmUsd: 150,
    buyerDataRetention: 'off',
    webSession: WEB_SESSION,
  },
  prod: {
    protectData: true,
    network: {
      cidr: '10.20.0.0/16',
      taskEgress: { via: 'nat', natGateways: 2 },
      rejectedFlowLogs: true,
    },
    ingress: { via: 'load-balancer' },
    signIn: { via: 'dev' },
    database: {
      instanceType: 't4g.medium',
      multiAz: true,
      allocatedStorageGiB: 50,
      maxAllocatedStorageGiB: 500,
      backupRetentionDays: 30,
      performanceInsights: true,
    },
    services: {
      layout: 'separate',
      api: { cpu: 512, memoryMiB: 1024, minTasks: 2, maxTasks: 6 },
      worker: { cpu: 512, memoryMiB: 1024, minTasks: 2, maxTasks: 4 },
    },
    browserRunner: BROWSER_RUNNER,
    logRetention: RetentionDays.THREE_MONTHS,
    containerInsights: true,
    aiDailyCostAlarmUsd: AI_DAILY_COST_ALARM_USD,
    delistLatencyAlarmMinutes: DELIST_LATENCY_ALARM_MINUTES,
    monthlyCostAlarmUsd: 600,
    buyerDataRetention: 'off',
    webSession: WEB_SESSION,
  },
  // One reseller, around 500 items, light traffic, every service running 24/7, at the lowest
  // monthly cost (docs/features/costs.md has the estimate and the alternatives it beat). The data is
  // real, so it is protected like prod's; everything else is the minimum that works.
  personal: {
    protectData: true,
    network: {
      cidr: '10.30.0.0/16',
      // No NAT gateway (about $33 a month before data); interface endpoints would cost more
      // and still leave the marketplace and AI APIs unreachable.
      taskEgress: { via: 'public-ip' },
      // Public subnets draw constant scanner traffic, so rejected flows cost $1 to $3 a month
      // to ingest (docs/features/costs.md), kept for the week of logRetention below: the
      // cheapest that still covers a week away. Only rejected flows, never accepted ones.
      rejectedFlowLogs: true,
    },
    // An ALB costs about $24 a month with its two public addresses; the HTTP API costs cents.
    // The execute-api URL stays on until every URL registered with a third party has moved
    // to api.<domain>.
    ingress: { via: 'http-api', disableDefaultEndpoint: false },
    // The owner signs in to their own copy with an emailed code, and invites the others. A new
    // account's SES is in its sandbox and sends only to verified addresses, so the API has SES
    // verify each invitee's address first. Back to 'none' once AWS grants production access.
    signIn: { via: 'owner-pool', inviteEmailVerification: 'ses' },
    database: {
      // Single-AZ Graviton RDS beats Aurora Serverless v2: the worker keeps connections open,
      // so Aurora never pauses and bills at least 0.5 ACU around the clock.
      instanceType: 't4g.micro',
      multiAz: false,
      allocatedStorageGiB: 20,
      maxAllocatedStorageGiB: 50,
      // Backup storage up to the database's size is free.
      backupRetentionDays: 7,
      performanceInsights: false,
    },
    // One task runs both processes: 0.5 vCPU (0.25, the smallest Fargate size, starved launches
    // and photo bursts; docs/features/costs.md), and 1 GiB, valid for 0.5 vCPU, leaves the
    // worker room to decode full-size photos.
    services: { layout: 'combined', app: { cpu: 512, memoryMiB: 1024, minTasks: 1, maxTasks: 1 } },
    browserRunner: BROWSER_RUNNER,
    logRetention: RetentionDays.ONE_WEEK,
    containerInsights: false,
    aiDailyCostAlarmUsd: AI_DAILY_COST_ALARM_USD,
    delistLatencyAlarmMinutes: DELIST_LATENCY_ALARM_MINUTES,
    // About $46 a month is expected (docs/features/costs.md); this is well past a normal month.
    monthlyCostAlarmUsd: 50,
    // The owner turned it on (2026-10-29): buyers' details clear 60 days after the sale or offer.
    buyerDataRetention: 'on',
    webSession: WEB_SESSION,
  },
};

export const SERVICE_NAMES = ['api', 'worker'] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

/** An application secret: stored in Secrets Manager, injected into containers as `envVar`. */
export interface AppSecret {
  /** The secret is named `listora/<environment>/<name>`. */
  readonly name: string;
  readonly envVar: string;
  readonly description: string;
  /** Services whose containers receive the secret; nothing else can read it. */
  readonly services: readonly ServiceName[];
}

/**
 * Secrets the operator sets by hand (`aws secretsmanager put-secret-value`). CDK creates each
 * one with a random placeholder value, so a deploy never needs the real value. The database
 * password is not listed: RDS generates and stores it (`listora/<environment>/database`).
 */
export const APP_SECRETS: readonly AppSecret[] = [
  {
    name: 'anthropic-api-key',
    envVar: 'ANTHROPIC_API_KEY',
    description: 'Anthropic API key, read only when AI_PROVIDER=anthropic (packages/ai).',
    services: ['api', 'worker'],
  },
];

export function secretName(environment: EnvironmentName, name: string): string {
  return `listora/${environment}/${name}`;
}

/** Where one environment is deployed. Nothing here is committed to the repository. */
export interface DeployTarget {
  readonly environment: EnvironmentName;
  /** 12-digit AWS account id; each environment has its own account. */
  readonly account: string;
  readonly region: string;
  /**
   * The environment's domain. Required where the API is behind a load balancer (staging and
   * prod) or only at `api.<domain>` (`disableDefaultEndpoint`), optional behind the HTTP API
   * otherwise (personal): without one, the API answers at its default `execute-api` URL and
   * no sale email is received (infra/README.md).
   */
  readonly dns: DnsTarget | undefined;
  /** Tag of the application image in the environment's ECR repository (the git commit). */
  readonly imageTag: string;
  /** GitHub `owner/name` allowed to deploy through OIDC. */
  readonly githubRepository: string;
  /**
   * The immutable ids of `githubRepository`'s owner and of the repository itself. GitHub's OIDC
   * tokens name the repository by both (`repo:<owner>@<owner id>/<name>@<repository id>:...`,
   * the repository's immutable subject), so a deleted and re-created owner or repository of the
   * same name can never deploy. They default to the default repository's ids.
   */
  readonly githubOwnerId: string;
  readonly githubRepositoryId: string;
  /**
   * Whether the deploy-access stack creates the account's GitHub OIDC provider (`create`, the
   * default) or trusts the one that already exists outside it (`existing`): an account can
   * have only one provider per URL, and another app's provider is used, never changed.
   */
  readonly githubOidcProvider: GithubOidcProvider;
  /**
   * Where alerts and the weekly health summary are emailed (docs/features/alerts.md). Defaults to
   * `ownerEmail` where there is one; with neither, alarms only change state in CloudWatch.
   */
  readonly alarmEmail: string | undefined;
  /**
   * The one person who may sign in, where the environment signs in with an owner pool
   * (`signIn.via === 'owner-pool'`, so personal): the pool's only user, to whom the sign-in
   * codes are emailed. Required there, and unset elsewhere.
   */
  readonly ownerEmail: string | undefined;
  /**
   * Whether the email stack creates the owner's SES email identity (`create`, the default) or
   * leaves one that already exists outside it alone (`existing`): an account can hold an
   * address's identity only once, and CloudFormation refuses to create one that exists.
   * scripts/deploy-personal.sh picks `existing` when the account already has the identity and
   * no Listora stack owns it. Only with an owner pool.
   */
  readonly ownerEmailIdentity: OwnerEmailIdentity;
  /**
   * The two availability zones the VPC spans, when they must be chosen: some services skip
   * a zone (in us-east-1, API Gateway VPC links and Graviton instances are not offered in
   * `use1-az3`), and zone names map to different zone ids in every account. Unset means the
   * region's first two zones, resolved at deploy time.
   */
  readonly availabilityZones: readonly string[] | undefined;
  /**
   * Whether the environment hosts the website (the web stack, the pool's web app client, the
   * API's allowed origin, and the photo CDN's cross-origin rule): `off`, the default, creates
   * none of them, so nothing about the website is reachable until the owner turns it `on`. On
   * needs an owner pool to sign in to, a domain (the site is `app.<domain>`, held to TLS 1.2),
   * and the region CloudFront takes certificates from.
   */
  readonly web: WebHosting;
}

export const WEB_HOSTINGS = ['off', 'on'] as const;
export type WebHosting = (typeof WEB_HOSTINGS)[number];

/** Label under the environment's domain that serves the website. */
export const WEB_SUBDOMAIN = 'app';

/** CloudFront takes its viewer certificates only from this region. */
export const CLOUDFRONT_CERTIFICATE_REGION = 'us-east-1';

/**
 * The website's origin, `https://app.<domain>`, where the environment hosts it, else undefined.
 * It is a fixed name, so the API can allow exactly it and the page can name the API without the
 * stacks referring to one another.
 */
export function webOrigin(target: Pick<DeployTarget, 'web' | 'dns'>): string | undefined {
  if (target.web !== 'on') return undefined;
  // loadDeployTarget requires a domain with the website.
  if (target.dns === undefined) throw new Error('the website needs a domain');
  return `https://${WEB_SUBDOMAIN}.${target.dns.domain}`;
}

export const OWNER_EMAIL_IDENTITIES = ['create', 'existing'] as const;
export type OwnerEmailIdentity = (typeof OWNER_EMAIL_IDENTITIES)[number];

export const GITHUB_OIDC_PROVIDERS = ['create', 'existing'] as const;
export type GithubOidcProvider = (typeof GITHUB_OIDC_PROVIDERS)[number];

/** A domain and its hosted zone, always set together. */
export interface DnsTarget {
  /**
   * The environment's DNS name, for example `staging.listora.app`. The API is served at
   * `api.<domain>` and sale emails are received at `in.<domain>`.
   */
  readonly domain: string;
  /** Route 53 public hosted zone for `domain`, created when the domain is set up. */
  readonly hostedZoneId: string;
}

export class DeployConfigError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid deploy configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'DeployConfigError';
    this.issues = issues;
  }
}

/** One setting: its CDK context key and the environment variable that can supply it. */
interface Source {
  readonly context: string;
  readonly env: string;
}

const SOURCES = {
  environment: { context: 'env', env: 'LISTORA_ENV' },
  account: { context: 'account', env: 'LISTORA_AWS_ACCOUNT_ID' },
  region: { context: 'region', env: 'LISTORA_AWS_REGION' },
  domain: { context: 'domain', env: 'LISTORA_DOMAIN' },
  hostedZoneId: { context: 'hostedZoneId', env: 'LISTORA_HOSTED_ZONE_ID' },
  imageTag: { context: 'imageTag', env: 'LISTORA_IMAGE_TAG' },
  githubRepository: { context: 'githubRepository', env: 'LISTORA_GITHUB_REPOSITORY' },
  githubOwnerId: { context: 'githubOwnerId', env: 'LISTORA_GITHUB_OWNER_ID' },
  githubRepositoryId: { context: 'githubRepositoryId', env: 'LISTORA_GITHUB_REPOSITORY_ID' },
  githubOidcProvider: { context: 'githubOidcProvider', env: 'LISTORA_GITHUB_OIDC_PROVIDER' },
  alarmEmail: { context: 'alarmEmail', env: 'LISTORA_ALARM_EMAIL' },
  ownerEmail: { context: 'ownerEmail', env: 'LISTORA_OWNER_EMAIL' },
  ownerEmailIdentity: { context: 'ownerEmailIdentity', env: 'LISTORA_OWNER_EMAIL_IDENTITY' },
  availabilityZones: { context: 'availabilityZones', env: 'LISTORA_AVAILABILITY_ZONES' },
  web: { context: 'web', env: 'LISTORA_WEB' },
} as const satisfies Record<Exclude<keyof DeployTarget, 'dns'> | keyof DnsTarget, Source>;

/** SES receives email only in some regions; us-east-1 also hosts CloudFront certificates. */
export const DEFAULT_REGION = 'us-east-1';
/** The repository whose workflows may deploy (a fork overrides it). */
export const DEFAULT_GITHUB_REPOSITORY = 'toniojbusiness/listora';
/** The immutable ids of `DEFAULT_GITHUB_REPOSITORY`'s owner and of the repository. */
export const DEFAULT_GITHUB_IDS = { ownerId: '266634719', repositoryId: '1431894048' } as const;

const ACCOUNT = /^\d{12}$/;
const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/;
const DOMAIN = /^(?=.{1,200}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HOSTED_ZONE_ID = /^Z[A-Z0-9]{1,31}$/;
// ECR tag rules (letters, digits, `_`, `.`, `-`; up to 128), minus `latest`, which is mutable.
const IMAGE_TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const GITHUB_REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const GITHUB_ID = /^[1-9]\d{0,19}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Every environment spans two availability zones. */
export const AVAILABILITY_ZONE_COUNT = 2;

/** `staging, prod, or personal`, for messages. */
const ENVIRONMENT_CHOICES = `${ENVIRONMENT_NAMES.slice(0, -1).join(', ')}, or ${String(ENVIRONMENT_NAMES.at(-1))}`;

/** Reads one CDK context value (`node.tryGetContext`) or `undefined`. */
export type ContextReader = (key: string) => unknown;

/**
 * Resolves the deploy target from CDK context, then environment variables. Context wins so a
 * one-off `-c` flag can override an exported variable. Empty strings count as unset.
 */
export function loadDeployTarget(
  context: ContextReader,
  env: NodeJS.ProcessEnv = process.env,
  settings: Readonly<Record<EnvironmentName, EnvironmentSettings>> = ENVIRONMENT_SETTINGS,
): DeployTarget {
  const issues: string[] = [];

  const read = (source: Source): string | undefined => {
    const fromContext = context(source.context);
    if (fromContext !== undefined && fromContext !== null && fromContext !== '') {
      return typeof fromContext === 'string' ? fromContext : JSON.stringify(fromContext);
    }
    const fromEnv = env[source.env];
    return fromEnv === undefined || fromEnv === '' ? undefined : fromEnv;
  };

  const describe = (source: Source): string =>
    `${source.context} (context) or ${source.env} (environment)`;

  const required = (source: Source, pattern: RegExp, rule: string): string => {
    const value = read(source);
    if (value === undefined) {
      issues.push(`${describe(source)} is required`);
      return '';
    }
    if (!pattern.test(value)) issues.push(`${describe(source)} must be ${rule}`);
    return value;
  };

  const environmentValue = read(SOURCES.environment);
  let environment: EnvironmentName = 'staging';
  if (environmentValue === undefined) {
    issues.push(`${describe(SOURCES.environment)} is required (${ENVIRONMENT_CHOICES})`);
  } else if (isEnvironmentName(environmentValue)) {
    environment = environmentValue;
  } else {
    issues.push(`${describe(SOURCES.environment)} must be ${ENVIRONMENT_CHOICES}`);
  }

  const account = required(SOURCES.account, ACCOUNT, 'a 12-digit AWS account id');
  const region = read(SOURCES.region) ?? DEFAULT_REGION;
  if (!REGION.test(region)) issues.push(`${describe(SOURCES.region)} must be an AWS region`);
  // A load balancer serves only https://api.<domain>; the HTTP API also has its own URL unless
  // it is disabled. A domain and its hosted zone are set together or, where optional, not at
  // all.
  const { ingress } = settings[environment];
  const domainOptional = ingress.via === 'http-api' && !ingress.disableDefaultEndpoint;
  const dnsSet = read(SOURCES.domain) !== undefined || read(SOURCES.hostedZoneId) !== undefined;
  const dns: DnsTarget | undefined =
    domainOptional && !dnsSet
      ? undefined
      : {
          domain: required(SOURCES.domain, DOMAIN, 'a lowercase DNS name such as example.com'),
          hostedZoneId: required(
            SOURCES.hostedZoneId,
            HOSTED_ZONE_ID,
            'a Route 53 hosted zone id (Z...)',
          ),
        };
  const imageTag = required(SOURCES.imageTag, IMAGE_TAG, 'a valid container image tag');
  if (imageTag === 'latest') {
    issues.push(`${describe(SOURCES.imageTag)} must name an immutable tag, not latest`);
  }
  const githubRepository = read(SOURCES.githubRepository) ?? DEFAULT_GITHUB_REPOSITORY;
  if (!GITHUB_REPOSITORY.test(githubRepository)) {
    issues.push(`${describe(SOURCES.githubRepository)} must be a GitHub owner/name`);
  }
  // Another repository's ids are not the default's: it names its own.
  const githubId = (source: Source, fallback: string): string => {
    const value = read(source);
    if (value === undefined && githubRepository === DEFAULT_GITHUB_REPOSITORY) return fallback;
    if (value === undefined) {
      if (GITHUB_REPOSITORY.test(githubRepository)) {
        issues.push(`${describe(source)} is required for a repository other than the default`);
      }
      return '';
    }
    if (!GITHUB_ID.test(value)) issues.push(`${describe(source)} must be a numeric GitHub id`);
    return value;
  };
  const githubOwnerId = githubId(SOURCES.githubOwnerId, DEFAULT_GITHUB_IDS.ownerId);
  const githubRepositoryId = githubId(SOURCES.githubRepositoryId, DEFAULT_GITHUB_IDS.repositoryId);
  const providerValue = read(SOURCES.githubOidcProvider);
  const githubOidcProvider = GITHUB_OIDC_PROVIDERS.find((value) => value === providerValue);
  if (providerValue !== undefined && githubOidcProvider === undefined) {
    issues.push(`${describe(SOURCES.githubOidcProvider)} must be create or existing`);
  }
  const alarmEmailValue = read(SOURCES.alarmEmail);
  if (alarmEmailValue !== undefined && !EMAIL.test(alarmEmailValue)) {
    issues.push(`${describe(SOURCES.alarmEmail)} must be an email address`);
  }
  // Only an owner pool has an owner; anywhere else the setting would silently do nothing.
  const ownsPool = settings[environment].signIn.via === 'owner-pool';
  const ownerEmail = ownsPool
    ? required(SOURCES.ownerEmail, EMAIL, 'an email address').toLowerCase()
    : undefined;
  if (!ownsPool && read(SOURCES.ownerEmail) !== undefined) {
    issues.push(`${describe(SOURCES.ownerEmail)} is only for an environment with an owner pool`);
  }
  const identityValue = read(SOURCES.ownerEmailIdentity);
  const ownerEmailIdentity = OWNER_EMAIL_IDENTITIES.find((value) => value === identityValue);
  if (identityValue !== undefined && ownerEmailIdentity === undefined) {
    issues.push(`${describe(SOURCES.ownerEmailIdentity)} must be create or existing`);
  } else if (!ownsPool && identityValue !== undefined) {
    issues.push(
      `${describe(SOURCES.ownerEmailIdentity)} is only for an environment with an owner pool`,
    );
  }

  const zonesValue = read(SOURCES.availabilityZones);
  const availabilityZones = zonesValue?.split(',').map((zone) => zone.trim());
  if (
    availabilityZones !== undefined &&
    (availabilityZones.length !== AVAILABILITY_ZONE_COUNT ||
      new Set(availabilityZones).size !== availabilityZones.length ||
      !availabilityZones.every((zone) => new RegExp(`^${region}[a-z]$`).test(zone)))
  ) {
    issues.push(
      `${describe(SOURCES.availabilityZones)} must be ${String(AVAILABILITY_ZONE_COUNT)} distinct ` +
        'zones of the region, comma-separated (for example us-east-1a,us-east-1b)',
    );
  }

  const webValue = read(SOURCES.web);
  const web = WEB_HOSTINGS.find((value) => value === webValue);
  if (webValue !== undefined && web === undefined) {
    issues.push(`${describe(SOURCES.web)} must be on or off`);
  } else if (web === 'on') {
    // The same people as the app sign in to the website, so it needs their pool; its address is
    // app.<domain>, whose certificate CloudFront takes from one region only.
    if (!ownsPool) {
      issues.push(`${describe(SOURCES.web)} can be on only in an environment with an owner pool`);
    }
    if (dns === undefined) {
      issues.push(
        `${describe(SOURCES.web)} needs a domain: ${describe(SOURCES.domain)} and ` +
          describe(SOURCES.hostedZoneId),
      );
    }
    if (region !== CLOUDFRONT_CERTIFICATE_REGION) {
      issues.push(
        `${describe(SOURCES.web)} needs the region ${CLOUDFRONT_CERTIFICATE_REGION}, ` +
          'where CloudFront takes certificates from',
      );
    }
  }

  if (issues.length > 0) throw new DeployConfigError(issues);
  // The owner is who runs a personal environment, so its alerts go to them unless told otherwise.
  const alarmEmail = alarmEmailValue?.toLowerCase() ?? ownerEmail;
  return {
    environment,
    account,
    region,
    dns,
    imageTag,
    githubRepository,
    githubOwnerId,
    githubRepositoryId,
    githubOidcProvider: githubOidcProvider ?? 'create',
    alarmEmail,
    ownerEmail,
    ownerEmailIdentity: ownerEmailIdentity ?? 'create',
    availabilityZones,
    web: web ?? 'off',
  };
}
